"""Independent, offline speech pass. Never write captions or infer silence from ASR."""
import ctypes as ct
import math
import os
import subprocess
import unicodedata
from bisect import bisect_right

from .frame_engine import _library
from .safe_input import SAFE_INPUT


def display_width(text):
    return sum(2 if unicodedata.east_asian_width(c) in ('W', 'F') else 1
               for c in text if not unicodedata.combining(c))


def terminal(text):
    return text.rstrip('”’」』»"').endswith(('.', '?', '!', '…', '。', '？', '！', '؟', '।', '۔'))


def native_breaks(words):
    fn = getattr(_library(), 'neko_speech_breaks_v1', None)
    if not fn or not words or len(words) > 100000:
        return None
    rows = []
    for a, b, text, _ in words:
        if not (isinstance(a, int) and isinstance(b, int) and 0 <= a < b < 2**64):
            return None
        if text != text.rstrip():
            return None
        rows.extend((a, b, display_width(text), display_width(text.strip()), terminal(text.strip())))
    flags = (ct.c_uint8 * len(words))()
    fn.argtypes = (ct.POINTER(ct.c_uint64), ct.c_size_t, ct.POINTER(ct.c_uint8))
    fn.restype = ct.c_bool
    if fn((ct.c_uint64 * len(rows))(*rows), len(words), flags):
        return list(flags)
    return None


def analyse(clip, words):
    """Words and output use clip-relative milliseconds, before text cleanup."""
    spans = sorted((c['startMs'], c['endMs']) for c in clip['cues']
                   if (c.get('direction') or {}).get('look') not in ('aside', 'note', 'title'))
    ends, high = [], -1
    for _, end in spans:
        high = max(high, end)
        ends.append(high)
    starts = [start for start, _ in spans]
    phrases, flags = [], []
    words = [w for w in words if w[1] > w[0] and w[2].strip()]
    splits = native_breaks(words)
    for index, (start, end, raw, confidence) in enumerate(words):
        i = bisect_right(starts, end + 150) - 1
        missing = i < 0 or ends[i] < start - 150
        if missing or confidence < .6:
            flags.append(dict(startMs=start, endMs=end, text=raw.strip(),
                              confidence=confidence, uncovered=missing))
        last = phrases[-1] if phrases else None
        split = splits[index] if splits is not None else (
            not last or start-last['endMs'] >= 450 or terminal(last['text'])
            or end-last['startMs'] > 4500 or display_width(last['text']+raw) > 56)
        if split:
            phrases.append(dict(startMs=start, endMs=end, text=raw.strip()))
        else:
            last.update(endMs=max(end,last['endMs']), text=(last['text']+raw).strip())
    return dict(phrases=phrases, recheck=flags, wordCount=len(words),
                uncoveredCount=sum(f['uncovered'] for f in flags))


def decode(model, path, start, end, language, report=None, evidence=None):
    import numpy as np
    pcm = subprocess.run(['ffmpeg','-v','error','-nostdin','-vn',*SAFE_INPUT,
                          '-ss',str(start/1000),'-i',str(path),'-t',str((end-start)/1000),
                          '-vn','-ac','1','-ar','16000','-f','s16le','pipe:1'],
                         capture_output=True, timeout=45, check=True).stdout
    if len(pcm) < max(2, (end-start-100)*32):
        raise ValueError('Incomplete source audio')
    audio = np.frombuffer(pcm, dtype='<i2').astype(np.float32)/32768
    if evidence is not None:
        from .dialogue_timing import detect
        evidence.append((start, end, *detect(audio, start)))
    yield from transcribe(model, audio, start, language, report)


def transcribe(model, audio, start, language, report):
    segments, info = model.transcribe(audio, language=language, word_timestamps=True,
        condition_on_previous_text=False, beam_size=5, vad_filter=True,
        vad_parameters=dict(min_silence_duration_ms=500, speech_pad_ms=250))
    segments = list(segments)
    words = [(w.start, w.end, w.word, round(w.probability, 3))
             for segment in segments for w in segment.words or []]
    method = 'asr'
    if report is not None:
        report.append(dict(sourceStartMs=start, language=info.language if words else None,
                           probability=round(info.language_probability, 3) if words and not language else None,
                           alignment=method))
    for a, b, text, p in words:
        yield (start+round(a*1000), start+round(b*1000), text, p)


def scan(clip, offset, recognize):
    """At most 72 source seconds per request. Context never extends outside the cut."""
    rate = clip.get('rate', 1)
    origin, length = clip['startMs'], clip['durationMs']
    if not (math.isfinite(rate) and 0 < rate <= 16 and 0 <= offset < length and origin >= 0):
        raise ValueError('Invalid clip range')
    stop = min(length, offset+int(72000/rate))
    src = lambda ms: origin+round(ms*rate)
    left, right = src(offset), src(stop)
    words = []
    while left < right:
        edge = min(right, left+24000)
        for a,b,text,p in recognize(max(origin,left-600),min(src(length),edge+600)):
            if left <= (a+b)/2 < edge and b>a:
                words.append([max(0,round((a-origin)/rate)),min(length,round((b-origin)/rate)),text,p])
        left = edge
    words.sort(key=lambda x:x[0])
    return dict(clip_id=clip['id'], offsetMs=offset, endMs=stop,
                nextOffsetMs=stop if stop < length else None, words=words,
                **analyse(clip,words))


def model_name():
    name=os.environ.get('NEKO_SPEECH_MODEL','small')
    if name not in ('small','medium','large-v3','turbo'):
        raise ValueError('Choose an installed Whisper model')
    return name
