import io
import json
import tempfile
import unittest
from pathlib import Path

import numpy as np

from agent_runtime import export_review as er

try:
    import cv2
except ImportError:  # analysis tests run with numpy only
    cv2 = None

H, W, FPS = 640, 360, 30


def box_blur(img, radius, passes=3):
    out = img.astype(np.float32)
    k = 2 * radius + 1
    for _ in range(passes):
        for axis in (0, 1):
            pad = [(0, 0), (0, 0)]
            pad[axis] = (radius + 1, radius)
            c = np.cumsum(np.pad(out, pad, mode="edge"), axis=axis)
            out = (np.take(c, range(k, c.shape[axis]), axis=axis)
                   - np.take(c, range(0, c.shape[axis] - k), axis=axis)) / k
    return out


def photo(h, w, seed=1):
    """Smooth shapes plus fine detail: a stand-in for a photo of a face."""
    rng = np.random.default_rng(seed)
    blocks = np.kron(rng.uniform(40, 220, (6, 5)), np.ones((h // 6 + 1, w // 5 + 1)))[:h, :w]
    yy, xx = np.mgrid[0:h, 0:w]
    face = 90 * np.exp(-(((yy - h / 2) / (h / 4)) ** 2 + ((xx - w / 2) / (w / 5)) ** 2))
    return np.clip(box_blur(blocks, 2, 1) + face + rng.normal(0, 18, (h, w)), 0, 255)


def static_chrome(frame):
    rng = np.random.default_rng(7)
    frame[20:60, 30:330] = rng.choice([30, 235], (40, 300))  # header text
    frame[580:620, 30:330] = rng.choice([30, 235], (40, 300))  # footer
    return frame


def talking_frame(t, base):
    shift = int(round(2 * np.sin(t / 5)))
    frame = np.full((H, W), 60, np.float32)
    frame[150:490] = np.roll(base, shift, axis=1)
    return static_chrome(frame)


class BannerReview(unittest.TestCase):
    def test_half_second_banner_and_static_subtitles(self):
        hits = []
        for i in range(12):
            frame = np.full((360,640), 55, dtype=np.uint8)
            frame[294:303,180:460:3] = 225
            self.assertIsNone(er.banner_edge(frame))
            y = 304 + i*4
            frame[y:y+2,120:520] = 240
            hits.append((i+48, er.banner_edge(frame)))
        flags = er.transient_banners(hits,24,90)
        self.assertEqual([f['code'] for f in flags],['transient_banner'])
        self.assertLessEqual(flags[0]['start'],2)
        self.assertGreaterEqual(flags[0]['end'],2.5)
        self.assertFalse(er.transient_banners([(i,.96) for i in range(24)],24,90))
        self.assertFalse(er.transient_banners(hits[:2],24,90))


class EndingTransitionTest(unittest.TestCase):
    def setUp(self):
        self.base = photo(340, W)

    def clip(self, n=60):
        return [talking_frame(t, self.base) for t in range(n)]

    def test_clean_ending_on_smile(self):
        self.assertEqual(er.ending_transition(self.clip(), FPS, 300), [])

    def test_crossfade_to_new_graphic_in_last_frames(self):
        frames = self.clip()
        graphic = frames[-1].copy()
        graphic[230:410, 60:300] = np.where((np.arange(240) // 12) % 2, 250, 20)
        for k in range(7):
            alpha = (k + 1) / 7
            frames[-7 + k] = (1 - alpha) * frames[-7 + k] + alpha * graphic
        issues = er.ending_transition(frames, FPS, 300)
        self.assertEqual([i["code"] for i in issues], ["ending_transition"])
        self.assertAlmostEqual(issues[0]["end"], 10.0)
        self.assertGreaterEqual(issues[0]["start"], (300 - 7) / FPS - .001)

    def test_hard_cut_in_last_frames(self):
        frames = self.clip()
        other = static_chrome(np.full((H, W), 60, np.float32))
        other[150:490] = photo(340, W, seed=5)
        frames[-4:] = [other] * 4
        self.assertEqual(er.ending_transition(frames, FPS, 300)[0]["code"], "ending_transition")

    def test_continuous_motion_is_not_flagged(self):
        frames = []
        for t in range(60):
            f = np.full((H, W), 60, np.float32)
            f[150:490] = np.roll(self.base, 4 * t, axis=1)
            frames.append(static_chrome(f))
        self.assertEqual(er.ending_transition(frames, FPS, 300), [])

    def test_fade_to_black_is_not_a_new_graphic(self):
        frames = self.clip()
        for k in range(7):
            frames[-7 + k] = frames[-7 + k] * (1 - (k + 1) / 7)
        self.assertEqual(er.ending_transition(frames, FPS, 300), [])

    def test_short_clip_is_skipped(self):
        self.assertIsNone(er.ending_transition(self.clip(20), FPS, 20))


def portrait(fill):
    """1080x1920 layout at work scale: image y600:1208, optional 96px bars to y504:1304."""
    frame = np.zeros((H, W), np.float32)
    yy = np.arange(H, dtype=np.float32)[:, None]
    image = photo(203, W, seed=3)
    if fill == "blur":
        frame[:] = 40
        frame[168:435] = box_blur(np.kron(image, np.ones((2, 1)))[64:331], 8)
    elif fill == "gradient":
        frame[:] = 30 + 120 * yy / H
    frame[200:403] = image
    return static_chrome(frame)


class BlurredFillTest(unittest.TestCase):
    def samples(self, fill):
        return [(i * 25, portrait(fill)) for i in range(12)]

    def test_old_blurred_bars_flagged(self):
        issues = er.blurred_fill(self.samples("blur"), FPS, 1920)
        self.assertEqual([i["code"] for i in issues], ["blurred_fill"])
        self.assertIn("12/12", issues[0]["detail"])
        self.assertEqual((issues[0]["start"], issues[0]["end"]), (0.0, round(276 / FPS, 3)))

    def test_band_positions_match_layout(self):
        top, image, bottom = er.fill_bands(portrait("blur"))
        # Detail filtering blurs the seams by a few work pixels (about 3x at 1080 wide).
        self.assertLessEqual(abs(top[0] - 168), 8)
        self.assertLessEqual(abs(bottom[1] - 435), 8)
        self.assertLessEqual(abs(image[0] - 200), 8)

    def test_grain_does_not_hide_blurred_bars(self):
        rng = np.random.default_rng(0)
        for fill, expected in (("blur", True), ("gradient", False), ("flat", False)):
            noisy = (portrait(fill) + rng.normal(0, 3, (H, W))).astype(np.float32)
            self.assertEqual(er.fill_bands(noisy) is not None, expected, fill)

    def test_smooth_gradient_is_clean(self):
        self.assertEqual(er.blurred_fill(self.samples("gradient"), FPS, 1920), [])

    def test_flat_bars_are_clean(self):
        self.assertEqual(er.blurred_fill(self.samples("flat"), FPS, 1920), [])

    def test_full_frame_photo_is_clean(self):
        frame = static_chrome(photo(H, W, seed=9))
        self.assertEqual(er.blurred_fill([(i, frame) for i in range(12)], FPS, 1920), [])

    def test_no_samples_is_skipped(self):
        self.assertIsNone(er.blurred_fill([], FPS, 1920))


class TitleAndInputTest(unittest.TestCase):
    def test_title_mapping(self):
        result = {"status": "review", "issues": [
            {"reason": "reappeared", "startFrame": 4, "endExclusive": 5, "seconds": [2, 2.5]},
            {"reason": "overrun", "startFrame": 2, "endExclusive": 3, "seconds": [1, 1.5]}]}
        self.assertEqual([(i["code"], i["start"], i["end"]) for i in er.title_issues(result)],
                         [("title_reentry", 2, 2.5), ("title_overrun", 1, 1.5)])
        self.assertEqual(er.title_issues({"status": "pass", "issues": []}), [])

    def test_request_validation(self):
        with tempfile.TemporaryDirectory() as d:
            video = Path(d) / "a.mp4"
            video.write_bytes(b"")
            ok = er.parse_request({"path": str(video), "title": {"roi": [.1, .1, .5, .2], "until": 2}})
            self.assertEqual(ok["title"]["sample"], 0.0)
            for bad in ({"path": "a.mp4"}, {"path": str(Path(d) / "b.mp4")},
                        {"path": str(Path(d) / "a.mov")},
                        {"path": str(video), "title": {"roi": [1, 2, 3], "until": 1}},
                        {"path": str(video), "title": {"roi": [0, 0, 1, 1], "until": True}}):
                with self.assertRaises(er.ReviewError):
                    er.parse_request(bad)

    def test_main_reports_errors_as_json(self):
        out = io.StringIO()
        self.assertEqual(er.main(io.StringIO("not json"), out), 2)
        self.assertIn("error", json.loads(out.getvalue()))
        out = io.StringIO()
        self.assertEqual(er.main(io.StringIO('{"path": "/nope/x.mp4"}'), out), 2)
        self.assertEqual(json.loads(out.getvalue()), {"error": "Video file not found"})


@unittest.skipIf(cv2 is None, "OpenCV not installed")
class EndToEndTest(unittest.TestCase):
    def write(self, folder, frames):
        path = str(Path(folder) / "clip.mp4")
        writer = cv2.VideoWriter(path, cv2.VideoWriter_fourcc(*"mp4v"), FPS, (W, H))
        for f in frames:
            writer.write(cv2.cvtColor(np.clip(f, 0, 255).astype(np.uint8), cv2.COLOR_GRAY2BGR))
        writer.release()
        return path

    def run_main(self, payload):
        out = io.StringIO()
        code = er.main(io.StringIO(json.dumps(payload)), out)
        return code, json.loads(out.getvalue())

    def test_native_review_matches_reference(self):
        from agent_runtime.frame_engine import _review_fn
        from unittest.mock import patch
        import os
        if not _review_fn():
            self.skipTest('no native review library')
        rng = np.random.default_rng(19)
        for level in (0, 8, 9, 32, 190):
            frame = np.full((180, 320, 3), level, dtype=np.uint8)
            frame[150:152] = 255
            frame[155:] = rng.integers(0, 25, frame[155:].shape, dtype=np.uint8)
            with patch.dict(os.environ, NEKO_FRAME_ENGINE='python'):
                expected = er.analyze_frame(frame, (160, 90), False)
            with patch.dict(os.environ, NEKO_FRAME_ENGINE='rust'):
                actual = er.analyze_frame(frame, (160, 90), False)
            self.assertEqual(expected[:2], actual[:2])
            if level == 190:
                self.assertIsNone(actual[2])

    def test_short_visible_shot_across_pages_and_clean_cut(self):
        from unittest.mock import patch
        with tempfile.TemporaryDirectory() as d, patch.object(er, "PAGE_SECONDS", 1):
            a, b, c = [np.full((H, W), x, np.uint8) for x in (40, 190, 85)]
            path = self.write(d, [a]*28+[b]*5+[c]*40)
            _, first = self.run_main({"path": path})
            _, page = self.run_main({"path": path, "startFrame": first["nextFrame"]})
            self.assertFalse(any(i["code"] == "brief_shot" for i in first["issues"]))
            hits = [i for i in page["issues"] if i["code"] == "brief_shot"]
            self.assertEqual(len(hits), 1)
            self.assertAlmostEqual(hits[0]["start"], 28/FPS, places=2)
            self.assertAlmostEqual(hits[0]["end"], 33/FPS, places=2)
            clean = self.write(d, [a]*28+[c]*45)
            _, page = self.run_main({"path": clean, "startFrame": first["nextFrame"]})
            self.assertFalse(any(i["code"] == "brief_shot" for i in page["issues"]))

    def test_flash_across_pages(self):
        from unittest.mock import patch
        with tempfile.TemporaryDirectory() as d, patch.object(er, "PAGE_SECONDS", 1):
            frame = portrait("gradient")
            path = self.write(d, [frame] * 90)
            _, page = self.run_main({"path": path})
            n = page["nextFrame"]
            self.assertGreater(n, 1)
            path = self.write(d, [frame]*(n-1)+[np.zeros_like(frame)]*2+[frame]*80)
            code, page = self.run_main({"path": path, "startFrame": n})
            self.assertEqual(code, 0)
            self.assertIn("black_flash", [i["code"] for i in page["issues"]])
            self.assertNotIn("ending_transition", page["checks"])

    def test_clean_and_blurred_exports(self):
        with tempfile.TemporaryDirectory() as d:
            clean = self.write(d, [portrait("gradient")] * 60)
            code, result = self.run_main({"path": clean})
            self.assertEqual(code, 0)
            self.assertEqual(result["frames"], 60)
            self.assertEqual(result["issues"], [])
            self.assertEqual(result["checks"], ["decode", "black_flash", "brief_shot", "ending_transition", "transient_banner", "blurred_fill"])
        with tempfile.TemporaryDirectory() as d:
            code, result = self.run_main({"path": self.write(d, [portrait("blur")] * 60)})
            self.assertEqual([i["code"] for i in result["issues"]], ["blurred_fill"])


if __name__ == "__main__":
    unittest.main()
