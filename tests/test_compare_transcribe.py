"""No project imports, model weights or network required."""
import contextlib
import io
import json
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch
import wave

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
try:
    import compare_transcribe as cli
    import transcribe_compare as core
finally:
    sys.path.pop(0)


class CompareTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.enterContext(patch.dict("os.environ"))

    def test_cer(self):
        self.assertEqual(core.score("안녕, Ａ!", "안 녕a")["cer"], 0)
        self.assertEqual(core.score("가나다", "가다")["deletions"], 1)
        self.assertEqual(core.score("가", "가나다")["cer"], 2)
        self.assertEqual(core.score("가", "")["cer"], 1)
        for ref in (None, "", " ... "):
            self.assertIsNone(core.score(ref, "가")["cer"])

    def test_invalid_and_missing_timing(self):
        tokens = [dict(word="일", start=0, end=.2), dict(word="이", start=.1, end=.3),
                  dict(word="삼", start=.4, end=1.2), dict(word="사", start=float("nan"))]
        r = core.measure(("일 이 삼 사 오", tokens, [{"word": "오"}], "failed"),
                         3600000, 1000, [[3600000, 3601000]], None)
        self.assertEqual(r["status"], "partial")
        self.assertEqual(r["quietWordCount"], 1)
        self.assertEqual(r["gapsMs"], [[3600200, 3601000]])
        self.assertEqual(core.subtitles(r["words"]), "1\n01:00:00,000 --> 01:00:00,200\n일\n\n")
        self.assertNotIn("probability", r["words"][0])
        self.assertEqual(r["unalignedWords"], [{"word": "오"}])
        json.dumps(r, allow_nan=False)

    def test_silence_without_reference(self):
        quiet = core.quiet_ranges(bytes(32000), 42)
        self.assertEqual(quiet, [[42, 1042]])
        r = core.measure(("", [], [], None), 42, 1000, quiet, None)
        self.assertEqual(r["status"], "no_text")
        self.assertIsNone(r["accuracy"]["deletions"])
        self.assertEqual(core.quiet_ranges(bytes(499*32), 0), [])

    def test_shared_pcm(self):
        source = self.root / "fixture.wav"
        with wave.open(str(source), "wb") as out:
            out.setparams((2, 2, 48000, 0, "NONE", ""))
            out.writeframes(struct.pack("<hh", 5000, 5000)*48000 + bytes(48000*4))
        outdir = self.root / "results"
        ref = self.root / "ref.txt"
        ref.write_text("여기!", encoding="utf-8")
        args = [str(source), "500", "2000", "--out", str(outdir), "--reference", str(ref)]
        for name in core.MODELS:
            args.extend(["--model", f"{name}={self.root}"])

        def fake(name, model, pcm):
            if name == "turbo":
                raise RuntimeError("failure")
            return "여기", [dict(word="여기", start=.1, end=.4)], [], None

        with patch.object(core, "extract", wraps=core.extract) as extract, \
             patch.object(core, "load_backend", side_effect=[1, 2, 3, FileNotFoundError("missing")]), \
             patch.object(core, "recognize", side_effect=fake) as recognize, \
             contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(cli.main(args), 1)
            extract.assert_called_once()
            self.assertIs(recognize.call_args_list[0].args[2], recognize.call_args_list[2].args[2])
        data = json.loads((outdir / "report.json").read_text())
        self.assertEqual(data["durationMs"], 1500)
        self.assertEqual(data["quietRangesMs"], [[1000, 2000]])
        results = data["results"]
        self.assertEqual([r["status"] for r in results], ["ok", "error", "ok", "unavailable"])
        self.assertEqual(results[0]["accuracy"]["cer"], 0)
        self.assertIn("00:00:00,600 --> 00:00:00,900", (outdir / "small.srt").read_text())
        self.assertFalse((outdir / "turbo.srt").exists())
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            cli.main(args)

    def test_missing_local_tokenizer_never_loads(self):
        (self.root / "config.json").write_text("{}")
        lib = Mock()
        with patch.dict(sys.modules, {"faster_whisper": lib}):
            r = core.benchmark("small", self.root, b"", 0, [], None)
            self.assertEqual(r["status"], "unavailable")
            self.assertIn("tokenizer.json", r["error"])
            lib.WhisperModel.assert_not_called()

    def test_cli_without_models(self):
        source = self.root / "silence.wav"
        with wave.open(str(source), "wb") as out:
            out.setparams((1, 2, 16000, 0, "NONE", ""))
            out.writeframes(bytes(32000))
        folder = self.root / "new"
        run = subprocess.run(
            [sys.executable, "-B", cli.__file__, source, "0", "1000",
             "--model", f"cohere-v2={self.root}/missing", "--out", folder],
            capture_output=True, text=True, timeout=10)
        self.assertEqual(run.returncode, 1, run.stderr)
        data = json.loads((folder / "report.json").read_text())
        self.assertEqual(data["results"][0]["status"], "unavailable")
        self.assertIn("config.json", run.stdout)
        self.assertEqual(data["quietRangesMs"], [[0, 1000]])
        self.assertFalse((self.root / "missing").exists())

    def test_adapters(self):
        whisper, mlx, numpy = Mock(), Mock(), Mock()
        numpy.frombuffer.return_value.astype.return_value = 16384
        for name in ("tokenizer.json", "model.bin", "model.safetensors"):
            (self.root / name).touch()
        (self.root / "config.json").write_text('{"model_type":"cohere_asr_v2"}')
        with patch.dict(sys.modules, {"faster_whisper": whisper, "mlx_audio.stt.utils": mlx,
                                      "numpy": numpy}), \
             patch.object(core.platform, "system", return_value="Darwin"), \
             patch.object(core.platform, "machine", return_value="arm64"):
            fw = core.load_backend("turbo", self.root)
            self.assertTrue(whisper.WhisperModel.call_args.kwargs["local_files_only"])
            word = SimpleNamespace(word=" 안녕", start=0, end=.2, probability=.8)
            fw.transcribe.return_value = iter([SimpleNamespace(text=" 안녕", words=[word])]), None
            self.assertEqual(core.recognize("turbo", fw, b"")[1][0]["probability"], .8)
            for name in ("cohere-v2", "cohere-nano"):
                model = core.load_backend(name, self.root)
                mlx.load_model.assert_called_with(self.root, strict=True)
                model.config.word_timestamp_layer = 0
                model.generate.return_value = SimpleNamespace(
                    text="가 나", segments=[{"words": [{"word": "가", "start": 0, "end": .1}]}],
                    unaligned_words=[{"index": 1, "word": "나"}], alignment_error="missed")
                raw = core.recognize(name, model, b"")
                model.generate.assert_called_with(.5, sample_rate=16000, language="ko",
                                                  transcript_mode="verbatim", word_timestamps=True)
                self.assertEqual(raw[1][0]["word"], "가")
                self.assertEqual(raw[2][0]["index"], 1)
                model.config.word_timestamp_layer = None
                model.generate.return_value.segments = [{"text": "가 나"}]
                self.assertIn("lacks", core.recognize(name, model, b"")[3])
                self.assertFalse(model.generate.call_args.kwargs["word_timestamps"])
