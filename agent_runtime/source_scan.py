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


SURVEY = 'survey-2'  # change when the same window would give other numbers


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
    voice = voice_detector()
    name = 's-'+hashlib.sha256(json.dumps([SURVEY,bool(voice),request['contentId'],start,end]).encode()).hexdigest()[:40]
    found, cached = stored(request.get('cache'), name, lambda: signals(extract,streams,start,end,voice))
    return dict(result,**found, sampleFps=2 if 'video' in streams else None, cached=cached)


def voice_detector():
    """samples at 16 kHz -> [(from, to)] in ms, or None when no detector is installed on this computer."""
    try:
        from faster_whisper.vad import VadOptions, get_speech_timestamps
    except Exception:  # noqa: BLE001 - the survey stands without it
        return None
    opts = VadOptions(threshold=.5, min_silence_duration_ms=400, min_speech_duration_ms=150, speech_pad_ms=0)
    return lambda audio: [(s['start']//16, s['end']//16) for s in get_speech_timestamps(audio, opts)]


def talk(spans, a, b):
    """Share of a stretch in which somebody speaks."""
    return sum(max(0, min(b, y)-max(a, x)) for x, y in spans)/max(1, b-a)


def held_silence(spans, samples, start, end):
    """Where somebody who had been talking does not. Longest first, times on the original."""
    import numpy as np
    length = end-start
    gaps = [(b, c) for (_, b), (c, _) in zip(spans, spans[1:]+[(length, length)])]
    usual = float(np.median([c-b for b, c in gaps[:-1]])) if gaps[:-1] else 0
    loud = lambda a, b: 10*math.log10(max(1e-10, float(np.mean(samples[max(0, a)*16:max(1, b)*16]**2)))) if b > a else -100.0
    pauses, stops = [], []
    for (a, b), (_, c) in zip(spans, gaps):
        before = min(60_000, b)
        # Silence means something only from a person who normally talks.
        if before >= 8000 and c-b >= max(5000, 4*usual) and talk(spans, b-before, b) >= .3:
            pauses.append(dict(atMs=start+b, endMs=start+c, lengthMs=c-b, open=c == length))
        # A sentence dies away; a voice cut short is still as loud as before in its last moment.
        if b-a >= 400 and c-b >= 2000 and min(10_000, b) >= 3000 and talk(spans, b-min(10_000, b), b) >= .45 \
                and loud(b-180, b-30) >= loud(a, b)-3 and loud(b+100, min(c, b+1100)) < loud(a, b)-12:
            stops.append(dict(atMs=start+b, silentMs=c-b))
    return (sorted(pauses, key=lambda p: -p['lengthMs'])[:12], sorted(stops, key=lambda p: -p['silentMs'])[:12])


def camera_box(frames):
    """A picture-in-picture keeps its frame while everything around it moves. x, y, w, h in samples, or None."""
    import numpy as np
    if len(frames) < 20:
        return None
    still = np.median(frames[::max(1, len(frames)//60)], axis=0)
    down, across = np.abs(np.diff(still, axis=0)), np.abs(np.diff(still, axis=1))
    high, wide = still.shape
    usual = max(1.0, float(np.median(down)), float(np.median(across)))
    best, found = 0.0, None
    for h in range(9, 24):
        for w in range(12, 38):
            if not .9 <= w/h <= 2.2:
                continue
            for right in (False, True):
                for low in (False, True):
                    for gap in (0, 1, 2, 3):
                        x, y = (wide-w-gap if right else gap), (high-h-gap if low else gap)
                        edges = []
                        # An edge that lies on the border of the picture cannot be seen.
                        if x > 0: edges.append(across[y:y+h, x-1])
                        if x+w < wide: edges.append(across[y:y+h, x+w-1])
                        if y > 0: edges.append(down[y-1, x:x+w])
                        if y+h < high: edges.append(down[y+h-1, x:x+w])
                        if len(edges) < 2:
                            continue
                        # Every side has to show, along most of its length.
                        score = min(float(np.percentile(e, 30)) for e in edges)
                        if score > best:
                            best, found = score, (x, y, w, h)
    return found if best >= max(6.0, 4*usual) else None


def apart(frames, box, start):
    """Moments when the face camera jumps while the game does not, and the other way round."""
    import numpy as np
    x, y, w, h = box
    inside = np.zeros(frames.shape[1:], dtype=bool)
    inside[y+1:y+h-1, x+1:x+w-1] = True
    outside = ~inside
    outside[max(0, y-1):y+h+1, max(0, x-1):x+w+1] = False
    moved = np.abs(np.diff(frames, axis=0))
    cam, game = moved[:, inside].mean(axis=1), moved[:, outside].mean(axis=1)
    out = []
    for name, one, other in (('face_change', cam, game), ('game_change', game, cam)):
        middle = float(np.median(one))
        limit = max(4.0, middle+6*max(.3, float(np.median(np.abs(one-middle)))))
        calm = max(1.5, float(np.percentile(other, 60)))
        rows = [dict(kind=name, atMs=start+(i+1)*500, change=round(float(one[i]), 1)) for i in np.flatnonzero((one > limit) & (other <= calm))]
        kept = []
        for r in sorted(rows, key=lambda r: -r['change']):
            if len(kept) < 6 and all(abs(r['atMs']-k['atMs']) >= 4000 for k in kept):
                kept.append(r)
        out += kept
    return sorted(out, key=lambda r: r['atMs'])


def signals(extract, streams, start, end, voice=None):
    import numpy as np
    more = {}
    buckets = [dict(startMs=t,endMs=min(t+5000,end)) for t in range(start,end,5000)]
    if 'audio' in streams:
        pcm = extract(start,['-vn','-ac','1','-ar','16000','-f','s16le'],['-vn'])
        samples = np.frombuffer(pcm,dtype='<i2').astype('float32')/32768
        for i,row in enumerate(buckets):
            block = samples[i*80000:(i+1)*80000]
            row['rmsDb'] = round(10*math.log10(max(1e-10,float(np.mean(block**2)))),1) if len(block) else None
        if voice:
            spans = [(a, b) for a, b in voice(samples) if b > a]
            pauses, stops = held_silence(spans, samples, start, end)
            more.update(voicePauses=pauses, voiceStops=stops, talkShare=round(talk(spans, 0, end-start), 2))
        else:
            more['voice'] = 'no_detector'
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
        frames = frames.reshape(-1, 45, 80)
        box = camera_box(frames)
        if box:
            x, y, w, h = box
            more['camera'] = dict(x=round(x/80, 2), y=round(y/45, 2), w=round(w/80, 2), h=round(h/45, 2))
            more['regionChanges'] = apart(frames, box, start)
    return dict(buckets=buckets, **more)


if __name__ == '__main__':
    print(json.dumps(inspect(Path(sys.argv[1]),json.load(sys.stdin)),ensure_ascii=False))
