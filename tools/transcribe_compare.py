"""Offline adapters and measurements for compare_transcribe.py only."""
from array import array
import json
import math
import platform
import subprocess
import sys
from time import perf_counter
import unicodedata

RATE = 16000
MODELS = ("small", "turbo", "cohere-v2", "cohere-nano")


def extract(source, start, duration):
    if not source.is_file() or start < 0 or not 0 < duration <= 60000:
        raise ValueError("Provide a local file, nonnegative start and 1–60000 ms duration")
    pcm = subprocess.check_output([
        "ffmpeg", "-nostdin", "-v", "error", "-xerror", "-protocol_whitelist", "file,pipe",
        "-ss", str(start / 1000), "-i", str(source.resolve()), "-t", str(duration / 1000),
        "-map", "0:a:0", "-vn", "-ac", "1", "-ar", str(RATE), "-f", "s16le", "pipe:1"
    ], timeout=90)
    if len(pcm) < 32:
        raise ValueError("No complete millisecond of audio at the requested position")
    return pcm


def quiet_ranges(pcm, start):
    """Consecutive 20 ms RMS windows at or below -45 dBFS, at least 500 ms."""
    samples = array("h", pcm)
    if sys.byteorder != "little":
        samples.byteswap()
    ranges = []
    begin = None
    for i in range(0, len(samples) + 320, 320):
        block = samples[i:i + 320]
        if block and sum(x*x for x in block) <= len(block) * 32768**2 * 10**-4.5:
            if begin is None:
                begin = i
        elif begin is not None:
            end = min(i, len(samples))
            if end - begin >= RATE // 2:
                ranges.append([start + begin // 16, start + end // 16])
            begin = None
    return ranges


def normalize(text):
    return "".join(c for c in unicodedata.normalize("NFKC", text).casefold()
                   if not c.isspace() and not unicodedata.category(c).startswith("P"))


def score(reference, text):
    ref, hyp = normalize(reference or ""), normalize(text)
    if not ref:
        return dict(status="not_measured", cer=None, deletions=None)
    # (distance, deletions, insertions). Prefer fewer deletions on tied paths.
    row = [(j, 0, j) for j in range(len(hyp) + 1)]
    for i, char in enumerate(ref, 1):
        new = [(i, i, 0)]
        for j, other in enumerate(hyp, 1):
            diag, above, left = row[j - 1], row[j], new[-1]
            new.append(min(
                (diag[0] + (char != other), diag[1], diag[2]),
                (above[0] + 1, above[1] + 1, above[2]),
                (left[0] + 1, left[1], left[2] + 1),
            ))
        row = new
    distance, deleted, inserted = row[-1]
    return dict(status="measured", cer=distance / len(ref), referenceChars=len(ref),
                deletions=deleted, insertions=inserted, substitutions=distance-deleted-inserted)


def load_backend(name, folder):
    cohere = name.startswith("cohere-")
    for file in ("config.json", "tokenizer.json"):
        if not (folder / file).is_file():
            raise FileNotFoundError(f"Provide a complete local {name} directory (missing {file})")
    if cohere:
        if not any(folder.glob("*.safetensors")):
            raise FileNotFoundError("Provide local MLX .safetensors weights")
        if json.loads((folder / "config.json").read_text())["model_type"] != "cohere_asr_v2":
            raise ValueError("Expected MLX cohere_asr_v2 config.json")
        if (platform.system(), platform.machine()) != ("Darwin", "arm64"):
            raise ImportError("MLX Audio requires Apple Silicon macOS for this tool")
        from mlx_audio.stt.utils import load_model
        return load_model(folder, strict=True)
    if not (folder / "model.bin").is_file():
        raise FileNotFoundError("Provide local faster-whisper CTranslate2 model.bin")
    from faster_whisper import WhisperModel
    return WhisperModel(str(folder), device="cpu", compute_type="int8",
                        cpu_threads=4, local_files_only=True)


def recognize(name, model, pcm):
    import numpy as np
    audio = np.frombuffer(pcm, dtype="<i2").astype(np.float32) / 32768
    if name.startswith("cohere-"):
        heads = (model.config.word_timestamp_layer, model.config.word_boundary_layer)
        timed = None not in heads
        result = model.generate(audio, language="ko", transcript_mode="verbatim",
                                sample_rate=RATE, word_timestamps=timed)
        words = [w for s in result.segments or [] for w in s.get("words") or []]
        error = result.alignment_error if timed else "Checkpoint lacks word timestamp heads"
        return result.text, words, result.unaligned_words or [], error
    segments, _ = model.transcribe(audio, language="ko", word_timestamps=True,
                                   condition_on_previous_text=False, beam_size=5, vad_filter=False)
    segments = list(segments)
    words = [dict(word=w.word, start=w.start, end=w.end, probability=w.probability)
             for s in segments for w in s.words or []]
    return "".join(s.text for s in segments).strip(), words, [], None


def measure(raw, start, duration, quiet, reference):
    text, tokens, missed, error = raw
    words, gaps = [], []
    cursor = start
    for token in tokens:
        word = dict(text=token["word"], startMs=None, endMs=None)
        words.append(word)
        prob = token.get("probability")
        if prob is not None and math.isfinite(prob):
            word["probability"] = float(prob)
        a, b = token.get("start"), token.get("end")
        if any(t is None or not math.isfinite(t) for t in (a, b)):
            word["issue"] = "missing_time"
            continue
        a, b = start + round(1000*a), start + round(1000*b)
        word.update(startMs=a, endMs=b)
        if not start <= a < b <= start + duration:
            word["issue"] = "invalid_time"
        elif a < cursor:
            word["issue"] = "overlap_or_out_of_order"
        elif not word["text"].strip():
            word["issue"] = "empty_word"
        else:
            if a - cursor >= 500:
                gaps.append([cursor, a])
            cursor = b
            word["overlapsQuiet"] = any(a < right and b > left for left, right in quiet)
    if start + duration - cursor >= 500:
        gaps.append([cursor, start + duration])
    valid = [w for w in words if "issue" not in w]
    matches = normalize("".join(w["text"] for w in valid)) == normalize(text)
    partial = error or missed or len(valid) != len(words) or not matches or (text.strip() and not valid)
    return dict(status="partial" if partial else "ok" if text.strip() else "no_text",
                text=text, words=words, unalignedWords=missed, alignmentError=error,
                timedTextMatches=matches, gapsMs=gaps, quietWordCount=sum(w["overlapsQuiet"] for w in valid),
                accuracy=score(reference, text))


def benchmark(name, folder, pcm, start, quiet, reference):
    started = perf_counter()
    stage = "load"
    result = dict(model=name, modelDir=str(folder), loadMs=None, transcribeMs=None)
    try:
        model = load_backend(name, folder)
        loaded = perf_counter()
        result["loadMs"] = round((loaded-started)*1000, 2)
        stage = "transcribe"
        raw = recognize(name, model, pcm)
        result["transcribeMs"] = round((perf_counter()-loaded)*1000, 2)
        stage = "measure"
        result.update(measure(raw, start, round(len(pcm)/32), quiet, reference))
        json.dumps(result, allow_nan=False)
    except Exception as exc:
        unavailable = isinstance(exc, (ImportError, FileNotFoundError))
        return dict(model=name, modelDir=str(folder), status="unavailable" if unavailable else "error",
                    stage=stage, error=f"{type(exc).__name__}: {exc}",
                    elapsedMs=round((perf_counter()-started)*1000, 2))
    return result


def timestamp(ms):
    seconds, ms = divmod(ms, 1000)
    minutes, seconds = divmod(seconds, 60)
    hours, minutes = divmod(minutes, 60)
    return f"{hours:02}:{minutes:02}:{seconds:02},{ms:03}"


def subtitles(words):
    cues = []
    for w in words:
        if "issue" in w:
            continue
        text = " ".join(w["text"].split())
        cues.append(f"{len(cues)+1}\n{timestamp(w['startMs'])} --> {timestamp(w['endMs'])}\n{text}\n\n")
    return "".join(cues)
