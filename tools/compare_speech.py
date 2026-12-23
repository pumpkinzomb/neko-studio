"""Offline development benchmark. No uploads or timeline writes."""
import argparse
import json
from pathlib import Path
import statistics
import subprocess

import math
from agent_runtime.speech_alignment import language_code
from agent_runtime.speech_review import model_name


def retime(words, aligned, duration):
    """Keep the original token boundaries even if the aligner splits differently."""
    norm = lambda s: ''.join(s.split())
    if ''.join(norm(w[2]) for w in words) != ''.join(norm(w['word']) for w in aligned):
        raise ValueError('Transcript changed')
    ticks = []
    previous = 0
    for item in aligned:
        start, end = item['start'], item['end']
        n = len(norm(item['word']))
        if not n or not previous <= start < end <= duration or not math.isfinite(end):
            raise ValueError('Invalid alignment')
        ticks.extend((start+(end-start)*i/n, start+(end-start)*(i+1)/n) for i in range(n))
        previous = end
    result, i = [], 0
    for _, _, text, confidence in words:
        j = i + len(norm(text))
        if j <= i:
            raise ValueError('Empty token')
        result.append((ticks[i][0], ticks[j-1][1], text, confidence))
        i = j
    return result


def compare(source, folder, start, duration, language, boundaries=False):
    import numpy as np
    import torch
    from faster_whisper import WhisperModel
    from whisperx.alignment import load_align_model, align
    torch.set_num_threads(4)
    if not source.is_file() or not folder.is_dir() or start < 0 or not 0 < duration <= 24000:
        raise ValueError('Expected a local clip of at most 24 seconds and a local CTC directory')
    pcm = subprocess.check_output(['ffmpeg','-v','error','-nostdin','-protocol_whitelist','file,pipe',
        '-ss',str(start/1000),'-i',str(source.resolve()),'-t',str(duration/1000),
        '-vn','-ac','1','-ar','16000','-f','s16le','pipe:1'], timeout=45)
    audio = np.frombuffer(pcm, dtype='<i2').astype(np.float32)/32768
    asr = WhisperModel(model_name(), device='cpu', compute_type='int8',
                       cpu_threads=4, local_files_only=True)
    segments, info = asr.transcribe(audio, language=language_code(language), word_timestamps=True,
        condition_on_previous_text=False, beam_size=5, vad_filter=True,
        vad_parameters=dict(min_silence_duration_ms=500, speech_pad_ms=250))
    segments = list(segments)
    words = [(w.start, w.end, w.word, w.probability) for s in segments for w in s.words or []]
    if not words:
        raise ValueError('No speech to compare')
    model, meta = load_align_model(info.language, 'cpu', model_name=str(folder.resolve()),
                                  model_cache_only=True)
    transcript = [dict(start=s.start, end=s.end, text=s.text) for s in segments]
    result = align(transcript, model, meta, audio, 'cpu', interpolate_method='ignore')
    aligned = retime(words, result['word_segments'], len(audio)/16000)
    shifts = [round(1000*(b[0]-a[0])) for a,b in zip(words,aligned)]
    if boundaries:
        return dict(sourceStartMs=start, durationMs=duration, language=info.language,
                    tokens=[dict(text=a[2], asr=[round(t*1000) for t in a[:2]],
                                 aligned=[round(t*1000) for t in b[:2]])
                            for a,b in zip(words, aligned)])
    return dict(language=info.language, words=len(words), startShiftMs=shifts,
                medianAbsoluteShiftMs=statistics.median(map(abs,shifts)),
                maxAbsoluteShiftMs=max(map(abs,shifts)), accuracy='not_measured')


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('source', type=Path)
    cli.add_argument('folder', type=Path)
    cli.add_argument('start', type=int, help='source ms')
    cli.add_argument('duration', type=int, help='source ms')
    cli.add_argument('--language', default='auto')
    cli.add_argument('--boundaries', action='store_true', help='Emit both clip-relative timings in ms')
    print(json.dumps(compare(**vars(cli.parse_args()))))
