"""Listen to single captions again, apart from the rest of the footage. Local, offline, writes nothing.

stdin: {"sources": [{"path", "content", "verified"?, "cues": [{"clip_id", "cue_index", "start_ms", "end_ms", "text"}]}], "language", "seconds"}
A stronger model than the caption pass used is taken when this computer has one, so that the second
opinion is a different one. "same_model" says when it was not.
"""
import json
from pathlib import Path
import sys
import time

from .caption_pass import audio, length_of
from .local_render import is_original


def load():
    from faster_whisper import WhisperModel
    from .speech_review import model_name
    first = model_name()
    for name in ('turbo', 'large-v3', 'medium', first):
        try:
            return name, WhisperModel(name, device='cpu', compute_type='int8', cpu_threads=4, local_files_only=True)
        except Exception:  # noqa: BLE001 - not cached here: try the next one
            continue
    raise ValueError('local_files_only')


def together(cues):
    """A recogniser takes as long for one second as for twenty, so neighbours share a listen."""
    groups = []
    for q in sorted(cues, key=lambda q: q['start_ms']):
        last = groups[-1] if groups else None
        if last and q['start_ms']-last[-1]['end_ms'] <= 6000 and q['end_ms']-last[0]['start_ms'] <= 22_000:
            last.append(q)
        else:
            groups.append([q])
    return groups


def check(request, model=load, clock=time.monotonic):
    from .speech_alignment import language_code
    began, budget, language = clock(), min(150, request.get('seconds', 80)), language_code(request.get('language', 'auto'))
    name, engine = model()
    lines, slowest = [], 0
    for source in request['sources']:
        path = Path(source['path'])
        if not is_original(path, source['content'], source.get('verified')):
            raise ValueError('file_changed')
        duration = length_of(path)
        for group in together(source['cues']):
            if lines and clock()-began+slowest > budget:
                break
            tick = clock()
            a, b = max(0, group[0]['start_ms']-900), min(duration, max(q['end_ms'] for q in group)+900)
            words = []
            if b-a > 200:
                segments, _ = engine.transcribe(audio(path, a, b), language=language, word_timestamps=True,
                                                condition_on_previous_text=False, beam_size=5, vad_filter=False)
                words = [(a+500*(w.start+w.end), w.word, w.probability) for s in segments for w in s.words or []]
            for q in group:
                said = [(text, p) for at, text, p in words if q['start_ms']-250 <= at < q['end_ms']+250]
                sure = sum(p for _, p in said)/len(said) if said else 0
                # Below this the words are a guess and comparing them would settle nothing.
                lines.append({'clip_id': q['clip_id'], 'cue_index': q['cue_index'], 'confidence': round(sure, 2),
                              'heard': ''.join(text for text, _ in said).strip()[:500] if sure >= .5 else ''})
            slowest = max(slowest, clock()-tick)
    from .speech_review import model_name
    return {'lines': lines, 'model': name, 'same_model': name == model_name(), 'elapsed_s': round(clock()-began, 1)}


if __name__ == '__main__':
    try:
        result = check(json.load(sys.stdin))
    except ValueError as error:
        result = {'error': str(error) if str(error) in ('file_changed', 'decode_error', 'local_files_only') else 'invalid_request'}
    json.dump(result, sys.stdout, ensure_ascii=False, allow_nan=False)
    sys.exit(2 if 'error' in result else 0)
