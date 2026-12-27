import argparse
import json
import shutil
from pathlib import Path
import subprocess
import tempfile
from types import SimpleNamespace
import unittest

from agent_runtime.edit_layers import video_stack
from layer import HERE, composition, render


def example():
    return json.loads((HERE / "example.json").read_text())


class SourceTest(unittest.TestCase):
    def test_escape_and_timing(self):
        spec = example()
        spec["cues"][0]["text"] = """<b>"&'</b>"""
        source = composition(spec)
        self.assertIn("&lt;b&gt;&quot;&amp;&#x27;&lt;/b&gt;", source)
        self.assertIn('data-start="0.25"', source)
        self.assertNotIn("https:", source)

    def test_optional_fade(self):
        spec = example()
        self.assertNotIn("tl.to(", composition(spec))
        spec["cues"][0]["exit"] = "fade"
        self.assertEqual(composition(spec).count("tl.to("), 1)

    def test_reject(self):
        for field, value in (("start", True), ("start", -1), ("end", 97), ("size", 100),
                             ("exit", "other"), ("kind", "script"), ("color", "#abcdef;url(x)"),
                             ("text", "가"*20)):
            with self.subTest(field=field), self.assertRaises(ValueError):
                spec = example()
                spec["cues"][0][field] = value
                composition(spec)


def ffmpeg(*args):
    return subprocess.check_output(["ffmpeg", "-nostdin", "-v", "error", *args])


def verify(movie, capture, fade=False):
    streams = json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-show_streams", "-of", "json", movie]))["streams"]
    stream, = streams
    assert (stream["codec_name"], stream["profile"], stream["r_frame_rate"],
            stream["nb_frames"], float(stream["duration"])) == ("prores", "4444", "24/1", "96", 4)
    assert stream["pix_fmt"].startswith("yuva444p")
    assert (stream["width"], stream["height"]) == (1280, 720)
    alpha = ffmpeg("-i", movie, "-vf", "alphaextract,scale=320:180,format=gray",
                   "-f", "rawvideo", "-")
    area = 320 * 180
    assert len(alpha) == area * 96
    for end in (46, 90):
        levels = [max(alpha[n*area:(n+1)*area]) for n in range(end-4, end)]
        if fade:
            assert all(a > b for a, b in zip(levels, levels[1:])), levels
        else:
            assert min(levels) >= 250, levels
    for n in range(96):
        plane = alpha[n*area:(n+1)*area]
        active = 6 <= n < 46 or 48 <= n < 90
        if active:
            assert max(plane) > 10 and min(plane) == 0, n
        else:
            assert max(plane) == 0, n
        if n in (24, 72):
            assert max(plane) >= 250 and any(40 < v < 230 for v in plane)
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp).resolve()
        (root / "uploads").mkdir()
        shutil.copyfile(movie, root / "uploads/layer.mov")
        plan = SimpleNamespace(width=1280, height=720, shots=[SimpleNamespace(start_frame=0, frames=96)])
        layer = dict(kind="video", shot=0, lane=2, path="uploads/layer.mov", sourceMs=0,
                     at=0, duration=4000, x=50, y=50, size=100, opacity=100)
        inputs = ["-f", "lavfi", "-i", "color=c=0x243e50:s=1280x720:r=24:d=4"]
        graph, label, _ = video_stack(inputs, plan, [layer], root, 24,
                                     lambda _: dict(still=False, duration=float(stream["duration"])))
        graph = "[0:v]null[maincut]" + graph
        frames = ffmpeg(*inputs, "-filter_complex", graph + ";" + label +
                        "select='eq(n,0)+eq(n,24)+eq(n,72)+eq(n,95)',format=rgb24[out]",
                        "-map", "[out]", "-fps_mode", "passthrough", "-f", "rawvideo", "-")
        size = 1280*720*3
        assert len(frames) == 4*size
        first, title, caption, last = [frames[i:i+size] for i in range(0, len(frames), size)]
        assert first == last == first[:3] * (1280*720)
        assert title != caption and first != title and first != caption
        subprocess.run(["ffmpeg", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24",
                        "-s", "1280x720", "-i", "-", "-vf", "scale=640:360,tile=2x2",
                        "-frames:v", "1", capture], input=frames, check=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Render and verify the fixed Korean example")
    parser.add_argument("--capture", type=Path, help="Keep a new four-frame PNG")
    parser.add_argument("--fade", action="store_true", help="Verify the optional fade on both cues")
    args = parser.parse_args()
    if not __debug__:
        parser.error("Validation requires assertions")
    if args.capture and args.capture.exists():
        parser.error("Choose a new capture path")
    with tempfile.TemporaryDirectory() as tmp:
        output = Path(tmp) / "sample"
        spec = example()
        if args.fade:
            for cue in spec["cues"]:
                cue["exit"] = "fade"
        render(spec, output)
        verify(output / "overlay.mov", args.capture or Path(tmp) / "proof.png", args.fade)
    print("PASS: ProRes 4444, 96 frames, cue alpha, video_stack composite")
