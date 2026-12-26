"""Read-only heuristic QA of a local exported MP4.

Usage: echo '{"path": "/abs/video.mp4"}' | python -m agent_runtime.export_review

Input (stdin JSON):
  {"path": absolute .mp4 path,
   "title"?: {"roi": [x, y, w, h] normalized 0..1, "until": seconds, "sample"?: seconds}}
Output (stdout JSON):
  {"frames": int, "fps": number,
   "issues": [{"code", "start", "end", "detail"}],  # start/end in seconds
   "checks": [names of checks that completed]}
Exit codes: 0 review finished (issues may be present), 2 unusable input or video.

Issues are review warnings from image heuristics, not verdicts. A check that could
not run is left out of "checks" (and reported as a "review_incomplete" issue)
instead of being counted as clean.
"""
from __future__ import annotations

import json
import math
import sys
import time
from collections import deque
from pathlib import Path

import numpy as np

WORK_WIDTH = 360  # analysis width; 1080x1920 becomes 360x640
PAGE_SECONDS = 300  # bounded work per request, not a duration limit
FILL_SAMPLES = 12
TAIL_SECONDS = 0.5
BASE_SECONDS = 1.0


class ReviewError(ValueError):
    pass


# ---------------------------------------------------------------- input


def _number(value, name):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise ReviewError(f"{name} must be a finite number")
    return float(value)


def parse_request(data):
    if not isinstance(data, dict):
        raise ReviewError("Expected a JSON object")
    path = data.get("path")
    if not isinstance(path, str) or not path:
        raise ReviewError("path must be a string")
    p = Path(path)
    if not p.is_absolute() or p.suffix.lower() != ".mp4":
        raise ReviewError("path must be an absolute .mp4 path")
    if not p.is_file():
        raise ReviewError("Video file not found")
    title = data.get("title")
    if title is not None:
        if not isinstance(title, dict):
            raise ReviewError("title must be an object")
        roi = title.get("roi")
        if not isinstance(roi, list) or len(roi) != 4:
            raise ReviewError("title.roi must be [x, y, w, h]")
        title = {
            "roi": [_number(v, "title.roi") for v in roi],
            "until": _number(title.get("until"), "title.until"),
            "sample": _number(title.get("sample", 0), "title.sample"),
        }
    start = data.get("startFrame", 0)
    if type(start) is not int or not 0 <= start <= 2**31 - 1:
        raise ReviewError("Invalid start frame")
    return {"path": str(p), "title": title if not start else None, "startFrame": start}


# ---------------------------------------------------------------- helpers


def _issue(code, start, end, detail):
    return {"code": code, "start": round(float(start), 3), "end": round(float(end), 3), "detail": detail}


def _pool(gray, k=4):
    """Average-pool by k to suppress compression noise before differencing."""
    h, w = (gray.shape[0] // k) * k, (gray.shape[1] // k) * k
    return gray[:h, :w].reshape(h // k, k, w // k, k).mean(axis=(1, 3))


def _center(gray):
    # Middle band where the subject sits; excludes static headers, captions and footers.
    h, w = gray.shape
    return _pool(gray[round(.3 * h):round(.7 * h), round(.1 * w):round(.9 * w)])


def _mad(a, b):
    return float(np.mean(np.abs(a - b)))


# ---------------------------------------------------------------- ending transition


def ending_transition(tail, fps, total_frames):
    """Flag new content arriving in the center band during the last 0.5 s.

    `tail` holds the last grayscale frames (oldest first). Compares the change over
    the final half second with the drift over the same span just before it, so
    ordinary motion is not reported. Returns None when the clip is too short.
    """
    n_tail = max(3, round(TAIL_SECONDS * fps))
    n_base = max(n_tail, round(BASE_SECONDS * fps))
    if len(tail) < n_tail + n_base + 1:
        return None
    c = [_center(f) for f in tail[-(n_tail + n_base + 1):]]
    ref = len(c) - n_tail - 1  # last frame before the tail window
    base_steps = [_mad(c[i], c[i - 1]) for i in range(1, ref + 1)]
    tail_steps = [_mad(c[i], c[i - 1]) for i in range(ref + 1, len(c))]
    base_hi = float(np.percentile(base_steps, 90))
    base_drift = _mad(c[ref], c[ref - n_tail])
    change = _mad(c[-1], c[ref])
    burst = float(np.mean(sorted(tail_steps)[-3:]))
    if c[-1].std() < 4:  # fade to a flat color; not a new graphic
        return []
    if change < max(8.0, 2.5 * base_drift) or burst < max(2.5, 2.5 * base_hi):
        return []
    first = next(i for i in range(ref + 1, len(c)) if _mad(c[i], c[ref]) >= .25 * change)
    start = (total_frames - (len(c) - first)) / fps
    return [_issue(
        "ending_transition", start, total_frames / fps,
        f"Center of frame changes by {change:.1f} levels in the final {n_tail} frames versus "
        f"{base_drift:.1f} over the preceding {n_tail}; possible unintended transition or new "
        "graphic over the last shot. Check that the video ends on the intended frame.")]


# ---------------------------------------------------------------- blurred fill


def _box(img, k, axis):
    pad = [(0, 0), (0, 0)]
    pad[axis] = (k // 2 + 1, k // 2)
    c = np.cumsum(np.pad(img, pad, mode="edge"), axis=axis)
    n = c.shape[axis]
    return (np.take(c, range(k, n), axis=axis) - np.take(c, range(0, n - k), axis=axis)) / k


def _blur(img, k):
    return _box(_box(img, k, 0), k, 1)


def _row_profiles(gray):
    g = gray.astype(np.float32)
    # Band-pass detail: the 3px blur drops pixel noise and compression grain, the
    # 11px blur removes smooth shading. Gaussian-blurred fill keeps almost none.
    sharp = np.abs(_blur(g, 3) - _blur(g, 11)).mean(axis=1)
    sharp = np.convolve(np.pad(sharp, 1, mode="edge"), np.ones(3) / 3, mode="valid")
    # Horizontal structure left after removing a quadratic trend: a blurred copy of
    # the picture keeps it, a smooth gradient or a flat bar does not.
    smooth = _box(g, 9, 1)
    x = np.linspace(-1, 1, g.shape[1])
    basis = np.stack([np.ones_like(x), x, x * x], axis=1)
    coef, *_ = np.linalg.lstsq(basis, smooth.T, rcond=None)
    residual = (smooth.T - basis @ coef).std(axis=0)
    return sharp, residual


def _longest_run(mask, gap):
    best, start, last = (0, 0), None, None
    for i, on in enumerate(mask):
        if not on:
            continue
        if start is None or i - last > gap + 1:
            start = i
        last = i
        if last + 1 - start > best[1] - best[0]:
            best = (start, last + 1)
    return best


def _extent(fill, edge, step, limit, skip=3, gap=2):
    """Rows of fill-like content starting next to a content edge, walking outward."""
    covered, misses, i, seen = 0, 0, edge, 0
    while 0 <= i < len(fill) and seen < limit:
        if fill[i]:
            covered, misses = seen + 1, 0
        elif covered or seen >= skip:
            misses += 1
            if misses > gap:
                break
        i += step
        seen += 1
    return covered


def fill_bands(gray):
    """Return (top_rows, image_rows, bottom_rows) in work pixels, or None."""
    h = gray.shape[0]
    sharp, residual = _row_profiles(gray)
    # Fixed floor rather than a percentile: sharp captions elsewhere must not raise it.
    a, b = _longest_run(sharp >= 2, gap=max(1, round(.02 * h)))
    if b - a < .1 * h or b - a > .85 * h:
        return None
    content = float(np.median(sharp[a:b]))
    if content < 2:
        return None
    fill = (sharp < .3 * content) & (residual >= 4)
    limit = round(.2 * h)
    top = _extent(fill, a - 1, -1, limit)
    bottom = _extent(fill, b, 1, limit)
    least = max(4, round(.025 * h))
    if min(top, bottom) < least or max(top, bottom) > 2 * min(top, bottom):
        return None
    return (a - top, a), (a, b), (b, b + bottom)


def blurred_fill(samples, fps, full_height):
    """`samples` is [(frame_index, gray)]. Flags soft, textured bars above and below a sharp image."""
    if not samples:
        return None
    hits = [(i, r) for i, g in samples if (r := fill_bands(g)) is not None]
    if len(hits) < max(2, math.ceil(.3 * len(samples))):
        return []
    scale = full_height / samples[0][1].shape[0]
    (t0, t1), (_, _), (b0, b1) = hits[len(hits) // 2][1]
    px = lambda v: int(round(v * scale))
    return [_issue(
        "blurred_fill", hits[0][0] / fps, (hits[-1][0] + 1) / fps,
        f"Soft textured bands at about y{px(t0)}:{px(t1)} and y{px(b0)}:{px(b1)} around a sharp "
        f"image in {len(hits)}/{len(samples)} sampled frames; looks like a blurred-copy fill "
        "rather than a clean background.")]


# ---------------------------------------------------------------- title


def title_issues(result):
    """Map an agent_runtime.title_review result to review issues."""
    issues = []
    for flag in result.get("issues", []):
        start, end = flag["seconds"]
        if flag["reason"] == "reappeared":
            issues.append(_issue("title_reentry", start, end,
                                 "Opening title appears again after it left the screen."))
        else:
            issues.append(_issue("title_overrun", start, end,
                                 "Opening title is still visible after its end time."))
    if result.get("status") == "inconclusive":
        issues.append(_issue("review_incomplete", 0, 0, "Opening title was not detected."))
    return issues


# ---------------------------------------------------------------- decode


def banner_edge(gray):
    """Find a broad, bright lower-third border above a darker panel, not isolated glyphs."""
    h, w = gray.shape
    if h < 40 or w < 80:
        return None
    y = int(.67*h)
    region = gray[y:, ::max(1, w//360)]
    step = max(2, round(.007*h))
    edges = (region[:-step] > 180) & (region[step:] < 130)
    counts = edges.sum(axis=1)
    row = int(counts.argmax())
    if counts[row] < .30*region.shape[1]:
        return None
    cols = np.flatnonzero(edges[row])
    groups = np.split(cols, np.flatnonzero(np.diff(cols)>3)+1)
    if max(map(len, groups)) < .105*region.shape[1]:
        return None
    return (y+row)/h


def transient_banners(hits, fps, frames):
    """Flag short runs moving into/out of the bottom edge. Never erase captions."""
    issues = []
    groups = []
    for i, y in hits:
        if not groups or i-groups[-1][-1][0] > max(2,round(.08*fps)):
            groups.append([])
        groups[-1].append((i,y))
    for group in groups:
        first, last = group[0][0], group[-1][0]
        if len(group)<3 or last-first>fps*5:
            continue
        ys = np.asarray([y for _,y in group])
        if ys.max()<.91 or np.ptp(ys)<.035:
            continue
        # Include the approach: subtitles may obscure the border for a few frames.
        issues.append(_issue("transient_banner", max(0,first/fps-.2), min(frames/fps,(last+1)/fps+.1),
            "A wide panel moves near the bottom edge. Inspect the source for a subscription or promo banner."))
    return issues


def analyze_frame(frame, size, keep):
    import cv2
    from agent_runtime.frame_engine import review_frame

    native = review_frame(frame)
    if native is not None and not native[0] and not keep:
        return False, native[1], None
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    small = cv2.resize(gray, size, interpolation=cv2.INTER_AREA).astype(np.float32)
    dark = small.mean() < 9 and np.count_nonzero(small > 32) < small.size * .035
    return dark, native[1] if native else banner_edge(gray), small


class BriefShots:
    """Two broad, abrupt changes around a short hold. A prompt to watch, not a verdict."""
    def __init__(self, fps):
        self.fps = fps
        self.previous = self.entered = None

    def step(self, index, image, black):
        import cv2
        if black:
            self.previous = self.entered = None  # black_flash has its own detector
            return
        # Bound work on large frames and keep chroma for similar-luma scene changes.
        h, w = image.shape[:2]
        thumb = cv2.resize(image[::max(1, h//120), ::max(1, w//192)], (48, 27),
                           interpolation=cv2.INTER_AREA)
        prev, self.previous = self.previous, thumb
        if prev is None:
            return
        delta = cv2.absdiff(thumb, prev)
        magnitude = float(delta.mean())
        if magnitude < 32 or np.count_nonzero(delta > 25) < delta.size * .45:
            if magnitude > 14:
                self.entered = None  # moving camera or continuous rapid motion
            return
        first, self.entered = self.entered, index
        if first is not None and (index - first) / self.fps <= .25:
            return _issue("brief_shot", first/self.fps, index/self.fps,
                          f"{index-first} frames between two abrupt picture changes. "
                          "Check for an exposed base shot or an intentional insert.")


def decode(path, start=0):
    import cv2

    cap = cv2.VideoCapture(path)
    try:
        if not cap.isOpened():
            raise ReviewError("Could not open video")
        fps = float(cap.get(cv2.CAP_PROP_FPS))
        reported = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        if not 0 < fps <= 240:
            raise ReviewError("Unknown frame rate")
        # Include the previous cut, even when a flash straddles pages.
        first = max(0, start - round(2 * fps))
        if start and (not reported or start >= reported):
            raise ReviewError("Invalid frame cursor")
        if first and (not cap.set(cv2.CAP_PROP_POS_FRAMES, first) or abs(cap.get(cv2.CAP_PROP_POS_FRAMES)-first) > .5):
            raise ReviewError("Cannot seek to review cursor")
        deadline = time.monotonic() + 75
        n_tail = max(3, round(TAIL_SECONDS * fps))
        tail = deque(maxlen=n_tail + max(n_tail, round(BASE_SECONDS * fps)) + 1)
        margin = round(TAIL_SECONDS * fps)
        wanted = set()
        limit = start + int(PAGE_SECONDS * fps)
        stop = min(reported, limit)
        if stop - start > 2 * margin:
            wanted = {int(v) for v in np.linspace(start + margin, stop - 1 - margin, FILL_SAMPLES)}
        count, dark, flashes, more = first, None, [], False
        brief = BriefShots(fps)
        banner_hits = []
        samples, full_height, size = [], 0, None
        while True:
            ok, frame = cap.read()
            if not ok:
                break
            if count >= limit or (count > start and time.monotonic() >= deadline):
                if not reported:
                    raise ReviewError("Unknown frame count, cannot resume")
                more = True
                break
            if size is None:
                full_height, w = frame.shape[:2]
                width = min(WORK_WIDTH, w)
                size = (width, max(1, round(full_height * width / w)))
            keep_tail = not reported or count >= reported - tail.maxlen
            black, edge, small = analyze_frame(frame, size, keep_tail or count in wanted)
            if black:
                if dark is None:
                    dark = count
            else:
                if dark is not None and dark > first and count >= start and count-dark <= max(2, round(.25*fps)):
                    flashes.append(_issue("black_flash", dark/fps, count/fps,
                                          "Brief black frames between visible images. Check this cut."))
                dark = None
            shot = brief.step(count, frame, black)
            if shot and count >= start:  # report on the page containing the exit
                flashes.append(shot)
            if edge is not None:
                banner_hits.append((count,edge))
            if keep_tail:
                tail.append(small)
            if count in wanted:
                samples.append((count, small))
            count += 1
        if count <= start:
            raise ReviewError("No decodable frames")
        return {"fps": fps, "frames": count, "reported": reported, "more": more, "flashes": flashes,
                "banners": transient_banners(banner_hits, fps, count), "tail": list(tail), "samples": samples, "height": full_height}
    finally:
        cap.release()


def review(request):
    start = request.get("startFrame", 0)
    video = decode(request["path"], start)
    fps, frames = video["fps"], video["frames"]
    issues, checks = video["flashes"], ["decode", "black_flash", "brief_shot"]
    if not video["more"] and video["reported"] and abs(video["reported"] - frames) > 2:  # container counts drift by a frame or two
        issues.append(_issue("review_incomplete", frames / fps, video["reported"] / fps,
                             f"Decoded {frames} of {video['reported']} reported frames."))
    for name, found in (
        ("ending_transition", ending_transition(video["tail"], fps, frames)),
        ("transient_banner", video["banners"]),
        ("blurred_fill", blurred_fill(video["samples"], fps, video["height"])),
    ):
        if name == "ending_transition" and video["more"]:
            continue
        if found is None:
            issues.append(_issue("review_incomplete", start / fps, frames / fps, f"{name} skipped: video too short."))
        else:
            checks.append(name)
            issues.extend(found)
    title = request["title"]
    if title:
        import cv2
        from agent_runtime.title_review import check

        try:
            issues.extend(title_issues(check(request["path"], title["roi"], title["until"], title["sample"])))
            checks.append("title")
        except (ValueError, OSError, cv2.error) as exc:
            issues.append(_issue("review_incomplete", 0, 0, f"Title check not run: {exc}"))
    issues.sort(key=lambda i: (i["start"], i["code"]))
    return {"frames": frames, "fps": round(fps, 3), "issues": issues[:300], "checks": checks,
            "startFrame": start, "reportedFrames": video["reported"], "truncated": len(issues)>300,
            "nextFrame": frames if video["more"] else None}


def main(stdin=None, stdout=None):
    stdin, stdout = stdin or sys.stdin, stdout or sys.stdout
    try:
        result = review(parse_request(json.load(stdin)))
    except json.JSONDecodeError:
        result = {"error": "Input is not valid JSON"}
    except (ReviewError, OSError) as exc:
        result = {"error": str(exc)}
    except ImportError as exc:
        result = {"error": f"Missing dependency: {exc.name}"}
    except Exception as exc:  # cv2.error is only importable when OpenCV is present
        if not type(exc).__module__.startswith("cv2"):
            raise
        result = {"error": f"OpenCV failed: {exc}"}
    json.dump(result, stdout)
    stdout.write("\n")
    return 2 if "error" in result else 0


if __name__ == "__main__":
    raise SystemExit(main())
