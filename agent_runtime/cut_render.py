"""Offline FFmpeg cut renderer: shots + transitions + burned Korean captions -> H.264/AAC MP4.

The work is split so no FFmpeg process holds more than two short clips at once:

1. Each shot is normalized (fps, size, crop, audio) and split into head / body / tail pieces,
   where head and tail are the frames that take part in the neighbouring transitions.
2. Each non-cut transition blends one tail with the next head (``xfade`` + ``acrossfade``).
3. The pieces are concatenated in a single linear pass that overlays a caption track built
   from Pillow-rendered PNGs and encodes the final file.

Every command runs without a shell, logs go to bounded temporary files, intermediates live in a
temporary directory next to the output and the result is linked into place without overwriting.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from functools import lru_cache
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from typing import Any

FPS = 30
SAMPLE_RATE = 48000
SAMPLES_PER_FRAME = SAMPLE_RATE // FPS
FONT_PATH = "/System/Library/Fonts/AppleSDGothicNeo.ttc"
FFMPEG = "/opt/homebrew/bin/ffmpeg"
FFPROBE = "/opt/homebrew/bin/ffprobe"

TRANSITIONS = {"cut": None, "dissolve": "fade", "black": "fadeblack", "wipeleft": "wipeleft", "slideright": "slideright"}
MIN_TRANSITION_MS = 100
MAX_TRANSITION_MS = 1500
MAX_SHOTS = 500
MAX_TOTAL_MS = 60 * 60 * 1000
_STILL_FORMATS = {"image2", "png_pipe", "jpeg_pipe", "webp_pipe", "bmp_pipe", "tiff_pipe"}
_STILL_CODECS = {"png", "mjpeg", "webp", "bmp", "tiff", "jpegls", "jpeg2000"}
_LOG_TAIL = 2000


@dataclass(frozen=True)
class Cue:
    start_ms: int
    end_ms: int
    text: str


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

    @property
    def duration_ms(self) -> int:
        return _frames_to_ms(self.total_frames)


def _ms_to_frames(ms: int) -> int:
    return int(math.floor(ms * FPS / 1000 + 0.5))


def _frames_to_ms(frames: int) -> int:
    return int(math.floor(frames * 1000 / FPS + 0.5))


def _seconds(frames: int) -> str:
    return f"{frames / FPS:.6f}"


def _is_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def output_size(*, portrait: bool, preview: bool) -> tuple[int, int]:
    long_side, short_side = (960, 540) if preview else (1920, 1080)
    return (short_side, long_side) if portrait else (long_side, short_side)


def plan_cut(shots: list[dict], transitions: list[dict], *, portrait: bool = True, preview: bool = False) -> CutPlan:
    """Validate the request and compute frame-exact timing. Pure: touches no files."""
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
        frames = _ms_to_frames(duration_ms)
        if frames < 1:
            raise ValueError(f"Shot {i}: durationMs is shorter than one frame")
        focus_x = shot.get("focusX", 0.5)
        if isinstance(focus_x, bool) or not isinstance(focus_x, (int, float)) or not 0 <= focus_x <= 1:
            raise ValueError(f"Shot {i}: focusX must be between 0 and 1")
        parsed.append((path, start_ms, duration_ms, frames, float(focus_x), _parse_cues(i, shot.get("cues", []), duration_ms)))

    plans_t = []
    for i, transition in enumerate(transitions):
        if not isinstance(transition, dict):
            raise ValueError(f"Transition {i} must be an object")
        kind = transition.get("type")
        if kind not in TRANSITIONS:
            raise ValueError(f"Transition {i}: type must be one of {', '.join(TRANSITIONS)}")
        duration_ms = transition.get("durationMs", 0)
        if not _is_int(duration_ms):
            raise ValueError(f"Transition {i}: durationMs must be an integer")
        if kind == "cut":
            if duration_ms != 0:
                raise ValueError(f"Transition {i}: a cut must have durationMs 0")
            plans_t.append(TransitionPlan(kind, None, 0))
            continue
        if not MIN_TRANSITION_MS <= duration_ms <= MAX_TRANSITION_MS:
            raise ValueError(f"Transition {i}: durationMs must be {MIN_TRANSITION_MS}..{MAX_TRANSITION_MS}")
        shorter = min(parsed[i][2], parsed[i + 1][2])
        if duration_ms * 2 > shorter:
            raise ValueError(f"Transition {i}: durationMs must be at most half of the shorter adjacent shot ({shorter} ms)")
        frames = min(max(1, _ms_to_frames(duration_ms)), parsed[i][3] // 2, parsed[i + 1][3] // 2)
        if frames < 1:
            raise ValueError(f"Transition {i}: adjacent shots are too short for a transition")
        plans_t.append(TransitionPlan(kind, TRANSITIONS[kind], frames))

    shot_plans = []
    cursor = 0
    for i, (path, start_ms, _duration_ms, frames, focus_x, cues) in enumerate(parsed):
        head = plans_t[i - 1].frames if i > 0 else 0
        tail = plans_t[i].frames if i < len(plans_t) else 0
        start_frame = cursor - head
        shot_plans.append(ShotPlan(i, path, start_ms, frames, focus_x, shots[i].get("fit") is True, head, tail, start_frame, cues))
        cursor = start_frame + frames
    if _frames_to_ms(cursor) > MAX_TOTAL_MS:
        raise ValueError("The cut is longer than one hour")

    width, height = output_size(portrait=portrait, preview=preview)
    return CutPlan(width, height, bool(portrait), bool(preview), tuple(shot_plans), tuple(plans_t), cursor,
                   _absolute_cues(shot_plans))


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
            result.append(Cue(start, end, text))
    return tuple(sorted(result, key=lambda c: (c.start_ms, c.end_ms)))


def _absolute_cues(shots: list[ShotPlan]) -> tuple[Cue, ...]:
    """Shift shot-relative cues onto the output timeline, frame-align and resolve overlaps.

    When two cues overlap (typically across a transition) the earlier one ends where the next begins.
    """
    timed = []
    for shot in shots:
        offset_ms = shot.start_frame * 1000 / FPS
        for cue in shot.cues:
            start = _ms_to_frames(offset_ms + cue.start_ms)
            end = min(_ms_to_frames(offset_ms + cue.end_ms), shot.start_frame + shot.frames)
            timed.append([start, end, cue.text])
    timed.sort(key=lambda c: (c[0], c[1]))
    for current, following in zip(timed, timed[1:]):
        current[1] = min(current[1], following[0])
    return tuple(Cue(_frames_to_ms(s), _frames_to_ms(e), t) for s, e, t in timed if e > s)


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
        return round(width * 0.062), width * 0.84, height * 0.775
    return round(height * 0.058), width * 0.80, height * 0.915


def render_caption_image(text: str, width: int, height: int, *, portrait: bool, style="classic"):
    """Full-frame transparent RGBA image with the caption block drawn in the safe area."""
    from PIL import Image, ImageDraw, ImageFilter

    base_size, max_width, bottom = _caption_layout(width, height, portrait)
    if style == "lyric":
        base_size = round(base_size * .84)
        bottom = height * (.745 if portrait else .88)
    size = base_size
    while True:
        font = _font(size)
        stroke = max(2, round(size * 0.11))
        lines = wrap_caption(text, font, max_width, stroke)
        if len(lines) <= 3 or size <= base_size * 0.65:
            break
        size = max(int(base_size * 0.65), int(size * 0.9))
    ascent, descent = font.getmetrics()
    line_height = round((ascent + descent) * 1.12)
    block_height = line_height * (len(lines) - 1) + ascent + descent + 2 * stroke
    top = max(int(height * 0.05), round(bottom - block_height))

    pad = stroke * 4
    layer_w = int(max(_text_width(font, line, stroke) for line in lines)) + 2 * pad
    layer_h = block_height + 2 * pad
    shadow = Image.new("RGBA", (layer_w, layer_h), (0, 0, 0, 0))
    text_layer = Image.new("RGBA", (layer_w, layer_h), (0, 0, 0, 0))
    shadow_draw, text_draw = ImageDraw.Draw(shadow), ImageDraw.Draw(text_layer)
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
    left = round((width - layer_w) / 2)
    shadow_offset = max(1, round(size * 0.05))
    frame.alpha_composite(shadow, (max(0, left), max(0, top - pad + shadow_offset)))
    frame.alpha_composite(text_layer, (max(0, left), max(0, top - pad)))
    return frame


def _write_caption_track(plan: CutPlan, work: Path, look=None) -> Path | None:
    if not plan.cues:
        return None
    from PIL import Image

    look = look if isinstance(look, dict) else {}
    style, effect = look.get("style"), look.get("effect")
    blank = work / "cap_blank.png"
    Image.new("RGBA", (plan.width, plan.height), (0, 0, 0, 0)).save(blank, optimize=True)
    entries: list[tuple[str, int]] = []  # (file, frames)
    cursor = 0
    for n, cue in enumerate(plan.cues):
        start, end = _ms_to_frames(cue.start_ms), _ms_to_frames(cue.end_ms)
        if start > cursor:
            entries.append((blank.name, start - cursor))
        name = f"cap_{n:04d}.png"
        frame = render_caption_image(cue.text, plan.width, plan.height, portrait=plan.portrait, style=style)
        frame.save(work / name, compress_level=2)
        intro = 6 if effect in ("pop", "rise") and end-start >= 9 else 0
        if intro:
            patch = frame.crop(frame.getbbox())
            left, top, right, bottom = frame.getbbox()
            for step in range(3):
                anim = Image.new("RGBA", frame.size)
                if effect == "pop":
                    scale = (.82, 1.055, 1.015)[step]
                    w, h = round(patch.width*scale), round(patch.height*scale)
                    anim.alpha_composite(patch.resize((w, h), Image.Resampling.LANCZOS),
                                         ((left+right-w)//2, (top+bottom-h)//2))
                else:
                    p = patch.copy()
                    p.putalpha(p.getchannel("A").point(lambda a: int(a*(.4+.27*step))))
                    anim.alpha_composite(p, (left, top+round(plan.height*(.025,.011,.003)[step])))
                part = f"intro_{n}_{step}.png"
                anim.save(work / part, compress_level=2)
                entries.append((part, 2))
        entries.append((name, end - start - intro))
        cursor = end
    if cursor < plan.total_frames:
        entries.append((blank.name, plan.total_frames - cursor))
    entries.append((blank.name, 1))  # the concat demuxer ignores the last entry's duration
    listing = work / "captions.ffconcat"
    listing.write_text("ffconcat version 1.0\n" + "".join(
        # image2 defaults to a 1/25 timebase, which would round cue edges off the 30 fps grid.
        f"file '{name}'\noption framerate {FPS}\nduration {_seconds(frames)}\n" for name, frames in entries))
    return listing


# --------------------------------------------------------------------------- ffmpeg


def _binary(path: str, name: str) -> str:
    if os.path.isfile(path) and os.access(path, os.X_OK):
        return path
    found = shutil.which(name)
    if not found:
        raise RuntimeError(f"{name} is not installed")
    return found


def _run(args: list[str], *, timeout: float) -> bytes:
    with tempfile.TemporaryFile() as stdout, tempfile.TemporaryFile() as stderr:
        try:
            result = subprocess.run(args, stdin=subprocess.DEVNULL, stdout=stdout, stderr=stderr, timeout=timeout)
        except subprocess.TimeoutExpired as exc:
            raise RuntimeError(f"{Path(args[0]).name} timed out after {int(timeout)} s") from exc
        if result.returncode:
            stderr.seek(max(0, stderr.seek(0, os.SEEK_END) - _LOG_TAIL))
            tail = stderr.read().decode(errors="replace").strip()
            raise RuntimeError(f"{Path(args[0]).name} failed ({result.returncode}): {tail}")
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


def _x264(preview: bool, final: bool) -> list[str]:
    if final:
        return ["-c:v", "libx264", "-preset", "veryfast" if preview else "medium", "-crf", "26" if preview else "19",
                "-profile:v", "high", "-pix_fmt", "yuv420p", "-tag:v", "avc1"]
    # Intermediates: near-transparent quality, fast, every piece starts on a keyframe.
    return ["-c:v", "libx264", "-preset", "ultrafast" if preview else "veryfast", "-crf", "16" if preview else "10",
            "-pix_fmt", "yuv420p", "-video_track_timescale", str(FPS * 1000)]


_PCM = ["-c:a", "pcm_f32le", "-ar", str(SAMPLE_RATE), "-ac", "2"]


def _shot_pieces(ffmpeg: str, plan: CutPlan, shot: ShotPlan, media: dict, work: Path, timeout: float) -> dict[str, Path]:
    """Normalize one shot and split it into head/body/tail pieces in a single decode."""
    frames, seconds = shot.frames, _seconds(shot.frames)
    if media["still"]:
        inputs = ["-loop", "1", "-framerate", str(FPS), "-t", seconds, "-i", shot.path]
    else:
        if media["duration"] and shot.start_ms / 1000 >= media["duration"]:
            raise ValueError(f"Shot {shot.index}: startMs is past the end of the video")
        inputs = ["-ss", f"{shot.start_ms / 1000:.3f}", "-t", seconds, "-i", shot.path]
    w, h = plan.width, plan.height
    framing = (f"scale={w}:{h}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos,"
               f"pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:color=0x101017" if shot.fit else
               f"scale={w}:{h}:force_original_aspect_ratio=increase:flags=lanczos,"
               f"crop={w}:{h}:x=(iw-ow)*{shot.focus_x:.4f}:y=(ih-oh)/2")
    video = (f"[0:v:0]setpts=PTS-STARTPTS,fps={FPS},{framing},setsar=1,format=yuv420p,"
             f"tpad=stop_mode=clone:stop_duration={seconds},trim=end_frame={frames},setpts=PTS-STARTPTS")
    samples = frames * SAMPLES_PER_FRAME
    if media["audio"] and not media["still"]:
        audio = (f"[0:a:0]asetpts=PTS-STARTPTS,aresample={SAMPLE_RATE}:async=1:first_pts=0,"
                 f"aformat=sample_fmts=flt:channel_layouts=stereo,apad,atrim=end_sample={samples}")
    else:
        audio = f"anullsrc=r={SAMPLE_RATE}:cl=stereo,atrim=end_sample={samples}"

    ranges = {"head": (0, shot.head_frames), "body": (shot.head_frames, frames - shot.tail_frames),
              "tail": (frames - shot.tail_frames, frames)}
    ranges = {name: r for name, r in ranges.items() if r[1] > r[0]}
    n = len(ranges)
    graph = [f"{video},split={n}" + "".join(f"[v{k}]" for k in range(n)),
             f"{audio},asplit={n}" + "".join(f"[a{k}]" for k in range(n))]
    outputs: list[str] = []
    paths: dict[str, Path] = {}
    for k, (name, (a, b)) in enumerate(ranges.items()):
        graph.append(f"[v{k}]trim=start_frame={a}:end_frame={b},setpts=PTS-STARTPTS[vo{k}]")
        graph.append(f"[a{k}]atrim=start_sample={a * SAMPLES_PER_FRAME}:end_sample={b * SAMPLES_PER_FRAME},"
                     f"asetpts=PTS-STARTPTS[ao{k}]")
        paths[name] = work / f"s{shot.index:04d}_{name}.mov"
        outputs += ["-map", f"[vo{k}]", "-map", f"[ao{k}]", *_x264(plan.preview, False), *_PCM,
                    "-r", str(FPS), str(paths[name])]
    _run([ffmpeg, "-nostdin", "-hide_banner", "-loglevel", "error", "-n", *inputs,
          "-filter_complex", ";".join(graph), *outputs], timeout=timeout)
    return paths


def _transition_piece(ffmpeg: str, plan: CutPlan, index: int, tail: Path, head: Path, work: Path,
                      timeout: float) -> Path:
    transition = plan.transitions[index]
    frames, seconds = transition.frames, _seconds(transition.frames)
    out = work / f"t{index:04d}.mov"
    graph = (f"[0:v]fps={FPS},settb=1/{FPS}[x];[1:v]fps={FPS},settb=1/{FPS}[y];"
             f"[x][y]xfade=transition={transition.xfade}:duration={seconds}:offset=0,"
             f"trim=end_frame={frames},format=yuv420p[v];"
             f"[0:a][1:a]acrossfade=d={seconds}:c1=tri:c2=tri,apad,"
             f"atrim=end_sample={frames * SAMPLES_PER_FRAME}[a]")
    _run([ffmpeg, "-nostdin", "-hide_banner", "-loglevel", "error", "-n", "-i", str(tail), "-i", str(head),
          "-filter_complex", graph, "-map", "[v]", "-map", "[a]", *_x264(plan.preview, False), *_PCM,
          "-r", str(FPS), str(out)], timeout=timeout)
    return out


def _gain_for_mix(ffmpeg: str, inputs: list[str], audio: str, timeout: float) -> float:
    """Measure the actual cut before AAC encoding. Use one static gain, no pumping."""
    scan = subprocess.run([ffmpeg, "-nostdin", "-hide_banner", "-nostats", *inputs,
                           "-filter_complex", audio + ",loudnorm=I=-15:TP=-2:LRA=11:print_format=json[meter]",
                           "-map", "[meter]", "-f", "null", "-"], stdin=subprocess.DEVNULL,
                          stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, timeout=timeout, check=True)
    log = scan.stderr.decode(errors="replace")
    values = json.loads(log[log.rindex("{"):log.rindex("}") + 1])
    loudness, peak = float(values["input_i"]), float(values["input_tp"])
    if not math.isfinite(loudness) or not math.isfinite(peak):
        return 0.0
    return min(12.0, -15.0 - loudness, -2.0 - peak)


def _final_pass(ffmpeg: str, plan: CutPlan, pieces: list[Path], captions: Path | None, out: Path,
                timeout: float, music=None, normalize=False) -> None:
    listing = out.parent / "pieces.ffconcat"
    listing.write_text("ffconcat version 1.0\n" + "".join(f"file '{p.name}'\n" for p in pieces))
    inputs = ["-f", "concat", "-i", str(listing)]
    if music:
        music_inputs = ["-ss", str(music["startMs"] / 1000), "-protocol_whitelist", "file", "-format_whitelist", "mov", "-i", music["path"]]
        fade = min(0.5, plan.total_frames / FPS / 4)
        effects = f",afade=t=in:d=0.05,afade=t=out:st={plan.total_frames/FPS-fade}:d={fade}"
    else:
        music_inputs, effects = list(inputs), ""
    chain = (f"aresample={SAMPLE_RATE}:async=1:first_pts=0,aformat=sample_fmts=fltp:channel_layouts=stereo,"
             f"apad,atrim=end_sample={plan.total_frames * SAMPLES_PER_FRAME}" + effects)
    gain = _gain_for_mix(ffmpeg, music_inputs, "[0:a:0]" + chain, timeout) if normalize else 0.0
    if not normalize and effects:
        chain = chain.removesuffix(effects)
    video = f"[0:v]fps={FPS},format=yuv420p,setsar=1"
    if captions is not None:
        inputs += ["-f", "concat", "-safe", "0", "-i", str(captions)]  # safe mode forbids "option" lines
        graph = (f"{video}[base];[1:v]fps={FPS},format=rgba[cap];"
                 f"[base][cap]overlay=0:0:eof_action=pass:format=auto,format=yuv420p[v]")
    else:
        graph = f"{video}[v]"
    track = 0
    if music:
        track = 2 if captions is not None else 1
        inputs += music_inputs
    if music and not normalize:
        probe = _binary(FFPROBE, "ffprobe")
        info = json.loads(_run([probe,"-v","error","-protocol_whitelist","file","-format_whitelist","mov",
                                "-select_streams","a:0","-show_entries","stream=codec_name,duration","-of","json",music["path"]],timeout=30))
        stream = next(iter(info.get("streams", [])), {})
        if not stream or float(stream.get("duration") or 0) < (music["startMs"] + plan.duration_ms - 25)/1000:
            raise ValueError("Source track does not cover the cut")
        if stream.get("codec_name") == "aac":
            # Let the MP4 edit list skip partial AAC packets. No sample-rate conversion or gain.
            _run([ffmpeg, "-nostdin","-loglevel","error","-n", *inputs, "-filter_complex", graph,
                  "-map","[v]","-map",f"{track}:a:0","-t",_seconds(plan.total_frames),*_x264(plan.preview, True),
                  "-r",str(FPS),"-c:a","copy","-use_editlist","1","-movflags","+faststart",str(out)],timeout=timeout)
            return
    graph += f";[{track}:a:0]{chain},volume={gain:.4f}dB[a]"
    _run([ffmpeg, "-nostdin", "-hide_banner", "-loglevel", "error", "-n", *inputs, "-filter_complex", graph,
          "-map", "[v]", "-map", "[a]", "-frames:v", str(plan.total_frames), *_x264(plan.preview, True),
          "-r", str(FPS), "-c:a", "aac", "-b:a", "192k" if plan.preview else "320k", "-ar", str(SAMPLE_RATE),
          "-ac", "2", "-movflags", "+faststart", str(out)], timeout=timeout)


def _publish(source: Path, output: Path) -> None:
    """Move the finished file into place, never replacing an existing file."""
    try:
        os.link(source, output)  # raises FileExistsError instead of replacing
    except FileExistsError:
        raise
    except OSError:  # filesystems without hard links
        with open(source, "rb") as src, open(output, "xb") as dst:
            shutil.copyfileobj(src, dst, 1 << 20)


def render_cut(shots: list[dict], transitions: list[dict], output: Path, *, portrait: bool = True,
               preview: bool = False, music=None, look=None, normalize=False) -> dict:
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
    plan = plan_cut(shots, transitions, portrait=portrait, preview=preview)
    ffmpeg, ffprobe = _binary(FFMPEG, "ffmpeg"), _binary(FFPROBE, "ffprobe")
    media = [_probe(ffprobe, shot.path) for shot in plan.shots]
    # Generous per-step ceilings: a stuck process is killed instead of hanging the caller.
    step_timeout = 300 + 4 * max(s.frames for s in plan.shots) / FPS * (1 if preview else 3)
    final_timeout = 600 + 6 * plan.total_frames / FPS

    with tempfile.TemporaryDirectory(prefix=".cut-render-", dir=output.parent) as tmp:
        work = Path(tmp)
        captions = _write_caption_track(plan, work, look)
        pieces: list[Path] = []
        previous_tail: Path | None = None
        for shot, info in zip(plan.shots, media):
            parts = _shot_pieces(ffmpeg, plan, shot, info, work, step_timeout)
            if shot.index > 0 and plan.transitions[shot.index - 1].frames:
                pieces.append(_transition_piece(ffmpeg, plan, shot.index - 1, previous_tail, parts["head"],
                                                work, step_timeout))
                previous_tail.unlink()
                parts["head"].unlink()
            if "body" in parts:
                pieces.append(parts["body"])
            previous_tail = parts.get("tail")
        result = work / "out.mp4"
        _final_pass(ffmpeg, plan, pieces, captions, result, final_timeout, music, normalize)
        _publish(result, output)

    return {
        "output": str(output),
        "width": plan.width,
        "height": plan.height,
        "fps": FPS,
        "durationMs": plan.duration_ms,
        "cues": [{"startMs": c.start_ms, "endMs": c.end_ms, "text": c.text} for c in plan.cues],
    }
