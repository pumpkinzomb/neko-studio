import json
import shutil
import subprocess

import pytest

from agent_runtime import local_render


@pytest.mark.skipif(not shutil.which('ffmpeg') or not shutil.which('ffprobe'), reason='Needs FFmpeg')
def test_preview_sizes_independent_of_export(tmp_path):
    src = tmp_path / 'clip.mov'
    subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=160x90:d=0.4',
                    '-f', 'lavfi', '-i', 'sine=f=440:r=48000:d=0.4', '-c:v', 'libx264',
                    '-c:a', 'pcm_s16le', str(src)], check=True)
    profile = dict(resolution=720, fps=30, quality='high')
    look = dict(output=profile)
    job = dict(shots=[dict(path=local_render.media_id(src), durationMs=400)],
               transitions=[], look=look, portrait=False)
    def render(name, preview):
        dest = tmp_path / (name+'.mp4')
        result = local_render.run_payload(dict(version=1, job=job), [src], dest, preview=preview)
        probe = subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries',
            'stream=codec_type,width,height,nb_frames,sample_rate', '-of', 'json', str(dest)])
        video, audio = json.loads(probe)['streams']
        assert video['nb_frames'] == '12' and audio['sample_rate'] == '48000'
        assert result['durationMs'] == 400 and result['fps'] == 30
        return video['width'], video['height']

    assert render('default', True) == (960, 540)
    for size in (360, 540, 720, 1080):
        look['previewResolution'] = size
        assert render(str(size), True) == (size*16//9, size)
    job['portrait'] = True
    assert render('vertical', True) == (1080, 1920)
    look['sourceAspect'] = 1
    assert render('square', True) == (1080, 1080)
    assert render('final', False) == (720, 720)
    assert profile == dict(resolution=720, fps=30, quality='high')
    for size in (0, True, 480, 2160, '720'):
        look['previewResolution'] = size
        with pytest.raises(ValueError, match='Invalid preview resolution'):
            render('invalid', True)


def test_real_preview_parity(tmp_path, monkeypatch):
    import os, time, hashlib
    from pathlib import Path
    import numpy as np
    if not os.getenv('NEKO_PREVIEW_FIXTURE'):
        pytest.skip('Set NEKO_PREVIEW_FIXTURE to a local 1080p landscape source with dialogue')
    src=Path(os.environ['NEKO_PREVIEW_FIXTURE'])
    look={'output':dict(resolution=1080,fps=30,quality='high')}
    job=dict(shots=[dict(path=local_render.media_id(src),startMs=237770,durationMs=4000,fit=True)],
             transitions=[],look=look,portrait=False)
    def render(name,size,preview):
        dest=tmp_path/(name+'.mp4')
        look['previewResolution']=size
        start=time.monotonic()
        r=local_render.run_payload(dict(version=1,job=job),[src],dest,preview=preview)
        elapsed=time.monotonic()-start
        assert (r['width'],r['height'],r['durationMs'])==((size*16//9,size,4000) if preview else (1920,1080,4000))
        def decode(*args):
            return subprocess.check_output(['ffmpeg','-v','error','-i',str(dest),*args,'-'])
        video=np.frombuffer(decode('-an','-vf','scale=160:90:flags=area,format=gray','-f','rawvideo'),dtype='uint8').reshape(120,-1)
        audio=np.frombuffer(decode('-vn','-ac','1','-ar','48000','-f','f32le'),dtype='f4')
        print(name,round(elapsed,3),dest.stat().st_size)
        return video,audio,hashlib.sha256(dest.read_bytes()).digest()
    monkeypatch.setenv('NEKO_FRAME_ENGINE','rust')
    v,a,digest=render('final',360,False)
    for size in (360,540,720,1080):
        frames,sound,_=render(str(size),size,True)
        error=np.abs(v.astype(float)-frames).mean(axis=1)
        corr=float(np.corrcoef(a,sound)[0,1])
        print('Max frame MAE',round(float(error.max()),3),'audio correlation',round(corr,6))
        assert error.max()<5 and corr>.995
    monkeypatch.setenv('NEKO_FRAME_ENGINE','python')
    assert render('reference',720,False)[2]==digest
