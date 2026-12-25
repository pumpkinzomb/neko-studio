"""Local source exploration, independent of the edit. All times are original ms."""
import base64
import hashlib
import json
import math
from pathlib import Path
import subprocess
import sys

from .local_render import is_original
from .media_evidence import stored


SURVEY = 'survey-1'  # change when the same window would give other numbers


def run(args):
    return subprocess.run(args, check=True, capture_output=True, timeout=110).stdout


def inspect(path, request):
    if not is_original(path, request['contentId'], request.get('verified')):
        raise ValueError('Selected original does not match')
    src = ['-protocol_whitelist', 'file,pipe', '-i', str(path.resolve())]
    info = json.loads(run(['ffprobe','-v','error',*src,'-show_entries',
                           'format=duration:stream=codec_type','-of','json']))
    duration = round(float(info['format']['duration'])*1000)
    streams = {s['codec_type'] for s in info['streams']}
    start = request.get('start_ms', 0)
    mode = request['mode']
    if mode not in ('survey','speech','frames','audio') or not 0 <= start < duration:
        raise ValueError('Invalid interval')
    size = {'survey':300000, 'speech':24000, 'audio':12000, 'frames':300000}[mode]
    length = request.get('duration_ms', size)
    if not 0 < length <= size:
        raise ValueError('Invalid duration')
    end = min(duration, start+length)
    result = dict(contentId=request['contentId'], durationMs=duration, startMs=start, endMs=end,
                  nextStartMs=end if end < duration else None, mode=mode, reviewed=False)
    def extract(pos, opts, before=()):
        return run(['ffmpeg','-v','error','-nostdin',*before,'-ss',str(pos/1000),*src,
                    '-t',str((end-pos)/1000),*opts,'pipe:1'])
    if mode == 'frames':
        times = request['times_ms']
        if not 1 <= len(times) <= 6 or not all(start <= t < end for t in times):
            raise ValueError('Frame outside interval')
        frames = []
        for t in times:
            jpg = extract(t, ['-an','-frames:v','1','-vf','scale=640:-2','-f','mjpeg','-q:v','5'])
            if not jpg:
                raise ValueError('Frame not decoded')
            frames.append(dict(at=t,data=base64.b64encode(jpg).decode()))
        return dict(result, frames=frames)
    if mode == 'audio':
        wav = extract(start, ['-vn','-ar','16000','-ac','1','-f','wav'], ['-vn'])
        if len(wav) < 80:
            raise ValueError('Audio not decoded')
        return dict(result,audio=base64.b64encode(wav).decode())
    if mode == 'speech':
        from faster_whisper import WhisperModel
        from .speech_alignment import language_code
        from .speech_review import model_name, decode, analyse
        selected = model_name()
        model = WhisperModel(selected, device='cpu', compute_type='int8',
                             cpu_threads=4, local_files_only=True)
        report = []
        words = list(decode(model,path,start,end,language_code(request.get('language','auto')),report))
        return dict(result,model=selected,windows=report,
                    phrases=analyse({'cues':[]},words)['phrases'],
                    uncertain=[w for w in words if w[3] < .6])
    if not streams.intersection({'audio','video'}):
        raise ValueError('No media')
    # Keep quiet windows. These are navigation signals, not emotion or humour scores.
    # Every picture of the window is decoded for them, so a window of this original is measured once.
    name = 's-'+hashlib.sha256(json.dumps([SURVEY,request['contentId'],start,end]).encode()).hexdigest()[:40]
    buckets, cached = stored(request.get('cache'), name, lambda: signals(extract,streams,start,end))
    return dict(result,buckets=buckets, sampleFps=2 if 'video' in streams else None, cached=cached)


def signals(extract, streams, start, end):
    import numpy as np
    buckets = [dict(startMs=t,endMs=min(t+5000,end)) for t in range(start,end,5000)]
    if 'audio' in streams:
        pcm = extract(start,['-vn','-ac','1','-ar','8000','-f','s16le'],['-vn'])
        samples = np.frombuffer(pcm,dtype='<i2').astype('float32')/32768
        for i,row in enumerate(buckets):
            block = samples[i*40000:(i+1)*40000]
            row['rmsDb'] = round(10*math.log10(max(1e-10,float(np.mean(block**2)))),1) if len(block) else None
    if 'video' in streams:
        # Pictures no other picture refers to are left out: a sample can be a picture off, for about a quarter less work.
        look = lambda *skip: extract(start,['-an','-vf','fps=2,scale=80:45,format=gray','-f','rawvideo'],['-an',*skip])
        pixels = look('-skip_frame','noref')
        if len(pixels) < (end-start)/500*3600/2:
            pixels = look()  # an encoder may mark nearly every picture that way
        frames = np.frombuffer(pixels,dtype='uint8').reshape(-1,3600).astype('int16')
        delta = np.abs(np.diff(frames,axis=0)).mean(axis=1)
        for i,row in enumerate(buckets):
            left = max(0,i*10-1)
            part = delta[left:(i+1)*10-1]
            if len(part):
                row.update(change=round(float(part.max()),2),
                           changeMs=start+(left+1+int(part.argmax()))*500)
    return buckets


if __name__ == '__main__':
    print(json.dumps(inspect(Path(sys.argv[1]),json.load(sys.stdin)),ensure_ascii=False))
