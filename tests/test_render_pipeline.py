"""Check batching, device cache and sync against independent timed signals."""
import hashlib
import shutil
import subprocess

import pytest

from agent_runtime import cut_render as cut, frame_engine, local_render

pytestmark = pytest.mark.skipif(not shutil.which("ffmpeg") or not frame_engine._native(),
                                reason="Build release render-core and install ffmpeg")


def movie(path):
    subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=320x180:r=24:d=3",
                    "-f", "lavfi", "-i", "sine=f=440:r=48000:d=3", "-c:v", "libx264",
                    "-c:a", "pcm_s16le", str(path)], check=True)


def test_batch_and_incremental_equivalence(tmp_path, monkeypatch):
    monkeypatch.setenv("NEKO_FRAME_ENGINE", "rust")
    monkeypatch.delenv("NEKO_PREVIEW_ENCODER", raising=False)
    monkeypatch.delenv("NEKO_PIECE_CACHE", raising=False)
    src = tmp_path / "source.mov"
    movie(src)
    key = local_render.media_id(src)
    shots = [dict(path=key, startMs=i*250, durationMs=250, muted=i%3==0) for i in range(8)]
    job = dict(shots=shots, transitions=[dict(type="cut")]*7, look=dict(output=dict(fps=24)))
    calls = []
    original = cut._encode_group

    def count(ffmpeg, specs, timeout):
        calls.append(len(specs))
        return original(ffmpeg, specs, timeout)

    monkeypatch.setattr(cut, "_encode_group", count)

    def render(name):
        calls.clear()
        out = tmp_path / (name + ".mp4")
        local_render.run_payload(dict(version=1, job=job), [src], out, preview=True)
        return hashlib.sha256(out.read_bytes()).digest()

    monkeypatch.setenv("NEKO_RENDER_BATCH", "0")
    reference = render("single")
    assert calls == [1]*8
    monkeypatch.setenv("NEKO_RENDER_BATCH", "1")
    monkeypatch.setenv("NEKO_PIECE_CACHE", str(tmp_path))
    assert render("cold") == reference
    assert calls == [4,4]
    assert render("warm") == reference
    assert calls == []
    shots[2]["grade"] = "warm"
    edited = render("edit")
    assert edited != reference and calls == [1]
    shots[2].pop("grade")
    for entry in (tmp_path / "pieces-v1").glob("*.mov"):
        entry.write_bytes(b"broken")
    assert render("repair") == reference
    assert calls == [4,4]
    monkeypatch.delenv("NEKO_PIECE_CACHE")
    shots[2]["grade"] = "warm"
    assert render("uncached") == edited


@pytest.mark.parametrize("fps", [24, 25, 30, 50, 60])
def test_sync_across_cuts(tmp_path, monkeypatch, fps):
    import numpy as np
    monkeypatch.setenv("NEKO_FRAME_ENGINE", "rust")
    # Luma flashes and audio pulses at the same exact second; shuffle three seconds.
    src = tmp_path / "sync.mov"
    subprocess.run(["ffmpeg","-v","error","-f","lavfi","-i",
                    f"color=black:s=128x72:r={fps}:d=3,drawbox=color=white:t=fill:enable='eq(mod(n,{fps}),2)'",
                    "-f","lavfi","-i",f"aevalsrc=if(between(mod(n\\,48000)\\,{96000//fps}\\,{96000//fps+479})\\,0.4*sin(2*PI*1000*t)\\,0):s=48000:d=3",
                    "-c:v","libx264","-c:a","pcm_s16le",str(src)],check=True)
    shots = [dict(path=str(src),startMs=i*1000,durationMs=1000) for i in (2,0,1)]
    out = tmp_path / "sync.mp4"
    cut.render_cut(shots,[dict(type="cut")]*2,out,portrait=False,preview=True,local_media={},fps=fps)
    def decode(args):
        return subprocess.check_output(["ffmpeg","-v","error","-i",str(out),*args,"-"])
    luma = np.frombuffer(decode(["-vf","scale=1:1","-pix_fmt","gray","-f","rawvideo"]),np.uint8)
    audio = np.frombuffer(decode(["-ar","48000","-ac","1","-f","f32le"]),"<f4")
    assert len(luma) == 3*fps
    flashes = np.flatnonzero(luma > 128)
    assert flashes.tolist() == [2, fps+2, fps*2+2]
    for i, frame in enumerate(flashes):
        pulse = np.flatnonzero(abs(audio[i*48000:(i+1)*48000]) > .1)[0]+i*48000
        assert abs(pulse - frame * 48000 // fps) < 48


def test_peak_normalize_preserves_video_and_sync(tmp_path):
    import numpy as np
    src = tmp_path / "voice.mov"
    movie(src)
    job = dict(shots=[dict(path=local_render.media_id(src), durationMs=2000)],
               transitions=[], look=dict(output=dict(fps=24)))
    def render(name, version):
        out = tmp_path / (name + ".mp4")
        result = local_render.run_payload(dict(version=version,job=job), [src], out, preview=True)
        def stream(*args):
            return subprocess.check_output(["ffmpeg","-v","error","-i",str(out),*args,"-"])
        return result,stream("-map","0:v","-c","copy","-f","h264"),np.frombuffer(
            stream("-map","0:a","-f","f32le"),"<f4")
    _, video, audio = render("regular",1)
    job["look"]["peakNormalize"] = True
    with pytest.raises(ValueError):
        render("bad",1)
    result, after_video, after = render("peak",3)
    job["shots"][0]["muted"] = True
    silent, _, silence = render("silent",3)
    assert silent["peak"]["gainDb"] == 0 and not np.any(silence)
    assert result["peak"]["afterDbTP"] <= -1
    assert result["peak"]["gainDb"] == 12
    assert video == after_video
    assert len(audio) == len(after) and np.corrcoef(audio, after)[0,1] > .999
