"""Which stretches of an original does an edited video use? Read-only, local, no model.

Input (stdin JSON): {"original": file, "edit": file, "start_ms", "duration_ms"} where the window
limits the search in the original. Output: one row per shot of the edit with the original time it
matches, or the reason it was not placed. A match is picture similarity over several frames. It
says nothing about why a shot was chosen or whether the edit is good.
"""
from __future__ import annotations

import json
from pathlib import Path
import subprocess
import sys

import numpy as np

from .safe_input import SAFE_INPUT

W, H = 32, 18
FPS = 5
SEARCH = 1_800_000  # ms of original per call
EDIT = 1_800_000
CLOSE = .80   # mean correlation of a placed shot
APART = .04   # lead over the best other place


def duration(path):
    out = subprocess.run(['ffprobe', '-v', 'error', *SAFE_INPUT, '-i', str(path),
                          '-show_entries', 'format=duration', '-of', 'csv=p=0'], check=True, capture_output=True, timeout=30).stdout
    return round(float(out) * 1000)


def pictures(path, start, length, skip=('-skip_frame', 'noref')):
    # Pictures no other picture refers to are left out, so a sample can be a picture off: less than the 200 ms between two.
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-nostdin', '-an', *skip, '-ss', str(start / 1000), *SAFE_INPUT, '-i', str(path),
                          '-t', str(length / 1000), '-an', '-vf', f'fps={FPS}:round=down,scale={W}:{H},format=gray', '-f', 'rawvideo', 'pipe:1'],
                         check=True, capture_output=True, timeout=150).stdout
    if skip and len(raw) < length / 1000 * FPS * W * H / 2:
        return pictures(path, start, length, ())  # an encoder may mark nearly every picture that way
    return np.frombuffer(raw[:len(raw) // (W * H) * W * H], dtype=np.uint8).reshape(-1, W * H).astype(np.float32)


def shape(frames):
    """Layout of light and dark without overall brightness or contrast, so a grade does not hide a match."""
    centred = frames - frames.mean(axis=1, keepdims=True)
    size = np.linalg.norm(centred, axis=1, keepdims=True)
    flat = size[:, 0] < 40  # black, white or an even colour: every such frame looks the same
    return centred / np.maximum(size, 1e-6), flat


def shots(frames):
    """[first, last) frame of each shot, split where the picture jumps out of its surroundings."""
    if len(frames) < 2:
        return [(0, len(frames))] if len(frames) else []
    steps = np.abs(np.diff(frames, axis=0)).mean(axis=1)
    cuts = [0]
    for i, step in enumerate(steps):
        around = np.concatenate([steps[max(0, i - 4):i], steps[i + 1:i + 5]])
        if step > 10 and step > 3 * (float(np.median(around)) if len(around) else 0) + 3:
            cuts.append(i + 1)
    return list(zip(cuts, [*cuts[1:], len(frames)]))


def place(edit, flat, original, first, last):
    """Best run of original frames for edit[first:last] at normal speed, and how clear it is."""
    count = last - first
    if count < 3:
        return None, 'too_short'
    pick = np.unique(np.linspace(first, last - 1, min(count, 10)).round().astype(int))
    pick = pick[~flat[pick]]
    if len(pick) < 3:
        return None, 'no_detail'
    starts = len(original) - (pick[-1] - first)
    if starts <= 0:
        return None, 'outside_window'
    likeness = original @ edit[pick].T  # original frame x picked frame
    score = sum(likeness[k - first:k - first + starts, i] for i, k in enumerate(pick)) / len(pick)
    best = int(np.argmax(score))
    away = np.ones(len(score), dtype=bool)
    away[max(0, best - max(FPS, count)):best + max(FPS, count) + 1] = False
    other = float(score[away].max()) if away.any() else -1.0
    top = float(score[best])
    if top < CLOSE:
        return None, 'not_found'
    if top - other < APART:
        return None, 'several_places'
    # A held picture fits many neighbouring starts equally well.
    near = np.flatnonzero(score >= top - .005)
    near = near[abs(near - best) <= count]
    return (best, round(top, 3), int(near.max() - near.min())), None


def match(original, edit, start=0, length=SEARCH):
    total, long = duration(original), duration(edit)
    if type(start) is not int or type(length) is not int or not 0 <= start < total or not 1000 <= length <= SEARCH:
        raise ValueError('Invalid window')
    if long > EDIT:
        raise ValueError('The edited video is longer than 30 minutes')
    end = min(total, start + length)
    source, _ = shape(pictures(original, start, end - start))
    frames = pictures(edit, 0, long)
    if not len(source) or not len(frames):
        raise ValueError('No pictures decoded')
    layout, flat = shape(frames)
    rows = []
    for first, last in shots(frames):
        row = {'start_ms': round(first * 1000 / FPS), 'end_ms': min(long, round(last * 1000 / FPS))}
        found, reason = place(layout, flat, source, first, last)
        if found:
            at, likeness, slack = found
            begin = start + round(at * 1000 / FPS)
            row.update(source_start_ms=begin, source_end_ms=min(total, begin + row['end_ms'] - row['start_ms']), likeness=likeness)
            if slack > 2:
                row['loose_ms'] = round(slack * 1000 / FPS)
        else:
            row['unplaced'] = reason
        rows.append(row)
    return {'original_ms': total, 'edit_ms': long, 'searched_ms': [start, end], 'next_start_ms': end if end < total else None,
            'precision_ms': round(1000 / FPS), 'shots': rows[:400], 'more_shots': max(0, len(rows) - 400)}


def main():
    try:
        request = json.load(sys.stdin)
        files = [Path(request[k]) for k in ('original', 'edit')]
        if any(not f.is_absolute() or f.is_symlink() or not f.is_file() for f in files):
            raise ValueError('Invalid file')
        if request.get('content'):
            from .local_render import is_original
            if not is_original(files[0], request['content'], request.get('verified')):
                raise ValueError('Selected original does not match')
            if request.get('edit_content') and not is_original(files[1], request['edit_content'], request.get('edit_verified')):
                raise ValueError('Selected edit does not match')
        result = match(*files, request.get('start_ms', 0), request.get('duration_ms', SEARCH))
        if request.get('content'):
            result['content'] = request['content']
    except (ValueError, KeyError, TypeError, OSError, subprocess.SubprocessError) as exc:
        result = {'error': str(exc) if type(exc) is ValueError else 'Could not compare these files'}
    json.dump(result, sys.stdout, allow_nan=False)
    sys.exit(2 if 'error' in result else 0)


if __name__ == '__main__':
    main()
