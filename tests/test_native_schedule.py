"""Exercise Studio's real recipe path, not just the native ABI."""
import hashlib
import shutil
import subprocess
import time

import pytest
from agent_runtime import cut_render as cut, local_render, native_schedule as ns

pytestmark = pytest.mark.skipif(not ns._scheduler() or not ns._piece_builder(), reason="Build render-core")


@pytest.mark.parametrize("fps", [24, 25, 30, 50, 60])
@pytest.mark.parametrize("captioned", [False, True])
def test_range(tmp_path, monkeypatch, fps, captioned):
    if not shutil.which("ffmpeg"):
        pytest.skip("Needs FFmpeg")
    src = tmp_path / "source.mov"
    subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", f"testsrc2=s=160x90:r={fps}:d=4",
                    "-f", "lavfi", "-i", "sine=f=570:r=48000:d=4", "-c:v", "libx264",
                    "-c:a", "pcm_s16le", str(src)], check=True)
    monkeypatch.delenv("NEKO_PIECE_CACHE", raising=False)
    monkeypatch.delenv("NEKO_PREVIEW_ENCODER", raising=False)
    key = local_render.media_id(src)
    shots = [dict(path=key, startMs=i*250, durationMs=250, gain=80+i) for i in range(16)]
    for i in ((0, 4, 6, 14) if captioned else ()):
        shots[i]['cues'] = [dict(startMs=0, endMs=240, text=f"질문 {i}")]
    look = dict(output=dict(fps=fps), timelineMs=4000, style="plain", layers=[], framing=[None]*16,
                renderRange=dict(startFrame=fps+1, endFrame=fps*2-1))
    look["safe"] = dict(top=.05, bottom=.05, left=.04, right=.04)
    if captioned:
        look["framing"][6] = {"x": .5, "y": .45}
    job = dict(shots=shots, transitions=[dict(type="cut")]*15, look=look)
    calls = []
    encode = cut._shot_pieces

    def record(*args, **kwargs):
        calls.append(args[2].start_ms)
        return encode(*args, **kwargs)

    monkeypatch.setattr(cut, "_shot_pieces", record)
    outputs = []
    window = ns.window
    write_track = cut._write_caption_track
    def full(plan, bounds):
        return plan, bounds, 0
    for mode in ["python", "full", "rust"]:
        # Full native render without window pruning: control for batching and parallelism.
        monkeypatch.setattr(ns, "window", full if mode == "full" else window)
        monkeypatch.setenv("NEKO_FRAME_ENGINE", "rust" if mode == "full" else mode)
        def track(plan, work, settings, region):
            result = write_track(plan, work, settings, region if mode == "rust" else None)
            if mode == "rust" and captioned:
                assert len(region) == 4
            return result
        monkeypatch.setattr(cut, "_write_caption_track", track)
        calls.clear()
        dest = tmp_path / (mode + ".mp4")
        start = time.monotonic()
        info = local_render.run_payload(dict(version=2, job=job), [src], dest, preview=True)
        print(f"{fps}fps {mode} {time.monotonic()-start:.3f}s shots={len(calls)}")
        assert len(calls) == (4 if mode == "rust" else 16)
        outputs.append((info["cues"], info["durationMs"], hashlib.sha256(dest.read_bytes()).digest()))
    assert outputs[0] == outputs[1] == outputs[2]


@pytest.mark.parametrize("fps", [24, 25, 30, 50, 60])
def test_piece_parity(monkeypatch, fps):
    monkeypatch.setenv("NEKO_FRAME_ENGINE", "rust")
    from dataclasses import replace
    plan = cut.plan_cut([dict(path="/sample.mov", durationMs=1000)], [], fps=fps)
    for rate in [.25, .33333333, .5, .9999999, 1, 1.001, 1.234567, 2]:
        for gain in [0, 7, 100, 200]:
            for head, tail in [(0, 0), (3, 4), (fps//2, fps-fps//2)]:
                shot = replace(plan.shots[0], rate=rate, gain=gain, head_frames=head, tail_frames=tail)
                ranges = [(0, head), (head, fps-tail), (fps-tail, fps)]
                spans = {i: r for i, r in enumerate(ranges) if r[0] < r[1]}
                for audible in [True, False]:
                    media = dict(audio=audible, still=False)
                    reference = cut._reference_pieces("", plan, shot, media, spans)
                    assert ns.piece_filters(shot, fps, audible) == reference


def test_cache_retention(monkeypatch):
    from agent_runtime.piece_cache import expired
    from pathlib import Path
    entries = [(i % 13, (i % 17) + 1, Path(str(i))) for i in range(5000)]
    for budget in (0, 1, 4096, 10**9):
        monkeypatch.setenv("NEKO_FRAME_ENGINE", "python")
        expected = set(expired(entries, budget))
        monkeypatch.setenv("NEKO_FRAME_ENGINE", "rust")
        assert set(ns.cache_victims(entries, budget)) == expected
        assert set(expired(entries, budget)) == expected


def test_batch_boundaries_and_fallback(monkeypatch):
    shots = [dict(path="/file.mov", durationMs=d) for d in [125]*7+[500, 250, 250]]
    transitions = [dict(type="cut") for _ in shots[:-1]]
    transitions[8] = dict(type="dissolve", durationMs=125)
    plan = cut.plan_cut(shots, transitions, fps=24)
    sources = list(cut._piece_sources(plan.shots, None))
    for batch in [True, False]:
        monkeypatch.setenv("NEKO_FRAME_ENGINE", "rust")
        expected = list(cut._groups(plan, sources, batch))
        assert list(ns.encoder_groups(plan, sources, batch, None)) == expected
    monkeypatch.setattr(ns, "_scheduler", lambda: None)
    with pytest.raises(RuntimeError, match="Rebuild"):
        ns.schedule(plan, sources, False)
    monkeypatch.setenv("NEKO_FRAME_ENGINE", "auto")
    assert list(ns.encoder_groups(plan, sources, False, cut._groups)) == expected


def test_disk_budget_keeps_reserve(monkeypatch):
    from agent_runtime.piece_cache import cache_budget
    from types import SimpleNamespace
    gib = 1024**3
    for free, budget in [(5, 0), (48, 4), (120, 8)]:
        monkeypatch.setattr(shutil, 'disk_usage', lambda root: SimpleNamespace(total=460*gib, free=free*gib))
        assert cache_budget('.') == budget*gib
