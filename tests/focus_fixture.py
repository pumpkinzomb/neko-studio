"""Synthetic 20 minute films with known short events, and a before/after measurement.

    python3 tests/focus_fixture.py REPO_ROOT WORK_DIR [REPEATS]

prints what the media_evidence.py under REPO_ROOT shows of them, so two commits can be compared on the
same files. No model, no network. Appearances sit between keyframes on purpose: that is the hard case.
"""
from __future__ import annotations

import base64
import json
from pathlib import Path
import random
import resource
import subprocess
import sys
import time

SECONDS = 1200


def spread(count, length, seed, first=20, last=SECONDS - 20, gop=10):
    """Events at irregular times, each wholly between two keyframes of a fixed `gop`."""
    rng, size = random.Random(seed), (last - first) / count
    out = []
    for i in range(count):
        at = first + (i + rng.uniform(.1, .9)) * size
        inside = at % gop
        at += max(0, .3 - inside) - max(0, inside + length - (gop - .3))
        out.append((round(at, 2), round(at + length, 2)))
    return out


# name: (events, box in a 640x360 picture, colour or None for a textured moving figure, moving background, sound that starts with the event)
FILMS = {
    'appearance': (spread(27, 1.2, 1), (260, 100, 90, 200), '0x303030', True, False),
    'figure': (spread(27, 1.2, 1), (260, 100, 90, 200), None, True, False),
    'local': (spread(12, 1.2, 2), (300, 120, 36, 24), '0x202020', False, False),
    'wordless_sound': (spread(12, 1.2, 3), (260, 100, 90, 200), '0x303030', True, True),
    'late': (spread(6, 1.2, 4, first=1000), (260, 100, 90, 200), '0x303030', False, False),
    'still': ([], None, None, False, False),
}


def build(folder, name, seconds=SECONDS):
    events, box, colour, moving, sound = FILMS[name]
    events = [e for e in events if e[1] < seconds]
    target = Path(folder) / f'{name}-{seconds}.mp4'
    if target.exists():
        return target, events
    on = '+'.join(f'between(t,{a},{b})' for a, b in events) or '0'
    figure = box and not colour
    draw = f",drawbox=x={box[0]}:y={box[1]}:w={box[2]}:h={box[3]}:color={colour}:t=fill:enable='{on}'" if colour else ''
    # A slow drift and grain, so that nothing stands out only because everything else is frozen.
    life = ",noise=alls=6:allf=t,drawbox=x='mod(t*8,600)':y=300:w=40:h=30:color=0x909090:t=fill" if moving else ''
    tone = '+'.join(f'between(t,{a},{b})' for a, b in events) if sound else '0'
    subprocess.run(['ffmpeg', '-v', 'error', '-nostdin', '-y', '-f', 'lavfi', '-i', f'color=0xa0a0a0:s=640x360:r=25:d={seconds}',
                    '-f', 'lavfi', '-i', f'sine=440:r=8000:d={seconds}', '-filter_complex',
                    f"[0]format=yuv420p{life}{draw}" + (f"[b];testsrc2=s={box[2]}x{box[3]}:r=25:d={seconds}[f];[b][f]overlay={box[0]}:{box[1]}:enable='{on}'" if figure else '') + f"[v];[1]volume='if({tone},1,0.02)':eval=frame[a]", '-map', '[v]', '-map', '[a]',
                    '-c:v', 'libx264', '-preset', 'veryfast', '-g', '250', '-sc_threshold', '0', '-c:a', 'aac', str(target)], check=True)
    return target, events


def patch(box, *source, **more):
    """The part of a picture where events happen, as 64 grey values."""
    raw = subprocess.run(['ffmpeg', '-v', 'error', *source, '-frames:v', '1', '-vf',
                          'scale=640:360,crop={2}:{3}:{0}:{1},scale=8:8,format=gray'.format(*box), '-f', 'rawvideo', 'pipe:1'],
                         check=True, capture_output=True, **more).stdout
    return list(raw)


def caught(name, target, events, frames):
    """Events really visible in the delivered pictures. Times alone would be a frame off either way."""
    box, found = FILMS[name][1], set()
    if not box:
        return 0
    empty = patch(box, '-ss', '5', '-i', str(target))
    for f in frames:
        now = patch(box, '-f', 'image2pipe', '-i', 'pipe:0', input=base64.b64decode(f['data']))
        near = min(events, key=lambda e: abs((e[0] + e[1]) / 2 - f['at'] / 1000))
        if sum(abs(a - b) for a, b in zip(now, empty)) / 64 > 20:
            assert near[0] - .1 <= f['at'] / 1000 <= near[1] + .1, (f['at'], near)
            found.add(near)
    return len(found)


def main():
    root, folder = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
    repeats = int(sys.argv[3]) if len(sys.argv) > 3 else 1
    sys.path.insert(0, str(root))
    from agent_runtime import media_evidence as m
    calls, real = [], m.run
    m.run = lambda args, *a, **k: (calls.append(args), real(args, *a, **k))[1]
    for name in FILMS:
        target, events = build(folder, name)
        took = []
        for _ in range(repeats):
            calls.clear()
            began = time.monotonic()
            r = m.inspect({'path': str(target), 'key': name, 'duration_ms': m.SURVEY, 'frames': 12, 'focus': True})
            took.append(round(time.monotonic() - began, 2))
        frames = r['coverage']['frames_ms']
        inside = lambda t, a, b, slack=0: a * 1000 - slack <= t < b * 1000 + slack  # noqa: E731
        focus = r['coverage'].get('focus', {'windows': []})
        print(json.dumps({'film': name, 'events': len(events), 'shown': caught(name, target, events, r['frames']),
                          'measured': sum(any(inside(e['at'], a, b, 200) for e in r['events'] if e['reason'] not in ('sound_rise', 'silence')) for a, b in events),
                          'seconds': sorted(took)[len(took) // 2], 'frames': len(frames), 'longest_gap_s': r['coverage']['longest_gap_ms'] / 1000,
                          'windows': len(focus['windows']), 'skipped': len(focus.get('skipped', [])),
                          'redecoded_s': sum(w['end_ms'] - w['start_ms'] for w in focus['windows']) / 1000,
                          'processes': len(calls), 'model_calls': 0,
                          'peak_child_mb': round(resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss / (1 << 20 if sys.platform == 'darwin' else 1 << 10))}))


if __name__ == '__main__':
    main()
