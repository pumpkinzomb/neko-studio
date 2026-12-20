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


# ----------------------------------------------------------------------------- clip look: zoom, grade, audio, end fade


def test_plan_reads_zoom_grade_and_clip_audio():
    plan = plan_cut([shot(zoom=1.385, grade="warm", muted=True), shot(gain=40), shot()], [{"type": "cut", "durationMs": 0}] * 2)
    assert [(s.zoom, s.grade, s.gain) for s in plan.shots] == [(1.385, "warm", 0), (1.0, None, 40), (1.0, None, 100)]


@pytest.mark.parametrize("extra", [{"zoom": 0.9}, {"zoom": 4.5}, {"zoom": "2"}, {"grade": "peach"}, {"muted": 1},
                                   {"gain": 201}, {"gain": -1}, {"gain": 1.5}])
def test_plan_rejects_invalid_clip_look(extra):
    with pytest.raises(ValueError):
        plan_cut([shot(**extra)], [])


def test_framing_scales_cover_by_zoom_then_crops_and_grades():
    plan = plan_cut([shot(zoom=1.385, grade="lift"), shot()], [{"type": "cut", "durationMs": 0}], portrait=False, resolution=720)
    zoomed, plain = plan.shots
    assert cut_render._framing(zoomed, 1280, 720, .31, .5) == (
        "scale=1772:998:force_original_aspect_ratio=increase:flags=lanczos,crop=1280:720:x=(iw-ow)*0.310000:y=(ih-oh)*0.500000,"
        "eq=gamma=1.19:contrast=1.025:saturation=1.08,colorbalance=rm=.025:bs=.022")
    assert cut_render._framing(plain, 1280, 720, .5, .5).startswith("scale=1280:720:force_original_aspect_ratio=increase")
    assert set(cut_render.GRADES) == {"warm", "lift"}


def test_end_fade_filters():
    plan = plan_cut([shot(2000)], [], portrait=False, fps=24)
    assert cut_render.fade_out(None) == (0, False)
    assert cut_render.fade_out({"fadeOutMs": 1750}) == (1750, False)
    assert cut_render._fade_filters(plan, (1750, False)) == (",fade=t=out:st=0.250000:d=1.750000:color=black", "")
    assert cut_render._fade_filters(plan, (5000, True)) == (",fade=t=out:st=0.000000:d=2.000000:color=black",
                                                            ",afade=t=out:st=0.000000:d=2.000000")
    for bad in ({"fadeOutMs": 50}, {"fadeOutMs": 20000}, {"fadeOutMs": 1000, "fadeOutAudio": "yes"}, {"fadeOutMs": 1.5}):
        with pytest.raises(ValueError):
            cut_render.fade_out(bad)


def audio_peaks(path, seconds, parts):
    """Peak absolute sample (0..1) of each of `parts` equal slices of the first `seconds`."""
    raw = subprocess.run([cut_render.FFMPEG, "-v", "error", "-i", str(path), "-t", str(seconds), "-ac", "1", "-ar", "8000",
                          "-f", "s16le", "-"], check=True, capture_output=True).stdout
    import array
    samples = array.array("h", raw)
    size = len(samples) // parts
    return [max((abs(v) for v in samples[i * size:(i + 1) * size]), default=0) / 32768 for i in range(parts)]


@needs_ffmpeg
def test_render_zoom_grade_mute_gain_and_end_fade(tmp_path):
    # Left half red, right half blue, grey stripe at the bottom; a loud 440 Hz tone.
    src = tmp_path / "split.mp4"
    ffmpeg("-f", "lavfi", "-i", "color=c=red:s=640x360:r=24:d=3", "-f", "lavfi", "-i", "color=c=blue:s=320x360:r=24:d=3",
           "-f", "lavfi", "-i", "color=c=0x808080:s=640x40:r=24:d=3", "-f", "lavfi", "-i", "sine=f=440:d=3:sample_rate=48000",
           "-filter_complex", "[0][1]overlay=320:0[a];[a][2]overlay=0:320[v]", "-map", "[v]", "-map", "3:a",
           "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", str(src))
    clip = {"path": str(src), "startMs": 0, "durationMs": 1000, "cues": []}
    shots = [{**clip, "muted": True}, {**clip, "zoom": 2, "grade": "lift", "gain": 50}, clip]
    framing = [None, {"x": 0, "y": 0.5}, None]
    out = tmp_path / "look.mp4"
    look = {"output": {}, "framing": framing, "sourceAspect": 16 / 9, "style": "plain", "fadeOutMs": 500, "fadeOutAudio": True}
    render_cut(shots, [{"type": "cut", "durationMs": 0}] * 2, out, portrait=False, look=look, resolution=720, fps=24)
    video, audio = probe(out)
    assert (video["width"], video["height"], int(video["nb_read_frames"])) == (1280, 720, 72)

    # Zoom 2 at pan x=0 shows only the left (red) half: x=1000 is blue without zoom, red with it.
    assert pixel(out, 12, 1000, 300)[2] > 150 and pixel(out, 12, 1000, 300)[0] < 100
    assert pixel(out, 36, 1000, 300)[0] > 150 and pixel(out, 36, 1000, 300)[2] < 100
    # The lift grade brightens the grey stripe (zoom 2 at y=.5 keeps the bottom quarter out, so compare a crop-free clip below).
    grey = pixel(out, 60, 640, 680)
    assert 110 < grey[0] < 150  # ungraded grey in the last clip before the fade
    # End fade: the last frame is black, a frame before the fade is not.
    assert max(pixel(out, 71, 100, 100)) < 30 and max(pixel(out, 55, 100, 100)) > 150

    peaks = audio_peaks(out, 2.9, 6)
    assert peaks[0] < 0.01 and peaks[1] < 0.01  # muted clip
    assert 0.35 * peaks[4] < peaks[2] < 0.65 * peaks[4]  # gain 50% against the untouched clip (sine peak 0.125)
    assert peaks[5] < peaks[4]  # audio fade at the end


@needs_ffmpeg
def test_render_lift_grade_brightens_midtones(tmp_path):
    src = tmp_path / "grey.png"
    ffmpeg("-f", "lavfi", "-i", "color=c=0x606060:s=320x180", "-frames:v", "1", str(src))
    out = tmp_path / "graded.mp4"
    clip = {"path": str(src), "durationMs": 500, "cues": []}
    render_cut([clip, {**clip, "grade": "lift"}, {**clip, "grade": "warm"}], [{"type": "cut", "durationMs": 0}] * 2, out,
               portrait=False, preview=True, fps=24)
    plain, lift, warm = (pixel(out, n, 480, 270) for n in (6, 18, 30))
    assert sum(lift) > sum(plain) + 30
    assert sum(lift) > sum(warm) > sum(plain) and warm[0] >= warm[2]  # warm is the gentler lift, never bluer


@needs_ffmpeg
@pytest.mark.skipif(os.environ.get("CI") and not os.environ.get("NEKO_SLOW_RENDER"), reason="slow: ~1000 shots; set NEKO_SLOW_RENDER=1")
def test_device_render_of_a_thousand_shots(tmp_path):
    """Device renders follow the timeline cap: 1000 shots through local_render, one source reused."""
    import time
    from agent_runtime.local_render import media_id, run_payload

    src = tmp_path / "count.mp4"
    ffmpeg("-f", "lavfi", "-i", "testsrc2=s=320x180:r=24:d=4", "-f", "lavfi", "-i", "sine=f=330:d=4", "-shortest",
           "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", str(src))
    key = media_id(src)
    count = 1000
    shots = [{"path": key, "startMs": (i * 37) % 3500, "durationMs": 125, "fit": False, "focusX": .5, "cues": [],
              **({"zoom": 1.4, "grade": "warm"} if i % 3 == 0 else {}), **({"muted": True} if i % 2 else {})} for i in range(count)]
    job = {"shots": shots, "transitions": [{"type": "cut", "durationMs": 0}] * (count - 1), "portrait": False, "preview": False,
           "look": {"output": {"resolution": 720, "fps": 24, "quality": "compact"}, "style": "plain", "sourceAspect": 16 / 9,
                    "framing": [None] * count, "layers": [], "heading": "", "fadeOutMs": 1000}}
    out = tmp_path / "many.mp4"
    started = time.monotonic()
    result = run_payload({"version": 1, "job": job}, [src], out, preview=True)
    elapsed = time.monotonic() - started
    print(f"\n{count} shots rendered in {elapsed:.1f} s ({elapsed / count * 1000:.0f} ms per shot)")
    assert result["durationMs"] == 125000
    video, _ = probe(out)
    assert int(video["nb_read_frames"]) == 3000


@needs_ffmpeg
def test_end_fade_with_a_server_music_track(media, tmp_path):
    """The /api/cut music path has its own short music fade; the end fade must not collide with it."""
    out = tmp_path / "music.mp4"
    clip = {"path": str(media / "talk.mp4"), "startMs": 0, "durationMs": 1500, "cues": [], "muted": True}
    render_cut([clip], [], out, portrait=False, preview=True, fps=24, music={"path": str(media / "talk.mp4"), "startMs": 0},
               look={"fadeOutMs": 500, "fadeOutAudio": True})
    video, audio = probe(out)
    assert int(video["nb_read_frames"]) == 36 and audio["codec_name"] == "aac"
    assert max(pixel(out, 35, 100, 100)) < 30


@needs_ffmpeg
def test_device_render_combines_clip_audio_music_and_timeline_track_under_the_fade(tmp_path):
    """Clip mute/gain shape the main sound, job.music replaces it, a timeline audio track mixes on top, the end fade covers all."""
    from agent_runtime.local_render import media_id, run_payload

    talk, song, sting = tmp_path / "talk.mp4", tmp_path / "song.m4a", tmp_path / "sting.wav"
    ffmpeg("-f", "lavfi", "-i", "color=c=gray:s=320x180:r=24:d=3", "-f", "lavfi", "-i", "sine=f=440:d=3", "-shortest",
           "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", str(talk))
    ffmpeg("-f", "lavfi", "-i", "sine=f=660:d=4", "-c:a", "aac", str(song))
    ffmpeg("-f", "lavfi", "-i", "sine=f=880:d=1", str(sting))
    clip = {"path": media_id(talk), "startMs": 0, "durationMs": 1000, "fit": False, "focusX": .5, "cues": []}
    job = {"shots": [{**clip, "muted": True}, {**clip, "gain": 50}, clip], "transitions": [{"type": "cut", "durationMs": 0}] * 2,
           "portrait": False, "preview": False,
           "look": {"output": {"resolution": 720, "fps": 24, "quality": "compact"}, "style": "plain", "sourceAspect": 16 / 9,
                    "safe": {"top": .05, "bottom": .05, "left": .04, "right": .04}, "framing": [None] * 3, "heading": "",
                    "layers": [{"kind": "audio", "timeline": True, "shot": 0, "at": 1000, "duration": 500, "path": media_id(sting), "sourceMs": 0, "gain": 100}],
                    "fadeOutMs": 500, "fadeOutAudio": True}}

    def peaks(out):
        return audio_peaks(out, 3.0, 6)

    alone = tmp_path / "clips.mp4"
    run_payload({"version": 1, "job": job}, [talk, sting], alone, preview=True)
    a = peaks(alone)
    assert a[0] < 0.01 and a[1] < 0.01  # muted clip
    assert a[2] > 0.05  # the timeline track plays over silence-free clip 2
    tail = audio_peaks(alone, 3.0, 30)
    assert tail[-1] < 0.25 * tail[23]  # end fade: the last 0.1 s against 2.3 s

    mixed = tmp_path / "music.mp4"
    run_payload({"version": 1, "job": {**job, "music": {"path": media_id(song), "startMs": 0}}}, [talk, song, sting], mixed, preview=True)
    m = peaks(mixed)
    assert m[0] > 0.05 and m[1] > 0.05  # music replaces the clips' sound, so the muted clip is no longer silent
    assert m[2] > m[0]  # the timeline track mixes on top of the music
    tail = audio_peaks(mixed, 3.0, 30)
    assert tail[-1] < 0.25 * tail[23]  # the end fade also covers the music


@needs_ffmpeg
def test_render_range_frame_boundaries_and_audio(media, tmp_path):
    out = tmp_path / 'excerpt.mp4'
    shots = [dict(path=str(media/'talk.mp4'), startMs=0, durationMs=1500,
                  cues=[dict(startMs=250, endMs=750, text='First'), dict(startMs=1100, endMs=1300, text='Later')])]
    result = render_cut(shots, [], out, portrait=False, preview=True, fps=24,
                        look={'renderRange': {'startFrame': 12, 'endFrame': 24}})
    video, audio = probe(out)
    assert int(video['nb_read_frames']) == 12
    assert abs(float(audio['duration']) - .5) < .025
    assert result['durationMs'] == 500
    assert result['cues'] == [dict(startMs=0, endMs=250, text='First')]
    with pytest.raises(ValueError, match='Invalid render range'):
        render_cut(shots, [], tmp_path/'invalid.mp4', fps=24,
                   look={'renderRange': {'startFrame': 8, 'endFrame': 8}})
