import json
import os
import subprocess

import pytest

from agent_runtime import cut_render
from agent_runtime.cut_render import plan_cut, render_cut

HAS_FFMPEG = os.access(cut_render.FFMPEG, os.X_OK) and os.access(cut_render.FFPROBE, os.X_OK)
needs_ffmpeg = pytest.mark.skipif(not HAS_FFMPEG, reason="Homebrew ffmpeg/ffprobe not installed")


def shot(duration=1000, **extra):
    return {"path": "/media/clip.mp4", "startMs": 0, "durationMs": duration, "cues": [], **extra}


# ----------------------------------------------------------------------------- pure planning


def test_plan_overlaps_transitions_including_black():
    plan = plan_cut([shot(1000), shot(2000), shot(1000)],
                    [{"type": "black", "durationMs": 300}, {"type": "cut", "durationMs": 0}])
    assert (plan.width, plan.height) == (1080, 1920)
    assert plan.total_frames == 30 + 60 + 30 - 9
    assert [s.start_frame for s in plan.shots] == [0, 21, 81]
    assert [(s.head_frames, s.tail_frames) for s in plan.shots] == [(0, 9), (9, 0), (0, 0)]
    assert plan.transitions[0].xfade == "fadeblack"
    assert plan.duration_ms == 3700


@pytest.mark.parametrize(("portrait", "preview", "size"), [
    (True, False, (1080, 1920)), (False, False, (1920, 1080)), (True, True, (540, 960)), (False, True, (960, 540)),
])
def test_output_sizes(portrait, preview, size):
    plan = plan_cut([shot()], [], portrait=portrait, preview=preview)
    assert (plan.width, plan.height) == size


def test_cues_move_to_output_timeline_and_never_overlap():
    plan = plan_cut(
        [shot(1000, cues=[{"startMs": 0, "endMs": 1000, "text": "  첫  번째\n 줄 "}]),
         shot(1000, cues=[{"startMs": 0, "endMs": 400, "text": "둘"}, {"startMs": 900, "endMs": 5000, "text": "끝"},
                          {"startMs": 100, "endMs": 200, "text": "   "}])],
        [{"type": "dissolve", "durationMs": 400}])
    assert [(c.start_ms, c.end_ms, c.text) for c in plan.cues] == [
        (0, 600, "첫 번째\n줄"),  # truncated where the next shot's cue starts inside the dissolve
        (600, 1000, "둘"),
        (1500, 1600, "끝"),  # clipped to the shot end
    ]


@pytest.mark.parametrize(("shots", "transitions", "message"), [
    ([], [], "non-empty"),
    ([shot(), shot()], [], "Expected 1 transitions"),
    ([shot(path="relative.mp4")], [], "absolute"),
    ([shot(0)], [], "positive"),
    ([shot(durationMs=True)], [], "positive"),
    ([shot(startMs=-1)], [], "startMs"),
    ([shot(focusX=1.5)], [], "focusX"),
    ([shot(), shot()], [{"type": "cut", "durationMs": 100}], "cut must have"),
    ([shot(), shot()], [{"type": "spin", "durationMs": 300}], "type must be"),
    ([shot(), shot()], [{"type": "dissolve", "durationMs": 50}], "100..1500"),
    ([shot(4000), shot(4000)], [{"type": "dissolve", "durationMs": 1600}], "100..1500"),
    ([shot(1000), shot(500)], [{"type": "wipeleft", "durationMs": 300}], "half of the shorter"),
    ([shot(cues=[{"startMs": 500, "endMs": 500, "text": "x"}])], [], "startMs < endMs"),
    ([shot(cues=[{"startMs": 0, "endMs": 100, "text": 3}])], [], "text"),
])
def test_plan_rejects_invalid_requests(shots, transitions, message):
    with pytest.raises(ValueError, match=message):
        plan_cut(shots, transitions)


def test_render_refuses_existing_or_non_mp4_output(tmp_path):
    existing = tmp_path / "taken.mp4"
    existing.write_bytes(b"keep")
    with pytest.raises(FileExistsError):
        render_cut([shot()], [], existing)
    assert existing.read_bytes() == b"keep"
    with pytest.raises(ValueError, match="mp4"):
        render_cut([shot()], [], tmp_path / "out.mov")
    with pytest.raises(ValueError, match="directory"):
        render_cut([shot()], [], tmp_path / "missing" / "out.mp4")


def test_caption_wrap_and_image_stay_inside_safe_area():
    pytest.importorskip("PIL")
    if not os.path.exists(cut_render.FONT_PATH):
        pytest.skip("AppleSDGothicNeo is macOS only")
    font = cut_render._font(60)
    assert font.getname()[1].replace(" ", "").lower() == "bold"
    text = "오늘 밤 우리는 아무도 모르는 길을 따라 끝까지 걸어가기로 했다 정말로아주아주아주아주아주긴단어"
    lines = cut_render.wrap_caption(text, font, 700, 6)
    assert len(lines) > 1
    assert all(cut_render._text_width(font, line, 6) <= 700 for line in lines)
    assert "".join(lines).replace(" ", "") == text.replace(" ", "")

    image = cut_render.render_caption_image(text, 1080, 1920, portrait=True)
    left, top, right, bottom = image.getchannel("A").getbbox()
    assert left >= 1080 * 0.05 and right <= 1080 * 0.95
    assert bottom <= 1920 * 0.80 and top >= 1920 * 0.4
    landscape = cut_render.render_caption_image("짧은 자막", 1920, 1080, portrait=False)
    assert landscape.getchannel("A").getbbox()[3] <= 1080 * 0.95


# ----------------------------------------------------------------------------- real FFmpeg smoke


def ffmpeg(*args):
    subprocess.run([cut_render.FFMPEG, "-nostdin", "-v", "error", "-y", *args], check=True)


def probe(path):
    out = subprocess.run([cut_render.FFPROBE, "-v", "error", "-count_frames", "-print_format", "json",
                          "-show_streams", "-show_format", str(path)], check=True, capture_output=True).stdout
    data = json.loads(out)
    video = next(s for s in data["streams"] if s["codec_type"] == "video")
    audio = next(s for s in data["streams"] if s["codec_type"] == "audio")
    return video, audio


def pixel(path, frame, x, y):
    out = subprocess.run([cut_render.FFMPEG, "-v", "error", "-i", str(path), "-vf",
                          f"select=eq(n\\,{frame}),crop=2:2:{x}:{y}", "-frames:v", "1", "-f", "rawvideo",
                          "-pix_fmt", "rgb24", "-"], check=True, capture_output=True).stdout
    return tuple(out[:3])


@pytest.fixture(scope="module")
def media(tmp_path_factory):
    if not HAS_FFMPEG:
        pytest.skip("Homebrew ffmpeg/ffprobe not installed")
    root = tmp_path_factory.mktemp("media")
    ffmpeg("-f", "lavfi", "-i", "testsrc2=s=640x360:r=24:d=2", "-f", "lavfi", "-i", "sine=f=440:d=2",
           "-shortest", "-c:v", "libx264", "-c:a", "aac", str(root / "talk.mp4"))
    ffmpeg("-f", "lavfi", "-i", "color=c=blue:s=300x500:r=25:d=0.5", "-c:v", "libx264", str(root / "short_silent.mp4"))
    ffmpeg("-f", "lavfi", "-i", "color=c=red:s=800x600", "-frames:v", "1", str(root / "still.png"))
    return root


@needs_ffmpeg
def test_render_mixed_sources_with_every_transition(media, tmp_path):
    shots = [
        {"path": str(media / "talk.mp4"), "startMs": 500, "durationMs": 1200, "cues": []},
        {"path": str(media / "short_silent.mp4"), "startMs": 0, "durationMs": 1600, "focusX": 0, "cues": []},
        {"path": str(media / "still.png"), "startMs": 0, "durationMs": 1000, "cues": []},
        {"path": str(media / "talk.mp4"), "startMs": 0, "durationMs": 1000, "cues": []},
        {"path": str(media / "still.png"), "startMs": 0, "durationMs": 800, "cues": []},
        {"path": str(media / "talk.mp4"), "startMs": 1000, "durationMs": 900, "cues": []},
    ]
    transitions = [{"type": "dissolve", "durationMs": 400}, {"type": "black", "durationMs": 300},
                   {"type": "cut", "durationMs": 0}, {"type": "wipeleft", "durationMs": 300},
                   {"type": "slideright", "durationMs": 400}]
    out = tmp_path / "cut.mp4"
    result = render_cut(shots, transitions, out, preview=True)

    assert result["durationMs"] == 6500 - 1400
    video, audio = probe(out)
    assert (video["codec_name"], video["width"], video["height"], video["r_frame_rate"]) == ("h264", 540, 960, "30/1")
    assert int(video["nb_read_frames"]) == 153
    assert (audio["codec_name"], audio["sample_rate"], audio["channels"]) == ("aac", "48000", 2)
    assert abs(float(audio["duration"]) - 5.1) < 0.05
    # The 0.5 s silent clip is padded with its last frame to fill 1.6 s.
    assert pixel(out, 60, 270, 480)[2] > 200
    assert [p.name for p in tmp_path.iterdir()] == ["cut.mp4"]  # temporary work is removed

    with pytest.raises(FileExistsError):
        render_cut(shots, transitions, out, preview=True)


@needs_ffmpeg
def test_render_landscape_full_size_single_still(media, tmp_path):
    out = tmp_path / "wide.mp4"
    render_cut([{"path": str(media / "still.png"), "durationMs": 500, "cues": []}], [], out, portrait=False)
    video, audio = probe(out)
    assert (video["width"], video["height"], int(video["nb_read_frames"])) == (1920, 1080, 15)
    assert audio["codec_name"] == "aac"


@needs_ffmpeg
def test_render_rejects_trim_past_video_end_and_cleans_up(media, tmp_path):
    with pytest.raises(ValueError, match="past the end"):
        render_cut([{"path": str(media / "talk.mp4"), "startMs": 5000, "durationMs": 500}], [], tmp_path / "x.mp4")
    assert list(tmp_path.iterdir()) == []


@needs_ffmpeg
def test_render_burns_frame_exact_korean_captions(media, tmp_path):
    pytest.importorskip("PIL")
    if not os.path.exists(cut_render.FONT_PATH):
        pytest.skip("AppleSDGothicNeo is macOS only")
    shots = [
        {"path": str(media / "still.png"), "durationMs": 1000,
         "cues": [{"startMs": 300, "endMs": 600, "text": "안녕하세요, 반가워요"}]},
        {"path": str(media / "still.png"), "durationMs": 1000,
         "cues": [{"startMs": 0, "endMs": 500, "text": "두 번째 자막은 조금 더 길게 써서 줄바꿈이 되는지 확인합니다"}]},
    ]
    out = tmp_path / "captions.mp4"
    result = render_cut(shots, [{"type": "dissolve", "durationMs": 200}], out, preview=True)
    assert [(c["startMs"], c["endMs"]) for c in result["cues"]] == [(300, 600), (800, 1300)]

    # Sample a whole caption band: any near-white pixel means the caption is on screen.
    def caption_visible(frame):
        raw = subprocess.run([cut_render.FFMPEG, "-v", "error", "-i", str(out), "-vf",
                              f"select=eq(n\\,{frame}),crop=540:300:0:450", "-frames:v", "1", "-f", "rawvideo",
                              "-pix_fmt", "rgb24", "-"], check=True, capture_output=True).stdout
        return any(min(raw[i:i + 3]) > 220 for i in range(0, len(raw), 3))

    assert [caption_visible(n) for n in (8, 9, 17, 18, 23, 24, 38, 39)] == [
        False, True, True, False, False, True, True, False]


def test_atempo_chains_below_half_speed():
    assert cut_render.atempo(1) == ""
    assert cut_render.atempo(1.5) == "atempo=1.5,"
    assert cut_render.atempo(0.5) == "atempo=0.5,"
    assert cut_render.atempo(0.34) == "atempo=0.5,atempo=0.68,"
    assert cut_render.atempo(0.25) == "atempo=0.5,atempo=0.5,"
    plan = plan_cut([shot(rate=0.25)], [])
    assert plan.shots[0].rate == 0.25
    with pytest.raises(ValueError, match="playback rate"):
        plan_cut([shot(rate=0.2)], [])


@needs_ffmpeg
def test_render_slow_motion_below_half_speed_keeps_sound(media, tmp_path):
    out = tmp_path / "slow.mp4"
    # 0.34x: 2 s of output reads 0.68 s of the source; the sound is stretched, not muted.
    result = render_cut([{"path": str(media / "talk.mp4"), "startMs": 0, "durationMs": 2000, "rate": 0.34, "cues": []}], [], out, preview=True)
    assert result["durationMs"] == 2000
    video, audio = probe(out)
    assert int(video["nb_read_frames"]) == 60
    assert abs(float(audio["duration"]) - 2.0) < 0.05
    level = subprocess.run([cut_render.FFMPEG, "-v", "info", "-i", str(out), "-af", "volumedetect", "-f", "null", "-"],
                           capture_output=True, text=True).stderr
    assert float(level.split("mean_volume:")[1].split("dB")[0]) > -40
