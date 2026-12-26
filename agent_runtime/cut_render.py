"""Offline FFmpeg cut renderer: shots + transitions + burned Korean captions -> H.264/AAC MP4.

The work is split so short preview shots can share one bounded FFmpeg invocation:

1. Each shot is normalized (fps, size, crop, audio) and split into head / body / tail pieces,
   where head and tail are the frames that take part in the neighbouring transitions.
2. Each non-cut transition blends one tail with the next head (``xfade`` + ``acrossfade``).
3. The pieces are concatenated in a single linear pass that overlays a caption track built
   from Pillow-rendered PNGs and encodes the final file.

Every command runs without a shell, logs go to bounded temporary files, intermediates live in a
temporary directory next to the output and the result is linked into place without overwriting.
"""

from __future__ import annotations

from .frame_engine import frame_rows, native_cues, run_encoder, filter_graph, caption_pen, native_enabled, parallel_enabled
from .portrait_layout import balanced_lines, centered_width, dialogue_size

from dataclasses import dataclass, field, replace
from functools import lru_cache
import json
import math
import sys
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from typing import Any

FPS = 30
SAMPLE_RATE = 48000
QUALITY_CRF = {"compact": 23, "standard": 19, "high": 16}
FONT_PATH = next((p for p in (
    "/System/Library/Fonts/AppleSDGothicNeo.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
) if os.path.isfile(p)), "NotoSansCJK-Bold.ttc")
FFMPEG = "/opt/homebrew/bin/ffmpeg"
FFPROBE = "/opt/homebrew/bin/ffprobe"

TRANSITIONS = {"cut": None, "dissolve": "fade", "black": "fadeblack", "wipeleft": "wipeleft", "slideright": "slideright"}
MIN_TRANSITION_MS = 100
MAX_TRANSITION_MS = 1500
MAX_SHOTS = 5000  # the timeline cap (web/timeline.mjs MAX_CLIPS); server renders are capped lower in cut-route.mjs
MAX_TOTAL_MS = 60 * 60 * 1000
# Playback rates of shots and layers. FFmpeg's atempo takes 0.5..100 per filter, so slower rates chain two.
MIN_RATE, MAX_RATE = .25, 2
_STILL_FORMATS = {"image2", "png_pipe", "jpeg_pipe", "webp_pipe", "bmp_pipe", "tiff_pipe"}
_STILL_CODECS = {"png", "mjpeg", "webp", "bmp", "tiff", "jpegls", "jpeg2000"}
_LOG_TAIL = 2000
# Named colour grades (web/timeline.mjs GRADES), applied after framing.
GRADES = {
    "warm": "eq=gamma=1.07:contrast=1.025:saturation=1.09,colorbalance=rm=.024:gm=.005:bs=.012",
    "lift": "eq=gamma=1.19:contrast=1.025:saturation=1.08,colorbalance=rm=.025:bs=.022",
}
MAX_ZOOM = 4
MAX_GAIN = 200
MAX_FADE_MS = 10000


@dataclass(frozen=True)
class Cue:
    start_ms: int
    end_ms: int
    text: str
    direction: tuple[str, str] = ("dialogue", "lower")
    point: dict | None = None
    typography: dict | None = None


@dataclass(frozen=True)
class ShotPlan:
    index: int
    path: str
    start_ms: int
    frames: int
    focus_x: float
    fit: bool
    head_frames: int  # frames blended into the previous transition
    tail_frames: int  # frames blended into the next transition
    start_frame: int  # absolute frame where this shot begins in the output
    cues: tuple[Cue, ...]
    rate: float = 1.0
    camera: tuple[str, int, int, float] | None = None
    zoom: float = 1.0
    grade: str | None = None
    gain: int = 100  # percent of the shot's own audio; 0 = muted


@dataclass(frozen=True)
class TransitionPlan:
    kind: str
    xfade: str | None
    frames: int


@dataclass(frozen=True)
class CutPlan:
    width: int
    height: int
    portrait: bool
    preview: bool
    shots: tuple[ShotPlan, ...]
    transitions: tuple[TransitionPlan, ...]
    total_frames: int
    cues: tuple[Cue, ...] = field(default=())  # absolute, non-overlapping, frame-aligned

    fps: int = FPS
    quality: str = "standard"

    @property
    def samples_per_frame(self) -> int:
        return SAMPLE_RATE // self.fps

    @property
    def duration_ms(self) -> int:
        return _frames_to_ms(self.total_frames, self.fps)


def atempo(rate) -> str:
    """Pitch-preserving tempo filters for ``rate``, with a trailing comma, or "" at normal speed."""
    if rate == 1:
        return ""
    steps = []
    while rate < .5:
        steps.append("atempo=0.5")
        rate /= .5
    return "".join(f"{s}," for s in steps) + f"atempo={rate:.6g},"


def _ms_to_frames(ms: int, fps: int = FPS) -> int:
    return int(math.floor(ms * fps / 1000 + 0.5))


def _frames_to_ms(frames: int, fps: int = FPS) -> int:
    return int(math.floor(frames * 1000 / fps + 0.5))


def _seconds(frames: int, fps: int = FPS) -> str:
    return f"{frames / fps:.6f}"


def _is_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def output_size(*, portrait: bool, preview: bool, resolution: int = 1080) -> tuple[int, int]:
    if not _is_int(resolution) or resolution not in (720, 1080, 1440, 2160):
        raise ValueError("Invalid resolution")
    long_side, short_side = (960, 540) if preview else (resolution * 16 // 9, resolution)
    return (short_side, long_side) if portrait else (long_side, short_side)


def plan_cut(shots: list[dict], transitions: list[dict], *, portrait: bool = True, preview: bool = False,
             resolution: int = 1080, fps: int = FPS, quality: str = "standard") -> CutPlan:
    """Validate the request and compute frame-exact timing. Pure: touches no files."""
    if not _is_int(fps) or fps not in (24, 25, 30, 50, 60):
        raise ValueError("Invalid fps")
    if not isinstance(quality, str) or quality not in QUALITY_CRF:
        raise ValueError("Invalid quality")
    if not isinstance(shots, list) or not shots:
        raise ValueError("shots must be a non-empty list")
    if len(shots) > MAX_SHOTS:
        raise ValueError(f"At most {MAX_SHOTS} shots are supported")
    if not isinstance(transitions, list) or len(transitions) != len(shots) - 1:
        raise ValueError(f"Expected {len(shots) - 1} transitions for {len(shots)} shots")

    parsed = []
    for i, shot in enumerate(shots):
        if not isinstance(shot, dict):
            raise ValueError(f"Shot {i} must be an object")
        path = shot.get("path")
        if not isinstance(path, str) or not path or not os.path.isabs(path):
            raise ValueError(f"Shot {i}: path must be an absolute local path")
        start_ms = shot.get("startMs", 0)
        duration_ms = shot.get("durationMs")
        if not _is_int(start_ms) or start_ms < 0:
            raise ValueError(f"Shot {i}: startMs must be a non-negative integer")
        if not _is_int(duration_ms) or duration_ms <= 0:
            raise ValueError(f"Shot {i}: durationMs must be a positive integer")
        frames = _ms_to_frames(duration_ms, fps)
        if frames < 1:
            raise ValueError(f"Shot {i}: durationMs is shorter than one frame")
        focus_x = shot.get("focusX", 0.5)
        if isinstance(focus_x, bool) or not isinstance(focus_x, (int, float)) or not 0 <= focus_x <= 1:
            raise ValueError(f"Shot {i}: focusX must be between 0 and 1")
        parsed.append((path, start_ms, duration_ms, frames, float(focus_x), _parse_cues(i, shot.get("cues", []), duration_ms)))

    overlaps = []
    for i, transition in enumerate(transitions):
        if not isinstance(transition, dict):
            raise ValueError(f"Transition {i} must be an object")
        kind = transition.get("type")
        if kind not in TRANSITIONS:
            raise ValueError(f"Transition {i}: type must be one of {', '.join(TRANSITIONS)}")
        duration_ms = transition.get("durationMs", 0)
        if not _is_int(duration_ms):
            raise ValueError(f"Transition {i}: durationMs must be an integer")
        overlaps.append(duration_ms)
        if kind == "cut":
            if duration_ms != 0:
                raise ValueError(f"Transition {i}: a cut must have durationMs 0")
            continue
        if not MIN_TRANSITION_MS <= duration_ms <= MAX_TRANSITION_MS:
            raise ValueError(f"Transition {i}: durationMs must be {MIN_TRANSITION_MS}..{MAX_TRANSITION_MS}")
        shorter = min(parsed[i][2], parsed[i + 1][2])
        if duration_ms * 2 > shorter:
            raise ValueError(f"Transition {i}: durationMs must be at most half of the shorter adjacent shot ({shorter} ms)")

    timing = frame_rows([row[2] for row in parsed], overlaps, fps)
    plans_t = []
    for i, transition in enumerate(transitions):
        kind = transition["type"]
        frames = timing[i][2]
        if kind != "cut" and frames < 1:
            raise ValueError(f"Transition {i}: adjacent shots are too short for a transition")
        plans_t.append(TransitionPlan(kind, TRANSITIONS[kind], frames))

    shot_plans = []
    cursor = 0
    for i, (path, start_ms, _duration_ms, frames, focus_x, cues) in enumerate(parsed):
        head = plans_t[i - 1].frames if i > 0 else 0
        start_frame, frames, tail = timing[i]
        if frames < max(1, head+tail):
            raise ValueError("Shot is too short for its transitions")
        rate = shots[i].get("rate", 1)
        if type(rate) not in (int, float) or not MIN_RATE <= rate <= MAX_RATE:
            raise ValueError("Invalid playback rate")
        shot_plans.append(ShotPlan(i, path, start_ms, frames, focus_x, shots[i].get("fit") is True, head, tail, start_frame, cues, rate))
        cursor = start_frame + frames
    if _frames_to_ms(cursor, fps) > MAX_TOTAL_MS:
        raise ValueError("The cut is longer than one hour")

    shot_plans = [replace(plan, **shot_look(plan.index, shots[plan.index])) for plan in shot_plans]

    width, height = output_size(portrait=portrait, preview=preview, resolution=resolution)
    return CutPlan(width, height, bool(portrait), bool(preview), tuple(shot_plans), tuple(plans_t), cursor,
                   _absolute_cues(shot_plans, fps), fps, quality)


def shot_look(index: int, shot: dict) -> dict:
    """Validate the optional per-shot zoom, grade, mute and gain (web/timeline.mjs clipLookIssue)."""
    zoom = shot.get("zoom", 1)
    if type(zoom) not in (int, float) or not 1 <= zoom <= MAX_ZOOM:
        raise ValueError(f"Shot {index}: zoom must be 1..{MAX_ZOOM}")
    grade = shot.get("grade")
    if grade is not None and grade not in GRADES:
        raise ValueError(f"Shot {index}: unknown grade")
    muted, gain = shot.get("muted", False), shot.get("gain", 100)
    if type(muted) is not bool or not _is_int(gain) or not 0 <= gain <= MAX_GAIN:
        raise ValueError(f"Shot {index}: invalid audio settings")
    camera = None
    if "camera" in shot:
        move = shot["camera"]
        if not isinstance(move, dict):
            raise ValueError(f"Shot {index}: invalid camera")
        kind, origin, span = (move.get(key) for key in ("kind", "sourceMs", "spanMs"))
        travel = kind in ("pan", "tilt")
        start = move.get("from", 0)
        if (kind not in ("push", "pull", "snap", "pan", "tilt") or
                not _is_int(origin) or not 0 <= origin <= 604800000 or
                not _is_int(span) or not 0 < span <= 7200000 or
                travel != ("from" in move) or type(start) not in (float, int) or not 0 <= start <= 1):
            raise ValueError(f"Shot {index}: invalid camera")
        camera = (kind, origin, span, float(start))
    return {"camera": camera, "zoom": float(zoom), "grade": grade, "gain": 0 if muted else gain}


def fade_out(look) -> tuple[int, bool]:
    """End fade from look.fadeOutMs / look.fadeOutAudio: (ms, audio). 0 = none."""
    if not isinstance(look, dict) or look.get("fadeOutMs") is None:
        return 0, False
    ms, audio = look["fadeOutMs"], look.get("fadeOutAudio", False)
    if not _is_int(ms) or not 100 <= ms <= MAX_FADE_MS or type(audio) is not bool:
        raise ValueError("Invalid end fade")
    return ms, audio


def _fade_filters(plan, fade) -> tuple[str, str]:
    """Video and audio filters for the end fade, each with a leading comma, or empty."""
    ms, audio = fade
    if not ms:
        return "", ""
    total = plan.total_frames / plan.fps
    length = min(ms / 1000, total)
    start = total - length
    video = f",fade=t=out:st={start:.6f}:d={length:.6f}:color=black"
    return video, (f",afade=t=out:st={start:.6f}:d={length:.6f}" if audio else "")


def _moving_frame(shot: ShotPlan, w: int, h: int, x: float, y: float, fps: int) -> str:
    """One output frame per decoded frame. Match cameraFrame in web/src/clipLook.ts."""
    kind, origin, span, start = shot.camera

    def progress(frame):
        u = f"clip(({shot.start_ms-origin}+{frame}*{1000*shot.rate/fps:.9f})/{span},0,1)"
        return f"(1-pow(1-{u},3))" if kind == "snap" else f"({u}*{u}*(3-2*{u}))"

    def anchor(axis, end, frame):
        if kind != axis:
            return f"{end:.8f}"
        return f"({start:.8f}+({end-start:.8f})*{progress(frame)})"

    mix = progress("on")
    if kind == "pull":
        mix = f"(1-{mix})"
    z = f"{shot.zoom:.8f}" if kind in ("pan", "tilt") else f"1+{shot.zoom-1:.8f}*{mix}"
    # First cover the output aspect, then animate within it. Oversample small
    # outputs and use 4:4:4 so the crop origin does not jump by chroma pairs.
    scale = 2 if max(w, h) <= 1920 else 1
    a, b = w*scale, h*scale
    return (f"scale={a}:{b}:force_original_aspect_ratio=increase:flags=lanczos,format=yuv444p,"
            f"crop={a}:{b}:x='(iw-ow)*{anchor('pan', x, 'n')}':y='(ih-oh)*{anchor('tilt', y, 'n')}',"
            f"zoompan=z='{z}':x='(iw-iw/zoom)*{anchor('pan', x, 'on')}':"
            f"y='(ih-ih/zoom)*{anchor('tilt', y, 'on')}':d=1:s={w}x{h}:fps={fps}" + _grade(shot))


def _framing(shot: ShotPlan, w: int, h: int, x: float, y: float) -> str:
    """Fill the frame (times the shot's zoom), crop at the pan point, then grade."""
    native = filter_graph(0, w, h, (None, 'warm', 'lift').index(shot.grade), x, y, shot.zoom)
    if native:
        return native
    zw, zh = (w, h) if shot.zoom == 1 else (round(w * shot.zoom / 2) * 2, round(h * shot.zoom / 2) * 2)
    chain = (f"scale={zw}:{zh}:force_original_aspect_ratio=increase:flags=lanczos,"
             f"crop={w}:{h}:x=(iw-ow)*{x:.6f}:y=(ih-oh)*{y:.6f}")
    return chain + _grade(shot)


def _grade(shot: ShotPlan) -> str:
    return "," + GRADES[shot.grade] if shot.grade else ""


def _parse_cues(shot_index: int, cues: Any, duration_ms: int) -> tuple[Cue, ...]:
    if cues is None:
        return ()
    if not isinstance(cues, list):
        raise ValueError(f"Shot {shot_index}: cues must be a list")
    result = []
    for j, cue in enumerate(cues):
        if not isinstance(cue, dict):
            raise ValueError(f"Shot {shot_index} cue {j} must be an object")
        start, end, text = cue.get("startMs"), cue.get("endMs"), cue.get("text")
        if not _is_int(start) or not _is_int(end) or start < 0 or end <= start:
            raise ValueError(f"Shot {shot_index} cue {j}: need integer 0 <= startMs < endMs")
        if not isinstance(text, str):
            raise ValueError(f"Shot {shot_index} cue {j}: text must be a string")
        text = "\n".join(" ".join(line.split()) for line in text.strip().splitlines()).strip()
        end = min(end, duration_ms)
        if text and start < end:
            style = cue.get("direction", {})
            if not isinstance(style, dict):
                raise ValueError("Invalid caption direction")
            direction = (style.get("look", "dialogue"), style.get("placement", "lower"))
            if direction[0] not in ("dialogue", "emphasis", "aside") or direction[1] not in ("lower", "picture", "middle"):
                raise ValueError("Invalid caption direction")
            if cue.get("typography") is not None and not isinstance(cue["typography"], dict):
                raise ValueError("Invalid caption typography")
            result.append(Cue(start, end, text, direction, cue.get("point"), cue.get("typography")))
    return tuple(sorted(result, key=lambda c: (c.start_ms, c.end_ms)))


def _absolute_cues(shots: list[ShotPlan], fps: int = FPS) -> tuple[Cue, ...]:
    """Shift shot-relative cues onto the output timeline, frame-align and resolve overlaps.

    When two cues overlap (typically across a transition) the earlier one ends where the next begins.
    """
    rows = native_cues(shots, fps)
    if rows is not None:
        return tuple(replace(cue, start_ms=start, end_ms=end) for start, end, cue in rows)
    timed = []
    for shot in shots:
        offset_ms = shot.start_frame * 1000 / fps
        for cue in shot.cues:
            start = _ms_to_frames(offset_ms + cue.start_ms, fps)
            end = min(_ms_to_frames(offset_ms + cue.end_ms, fps), shot.start_frame + shot.frames)
            timed.append([start, end, cue.text, cue.direction, cue.point, cue.typography])
    timed.sort(key=lambda c: (c[0], c[1]))
    for current, following in zip(timed, timed[1:]):
        current[1] = min(current[1], following[0])
    return tuple(Cue(_frames_to_ms(s, fps), _frames_to_ms(e, fps), t, d, point, typography) for s, e, t, d, point, typography in timed if e > s)


# --------------------------------------------------------------------------- captions


@lru_cache(maxsize=8)
def _font(size: int):
    from PIL import ImageFont

    fallback = None
    for index in range(32):
        try:
            font = ImageFont.truetype(FONT_PATH, size, index=index)
        except OSError:
            break
        style = font.getname()[1].replace(" ", "").lower()
        if style == "bold":
            return font
        if fallback is None or style in ("semibold", "extrabold"):
            fallback = font
    if fallback is None:
        raise RuntimeError(f"Caption font unavailable: {FONT_PATH}")
    return fallback


def _text_width(font, text: str, stroke: int) -> float:
    return font.getlength(text) + 2 * stroke


def wrap_caption(text: str, font, max_width: float, stroke: int = 0) -> list[str]:
    """Greedy word wrap; words wider than a line (common in long Korean phrases) break by character."""
    lines: list[str] = []
    for paragraph in text.splitlines():
        current = ""
        for word in paragraph.split():
            candidate = f"{current} {word}" if current else word
            if _text_width(font, candidate, stroke) <= max_width:
                current = candidate
                continue
            if current:
                lines.append(current)
                current = ""
            if _text_width(font, word, stroke) <= max_width:
                current = word
                continue
            for char in word:
                if current and _text_width(font, current + char, stroke) > max_width:
                    lines.append(current)
                    current = char
                else:
                    current += char
        if current:
            lines.append(current)
    return lines


def _caption_layout(width: int, height: int, portrait: bool) -> tuple[int, float, float]:
    """Base font size, max line width and the y of the caption block's bottom edge."""
    if portrait:  # keep clear of the Shorts/Reels action rail and description at the bottom
        return dialogue_size(width), width * 0.84, height * 0.775
    return round(height * 0.058), width * 0.80, height * 0.915


def render_caption_image(text: str, width: int, height: int, *, portrait: bool, style="classic", safe=None):
    """Full-frame transparent RGBA image with the caption block drawn in the safe area."""
    from PIL import Image, ImageFilter

    base_size, max_width, bottom = _caption_layout(width, height, portrait)
    if style == "lyric":
        base_size = round(width * .062 * .84) if portrait else round(base_size * .84)
        bottom = height * (.745 if portrait else .88)
    center = width / 2
    if portrait and safe is not None:
        if not isinstance(safe, dict) or not all(type(safe.get(k)) in (int, float) and 0 <= safe[k] <= .39 for k in ("left","right","top","bottom")):
            raise ValueError("Invalid caption safe area")
        max_width = min(max_width, centered_width(width, safe["left"], safe["right"], .03))
        bottom = min(bottom, height * (1 - safe["bottom"] - .045))
    dialogue = portrait and style != "lyric"
    size = base_size
    while True:
        font = _font(size)
        stroke = max(2, round(size * 0.11))
        if dialogue:
            try:
                lines = balanced_lines(text, lambda line: _text_width(font, line, stroke), max_width)
                if not lines:
                    return Image.new("RGBA", (width, height))
                break
            except ValueError:
                # Keep long legacy cues renderable with three lines where they fit.
                if safe is not None:
                    raise
        lines = wrap_caption(text, font, max_width, stroke)
        if len(lines) <= 3 or size <= base_size * 0.65:
            break
        size = max(int(base_size * 0.65), int(size * 0.9))
    ascent, descent = font.getmetrics()
    line_height = round((ascent + descent) * 1.12)
    block_height = line_height * (len(lines) - 1) + ascent + descent + 2 * stroke
    top = max(int(height * 0.05), round(bottom - block_height))

    if portrait and safe is not None and (len(lines) > 3 or top < height * (safe["top"] + .035)):
        raise ValueError("Caption too long for safe area; split the cue")
    pad = stroke * 4
    layer_w = int(max(_text_width(font, line, stroke) for line in lines)) + 2 * pad
    layer_h = block_height + 2 * pad
    shadow = Image.new("RGBA", (layer_w, layer_h), (0, 0, 0, 0))
    text_layer = Image.new("RGBA", (layer_w, layer_h), (0, 0, 0, 0))
    shadow_draw, text_draw = caption_pen(shadow), caption_pen(text_layer)
    for n, line in enumerate(lines):
        position = (layer_w / 2, pad + stroke + n * line_height)
        shadow_draw.text(position, line, font=font, anchor="ma", fill=(0, 0, 0, 150),
                         stroke_width=stroke + 2, stroke_fill=(0, 0, 0, 150))
        text_draw.text(position, line, font=font, anchor="ma", fill=("#ffd5e8" if style=="lyric" else "white"),
                       stroke_width=stroke, stroke_fill=(14, 14, 20, 240))
        if style == "focus" and n == 0 and line.strip():
            word = line.split()[0]
            text_draw.text((position[0] - font.getlength(line) / 2, position[1]), word,
                           font=font, anchor="la", fill="#ffe458")
    shadow = shadow.filter(ImageFilter.GaussianBlur(max(1, size * 0.07)))
    frame = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    left = round(center - layer_w / 2)
    shadow_offset = max(1, round(size * 0.05))
    frame.alpha_composite(shadow, (max(0, left), max(0, top - pad + shadow_offset)))
    frame.alpha_composite(text_layer, (max(0, left), max(0, top - pad)))
    return frame


def _story_entries(entries,plan,work,look):
    """Split at title/credit changes, even during silent holds and long cues."""
    from PIL import Image
    from .social_frame import social_layer
    story=look['story']
    at=story.get('at')
    ending=story.get('ending','')
    if type(at)!=int or not 0<=at<=3600000 or not isinstance(ending,str) or len(ending)>70:
        raise ValueError("Invalid ending")
    events={shot.start_frame:credit for shot,credit in zip(plan.shots,story['credits'])}
    events[plan.shots[-1].start_frame+plan.shots[-1].frames]=''
    change=_ms_to_frames(at,plan.fps)
    boundaries=sorted(set(events)|{change})
    cursor=0
    result=[]
    for file,count in entries:
        end=cursor+count
        for stop in [p for p in boundaries if cursor<p<end]+[end]:
            if stop<=cursor: continue
            credit=events[max(k for k in events if k<=cursor)]
            title=ending if ending.strip() and cursor>=change else look.get('heading','')
            layer=social_layer((plan.width,plan.height),{**look,'heading':title,'credit':credit},'',_font)
            with Image.open(work/file) as fg:
                layer.alpha_composite(fg)
            name=f'story_{cursor}.png'
            layer.save(work/name,compress_level=2)
            result.append((name,stop-cursor))
            cursor=stop
    return result


def _write_caption_track(plan: CutPlan, work: Path, look=None, region=None) -> Path | None:
    from .social_frame import social_layer
    social = isinstance(look, dict) and look.get("style") in ("social","plain")
    story = look.get("story") if social and look.get("style")=="social" else None
    if not plan.cues and not (social and look.get("heading")) and not story:
        return None
    from PIL import Image

    look = look if isinstance(look, dict) else {}
    style, effect = look.get("style"), look.get("effect")
    blank = work / "cap_blank.png"
    size = (plan.width, plan.height)
    if story:
        if not isinstance(story,dict) or not isinstance(story.get("credits"),list) or len(story["credits"])!=len(plan.shots):
            raise ValueError("Invalid story credits")
        original=look
        look={**look,"heading":""}
    base = social_layer(size, look, "", _font) if social else Image.new("RGBA", size)
    base.save(blank, optimize=True)
    # FFmpeg's concat input must keep a fixed canvas. Determine a single
    # even-aligned overlay rectangle before expanding sparse PNGs to fps.
    crop = region is not None and not story and not look.get('heading')
    x0, y0, x1, y1 = plan.width, plan.height, 0, 0
    if social:
        effect = None
    entries: list[tuple[str, int]] = []  # (file, frames)
    cursor = 0
    rendered = {}
    for n, cue in enumerate(plan.cues):
        start, end = _ms_to_frames(cue.start_ms, plan.fps), _ms_to_frames(cue.end_ms, plan.fps)
        if start > cursor:
            entries.append((blank.name, start - cursor))
        name = f"cap_{n:04d}.png"
        # Reuse identical static images across cuts, never just by caption text.
        key = json.dumps((cue.text, cue.direction, cue.point, cue.typography), sort_keys=True)
        reused = rendered.get(key) if not story else None
        if reused:
            name = reused
        else:
            frame = social_layer(size, look, cue.text, _font, cue.direction, cue.point, cue.typography) if social else render_caption_image(cue.text, plan.width, plan.height, portrait=plan.portrait, style=style, safe=look.get("safe"))
            frame.save(work / name, compress_level=2)
            rendered[key] = name
            if crop and (box := frame.getbbox()):
                x0, y0 = min(x0, box[0]), min(y0, box[1])
                x1, y1 = max(x1, box[2]), max(y1, box[3])
        typography=cue.typography or {}
        motion=typography.get('intro') if social else effect
        animate=end-start>=round(.30*plan.fps)
        step_frames=max(1,round(.065*plan.fps))
        intro=3*step_frames if motion in ('pop','rise') and animate else 0
        exit_ms=typography.get('exitMs',120)
        if type(exit_ms) is not int or exit_ms not in (120,240,400,600):
            raise ValueError('Invalid caption fade length')
        outro=min(max(0,end-start-intro-1),round(exit_ms*plan.fps/1000)) if animate and typography.get('exit') else 0
        if intro or outro:
            crop = False  # moving outlines and shadows can exceed the static box
            if reused and not social:
                with Image.open(work / name) as saved:
                    frame = saved.copy()
            fg=social_layer(size,{**look,'heading':''},cue.text,_font,cue.direction,cue.point,cue.typography) if social else frame
            bounds=fg.getbbox()
            if not bounds:
                intro=outro=0
            else:
                left,top,right,bottom=bounds
                patch=fg.crop(bounds)
        for step in range(3 if intro else 0):
            anim=base.copy()
            if motion=='pop':
                scale=(.82,1.055,1.015)[step]
                w,h=max(1,round(patch.width*scale)),max(1,round(patch.height*scale))
                anim.alpha_composite(patch.resize((w,h),Image.Resampling.LANCZOS),((left+right-w)//2,(top+bottom-h)//2))
            else:
                p=patch.copy()
                p.putalpha(p.getchannel('A').point(lambda a:int(a*(.4+.27*step))))
                anim.alpha_composite(p,(left,top+round(plan.width*(.042,.018,.005)[step])))
            part=f'intro_{n}_{step}.png'
            anim.save(work/part,compress_level=2)
            entries.append((part,step_frames))
        entries.append((name,end-start-intro-outro))
        for step in range(outro):
            anim=base.copy()
            p=patch.copy()
            fraction=(outro-step)/(outro+1)
            if 'exitMs' in typography:
                fraction=fraction*fraction*(3-2*fraction)
            p.putalpha(p.getchannel('A').point(lambda a:int(a*fraction)))
            anim.alpha_composite(p,(left,top))
            part=f'out_{n}_{step}.png'
            anim.save(work/part,compress_level=2)
            entries.append((part,1))
        cursor = end
    if cursor < plan.total_frames:
        entries.append((blank.name, plan.total_frames - cursor))
    if story:
        entries=_story_entries(entries,plan,work,original)
    entries.append((blank.name, 1))  # the concat demuxer ignores the last entry's duration
    if crop and x0 < x1 and y0 < y1:
        x0, y0 = x0 & ~1, y0 & ~1
        x1, y1 = (x1 + 1) & ~1, (y1 + 1) & ~1
        if (x1-x0)*(y1-y0) < plan.width * plan.height * .8:
            region.extend((x0, y0, x1-x0, y1-y0))
    listing = work / "captions.ffconcat"
    listing.write_text("ffconcat version 1.0\n" + "".join(
        # image2 defaults to a 1/25 timebase, which would round cue edges off the output frame grid.
        f"file '{name}'\noption framerate {plan.fps}\nduration {_seconds(frames, plan.fps)}\n" for name, frames in entries))
    return listing


# --------------------------------------------------------------------------- ffmpeg


def _binary(path: str, name: str) -> str:
    if os.path.isfile(path) and os.access(path, os.X_OK):
        return path
    found = shutil.which(name)
    if not found:
        raise RuntimeError(f"{name} is not installed")
    return found


def _run(args: list[str], *, timeout: float, meter: bool = False) -> bytes:
    with tempfile.TemporaryFile() as stdout, tempfile.TemporaryFile() as stderr:
        code = run_encoder(args, stdout, stderr, timeout)
        if code is None:
            try:
                code = subprocess.run(args, stdin=subprocess.DEVNULL, stdout=stdout, stderr=stderr, timeout=timeout).returncode
            except subprocess.TimeoutExpired as exc:
                raise RuntimeError(f"{Path(args[0]).name} timed out after {int(timeout)} s") from exc
        if code:
            stderr.seek(max(0, stderr.seek(0, os.SEEK_END) - _LOG_TAIL))
            tail = stderr.read().decode(errors="replace").strip()
            raise RuntimeError(f"{Path(args[0]).name} failed ({code}): {tail}")
        if meter:
            # loudnorm writes its final JSON to stderr. Skip the input stream listing.
            stderr.seek(max(0, stderr.seek(0, os.SEEK_END) - 16384))
            return stderr.read()
        stdout.seek(0)
        return stdout.read(4 << 20)


def _probe(ffprobe: str, path: str) -> dict:
    try:
        data = json.loads(_run([ffprobe, "-v", "error", "-print_format", "json", "-show_format",
                                "-show_streams", "-protocol_whitelist", "file", "-format_whitelist", "mov,matroska_webm,matroska,image2,png_pipe,jpeg_pipe,webp_pipe,mjpeg", path], timeout=60))
    except (RuntimeError, ValueError) as exc:
        raise ValueError(f"Cannot read media {path}: {exc}") from exc
    streams = data.get("streams") or []
    video = next((s for s in streams if s.get("codec_type") == "video"), None)
    if video is None:
        raise ValueError(f"No image or video stream in {path}")
    format_names = set(((data.get("format") or {}).get("format_name") or "").split(","))
    if video.get("codec_name") == "gif":
        still = _probe_frames(video) <= 1
    else:
        still = bool(format_names & _STILL_FORMATS) and video.get("codec_name") in _STILL_CODECS
    try:
        duration = float((data.get("format") or {}).get("duration") or video.get("duration") or 0)
    except ValueError:
        duration = 0.0
    return {"still": still, "audio": any(s.get("codec_type") == "audio" for s in streams), "duration": duration}


def _probe_frames(stream: dict) -> int:
    try:
        return int(stream.get("nb_frames") or 2)
    except ValueError:
        return 2


def _x264(plan: CutPlan, final: bool) -> list[str]:
    if final:
        return ["-c:v", "libx264", "-preset", "veryfast" if plan.preview else "medium", "-crf", "26" if plan.preview else str(QUALITY_CRF[plan.quality]),
                "-profile:v", "high", "-pix_fmt", "yuv420p", "-tag:v", "avc1"]
    # Intermediates: near-transparent quality, fast, every piece starts on a keyframe.
    return ["-c:v", "libx264", "-preset", "ultrafast" if plan.preview else "veryfast", "-crf", "16" if plan.preview else "10",
            "-pix_fmt", "yuv420p", "-video_track_timescale", str(plan.fps * 1000)]


_PCM = ["-c:a", "pcm_f32le", "-ar", str(SAMPLE_RATE), "-ac", "2"]


def _reference_pieces(video, plan, shot, media, ranges):
    frames = shot.frames
    tempo = atempo(shot.rate)
    samples = frames * plan.samples_per_frame
    volume = f"volume={shot.gain / 100}," if shot.gain != 100 else ""
    if media["audio"] and not media["still"] and shot.gain:
        audio = (f"[0:a:0]asetpts=PTS-STARTPTS,aresample={SAMPLE_RATE}:async=1:first_pts=0,"
                 f"aformat=sample_fmts=flt:channel_layouts=stereo,{tempo}{volume}apad,atrim=end_sample={samples}")
    else:
        audio = f"anullsrc=r={SAMPLE_RATE}:cl=stereo,atrim=end_sample={samples}"

    n = len(ranges)
    graph = [f"{video},split={n}" + "".join(f"[v{k}]" for k in range(n)),
             f"{audio},asplit={n}" + "".join(f"[a{k}]" for k in range(n))]
    for k, (a, b) in enumerate(ranges.values()):
        graph.append(f"[v{k}]trim=start_frame={a}:end_frame={b},setpts=PTS-STARTPTS[vo{k}]")
        graph.append(f"[a{k}]atrim=start_sample={a * plan.samples_per_frame}:end_sample={b * plan.samples_per_frame},"
                     f"asetpts=PTS-STARTPTS[ao{k}]")
    return ";".join(graph)


def _shot_pieces(ffmpeg: str, plan: CutPlan, shot: ShotPlan, media: dict, work: Path, timeout: float, social=False, pan=None, story=None, batch=None) -> dict[str, Path]:
    """Normalize one shot and split it into head/body/tail pieces in a single decode."""
    frames, seconds = shot.frames, _seconds(shot.frames, plan.fps)
    if media["still"]:
        inputs = ["-loop", "1", "-framerate", str(plan.fps), "-t", seconds, "-i", shot.path]
    else:
        if media["duration"] and shot.start_ms / 1000 >= media["duration"]:
            raise ValueError(f"Shot {shot.index}: startMs is past the end of the video")
        inputs = ["-ss", f"{shot.start_ms / 1000:.3f}", "-t", str(float(seconds)*shot.rate), "-i", shot.path]
    w, h = plan.width, plan.height
    x,y=(.5,.41 if social else .5) if shot.fit else (shot.focus_x,.5)
    if pan is not None:
        if not isinstance(pan,dict) or any(type(pan.get(k)) not in (float,int) or not 0<=pan[k]<=1 for k in ('x','y')):
            raise ValueError("Invalid pan")
        x,y=pan['x'],pan['y']
    framing = (filter_graph(1, w, h, (None, 'warm', 'lift').index(shot.grade), x, y, shot.zoom) or
               f"scale={w}:{h}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos,"
               f"pad={w}:{h}:trunc((ow-iw)*{x:.6f}/2)*2:trunc((oh-ih)*{y:.6f}/2)*2:color=0x101017{_grade(shot)}" if shot.fit else
               _framing(shot, w, h, x, y))
    if shot.camera and not shot.fit:
        framing = _moving_frame(shot, w, w if story else h, x, y, plan.fps)
    if story:
        comic=story.get("comic") is True
        top=round(h*.2/2)*2 if comic else (h-w)//4*2
        bg='0xe6f1f6' if comic else 'black'
        if not shot.camera or shot.fit:
            framing = _framing(shot, w, w, x, y)
        framing=f"{framing},pad={w}:{h}:0:{top}:color={bg}"
    rate = 1 if media["still"] else shot.rate
    video = (f"[0:v:0]settb=AVTB,setpts=(PTS-STARTPTS)/{rate},fps={plan.fps},{framing},setsar=1,format=yuv420p,"
             f"tpad=stop_mode=clone:stop_duration={seconds},trim=end_frame={frames},setpts=PTS-STARTPTS")
    ranges = {"head": (0, shot.head_frames), "body": (shot.head_frames, frames - shot.tail_frames),
              "tail": (frames - shot.tail_frames, frames)}
    ranges = {name: r for name, r in ranges.items() if r[1] > r[0]}
    from .native_schedule import piece_filters
    suffix = piece_filters(shot, plan.fps, media["audio"] and not media["still"])
    graph = video + suffix if suffix else _reference_pieces(video, plan, shot, media, ranges)
    outputs: list[str] = []
    paths: dict[str, Path] = {}
    for k, name in enumerate(ranges):
        paths[name] = work / f"s{shot.index:04d}_{name}.mov"
        outputs += ["-map", f"[vo{k}]", "-map", f"[ao{k}]", *_x264(plan, False), *_PCM,
                    "-r", str(plan.fps), str(paths[name])]
    spec = (inputs, graph, outputs)
    if batch is None:
        _encode_group(ffmpeg, [spec], timeout)
    else:
        batch.append(spec)
    return paths


def _encode_group(ffmpeg, specs, timeout):
    """Group independent filter graphs without changing per-shot encoder settings."""
    inputs, filters, outputs = [], [], []
    for i, (args, graph, maps) in enumerate(specs):
        inputs.extend(args)
        # Only generated labels are rewritten, never file paths or user text.
        graph = graph.replace("[0:", f"[{i}:")
        labels = {"[vo0]": f"[video{i}]", "[ao0]": f"[audio{i}]"} if len(specs) > 1 else {}
        for label, name in labels.items():
            graph = graph.replace(label, name)
        filters.extend(["-filter_complex", graph])
        outputs.extend(labels.get(arg, arg) for arg in maps)
    _run([ffmpeg, "-nostdin", "-hide_banner", "-loglevel", "error", "-n",
          *inputs, *filters, *outputs], timeout=timeout)


def _groups(plan, sources, batch):
    group = []
    for shot in plan.shots:
        if sources[shot.index] != shot.index:
            continue
        short = batch and not (shot.head_frames or shot.tail_frames) and shot.frames * 3 <= plan.fps
        if not short or len(group) == 4:
            if group:
                yield group
                group = []
        if short:
            group.append(shot)
        else:
            yield [shot]
    if group:
        yield group


def _transition_piece(ffmpeg: str, plan: CutPlan, index: int, tail: Path, head: Path, work: Path,
                      timeout: float) -> Path:
    transition = plan.transitions[index]
    frames, seconds = transition.frames, _seconds(transition.frames, plan.fps)
    out = work / f"t{index:04d}.mov"
    mode = ("fade", "fadeblack", "wipeleft", "slideright").index(transition.xfade)
    graph = filter_graph(2, plan.fps, frames, mode) or (f"[0:v]fps={plan.fps},settb=1/{plan.fps}[x];[1:v]fps={plan.fps},settb=1/{plan.fps}[y];"
             f"[x][y]xfade=transition={transition.xfade}:duration={seconds}:offset=0,"
             f"trim=end_frame={frames},format=yuv420p[v];"
             f"[0:a][1:a]acrossfade=d={seconds}:c1=tri:c2=tri,apad,"
             f"atrim=end_sample={frames * plan.samples_per_frame}[a]")
    _run([ffmpeg, "-nostdin", "-hide_banner", "-loglevel", "error", "-n", "-i", str(tail), "-i", str(head),
          "-filter_complex", graph, "-map", "[v]", "-map", "[a]", *_x264(plan, False), *_PCM,
          "-r", str(plan.fps), str(out)], timeout=timeout)
    return out


def _gain_for_mix(ffmpeg: str, inputs: list[str], audio: str, timeout: float) -> float:
    """Measure the actual cut before AAC encoding. Use one static gain, no pumping."""
    scan = _run([ffmpeg, "-nostdin", "-hide_banner", "-nostats", *inputs,
                 "-filter_complex", audio + ",loudnorm=I=-15:TP=-2:LRA=11:print_format=json[meter]",
                 "-map", "[meter]", "-f", "null", "-"], timeout=timeout, meter=True)
    log = scan.decode(errors="replace")
    values = json.loads(log[log.rindex("{"):log.rindex("}") + 1])
    loudness, peak = float(values["input_i"]), float(values["input_tp"])
    if not math.isfinite(loudness) or not math.isfinite(peak):
        return 0.0
    return min(12.0, -15.0 - loudness, -2.0 - peak)


def _final_pass(ffmpeg: str, plan: CutPlan, pieces: list[Path], captions: Path | None, out: Path,
                timeout: float, music=None, normalize=False, layers=None, project=None, end_fade=(0, False), bounds=None, caption_region=()) -> None:
    listing = out.parent / "pieces.ffconcat"
    listing.write_text("ffconcat version 1.0\n" + "".join(f"file '{p.name}'\n" for p in pieces))
    inputs = ["-f", "concat", "-i", str(listing)]
    if music:
        music_inputs = ["-ss", str(music["startMs"] / 1000), "-protocol_whitelist", "file", "-format_whitelist", "mov", "-i", music["path"]]
        fade = min(0.5, plan.total_frames / plan.fps / 4)
        effects = f",afade=t=in:d=0.05,afade=t=out:st={plan.total_frames/plan.fps-fade}:d={fade}"
    else:
        music_inputs, effects = list(inputs), ""
    chain = (f"aresample={SAMPLE_RATE}:async=1:first_pts=0,aformat=sample_fmts=fltp:channel_layouts=stereo,"
             f"apad,atrim=end_sample={plan.total_frames * plan.samples_per_frame}" + effects)
    gain = _gain_for_mix(ffmpeg, music_inputs, "[0:a:0]" + chain, timeout) if normalize else 0.0
    if not normalize and effects:
        chain = chain.removesuffix(effects)
    video = f"[0:v]fps={plan.fps},format=yuv420p,setsar=1"
    tail_frames=plan.total_frames-plan.shots[-1].start_frame-plan.shots[-1].frames
    if tail_frames>0:
        video+=f",tpad=stop_mode=add:stop={tail_frames}:color=black"
    if captions is not None:
        inputs += ["-f", "concat", "-safe", "0", "-i", str(captions)]  # safe mode forbids "option" lines
    track = 0
    if music:
        track = 2 if captions is not None else 1
        inputs += music_inputs
    from .edit_layers import video_stack
    stack, top, layers = video_stack(inputs, plan, [] if layers is None else layers, project, plan.fps,
                                     lambda file: _probe(_binary(FFPROBE, "ffprobe"), file))
    graph = f"{video}[maincut]{stack}"
    if captions is not None:
        x = y = 0
        crop = ""
        if caption_region:
            x, y, width, height = caption_region
            crop = f"crop={width}:{height}:{x}:{y},"
        graph += (f";[1:v]{crop}fps={plan.fps},format=rgba[cap];"
                  f"{top}[cap]overlay={x}:{y}:eof_action=pass:format=auto,format=yuv420p[v]")
    else:
        graph += f";{top}null[v]"
    if music and out.suffix != ".mov" and not normalize and not layers and not end_fade[0] and not bounds:
        probe = _binary(FFPROBE, "ffprobe")
        info = json.loads(_run([probe,"-v","error","-protocol_whitelist","file","-format_whitelist","mov",
                                "-select_streams","a:0","-show_entries","stream=codec_name,duration","-of","json",music["path"]],timeout=30))
        stream = next(iter(info.get("streams", [])), {})
        if not stream or float(stream.get("duration") or 0) < (music["startMs"] + plan.duration_ms - 25)/1000:
            raise ValueError("Source track does not cover the cut")
        if stream.get("codec_name") == "aac":
            # Let the MP4 edit list skip partial AAC packets. No sample-rate conversion or gain.
            _run([ffmpeg, "-nostdin","-loglevel","error","-n", *inputs, "-filter_complex", graph,
                  "-map","[v]","-map",f"{track}:a:0","-t",_seconds(plan.total_frames, plan.fps),*_x264(plan, True),
                  "-r",str(plan.fps),"-c:a","copy","-use_editlist","1","-movflags","+faststart",str(out)],timeout=timeout)
            return
    graph += f";[{track}:a:0]{chain},volume={gain:.4f}dB[a]"
    from .edit_layers import compose
    graph, video_label, audio_label = compose(graph, inputs, plan, layers or [], project, out.parent, plan.fps)
    fade_video, fade_audio = _fade_filters(plan, end_fade)
    if fade_video:
        graph += f";{video_label}{fade_video[1:]}[faded]"
        video_label = "[faded]"
    if fade_audio:
        graph += f";{audio_label}{fade_audio[1:]}[fadeda]"
        audio_label = "[fadeda]"
    frames = plan.total_frames
    if bounds:
        first, stop = bounds
        frames = stop - first
        # Trim the composited streams to preserve transition phase, keyframes, music and captions.
        graph += f";{video_label}trim=start_frame={first}:end_frame={stop},setpts=PTS-STARTPTS[rangev]"
        graph += (f";{audio_label}aresample={SAMPLE_RATE},atrim=start_sample={first * plan.samples_per_frame}:"
                  f"end_sample={stop * plan.samples_per_frame},asetpts=PTS-STARTPTS[rangea]")
        video_label, audio_label = "[rangev]", "[rangea]"
    # Multiple animated layers can exceed the platform's per-argument size limit.
    filters = ['-filter_complex', graph]
    if len(graph.encode()) > 96000:
        script = out.parent / 'animated-filter-graph.txt'
        script.write_text(graph, encoding='utf-8')
        filters = ['-filter_complex_script', str(script)]

    pcm = out.suffix == ".mov"
    audio_codec = ["-c:a", "pcm_f32le"] if pcm else ["-c:a", "aac", "-b:a", "192k" if plan.preview else "320k"]

    def finish(codec, target):
        _run([ffmpeg, "-nostdin", "-hide_banner", "-loglevel", "error", "-n", *inputs, *filters,
              "-map", video_label, "-map", audio_label, "-frames:v", str(frames), *codec,
              "-r", str(plan.fps), *audio_codec,
              "-ar", str(SAMPLE_RATE), "-ac", "2", "-movflags", "+faststart", str(target)], timeout=timeout)

    if (plan.preview and isinstance(project, dict) and sys.platform == "darwin"
            and os.environ.get("NEKO_PREVIEW_ENCODER") == "videotoolbox"):
        candidate = out.with_name("hardware-preview" + out.suffix)
        try:
            finish(["-c:v", "h264_videotoolbox", "-allow_sw", "0", "-b:v", "4M",
                    "-pix_fmt", "yuv420p", "-tag:v", "avc1"], candidate)
        except RuntimeError as error:
            if "videotoolbox" not in str(error).lower():
                raise
        else:
            candidate.replace(out)
            return
    finish(_x264(plan, True), out)



def _publish(source: Path, output: Path) -> None:
    """Move the finished file into place, never replacing an existing file."""
    try:
        os.link(source, output)  # raises FileExistsError instead of replacing
    except FileExistsError:
        raise
    except OSError:  # filesystems without hard links
        with open(source, "rb") as src, open(output, "xb") as dst:
            shutil.copyfileobj(src, dst, 1 << 20)


def _piece_sources(shots, framing):
    """Map identical complete bodies to their first encode within this render only.

    Head and tail files are consumed by transitions, so never share those.
    Captions, layers and output position are applied after concatenation.
    """
    seen = {}
    for shot in shots:
        if shot.head_frames or shot.tail_frames:
            yield shot.index
            continue
        pan = framing[shot.index] if framing else None
        key = (replace(shot, index=0, start_frame=0, cues=()),
               json.dumps(pan, sort_keys=True) if pan is not None else None)
        yield seen.setdefault(key, shot.index)


def render_cut(shots: list[dict], transitions: list[dict], output: Path, *, portrait: bool = True,
               preview: bool = False, music=None, look=None, normalize=False, progress=None, local_media=None,
               resolution: int = 1080, fps: int = FPS, quality: str = "standard") -> dict:
    """Render ``shots`` joined by ``transitions`` into a new MP4 at ``output``.

    Returns the output path, size, duration and the caption cues as they appear on the output timeline.
    Raises ``ValueError`` for invalid requests and ``RuntimeError`` when FFmpeg fails.
    """
    output = Path(output)
    if output.suffix.lower() != ".mp4":
        raise ValueError("output must be an .mp4 path")
    if output.exists() or output.is_symlink():
        raise FileExistsError(f"Refusing to overwrite {output}")
    if not output.parent.is_dir():
        raise ValueError(f"Output directory does not exist: {output.parent}")
    plan = plan_cut(shots, transitions, portrait=portrait, preview=preview, resolution=resolution, fps=fps, quality=quality)
    ffmpeg, ffprobe = _binary(FFMPEG, "ffmpeg"), _binary(FFPROBE, "ffprobe")
    preview_size = look.get("previewResolution", 540) if preview and isinstance(look, dict) else 540
    if not _is_int(preview_size) or preview_size not in (360, 540, 720, 1080):
        raise ValueError("Invalid preview resolution")
    preview_long = preview_size * 16 // 9
    if preview:
        w, h = (preview_size, preview_long) if portrait else (preview_long, preview_size)
        plan = replace(plan, width=w, height=h)
    if isinstance(look,dict):
        aspect=look.get("sourceAspect")
        if aspect is not None:
            if type(aspect) not in (float,int) or not .25<=aspect<=4: raise ValueError("Invalid aspect")
            short=preview_size if preview else resolution
            w,h=(short,short/aspect) if aspect<1 else (short*aspect,short)
            factor=min(1,(preview_long if preview else 3840)/max(w,h))
            plan=replace(plan,width=round(w*factor/2)*2,height=round(h*factor/2)*2)
        duration=look.get('timelineMs')
        if duration is not None:
            if not _is_int(duration) or not 0<duration<=MAX_TOTAL_MS: raise ValueError('Invalid timeline duration')
            plan=replace(plan,total_frames=max(plan.total_frames,_ms_to_frames(duration,fps)))
    bounds = None
    if isinstance(look, dict) and "renderRange" in look:
        region = look["renderRange"]
        if not isinstance(region, dict):
            raise ValueError("Invalid render range")
        first, stop = region.get("startFrame"), region.get("endFrame")
        if not (_is_int(first) and _is_int(stop) and 0 <= first < stop <= plan.total_frames):
            raise ValueError("Invalid render range")
        bounds = first, stop
    peak = look.get("peakNormalize", False) if isinstance(look, dict) else False
    if type(peak) is not bool:
        raise ValueError("Invalid peak normalization")
    end_fade = fade_out(look)
    probed: dict[str, dict] = {}  # long edits reuse a few sources many times
    media = [probed.get(shot.path) or probed.setdefault(shot.path, _probe(ffprobe, shot.path)) for shot in plan.shots]
    framing=look.get("framing") if isinstance(look,dict) else None
    if framing is not None and (not isinstance(framing,list) or len(framing)!=len(plan.shots)):
        raise ValueError("Invalid framing")
    from .native_schedule import encoder_groups, window
    skipped = 0
    # Preserve public cue timestamps exactly, including fractional-frame rounding.
    original_cues, original_bounds = plan.cues, bounds
    # Keep absolute composition for time-dependent effects, end padding, or
    # whole-program gain analysis. Plain cuts can omit off-range encodes.
    if (bounds and local_media is not None and native_enabled() and not music
            and not normalize and not peak and not end_fade[0]
            and not any(t.frames for t in plan.transitions)
            and not any(look.get(k) for k in ('layers', 'story', 'heading'))
            and plan.total_frames == sum(s.frames for s in plan.shots)):
        for shot, info in zip(plan.shots, media):
            if not info['still'] and info['duration'] and shot.start_ms / 1000 >= info['duration']:
                raise ValueError(f"Shot {shot.index}: startMs is past the end of the video")
        plan, bounds, skipped = window(plan, bounds)
        media = media[skipped:skipped+len(plan.shots)]
        if framing:
            framing = framing[skipped:skipped+len(plan.shots)]
    # Generous per-step ceilings: a stuck process is killed instead of hanging the caller.
    step_timeout = 300 + 4 * max(s.frames for s in plan.shots) / plan.fps * (1 if preview else 3)
    final_timeout = 600 + 6 * plan.total_frames / plan.fps

    with tempfile.TemporaryDirectory(prefix=".cut-render-", dir=output.parent) as tmp:
        work = Path(tmp)
        caption_region = []
        captions = _write_caption_track(plan, work, look, caption_region)
        pieces: list[Path] = []
        previous_tail: Path | None = None
        social = portrait and isinstance(look, dict) and look.get("style") == "social"
        local = local_media is not None and native_enabled()
        sources = list(_piece_sources(plan.shots, framing)) if local else range(len(plan.shots))
        batch = (local and preview and plan.width * plan.height <= 1280 * 720
                 and os.environ.get("NEKO_RENDER_BATCH") != "0")
        groups = encoder_groups(plan, sources, batch, _groups)

        cache = None
        directory = os.environ.get("NEKO_PIECE_CACHE")
        if local and directory and local_media:
            from .piece_cache import PieceCache
            try:
                cache = PieceCache(directory, local_media, plan, ffmpeg, social,
                                   look.get("story") if social else None)
            except OSError:
                pass

        def encode(group):
            specs, results, writes = [], {}, {}
            for shot in group:
                pan = framing[shot.index] if framing else None
                if cache:
                    key = cache.key(shot, pan)
                    dest = work / f"s{shot.index:04d}_body.mov"
                    if cache.restore(key, dest):
                        results[shot.index] = {"body": dest}
                        continue
                    if key:
                        writes[key] = dest
                results[shot.index] = _shot_pieces(
                    ffmpeg, plan, shot, media[shot.index], work, step_timeout,
                    story=look.get("story") if social else None,
                    pan=pan, social=social,
                    batch=specs if len(group) > 1 else None)
            if specs:
                _encode_group(ffmpeg, specs, step_timeout)
            for key, dest in writes.items():
                cache.save(key, dest)
            return results

        parallel = (local_media is not None and len(plan.shots) > 1
                    and plan.width * plan.height <= 1920 * 1080 and parallel_enabled())
        from concurrent.futures import ThreadPoolExecutor
        from contextlib import nullcontext
        with ThreadPoolExecutor(max_workers=2) if parallel else nullcontext() as pool:
            pending, ready, bodies = [], {}, {}
            for shot in plan.shots:
                if progress:
                    progress(skipped + shot.index + 1)
                source = sources[shot.index]
                if source != shot.index:
                    parts = {"body": bodies[source]}
                else:
                    if not ready:
                        if pool:
                            while len(pending) < 2 and (group := next(groups, None)):
                                pending.append(pool.submit(encode, group))
                            ready = pending.pop(0).result()
                        else:
                            ready = encode(next(groups))
                    parts = ready.pop(shot.index)
                if shot.index > 0 and plan.transitions[shot.index - 1].frames:
                    pieces.append(_transition_piece(ffmpeg, plan, shot.index - 1, previous_tail, parts["head"],
                                                    work, step_timeout))
                    previous_tail.unlink()
                    parts["head"].unlink()
                if "body" in parts:
                    bodies[shot.index] = parts["body"]
                    pieces.append(parts["body"])
                previous_tail = parts.get("tail")
        if cache:
            cache.prune()
        result = work / "out.mp4"
        if progress:
            progress(0)
        mix = work / "mix.mov" if peak else result
        _final_pass(ffmpeg, plan, pieces, captions, mix, final_timeout, music, normalize and not peak, look.get("layers") if isinstance(look,dict) else None, local_media if local_media is not None else output.parent.parent.resolve(), end_fade, bounds, caption_region)
        if peak:
            from .peak_mix import normalize_mix
            levels = normalize_mix(ffmpeg, mix, result, "192k" if preview else "320k", _run, final_timeout)
        _publish(result, output)

    offset, end = (_frames_to_ms(n, plan.fps) for n in original_bounds) if original_bounds else (0, plan.duration_ms)
    duration = _frames_to_ms(bounds[1] - bounds[0], plan.fps) if bounds else plan.duration_ms
    return {
        **({"peak": levels} if peak else {}),
        "output": str(output),
        "width": plan.width,
        "height": plan.height,
        "fps": plan.fps,
        "quality": plan.quality,
        "durationMs": duration,
        "cues": [{"startMs": max(0, c.start_ms - offset), "endMs": min(duration, c.end_ms - offset), "text": c.text}
                 for c in original_cues if c.end_ms > offset and c.start_ms < end],
    }
