"""Time-bound evidence from one image, video or sound file. Read-only, local, no model.

Input (stdin JSON): {"path": absolute file, "key": content identity for the cache,
  "start_ms", "duration_ms", "step_ms", "times_ms" | "frames", "speech", "language", "cache",
  "peer": {"events", "end_ms"} to choose the same frame times for two files,
  "focus": true | "leads" | {"leads"} | {"windows"} to decode a few short windows of a survey closely}
Output: moments on the file's own clock. Each moment holds what was decoded there: picture
change, sound level, and speech only when speech was really recognised. Everything here is a
signal. Meaning, emotion and humour are for the viewer of the frames, never for this file.

Only ffmpeg and the standard library are needed, so the same code runs on the Studio server
and on the creator's device. Speech needs faster-whisper with a cached model.
"""
from __future__ import annotations

from array import array
import base64
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import math
import os
from operator import sub
from pathlib import Path
import subprocess
import sys
import tempfile
import time

from .safe_input import SAFE_INPUT

VERSION = 5
WINDOW = 300_000  # ms per call with every picture decoded
SURVEY = 3_600_000  # ms per call when only keyframes are decoded; longer files are paged with next_start_ms
GRID = 100  # ms between compared pictures; anything shorter can still slip through
SURVEY_GRID = 1000
REACH = 30_000  # ms on either side of a frame that it can still speak for
SHORT = 1500  # ms; a shot this short is easily missed
MAX_EVENTS = 200
WORKERS = 3  # frames decoded side by side, two threads each, so 4K stays within memory
W, H = 32, 18
PIXELS = W * H * 3
RATE = 8000
BLOCK = 400  # samples: 50 ms
SILENT = -50.0
MAX_FRAMES = 12
# A second, close look inside a survey. Every limit holds per call; what does not fit is reported as not done.
FOCUS_WINDOWS = 24
FOCUS_GAPS = 4  # of these, for the widest stretches without any lead
FOCUS_LENGTH = 6000  # ms per window
FOCUS_WORKERS = 2  # windows decoded side by side, two threads each
FOCUS_SECONDS = 20.0  # for all windows together
FOCUS_LATEST = 70.0  # seconds into the call; the frames still have to be read after this
LOCAL = 10  # mean difference of the two most changed 1/576 cells of the picture
SPEECH_WINDOW = 24_000
SPEECH_LIMIT = 60_000
IMAGES = {'.png', '.jpg', '.jpeg', '.webp', '.gif'}
CACHE_FILES = 200
# The container leaves the other pictures unread and the decoder skips any it still gets. Times of keyframes can
# differ by a picture or two from a full read, far below the second between the pictures a survey keeps.
KEYFRAMES = ('-discard:v', 'nokey', '-skip_frame', 'nokey')


def run(args, timeout=100):
    return subprocess.run(args, check=True, capture_output=True, timeout=timeout).stdout


def source(path):
    return [*SAFE_INPUT, '-i', str(path)]


def probe(path):
    info = json.loads(run(['ffprobe', '-v', 'error', *source(path), '-show_entries',
                           'format=duration:stream=codec_type,avg_frame_rate:stream_disposition=attached_pic', '-of', 'json']))
    real = [s for s in info.get('streams', []) if not s.get('disposition', {}).get('attached_pic')]
    streams = {s['codec_type'] for s in real}
    if path.suffix.lower() in IMAGES:
        return 'image', 0, streams, 40.0
    duration = round(float(info.get('format', {}).get('duration') or 0) * 1000)
    if duration <= 0 or not streams & {'audio', 'video'}:
        raise ValueError('No playable media')
    try:
        top, bottom = next(s for s in real if s['codec_type'] == 'video')['avg_frame_rate'].split('/')
        gap = min(1000.0, max(4.0, 1000 * int(bottom) / int(top)))
    except (StopIteration, KeyError, ValueError, ZeroDivisionError):
        gap = 40.0
    return ('video' if 'video' in streams else 'audio'), duration, streams, gap


def packets(path, start, end):
    """(ms, bytes, keyframe) of each compressed picture. Read, not decoded, so it costs next to nothing."""
    # Packet times count from the container's start time, ffmpeg's -ss from the first picture or sound.
    head = json.loads(run(['ffprobe', '-v', 'error', *source(path), '-show_entries', 'format=start_time', '-of', 'json']))
    try:
        zero = float(head['format']['start_time'])
    except (KeyError, ValueError):
        zero = 0.0
    raw = run(['ffprobe', '-v', 'error', '-select_streams', 'V:0', '-read_intervals', f'{start / 1000 + zero}%{end / 1000 + zero}',
               *source(path), '-show_entries', 'packet=pts_time,size,flags', '-of', 'csv=p=0'], 40)
    out = []
    for line in raw.decode().split():
        at, size, flags = line.split(',')[:3]
        try:
            row = (round((float(at) - zero) * 1000), int(size), flags.startswith('K'))
        except ValueError:
            continue
        if start <= row[0] < end:
            out.append(row)
    return sorted(out)


def jumps(rows):
    """Pictures that needed clearly more bytes than those around them: something changed between keyframes.

    Only a hint where to decode. A codec also spends bytes on noise, and right after a keyframe: those pictures
    are held against the ones equally far from the other keyframes. Two keyframes in quick succession mean a shot
    so short that the survey, which keeps one picture a second, passes over it.
    """
    best, key, after, out = {}, -10_000, {}, []
    for at, size, intra in rows:
        if intra:
            if 0 < at - key < SHORT:
                out.append({'at': key, 'ratio': 8.0})
            key = at
        elif at - key <= 400:
            after.setdefault((at - key) // 20, []).append((at, size))
        elif size > best.get(at // 250, (0, 0))[0]:
            best[at // 250] = (size, at)
    bins = sorted(best)
    sizes = [best[b][0] for b in bins]
    for i, size in enumerate(sizes):
        around = sorted(sizes[max(0, i - 8):i] + sizes[i + 1:i + 9])
        if around:
            ratio = size / (around[len(around) // 2] + 8)
            if ratio >= 1.4:
                out.append({'at': best[bins[i]][1], 'ratio': round(ratio, 2)})
    for group in after.values():
        usual = sorted(size for _, size in group)[len(group) // 2]
        if len(group) >= 5:
            out += [{'at': at, 'ratio': round(size / (usual + 8), 2)} for at, size in group if size / (usual + 8) >= 2]
    # Where every few seconds stand out (grain, water, crowds), none of them says much.
    sure = round(min(1, len(bins) / 40 / max(1, len(out))), 3)
    best_ = sorted(out, key=lambda j: (-j['ratio'], j['at']))[:MAX_EVENTS]
    return [{**j, 'sure': sure} for j in sorted(best_, key=lambda j: j['at'])]


def cut_args(path, start, end, opts, before=()):
    return ['ffmpeg', '-v', 'error', '-nostdin', *before, '-ss', str(start / 1000), *source(path),
            '-t', str((end - start) / 1000), *opts, 'pipe:1']


def pictures(path, start, end, step, grid=GRID, keyframes=False, timeout=100, before=()):
    """Pictures compared every `grid` ms, reported every `step` ms. Returns rows, changes, motions and locals:
    changes of a small area that hardly move the whole picture. `gone_ms` is when the earlier picture came back.

    ffmpeg's fps filter labels a slot with its start but fills it with the slot's last picture, so a
    change found at `at` happened within [at, at + grid).
    """
    per = max(1, math.ceil(step / grid))
    fine = step / per
    raw = run(cut_args(path, start, end, ['-an', '-vf', f'fps={1000 / fine:.6f}:round=down,scale={W}:{H}',
                                          '-pix_fmt', 'rgb24', '-f', 'rawvideo'], [*before, '-an', *(KEYFRAMES if keyframes else ())]), timeout)
    count = len(raw) // PIXELS

    def picture(i):
        return raw[i * PIXELS:(i + 1) * PIXELS]

    def distance(now, before):
        """Over the whole picture, and over its two most changed cells."""
        each = list(map(abs, map(sub, now, before)))
        return round(sum(each) / PIXELS, 2), round(sum(sorted(each)[-6:]) / 6, 1) if max(each) >= LOCAL else 0.0

    steps, spots, rows, wide, patches, earlier, held = [0.0] * count, [0.0] * count, [], [], [], None, None
    for i in range(count):
        now = picture(i)
        if i and now != earlier:
            steps[i], spots[i] = distance(now, earlier)
        earlier = now
        if (i + 1) % per and i + 1 < count:
            continue
        slot = i // per
        red, green, blue = (sum(now[c::3]) / (W * H) for c in range(3))
        row = {'at': start + slot * step, 'luma': round(.299 * red + .587 * green + .114 * blue, 1),
               'rgb': [round(red), round(green), round(blue)]}
        if held is not None:
            whole_, patch = distance(now, held)
            wide.append(whole_)
            patches.append(patch)
            row['change'] = max(wide[-1], *steps[slot * per:i + 1])
        else:
            wide.append(0.0)
            patches.append(0.0)
        held = now
        rows.append(row)
    changes = [{'at': start + round(i * fine), 'change': steps[i]} for i in peaks(steps, 12, 2.5, 4)]
    # A dissolve is small from picture to picture and only shows over the coarser step.
    known = {(c['at'] - start) // step for c in changes}

    def slowly(found, fine_=steps, coarse=wide):
        out = []
        for slot in found:
            if known.isdisjoint((slot - 1, slot, slot + 1)):
                inside = range(slot * per, min(count, (slot + 1) * per))
                out.append({'at': start + round(max(inside, key=lambda i: fine_[i]) * fine), 'change': coarse[slot]})
        known.update((c['at'] - start) // step for c in out)
        return out
    changes = sorted(changes + slowly(peaks(wide, 12, 2.5, 4)), key=lambda c: c['at'])
    motions = slowly(peaks(wide, 2, 4, 1))
    quick = [{'at': start + round(i * fine), 'change': spots[i]} for i in peaks(spots, LOCAL, 3, 6)]
    local = [c for c in quick if known.isdisjoint(((c['at'] - start) // step + d for d in (-1, 0, 1)))]
    known |= {(c['at'] - start) // step for c in local}
    local += slowly(peaks(patches, LOCAL, 3, 6), spots, patches)
    # Someone who steps in and out again leaves two changes. The second one shows nothing new.
    every = sorted(changes + motions + local, key=lambda c: c['at'])
    for one, two in zip(every, every[1:]):
        i, j = (round((c['at'] - start) / fine) for c in (one, two))
        if i and j > i + 1 and j + 1 < count:
            old, new, after = picture(i - 1), picture(i + 1), picture(j + 1)
            if all(now <= .4 * then for now, then in zip(distance(after, old), distance(new, old))):
                one['gone_ms'], two['back'] = two['at'], True
    return {'rows': rows, 'changes': changes, 'motions': motions, 'locals': sorted(local, key=lambda c: c['at'])}


def squares(block):
    return sum(v * v for v in block)


# Whole numbers either way, so both give the same level. Only the standard library: on a creator's
# device NumPy may be missing, and here its import costs more than the sum it would save.
SQUARES = (lambda block: math.sumprod(block, block)) if hasattr(math, 'sumprod') else squares


def levels(path, start, end):
    """dBFS per 50 ms."""
    pcm = array('h')
    raw = run(cut_args(path, start, end, ['-vn', '-ac', '1', '-ar', str(RATE), '-f', 's16le'], ['-vn']))
    pcm.frombytes(raw[:len(raw) // 2 * 2])
    if sys.byteorder == 'big':
        pcm.byteswap()
    out = []
    for i in range(0, len(pcm), BLOCK):
        block = pcm[i:i + BLOCK]
        power = SQUARES(block) / len(block) / 32768 ** 2
        out.append(round(10 * math.log10(max(1e-10, power)), 1))
    return out


def peaks(steps, least, times, over):
    """Steps that stand out from their neighbours. A cut, a flash and a fast move all look like this."""
    found = []
    for i, step in enumerate(steps):
        if step < least:
            continue
        around = sorted(steps[max(0, i - 4):i] + steps[i + 1:i + 5])
        usual = around[len(around) // 2] if around else 0
        if step >= times * usual + over:
            found.append(i)
    return found


def sound_events(db, start):
    """Silences of half a second or more, and clear rises out of what came just before."""
    silences, rises, opened = [], [], None
    for i, value in enumerate([*db, 0.0]):
        if value <= SILENT and i < len(db):
            opened = i if opened is None else opened
        elif opened is not None:
            if i - opened >= 10:
                silences.append({'start_ms': start + opened * 50, 'end_ms': start + i * 50})
            opened = None
    last = -10
    for i in range(4, len(db)):
        floor = max(SILENT - 10, sum(db[i - 4:i]) / 4)
        if db[i] > SILENT and db[i] - floor >= 10 and i - last >= 6:
            rises.append({'at': start + i * 50, 'rise_db': round(db[i] - floor, 1)})
            last = i
    return silences, rises


def fuse(start, end, step, rows, db, phrases, unit=50):
    """Everything known about the same stretch of time, side by side. A missing key means not measured."""
    out = []
    for at in range(start, end, step):
        stop = min(end, at + step)
        moment = {'start_ms': at, 'end_ms': stop}
        seen = [r for r in rows if at <= r['at'] < stop]
        if seen:
            moment['picture'] = {'luma': seen[0]['luma'], 'rgb': seen[0]['rgb'],
                                 **({'change': max(r['change'] for r in seen if 'change' in r)}
                                    if any('change' in r for r in seen) else {})}
        heard = db[(at - start) // unit:max((at - start) // unit + 1, (stop - start) // unit)] if db else []
        if heard:
            moment['sound'] = {'peak_db': max(heard), 'silent': max(heard) <= SILENT}
        # A phrase stands once, where it begins; speech.phrases has its whole range.
        said = [p for p in phrases if at <= max(p['start_ms'], start) < stop]
        if said:
            moment['speech'] = [p['text'] for p in said]
        out.append(moment)
    return out


def notice(start, end, grid, gap, signal):
    """Moments worth a frame. `show` is the first time the new state is certain to be on screen,
    `until` when it may be gone again, `before` the state it came out of."""
    out = []

    def add(reason, at, show, until, before, weight, signal_=None, **extra):
        gone = (signal_ or {}).get('gone_ms')
        if gone is not None:
            until = min(until, gone)
            weight += .4 if gone - at <= 4000 and not extra.get('short') else 0
        if (signal_ or {}).get('back'):
            weight *= .3
        show = max(start, min(math.floor(end - gap), math.floor(show)))  # the last picture starts one picture before the end
        out.append({'reason': reason, 'at': at, 'show': show, 'until': max(show + 1, min(end, math.ceil(until))),
                    'before': max(start, math.floor(before)), 'weight': round(weight, 3), **extra})

    cuts = signal['changes']
    for i, c in enumerate(cuts):
        after = cuts[i + 1]['at'] if i + 1 < len(cuts) else end
        short = i + 1 < len(cuts) and after - c['at'] <= SHORT
        add('picture_change', c['at'], c['at'] + grid - gap, min(after, c['at'] + grid + SHORT), c['at'] - gap,
            min(1, .5 + c['change'] / 160) + (.6 if short else 0), c, **({'short': True} if short else {}))
    for c in signal['motions']:
        add('motion', c['at'], c['at'] + grid - gap, c['at'] + grid + SHORT, c['at'] - gap, .2 + min(.3, c['change'] / 40), c)
    for c in signal['locals']:
        add('local_change', c['at'], c['at'] + grid - gap, c['at'] + grid + SHORT, c['at'] - gap, .15 + min(.3, c['change'] / 150), c)
    for r in signal['rises']:
        add('sound_rise', r['at'], r['at'] + 300, r['at'] + SHORT, r['at'] - 200, min(1, r['rise_db'] / 40))
    for q in signal['silences']:
        if q['start_ms'] > start:
            add('silence', q['start_ms'], q['start_ms'] + 300, min(q['end_ms'], q['start_ms'] + SHORT), q['start_ms'] - 200,
                min(.7, (q['end_ms'] - q['start_ms']) / 10_000))
    return out


def events(start, end, out):
    # A burst in one place must not use up the whole budget: each further event nearby counts for less.
    size, near = max(1, (end - start) / 6), {}
    for e in sorted(out, key=lambda e: (-e['weight'], e['at'], e['reason'])):
        cell = int((e['at'] - start) / size)
        near[cell] = near.get(cell, 0) + 1
        e['weight'] = round(e['weight'] / near[cell], 3)
    return sorted(out, key=lambda e: (-e['weight'], e['at'], e['reason']))[:MAX_EVENTS]


def shown(event, times):
    return any(event['show'] <= t < event['until'] for t in times)


def leads(start, end, signal):
    """Where a survey may have missed something, as short windows. Hints, never findings."""
    out = []

    def add(why, at, first, weight):
        first = max(start, min(end - FOCUS_LENGTH, at + first))
        out.append({'why': why, 'at': at, 'start_ms': first, 'end_ms': min(end, first + FOCUS_LENGTH), 'weight': round(weight, 3)})

    for j in signal['jumps']:
        add('size_jump', j['at'], -1500, min(1, .3 + math.log2(j['ratio']) / 5) * (.4 + .6 * j['sure']))
    # Keyframes only say that it happened some time before this one, so look back. A size jump knows better when.
    for why, key, weight in (('picture_change', 'changes', .4), ('motion', 'motions', .3), ('local_change', 'locals', .3)):
        for c in signal[key]:
            if not any(c['at'] - 12_000 <= j['at'] <= c['at'] + 1000 for j in signal['jumps']):
                add(why, c['at'], 500 - FOCUS_LENGTH, weight + min(.3, c['change'] / 200))
    for r in signal['rises']:
        add('sound_rise', r['at'], -1000, min(.8, r['rise_db'] / 40))
    for q in signal['silences']:
        if q['start_ms'] > start and not any(abs(q['start_ms'] - r['at']) < 3000 for r in signal['rises']):
            add('silence', q['start_ms'], -1000, min(.6, (q['end_ms'] - q['start_ms']) / 10_000))
    # As many as could ever be chosen from any part of the film, so that this list stays small.
    out.sort(key=lambda c: (-c['weight'], c['at'], c['why']))
    size, near, kept = max(1, (end - start) / 6), {}, []
    for c in out:
        cell = int((c['at'] - start) / size)
        near[cell] = near.get(cell, 0) + 1
        if near[cell] <= 40:
            kept.append(c)
    return kept


def aim(start, end, found):
    """At most FOCUS_WINDOWS short windows, spread over the film and over kinds of hint. Returns (windows, hints left).

    Depends only on the set of hints, so two compared files get the same windows whichever comes first.
    """
    todo = sorted(found, key=lambda c: (-c['weight'], c['at'], c['why'], c['start_ms']))
    size, windows, cells, kinds = max(1, (end - start) / 6), [], {}, {}

    def take(a, b):
        for w in windows:  # never decode the same stretch twice
            if a < w['end_ms'] and w['start_ms'] < b:
                a, b = (w['end_ms'], b) if a >= w['start_ms'] else (a, w['start_ms'])
        if b - a < 1000:
            return False
        windows.append({'start_ms': a, 'end_ms': b, 'why': []})
        return True

    while todo and len(windows) < FOCUS_WINDOWS - FOCUS_GAPS:
        c = max(todo, key=lambda c: c['weight'] / (1 + cells.get(int((c['at'] - start) / size), 0)) / (1 + .1 * kinds.get(c['why'], 0)))
        if take(c['start_ms'], c['end_ms']):
            cell = int((c['at'] - start) / size)
            cells[cell], kinds[c['why']] = cells.get(cell, 0) + 1, kinds.get(c['why'], 0) + 1
        todo = [d for d in todo if d is not c and not any(w['start_ms'] <= d['at'] < w['end_ms'] for w in windows)]
    for w in windows:
        w['why'] = sorted({c['why'] for c in found if w['start_ms'] <= c['at'] < w['end_ms']})
    for _ in range(FOCUS_GAPS):
        edges = [start, *(t for w in sorted(windows, key=lambda w: w['start_ms']) for t in (w['start_ms'], w['end_ms'])), end]
        a, b = max(zip(edges[::2], edges[1::2]), key=lambda p: (p[1] - p[0], -p[0]))
        if b - a < 2 * REACH:
            break
        middle = (a + b - FOCUS_LENGTH) // 2
        windows.append({'start_ms': middle, 'end_ms': middle + FOCUS_LENGTH, 'why': ['long_gap']})
    return sorted(windows, key=lambda w: w['start_ms']), todo


def closer(windows, end, look, deadline):
    """Decode every picture of each window. One that fails or no longer fits the time costs nothing but itself."""
    def one(w):
        stop, left = min(end, w['end_ms']), deadline - time.monotonic()
        if stop - w['start_ms'] < 200:
            return {'rows': [], 'changes': [], 'motions': [], 'locals': []}  # the shorter of two compared files has ended
        if left < .5:
            return 'time'
        try:
            return look(w['start_ms'], stop, left)
        except subprocess.TimeoutExpired:
            return 'time'
        except (subprocess.SubprocessError, ValueError, OSError):
            return 'failed'
    with ThreadPoolExecutor(FOCUS_WORKERS) as pool:
        results = list(pool.map(one, windows))
    return [(w, r) for w, r in zip(windows, results) if not isinstance(r, str)], \
        [{**w, 'stopped': r} for w, r in zip(windows, results) if isinstance(r, str)]


def choose(start, end, count, found, peer=(), free=False):
    """Frame times within a fixed budget: up to a third for events, the rest spread evenly.

    Spread frames may lean towards an event near the middle of their stretch, never further, so quiet
    parts stay covered. With `free`, after a close look, a spread frame may sit anywhere in its own stretch and
    takes a change nobody shows yet before the moment before one: still a frame per stretch. Two files compared with each other get the same times: their events take turns.
    """
    if count <= 0:
        return []
    order = [e for _, e in sorted([*enumerate(found), *enumerate(peer)], key=lambda p: (p[0], -p[1]['weight'], p[1]['at'], p[1]['show']))]
    order = [e for e in order if start <= e['show'] < end]
    times = []

    def lacks_before(e):
        return e['before'] >= start and not any(e['at'] - 4000 <= t < e['at'] for t in times)

    for part in ('show', 'before'):
        for e in order:
            if len(times) >= count // 3:
                break
            if not shown(e, times) if part == 'show' else lacks_before(e):
                times.append(e[part])
    kept = list(dict.fromkeys(times))
    even = count - len(times)
    size = (end - start) / even
    for i in range(even):
        middle = start + (i + .5) * size
        lean = [t for e in order for t in ([e['show']] if not shown(e, times) else [e['before']] if lacks_before(e) and not free else [])
                if abs(t - middle) <= size / (2 if free else 4)]
        times.append(lean[0] if lean else round(middle))
    # Two spread frames of the same instant say nothing more. Look into the widest gap instead.
    apart = min(400, (end - start) / count / 4)
    for t in times[len(kept):]:
        if all(abs(t - k) >= apart for k in kept):
            kept.append(t)
    while len(kept) < count:
        edges = sorted([2 * start - min(kept), *kept, 2 * end - max(kept)])
        a, b = max(zip(edges, edges[1:]), key=lambda p: p[1] - p[0])
        t = min(end - max(1, round(apart)), max(start, round((a + b) / 2)))  # the last picture starts before the end
        if t in kept:
            break
        kept.append(t)
    return sorted(kept)


def revisit(start, end, step, found, times, survey, hints=()):
    """Where a finer second look is most likely to pay off: first what no frame showed. Navigation only, in time order."""
    chosen, reach = [], 15_000 if survey else 3000
    for e in sorted(found, key=lambda e: (shown(e, times), -e['weight'], e['at'])):
        if all(abs(e['at'] - c['at']) >= 4000 for c in chosen):
            chosen.append({'reason': e['reason'], 'at': e['at'], 'start_ms': max(start, e['at'] - reach),
                           'end_ms': min(end, e['at'] + reach), 'step_ms': max(100, min(10_000, step // 4)), 'shown': shown(e, times)})
        if len(chosen) == 8:
            break
    for c in hints:
        if len(chosen) < 8 and all(abs(c['at'] - o['at']) >= 4000 for o in chosen):
            chosen.append({'reason': c['why'], 'at': c['at'], 'start_ms': c['start_ms'], 'end_ms': c['end_ms'], 'step_ms': 100, 'shown': False})
    edges = [start - REACH, *times, end + REACH] if times else []
    wide = sorted(((b - a, a + REACH, b - REACH) for a, b in zip(edges, edges[1:]) if b - a > 2 * REACH), reverse=True)[:3]
    chosen += [{'reason': 'unseen', 'at': (a + b) // 2, 'start_ms': a, 'end_ms': min(b, a + WINDOW), 'step_ms': 1000, 'shown': False}
               for _, a, b in wide if b - a >= 200]
    return sorted(chosen, key=lambda c: c['at'])


def listen(path, start, end, language):
    """Recognised phrases, or the reason there are none. Silence and failure stay different answers."""
    try:
        from faster_whisper import WhisperModel
        from .speech_alignment import language_code
        from .speech_review import analyse, decode, model_name
        model = WhisperModel(model_name(), device='cpu', compute_type='int8', cpu_threads=4, local_files_only=True)
    except Exception:  # noqa: BLE001 - any missing model or package means the same thing here
        return {'status': 'unavailable', 'phrases': []}
    phrases, uncertain = [], []
    for at in range(start, end, SPEECH_WINDOW):
        words = list(decode(model, path, at, min(end, at + SPEECH_WINDOW), language_code(language), []))
        phrases += [{'start_ms': p['startMs'], 'end_ms': p['endMs'], 'text': p['text'].strip()}
                    for p in analyse({'cues': []}, words)['phrases'] if p['text'].strip()]
        uncertain += [{'start_ms': a, 'end_ms': b, 'text': text.strip(), 'confidence': p} for a, b, text, p in words if p < .6 and text.strip()]
    return {'status': 'recognised' if phrases else 'none_recognised', 'phrases': phrases, 'uncertain': uncertain}


def frame(path, at):
    # A seek past the last picture yields nothing or an error, depending on the ffmpeg version.
    # Say so instead of repeating an older one: the caller lists it as missing.
    try:
        raw = run(['ffmpeg', '-v', 'error', '-nostdin', '-threads', '2', *([] if at is None else ['-ss', str(at / 1000)]), *source(path),
                   '-an', '-frames:v', '1', '-vf', 'scale=512:512:force_original_aspect_ratio=decrease',
                   '-f', 'image2pipe', '-c:v', 'mjpeg', '-q:v', '5', 'pipe:1'])
    except subprocess.CalledProcessError:
        if at is None:
            raise
        return None
    return base64.b64encode(raw).decode() if raw else None


def stored(folder, name, make, keep=CACHE_FILES):
    """Signals of an unchanged file and window are measured once. A damaged entry is measured again.

    keep: files this folder may hold. Work that is only finished with all of its parts needs its own folder and
    room for every one of them, or the last parts push out the first.
    """
    if not folder:
        return make(), False
    root = Path(folder)
    root.mkdir(parents=True, exist_ok=True, mode=0o700)
    if root.is_symlink():
        raise ValueError('Invalid cache folder')
    target = root / (name + '.json')
    try:
        if not target.is_symlink():
            found = json.loads(target.read_text(encoding='utf8'))
            if found.get('version') == VERSION and found.get('name') == name:
                os.utime(target)
                return found['value'], True
    except (OSError, ValueError, KeyError, AttributeError):
        pass
    value = make()
    handle, temp = tempfile.mkstemp(dir=root, suffix='.tmp')
    with os.fdopen(handle, 'w', encoding='utf8') as out:
        json.dump({'version': VERSION, 'name': name, 'value': value}, out, ensure_ascii=False)
    os.replace(temp, target)
    try:
        old = sorted(root.glob('s-*.json'), key=lambda p: p.stat().st_mtime, reverse=True)[keep:]
    except FileNotFoundError:  # another window tidied up at the same time
        old = []
    for extra in old:
        extra.unlink(missing_ok=True)
    return value, False


def whole(value, low, high, name):
    if type(value) is not int or not low <= value <= high:
        raise ValueError('Invalid ' + name)
    return value


def whole_windows(rows, start, end):
    if not isinstance(rows, list) or len(rows) > FOCUS_WINDOWS:
        raise ValueError('Invalid focus')
    for w in rows:
        a = whole(w.get('start_ms'), start, end, 'focus')
        whole(w.get('end_ms'), a + 1, min(end, a + FOCUS_LENGTH), 'focus')
    return [{'start_ms': w['start_ms'], 'end_ms': w['end_ms'], 'why': [str(y)[:20] for y in w.get('why', [])][:8]} for w in rows]


def inspect(request):
    began = time.monotonic()
    path = Path(request['path'])
    if not path.is_absolute() or path.is_symlink() or not path.is_file():
        raise ValueError('Invalid file')
    key = request.get('key')
    if not isinstance(key, str) or not key:
        raise ValueError('Invalid key')
    kind, duration, streams, gap = probe(path)
    if kind == 'image':
        data = frame(path, None)
        if not data:
            raise ValueError('Picture not decoded')
        return {'kind': kind, 'duration_ms': 0, 'sound': 'no_audio', 'speech': {'status': 'no_audio'},
                'coverage': {'frames_ms': [0], 'sound_ms': []}, 'frames': [{'at': 0, 'data': data}], 'cached': False}
    start = whole(request.get('start_ms', 0), 0, duration - 1, 'start')
    end = min(duration, start + whole(request.get('duration_ms', WINDOW), 200, SURVEY, 'duration'))
    peer = request.get('peer')
    last = end
    if peer is not None:
        last = whole(peer.get('end_ms'), start + 1, start + SURVEY, 'peer')
        for e in peer['events'][:MAX_EVENTS]:
            if any(type(e[k]) is not int for k in ('at', 'show', 'until', 'before')) or type(e['weight']) not in (int, float):
                raise ValueError('Invalid peer')
    # Every picture of a long stretch takes minutes to decode. Keyframes find where to look closer.
    survey = max(end, last) - start > WINDOW
    step = request.get('step_ms')
    # How often pictures are measured, and how many rows are worth reading, are two questions.
    fine = max(250, math.ceil((end - start) / 60 / 50) * 50) if step is None else whole(step, 100, 10_000, 'step')
    step = max(fine, math.ceil((end - start) / 24 / 50) * 50) if step is None else fine
    if (end - start) / step > 600:
        raise ValueError('Too many steps')
    if request.get('speech') and end - start > SPEECH_LIMIT:
        raise ValueError('Speech needs a window of 60 seconds or less')
    # Pictures are sampled at least every half second, however coarse the reported moments are.
    every = SURVEY_GRID if survey else min(fine, 500)
    grid = SURVEY_GRID if survey else every / math.ceil(every / GRID)
    unit = 500 if survey else 50
    wanted = bool(request.get('speech'))
    language = request.get('language', 'auto')

    def hinted():
        try:
            return jumps(packets(path, start, end))
        except (subprocess.SubprocessError, ValueError, OSError):
            return []  # only a hint: the survey stands without it

    def measure():
        with ThreadPoolExecutor(3) as pool:
            seen = pool.submit(pictures, path, start, end, every, grid, survey) if 'video' in streams else None
            heard = pool.submit(levels, path, start, end) if 'audio' in streams else None
            hints = pool.submit(hinted) if survey and 'video' in streams else None
            seen = seen.result() if seen else {'rows': [], 'changes': [], 'motions': [], 'locals': []}
            db = heard.result() if heard else []
        if 'video' in streams and not seen['rows']:
            raise ValueError('Picture not decoded')
        silences, rises = sound_events(db, start)
        if survey:
            db = [max(db[i:i + 10]) for i in range(0, len(db), 10)]
        return {**seen, 'jumps': hints.result() if hints else [], 'db': db, 'silences': silences, 'rises': rises}

    def name(*parts):
        return 's-' + hashlib.sha256(json.dumps([VERSION, key, *parts]).encode()).hexdigest()[:40]

    folder = request.get('cache')
    signal, cached = stored(folder, name('signal', start, end, every, survey), measure)
    if 'audio' not in streams:
        speech = {'status': 'no_audio', 'phrases': []}
    elif not wanted:
        speech = {'status': 'not_requested', 'phrases': []}
    elif not signal['db'] or max(signal['db']) <= SILENT:
        speech = {'status': 'silent', 'phrases': []}
    else:
        name_ = name('speech', start, end, language)
        speech = None
        if folder and (Path(folder) / (name_ + '.json')).is_file():
            speech, _ = stored(folder, name_, lambda: listen(path, start, end, language))
        if speech is None:
            speech = listen(path, start, end, language)
            # A missing model is a state of this computer, not a fact about the file.
            if speech['status'] != 'unavailable':
                stored(folder, name_, lambda: speech)
    focus, wanted_ = None, request.get('focus') if survey and 'video' in streams else None
    noticed = notice(start, end, grid, gap, signal) if 'video' in streams else []
    hints = leads(start, end, signal) if wanted_ else []
    if wanted_ and wanted_ != 'leads':
        if isinstance(wanted_, dict) and 'windows' in wanted_:
            windows, left = whole_windows(wanted_['windows'], start, max(end, last)), []
        else:
            other = wanted_.get('leads', []) if isinstance(wanted_, dict) else []
            if not isinstance(other, list) or len(other) > 300:
                raise ValueError('Invalid focus')
            for c in other:
                whole_windows([{**c, 'why': []}], start, max(end, last))
                if type(c['at']) is not int or type(c['weight']) not in (int, float) or not isinstance(c['why'], str):
                    raise ValueError('Invalid focus')
            windows, left = aim(start, max(end, last), [*hints, *other])

        def look(a, b, seconds):
            def decode():
                got = pictures(path, a, b, 500, timeout=seconds, before=['-threads', '2'])
                if not got['rows']:
                    raise ValueError('Picture not decoded')
                return got
            return stored(folder, name('focus', a, b), decode)[0]
        done, skipped = closer(windows, end, look, min(time.monotonic() + FOCUS_SECONDS, began + FOCUS_LATEST))
        close = [(w, notice(w['start_ms'], min(end, w['end_ms']), GRID, gap, {**got, 'rises': [], 'silences': []})) for w, got in done if got['rows']]
        # A keyframe change is dated late. Drop it once a close look has found what led to it.
        noticed = [e for e in noticed if e['reason'] in ('sound_rise', 'silence') or
                   not any(w['start_ms'] <= e['at'] < w['end_ms'] and any(c['at'] <= e['at'] + grid for c in new) for w, new in close)]
        noticed += [{**e, 'close': True} for _, new in close for e in new]
        # A sound that goes with a change we can now see needs no frame of its own.
        noticed = [{**e, 'weight': round(e['weight'] * .2, 3)} if e['reason'] in ('sound_rise', 'silence') and
                   any(abs(c['at'] - e['at']) <= 1500 for _, new in close for c in new) else e for e in noticed]
        focus = {'windows': [w for w, _ in done], 'skipped': skipped, 'leads_left': len(left)}
    found = events(start, end, noticed)
    times = request.get('times_ms')
    if 'video' not in streams:
        times = []
    elif times is None:
        times = choose(start, max(end, last), whole(request.get('frames', 6), 0, MAX_FRAMES, 'frames'), found, peer['events'][:MAX_EVENTS] if peer else (),
                       bool(focus and focus['windows']))
    elif not isinstance(times, list) or len(times) > MAX_FRAMES or \
            not all(type(t) is int and start <= t < end for t in times):
        raise ValueError('Invalid times')
    planned, times = times, sorted({t for t in times if t < end})
    with ThreadPoolExecutor(WORKERS) as pool:
        frames = [{'at': t, 'data': data} for t, data in zip(times, pool.map(lambda t: frame(path, t), times)) if data]
    at = [f['at'] for f in frames]
    unshown = sorted([e['at'], e['until']] for e in found if not shown(e, at))
    peak = max(signal['db'], default=None)
    # Compared means measured every 100 ms. It does not mean that anybody saw it.
    compared = [] if 'video' not in streams else [[start, end]] if not survey else \
        [[w['start_ms'], min(end, w['end_ms'])] for w in (focus['windows'] if focus else []) if w['start_ms'] < end]
    if focus:
        for w in focus['windows']:
            inside = [e for e in found if e.get('close') and w['start_ms'] <= e['at'] < w['end_ms']]
            w.update(frames_ms=[t for t in at if w['start_ms'] <= t < w['end_ms']], changes=len(inside), shown=sum(shown(e, at) for e in inside))
    return {'kind': kind, 'duration_ms': duration, 'start_ms': start, 'end_ms': end, 'step_ms': step,
            'next_start_ms': end if end < duration else None,
            'sound': 'no_audio' if peak is None else 'silent' if peak <= SILENT else 'signal',
            'moments': fuse(start, end, step, signal['rows'], signal['db'], speech['phrases'], unit),
            'picture_changes': signal['changes'][:80], 'sound_rises': signal['rises'][:80], 'silences': signal['silences'][:80],
            'speech': speech, 'revisit': revisit(start, end, step, found, at, survey, left if focus else ()),
            **({'leads': hints} if wanted_ else {}),
            'events': found, 'planned_ms': planned,
            'coverage': {'frames_ms': at, 'missing_frames_ms': sorted(set(times) - set(at)),
                         'picture_basis': 'keyframes' if survey else 'all_pictures', 'compared_every_ms': round(grid),
                         'compared_ms': compared, **({'focus': focus} if focus else {}),
                         'longest_gap_ms': max(b - a for a, b in zip([start, *at], [*at, end])),
                         'events': {'found': len(found), 'shown': len(found) - len(unshown)}, 'unshown_ms': unshown[:20],
                         'sound_ms': [[start, end]] if signal['db'] else [], 'sound_basis': 'level_only'},
            'frames': frames, 'cached': cached}


def main():
    try:
        request = json.load(sys.stdin)
        if '--content' in sys.argv[1:]:
            # On a device the person picks the file. Its bytes must be the registered original.
            from .local_render import is_original
            if not is_original(Path(request['path']), request['key'], request.get('verified')):
                raise ValueError('Selected original does not match')
        result = {**inspect(request), 'key': request['key']}
    except (ValueError, KeyError, TypeError, OSError, subprocess.SubprocessError) as exc:
        # Messages from ffmpeg can hold a private path.
        result = {'error': str(exc) if type(exc) is ValueError else 'Could not read this media'}
    json.dump(result, sys.stdout, ensure_ascii=False, allow_nan=False)
    sys.exit(2 if 'error' in result else 0)


if __name__ == '__main__':
    main()
