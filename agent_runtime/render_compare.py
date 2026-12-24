"""Compare a rendered MP4 with the timing its timeline promises. Read-only, local.

Input (stdin JSON): {"path": absolute .mp4, "expected": {"totalMs", "cuts", "cues", "audio"}}
Output (stdout JSON): {"channels": {"duration", "frames", "captions", "audio"}, "fps", "frames"}

Every row is `matched`, `mismatch` or `unverified`. A row is matched only when decoded
pixels or samples show the expected event at the expected time. Anything the decoder
cannot separate from ordinary picture change stays unverified: absence of evidence is
never a pass. Caption wording is not read and dialogue is not recognised.
"""
from __future__ import annotations

import json
import math
import subprocess
import sys
import time

import numpy as np

from agent_runtime.export_review import ReviewError, parse_request

WIDTH = 480
LIMIT = 40  # rows per channel; the rest is reported as not sampled
AUDIO_WINDOW = .05
AUDIBLE_DB = -50.0
DEADLINE = 80


def row(ref, status, reason=None, **extra):
    return {**ref, "status": status, **({"reason": reason} if reason else {}), **extra}


def summary(rows, total=None, **extra):
    counts = {k: sum(r["status"] == k for r in rows) for k in ("matched", "mismatch", "unverified")}
    total = len(rows) if total is None else total
    if counts["mismatch"]:
        status = "mismatch"
    elif rows and counts["matched"] == total:
        status = "matched"
    else:
        status = "partial" if counts["matched"] else "unverified"
    return {"status": status, "checked": len(rows), "total": total, **counts, "rows": rows, **extra}


def pick(items):
    """Spread the bounded sample over the whole film instead of checking only its opening."""
    if len(items) <= LIMIT:
        return items
    return [items[round(i * (len(items) - 1) / (LIMIT - 1))] for i in range(LIMIT)]


# ---------------------------------------------------------------- pure comparisons


def compare_cut(frames, centre):
    """frames: grayscale frames around a cut, `centre` = index of the first frame after it."""
    steps = [float(np.mean(np.abs(b - a))) for a, b in zip(frames, frames[1:])]
    if centre < 1 or centre > len(steps):
        return "unverified", "outside_window", None
    peak = int(np.argmax(steps))
    others = steps[:peak] + steps[peak + 1:]
    if steps[peak] < 6 or steps[peak] < 3 * float(np.median(others)) + 1:
        return "unverified", "no_visible_change", None
    offset = peak + 1 - centre
    return ("matched", None, offset) if abs(offset) <= 1 else ("mismatch", "picture_changes_elsewhere", offset)


def glyphs(held, outside):
    """Pixels that stay put while the caption is up and are different when it is not."""
    ref = held[0]
    mask = np.abs(ref - outside) > 45
    for frame in held[1:]:
        mask &= np.abs(frame - ref) < 18
    # Letters have hard edges. A flat area that merely changed brightness does not count.
    edge = np.zeros_like(mask)
    gx = np.abs(np.diff(ref, axis=1)) > 40
    edge[:, 1:] |= gx
    edge[:, :-1] |= gx
    return mask & edge


def caption_edge(frames, ref, mask, entering):
    """Index of the first visible (entering) or first absent (leaving) frame, or None."""
    seen = [float(np.mean(np.abs(f[mask] - ref[mask]) < 25)) > .6 for f in frames]
    if entering:
        return next((i for i in range(len(seen)) if all(seen[i:])), None)
    return next((i for i in range(len(seen)) if not any(seen[i:])), None)


def compare_audio(levels, segments, window=AUDIO_WINDOW):
    """levels: dBFS per window. Signal presence only, not what is said or how it sounds."""
    rows = []
    for s in segments:
        ref = {k: s[k] for k in ("clip", "at", "end")}
        a, b = math.ceil(s["at"] / 1000 / window) + 1, math.floor(s["end"] / 1000 / window) - 1
        part = levels[a:b]
        if s["expect"] == "unknown" or len(part) < 2:
            rows.append(row(ref, "unverified", "mixed_layers" if s["expect"] == "unknown" else "too_short"))
            continue
        peak = round(float(np.max(part)), 1)
        loud = peak > AUDIBLE_DB
        if s["expect"] == "silent":
            rows.append(row(ref, "mismatch" if loud else "matched", "unexpected_sound" if loud else None, peakDb=peak))
        else:
            # A quiet original is possible, so silence here is a listening point, not a failure.
            rows.append(row(ref, "matched" if loud else "unverified", None if loud else "no_signal", peakDb=peak))
    return rows


# ---------------------------------------------------------------- decoding


class Film:
    def __init__(self, path):
        import cv2
        self.cv2, self.cap = cv2, cv2.VideoCapture(path)
        if not self.cap.isOpened():
            raise ReviewError("Could not open video")
        self.fps = float(self.cap.get(cv2.CAP_PROP_FPS))
        self.count = int(self.cap.get(cv2.CAP_PROP_FRAME_COUNT))
        if not 0 < self.fps <= 240 or self.count <= 0:
            raise ReviewError("Unknown frame rate or length")

    def read(self, first, last):
        """Decoded grayscale frames first..last inclusive, or None when the seek is not exact."""
        if first < 0 or last >= self.count or last < first:
            return None
        cv2 = self.cv2
        if not self.cap.set(cv2.CAP_PROP_POS_FRAMES, first) or abs(self.cap.get(cv2.CAP_PROP_POS_FRAMES) - first) > .5:
            return None
        out = []
        for _ in range(last - first + 1):
            ok, frame = self.cap.read()
            if not ok:
                return None
            gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
            h, w = gray.shape
            if w > WIDTH:
                gray = cv2.resize(gray, (WIDTH, max(1, round(h * WIDTH / w))), interpolation=cv2.INTER_AREA)
            out.append(gray.astype(np.float32))
        return out


def check_cut(film, cut):
    ref = {k: cut[k] for k in ("at", "before", "after")}
    if cut.get("skip"):
        return row(ref, "unverified", cut["skip"])
    at = round(cut["at"] * film.fps / 1000)
    first, last = max(0, at - 6), min(film.count - 1, at + 5)
    frames = film.read(first, last)
    if not frames or len(frames) < 6:
        return row(ref, "unverified", "not_decoded")
    status, reason, offset = compare_cut(frames, at - first)
    return row(ref, status, reason, **({} if offset is None else {"offsetMs": round(offset * 1000 / film.fps)}))


def check_cue(film, cue, cuts):
    ref = {k: cue[k] for k in ("clip", "index", "at", "end")}
    fps = film.fps
    start, end = round(cue["at"] * fps / 1000), round(cue["end"] * fps / 1000)
    pad = max(4, round(.5 * fps))
    if end - start < 10:
        return row(ref, "unverified", "too_short")
    a, b = start + round((end - start) * .35), start + round((end - start) * .65)
    middle = film.read(a, b)
    if not middle or len(middle) < 3:
        return row(ref, "unverified", "not_decoded")
    held = [middle[round(i * (len(middle) - 1) / 4)] for i in range(5)]
    result, reasons = {}, []
    for name, edge in (("start", start), ("end", end)):
        entering = name == "start"
        # Both ends are read, so a cut on the last frame already shows the next picture.
        if any(edge - pad <= c <= edge + pad for c in cuts):
            reasons.append(name + "_overlaps_cut")
            continue
        first, last = (edge - pad, min(a, edge + pad)) if entering else (max(b, edge - pad), edge + pad)
        frames = film.read(first, last)
        if not frames:
            reasons.append("no_frame_" + ("before" if entering else "after"))
            continue
        mask = glyphs(held, frames[0] if entering else frames[-1])
        if np.count_nonzero(mask) < max(40, .0004 * mask.size):
            reasons.append(name + "_not_isolated")
            continue
        found = caption_edge(frames, held[0], mask, entering)
        if found is None:
            reasons.append(name + "_not_isolated")
            continue
        result[name + "OffsetMs"] = round((first + found - edge) * 1000 / fps)
    tolerance = 400 if cue.get("animated") else max(120, 2000 / fps)
    if any(abs(v) > tolerance for v in result.values()):
        return row(ref, "mismatch", "caption_timing", **result)
    if len(result) == 2:
        return row(ref, "matched", None, **result)
    return row(ref, "unverified", ",".join(reasons), **result)


def audio_levels(path):
    """dBFS per window, streamed so a long film never sits in memory. None without decodable audio."""
    rate = 8000
    size = int(rate * AUDIO_WINDOW) * 2
    levels = []
    try:
        proc = subprocess.Popen(["ffmpeg", "-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe", "-i", path,
                                 "-map", "0:a:0", "-ac", "1", "-ar", str(rate), "-f", "s16le", "pipe:1"],
                                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    except OSError:
        return None
    limit = time.monotonic() + 60
    with proc:
        while chunk := proc.stdout.read(size):
            pcm = np.frombuffer(chunk[:len(chunk) // 2 * 2], dtype="<i2").astype(np.float64) / 32768
            levels.append(20 * math.log10(max(1e-6, float(np.sqrt(np.mean(pcm * pcm)))) if pcm.size else 1e-6))
            if time.monotonic() > limit:
                proc.kill()
                return None
    return np.asarray(levels) if proc.returncode == 0 and levels else None


def compare(path, expected):
    deadline = time.monotonic() + DEADLINE
    film = Film(path)
    total = expected["totalMs"]
    measured = film.count * 1000 / film.fps
    slack = max(100, 2000 / film.fps)
    duration = row({"expectedMs": total, "measuredMs": round(measured)},
                   "matched" if abs(measured - total) <= slack else "mismatch",
                   None if abs(measured - total) <= slack else "length")
    cuts, cues, segments = expected["cuts"], expected["cues"], expected["audio"]
    boundaries = [round(c["at"] * film.fps / 1000) for c in cuts]

    def run(items, check):
        rows = []
        for item in pick(items):
            rows.append(check(item) if time.monotonic() < deadline else
                        row({k: v for k, v in item.items() if k not in ("skip", "animated")}, "unverified", "time_limit"))
        return summary(rows, len(items))

    frames = run(cuts, lambda c: check_cut(film, c))
    captions = run(cues, lambda c: check_cue(film, c, boundaries))
    film.cap.release()
    levels = audio_levels(path)
    chosen = pick(segments)
    if levels is None:
        audio = summary([row({k: s[k] for k in ("clip", "at", "end")}, "unverified", "no_audio") for s in chosen], len(segments))
    else:
        audio = summary(compare_audio(levels, chosen), len(segments))
    return {"fps": round(film.fps, 3), "frames": film.count,
            "channels": {"duration": duration, "frames": frames, "captions": captions, "audio": audio}}


def main():
    try:
        data = json.load(sys.stdin)
        request = parse_request({"path": data.get("path")} if isinstance(data, dict) else data)
        expected = data.get("expected")
        if not isinstance(expected, dict) or any(not isinstance(expected.get(k), list) for k in ("cuts", "cues", "audio")):
            raise ReviewError("expected timing is required")
        result = compare(request["path"], expected)
    except (ValueError, KeyError, TypeError, OSError) as exc:
        result = {"error": str(exc)}
    json.dump(result, sys.stdout, allow_nan=False)
    sys.exit(2 if "error" in result else 0)


if __name__ == "__main__":
    main()
