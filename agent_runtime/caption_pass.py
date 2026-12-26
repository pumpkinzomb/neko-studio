"""Listen to the footage of a cut in small windows. Local, offline, no writes to any project.

Input (stdin JSON): {"sources": [{"path", "content", "verified"?, "ranges": [{"clip_id", "from_ms", "to_ms"}],
    "screen"?: [{"clip_id", "from_ms", "to_ms", "times_ms"}]}],  # captioned before, only the pictures are still unread
  "language": "auto" | code, "seconds": time to spend, "window_ms", "cache", "screen_text": bool}
Output: {"heard": [one entry per window, see web/caption-pass.mjs HEARD], "remaining_ms", "screen_text", ...}. SOURCE ms.
screen_text: read | later (call again) | unavailable (this Mac cannot now; entries without screen_text say where).

Every window is stored as soon as it is done, so a call that ran out of time, or was stopped, goes on
where it was. Words that are hard to hear are returned with the reason, never left out.
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import time

from .local_render import is_original
from .media_evidence import stored
from .safe_input import SAFE_INPUT

VERSION = 'captions-2'  # change when the same window would give other words
WINDOW = 24_000
PAD = 600
LOUD_BED = 8.0  # dB; a voice less than this above what plays under it is easily misheard
TEXT_STEP = 2500  # ms between pictures read for text
KEEP = 6000  # finished windows on this device, words and pictures: a film of several hours in the smallest windows
BATCHES = (40, 10, 1)  # pictures read together at most; the next one after a batch took too long, never less than a window
BATCH_SECONDS = 45


def audio(path, start, end):
    """Mono 16 kHz samples. A track that is missing or ends early is silence, not an error."""
    import numpy as np
    done = subprocess.run(['ffmpeg', '-v', 'error', '-nostdin', '-vn', *SAFE_INPUT, '-ss', str(start/1000), '-i', str(path),
                           '-t', str((end-start)/1000), '-map', '0:a:0?', '-ac', '1', '-ar', '16000', '-f', 's16le', 'pipe:1'],
                          capture_output=True, timeout=60)
    if done.returncode and not done.stdout and b'does not contain any stream' not in done.stderr and b'matches no streams' not in done.stderr:
        raise ValueError('decode_error')
    pcm = done.stdout[:len(done.stdout)//2*2]
    found = np.frombuffer(pcm, dtype='<i2').astype(np.float32)/32768
    wanted = (end-start)*16
    return np.pad(found, (0, max(0, wanted-len(found))))[:wanted]


def level(block):
    import numpy as np
    return 10*np.log10(max(1e-10, float(np.mean(block**2)))) if len(block) else -100.0


def bed(samples, start, speech):
    """(time, dB) of every 50 ms in which nobody speaks: what plays under the voice."""
    import numpy as np
    quiet = np.ones(len(samples), dtype=bool)
    for a, b in speech:
        quiet[max(0, (a-start-100)*16):max(0, (b-start+100)*16)] = False
    return [(start+i//16, level(samples[i:i+800])) for i in range(0, len(samples)-800, 800) if quiet[i:i+800].all()]


def masked(samples, start, under, a, b):
    """Is this word hardly louder than what plays right before and after it?"""
    near = sorted(db for t, db in under if a-3000 <= t < b+3000)
    if len(near) < 4:
        return False
    floor = near[len(near)//2]
    return floor > -45 and level(samples[(a-start)*16:(b-start)*16])-floor < LOUD_BED


def listen(model, path, start, end, duration, language, main):
    """Words and voice of one window. main: language of the rest, for a window too short to tell."""
    from .dialogue_timing import detect
    from .speech_review import transcribe
    left, right = max(0, start-PAD), min(duration, end+PAD)
    samples = audio(path, left, right)
    soft, strict = detect(samples, left)
    report, rows = [], []

    def add(found, reasons=()):
        for a, b, text, p in found:
            if b > a and start <= (a+b)/2 < end and text.strip():
                rows.append({'start_ms': int(a), 'end_ms': int(b), 'text': text[:500], 'confidence': float(p), 'reasons': list(reasons)})
    add(transcribe(model, samples, left, language, report))
    spoken = report[-1] if report else {}
    if not language and main and spoken.get('language') not in (None, main) and (spoken.get('probability') or 0) < .6:
        # An unsure guess about the language turns a sentence into another one.
        rows.clear()
        add(transcribe(model, samples, left, main, []))
        spoken = {'language': main, 'probability': None}
    # A voice without words: ask again for that spot alone, and say that it is a guess.
    for a, b in soft:
        if b-a < 400 or b <= start or a >= end or any(r['start_ms'] < b and r['end_ms'] > a for r in rows):
            continue
        part = samples[max(0, a-left-200)*16:(b-left+200)*16]
        begin = max(left, a-200)
        segments, _ = model.transcribe(part, language=language or spoken.get('language') or main, word_timestamps=True, condition_on_previous_text=False, beam_size=5, vad_filter=False)
        add([(begin+round(w.start*1000), begin+round(w.end*1000), w.word, min(.5, round(w.probability, 3)))
             for s in segments for w in s.words or []], ['low_confidence'])
    under = bed(samples, left, soft)
    for r in rows:
        if masked(samples, left, under, r['start_ms'], r['end_ms']):
            r['reasons'].append('overlapping_sound')
    for r in rows:
        r['reasons'] = sorted(set(r['reasons']))
        if not r['reasons']:
            del r['reasons']
    voiced = [{'start_ms': max(start, a), 'end_ms': min(end, b)} for a, b in soft
              if b > start and a < end and any(min(b, y)-max(a, x) >= 120 for x, y in strict)]
    tongue = spoken.get('language')
    return {'words': sorted(rows, key=lambda r: r['start_ms']), 'speech': [s for s in voiced if s['end_ms'] > s['start_ms']],
            'languages': [{'start_ms': start, 'end_ms': end, 'language': tongue, **({'probability': spoken['probability']} if spoken.get('probability') is not None else {})}] if tongue and rows else []}


def text_times(words, start, end):
    """Only where a caption will stand; a picture without one has nothing to cover."""
    times, last = [], -TEXT_STEP
    for w in words:
        t = min(end-1, max(start, (w['start_ms']+w['end_ms'])//2))
        if t-last >= TEXT_STEP:
            times.append(t)
            last = t
    return times


def read_screen(path, times, timeout=BATCH_SECONDS):
    """Text in the picture with its place, read by the Mac itself. None when this computer cannot; TimeoutError when it is only slow."""
    if not times:
        return []
    if sys.platform != 'darwin' or not shutil.which('swift'):
        return None
    try:
        out = subprocess.run(['swift', str(Path(__file__).with_name('screen_text.swift')), str(path)], input=json.dumps(times).encode(),
                             capture_output=True, timeout=timeout, check=True).stdout
        return json.loads(out)
    except subprocess.TimeoutExpired:
        raise TimeoutError from None
    except (OSError, ValueError, subprocess.SubprocessError):
        return None


def read_pictures(jobs, screen, spent, budget, idle):
    """Reads the open windows in batches and stores each. jobs: (path, [times], store(boxes)).

    idle: this call has done nothing else yet, so one batch is due whatever the time. Every call that says
    'later' has finished something, so a slow Mac gets there and a hopeless one is not asked forever.
    """
    size, longest, done = 0, 0.0, 0
    while jobs:
        if not (idle and not done) and spent()+longest > budget:
            return 'later'
        batch, count = [], 0
        for job in jobs:
            if batch and (job[0] != batch[0][0] or count+len(job[1]) > BATCHES[size]):
                break
            batch.append(job)
            count += len(job[1])
        tick = spent()
        try:
            boxes = screen(batch[0][0], [t for job in batch for t in job[1]])
        except TimeoutError:
            size += 1
            # A single window cannot get smaller.
            if size >= len(BATCHES) or len(batch) == 1 or spent()+BATCH_SECONDS > 150:
                return 'later' if done else 'unavailable'
            continue
        if boxes is None:
            return 'unavailable'
        for job in batch:
            job[2](boxes)
        jobs = jobs[len(batch):]
        done += len(batch)
        longest = max(longest, spent()-tick)
    return 'read'


def windows(start, end):
    """One stretch in windows of at most WINDOW. A longer one is cut where the footage has its 24 s marks, not from its
    own start, so moving an in point asks for a new first window and finds the others again. A short piece at either
    end goes along with its neighbour: half a second alone tells a recogniser nothing."""
    if end-start <= WINDOW:
        return [(start, end)]
    marks = [start, *range((start//WINDOW+1)*WINDOW, end, WINDOW), end]
    if len(marks) > 2 and marks[1]-marks[0] < 1500:
        del marks[1]
    if len(marks) > 2 and marks[-1]-marks[-2] < 1500:
        del marks[-2]
    return list(zip(marks, marks[1:]))


def load():
    from faster_whisper import WhisperModel
    from .speech_review import model_name
    return WhisperModel(model_name(), device='cpu', compute_type='int8', cpu_threads=4, local_files_only=True)


def length_of(path):
    info = json.loads(subprocess.run(['ffprobe', '-v', 'error', *SAFE_INPUT, '-i', str(path), '-show_entries', 'format=duration', '-of', 'json'],
                                     capture_output=True, timeout=30, check=True).stdout)
    return round(float(info['format']['duration'])*1000)


def listen_all(request, model=load, clock=time.monotonic, screen=read_screen):
    from .speech_alignment import language_code
    from .speech_review import model_name
    began, budget = clock(), min(150, max(1, request.get('seconds', 75)))
    size, language, folder = min(WINDOW, max(4000, request.get('window_ms', WINDOW))), language_code(request.get('language', 'auto')), request.get('cache')
    engine, heard, left, slowest, votes, blocked, made = None, [], 0, 0.0, {}, False, 0
    # A folder of its own: the scans of a project keep a few hundred files and would push out half a film.
    folder = folder and str(Path(folder)/'captions')
    whole = sum(r['to_ms']-r['from_ms'] for s in request['sources'] for r in s['ranges']+s.get('screen', []))
    keep = max(KEEP, 4*whole//4000)

    def name(content, a, b, kind='w'):
        return 's-'+hashlib.sha256(json.dumps([VERSION, model_name(), content, a, b, request.get('language', 'auto'), kind]).encode()).hexdigest()[:40]

    def known(content, a, b):
        return folder and (Path(folder)/(name(content, a, b)+'.json')).is_file()
    for source in request['sources']:
        path = Path(source['path'])
        if not is_original(path, source['content'], source.get('verified')):
            raise ValueError('file_changed')
        duration, todo = length_of(path), []
        for r in source['ranges']:
            for a, b in windows(r['from_ms'], r['to_ms']):
                if known(source['content'], a, b):
                    todo.append((r['clip_id'], a, b))
                else:
                    todo += [(r['clip_id'], x, min(b, x+size)) for x in range(a, b, size)]
        for clip_id, a, b in todo:
            if not known(source['content'], a, b):
                if blocked or made and clock()-began+slowest > budget:
                    blocked = True
                    left += b-a
                    continue

                def work(a=a, b=b):
                    nonlocal engine
                    engine = engine or model()
                    if a >= duration:
                        return {'words': [], 'speech': [], 'languages': []}
                    return listen(engine, path, a, min(b, duration), duration, language, max(votes, key=votes.get) if votes else None)
                tick = clock()
                made += 1
            found, cached = stored(folder, name(source['content'], a, b), (lambda: {}) if known(source['content'], a, b) else work, keep)
            if not cached:
                slowest = max(slowest, clock()-tick)
            for row in found['languages']:
                votes[row['language']] = votes.get(row['language'], 0)+sum(w['end_ms']-w['start_ms'] for w in found['words'])
            heard.append({'clip_id': clip_id, 'from_ms': a, 'to_ms': b, **found, '_at': (str(path), source['content'])})
        for r in source.get('screen', []):
            for a in range(r['from_ms'], r['to_ms'], WINDOW):
                b = min(r['to_ms'], a+WINDOW)
                heard.append({'clip_id': r['clip_id'], 'from_ms': a, 'to_ms': b, 'words': [], '_at': (str(path), source['content']),
                              '_times': [t for t in r['times_ms'] if a <= t < b]})
    seen = 'read'
    if request.get('screen_text', True):
        # Pictures last: words are worth more than places when time runs out.
        jobs = []
        for h in heard:
            path, content = h['_at']
            times = h.pop('_times', None)
            kind = 'text' if times is None else 'text '+json.dumps(times)
            if times is None and not h['words']:
                continue
            times = text_times(h['words'], h['from_ms'], h['to_ms']) if times is None else times
            key = name(content, h['from_ms'], h['to_ms'], kind)

            def store(boxes, h=h, key=key):
                h['screen_text'] = stored(folder, key, lambda: [x for x in boxes if h['from_ms'] <= x['at_ms'] < h['to_ms']], keep)[0]
            if not times or folder and (Path(folder)/(key+'.json')).is_file():
                store([])
            else:
                jobs.append((path, times, store))
        if jobs:
            seen = 'later' if left else read_pictures(jobs, screen, lambda: clock()-began, budget, not made)
    for h in heard:
        del h['_at']
        h.pop('_times', None)
    return {'heard': heard, 'remaining_ms': left, 'listened_ms': sum(h['to_ms']-h['from_ms'] for h in heard if 'speech' in h), 'windows_new': made,
            'slowest_window_s': round(slowest, 1), 'elapsed_s': round(clock()-began, 1), 'model': model_name(), 'screen_text': seen if request.get('screen_text', True) else 'not_requested'}


if __name__ == '__main__':
    try:
        result = listen_all(json.load(sys.stdin))
    except ValueError as error:
        result = {'error': str(error) if str(error) in ('file_changed', 'decode_error') else 'invalid_request'}
    json.dump(result, sys.stdout, ensure_ascii=False, allow_nan=False)
    sys.exit(2 if 'error' in result else 0)
