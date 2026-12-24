"""Render comparison on synthetic films made here: no project media, no paid calls."""
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

import numpy as np

from agent_runtime import render_compare as rc

try:
    import cv2
except ImportError:
    cv2 = None

FPS, W, H, SECONDS = 30, 480, 270, 8


class Comparisons(unittest.TestCase):
    def test_summary_never_promotes_missing_evidence(self):
        self.assertEqual(rc.summary([])["status"], "unverified")
        good, open_, bad = ({"status": s} for s in ("matched", "unverified", "mismatch"))
        self.assertEqual(rc.summary([good, open_])["status"], "partial")
        self.assertEqual(rc.summary([good], total=9)["status"], "partial")
        self.assertEqual(rc.summary([good, open_, bad])["status"], "mismatch")
        self.assertEqual(rc.summary([good, good])["status"], "matched")

    def test_audio_silence_is_a_listening_point_not_a_failure(self):
        levels = np.asarray([-20.0] * 40 + [-90.0] * 40)
        rows = rc.compare_audio(levels, [
            {"clip": "a", "at": 0, "end": 2000, "expect": "sound"},
            {"clip": "b", "at": 2000, "end": 4000, "expect": "sound"},
            {"clip": "c", "at": 2000, "end": 4000, "expect": "silent"},
            {"clip": "d", "at": 0, "end": 2000, "expect": "silent"},
            {"clip": "e", "at": 0, "end": 2000, "expect": "unknown"}])
        self.assertEqual([r["status"] for r in rows], ["matched", "unverified", "matched", "mismatch", "unverified"])

    def test_sample_covers_the_whole_film(self):
        chosen = rc.pick(list(range(500)))
        self.assertEqual((len(chosen), chosen[0], chosen[-1]), (rc.LIMIT, 0, 499))


@unittest.skipUnless(cv2 and shutil.which("ffmpeg"), "needs OpenCV and FFmpeg")
class CueWindow(unittest.TestCase):
    def test_a_cut_exactly_at_the_end_of_the_window_is_not_blamed_on_the_caption(self):
        bars = np.zeros((90, 160), np.float32)
        bars[:, ::20] = 200
        other = bars.T[:90, :90].repeat(2, axis=1)[:, :160] + 50
        titled = bars.copy()
        titled[60:80, 50:110:4] = 255

        class Still:
            fps, count = 30.0, 150

            def read(self, first, last):
                return [other if i >= 75 else titled if 24 <= i < 60 else bars for i in range(first, last + 1)]

        cue = {"clip": "a", "index": 0, "at": 800, "end": 2000}
        self.assertEqual(rc.check_cue(Still(), cue, [])["status"], "mismatch")  # what an ignored cut looks like
        found = rc.check_cue(Still(), cue, [75])
        self.assertEqual((found["status"], found["reason"]), ("unverified", "end_overlaps_cut"))


class RenderedFilm(unittest.TestCase):
    """Three shots, two burned-in captions, sound - silence - sound."""

    def film(self, captions=((1000, 2000), (4000, 5000)), cuts=(3000, 6000), sound=True, seconds=SECONDS, moving=True):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        path = str(Path(folder.name) / "cut-test.mp4")
        audio = ["-f", "lavfi", "-i", f"aevalsrc='if(between(t,3,6),0,0.3*sin(880*t))':d={seconds}"] if sound else []
        proc = subprocess.Popen(["ffmpeg", "-nostdin", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "gray", "-s", f"{W}x{H}",
                                 "-r", str(FPS), "-i", "pipe:0", *audio, "-pix_fmt", "yuv420p", "-c:v", "libx264", "-crf", "16",
                                 *(["-c:a", "aac"] if sound else []), path], stdin=subprocess.PIPE)
        x, y = np.meshgrid(np.arange(W), np.arange(H))
        for i in range(seconds * FPS):
            ms = i * 1000 / FPS
            shot = sum(ms >= c for c in cuts)
            drift = i * 3 if moving else 0
            frame = (60 + 40 * shot + 35 * np.sin((x * (1 + shot) + drift) / 23) + 20 * np.cos((y - drift) / 17)).clip(0, 200).astype(np.uint8)
            if any(a <= ms < b for a, b in captions):
                cv2.putText(frame, "HELLO THERE", (90, 225), cv2.FONT_HERSHEY_SIMPLEX, 1.4, 0, 9, cv2.LINE_AA)
                cv2.putText(frame, "HELLO THERE", (90, 225), cv2.FONT_HERSHEY_SIMPLEX, 1.4, 255, 4, cv2.LINE_AA)
            proc.stdin.write(frame.tobytes())
        proc.stdin.close()
        self.assertEqual(proc.wait(), 0)
        return path

    expected = {"totalMs": 8000,
                "cuts": [{"at": 3000, "before": "a", "after": "b"}, {"at": 6000, "before": "b", "after": "c"}],
                "cues": [{"clip": "a", "index": 0, "at": 1000, "end": 2000}, {"clip": "b", "index": 0, "at": 4000, "end": 5000}],
                "audio": [{"clip": "a", "at": 0, "end": 3000, "expect": "sound"}, {"clip": "b", "at": 3000, "end": 6000, "expect": "silent"},
                          {"clip": "c", "at": 6000, "end": 8000, "expect": "sound"}]}

    def channels(self, path, **change):
        return rc.compare(path, {**self.expected, **change})["channels"]

    def test_the_matching_render_is_confirmed_from_pixels_and_samples(self):
        found = self.channels(self.film())
        self.assertEqual({k: v["status"] for k, v in found.items()},
                         {"duration": "matched", "frames": "matched", "captions": "matched", "audio": "matched"}, found)

    def test_a_render_of_another_cut_is_a_mismatch(self):
        found = self.channels(self.film(captions=((1300, 2300), (4000, 5000)), cuts=(3100, 6000), seconds=7))
        self.assertEqual(found["duration"]["status"], "mismatch")
        self.assertEqual(found["frames"]["rows"][0]["reason"], "picture_changes_elsewhere")
        self.assertEqual(found["captions"]["rows"][0]["status"], "mismatch")
        self.assertAlmostEqual(found["captions"]["rows"][0]["startOffsetMs"], 300, delta=40)

    def test_sound_under_a_muted_clip_is_a_mismatch(self):
        audio = [{"clip": "a", "at": 0, "end": 3000, "expect": "silent"}]
        self.assertEqual(self.channels(self.film(), audio=audio)["audio"]["status"], "mismatch")

    def test_missing_captions_cuts_and_audio_stay_unverified(self):
        found = self.channels(self.film(captions=(), cuts=(), sound=False))
        self.assertEqual({k: v["status"] for k, v in found.items()},
                         {"duration": "matched", "frames": "unverified", "captions": "unverified", "audio": "unverified"}, found)

    def test_caption_on_a_cut_is_not_guessed(self):
        found = self.channels(self.film(captions=((3000, 4000),)), cues=[{"clip": "b", "index": 0, "at": 3000, "end": 4000}])
        self.assertEqual(found["captions"]["rows"][0]["status"], "unverified")
        self.assertIn("start_overlaps_cut", found["captions"]["rows"][0]["reason"])


if __name__ == "__main__":
    unittest.main()
