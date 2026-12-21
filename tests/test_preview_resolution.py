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
