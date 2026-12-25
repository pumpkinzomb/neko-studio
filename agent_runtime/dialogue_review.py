"""Local only. Pipe a full timeline_read JSON into this module. No project writes."""
import argparse
import json
import subprocess
import sys
from pathlib import Path

from .local_render import file_stamp, media_id


def windows(timeline, sources):
    for clip in timeline['clips']:
        source = sources.get(clip.get('contentId'))
        rate = clip.get('rate', 1)
        if not isinstance(rate, (int, float)) or not 0 < rate <= 16:
            raise ValueError('Unsupported playback speed')
        group = []
        for i, cue in sorted(enumerate(clip['cues']), key=lambda pair: pair[1]['startMs']):
            start, end = (clip['startMs'] + round(cue[k]*rate) for k in ('startMs', 'endMs'))
            if not 0 <= start < end:
                raise ValueError('Invalid source timing')
            if group and (end-group[0][1] > 26000 or start-group[-1][2] > 500):
                yield source, group
                group = []
            group.append((dict(clip_id=clip['id'], cue_index=i), start, end))
        if group:
            yield source, group


def listen(model, source, group, language):
    import numpy as np
    origin = max(0, group[0][1]-400)
    duration = max(end for _, _, end in group)+400-origin
    if source is None or duration > 30000:
        return []
    pcm = subprocess.run(['ffmpeg','-v','error','-nostdin','-vn','-protocol_whitelist','file,pipe',
                          '-ss',str(origin/1000),'-i',str(source),'-t',str(duration/1000),
                          '-vn','-ac','1','-ar','16000','-f','s16le','pipe:1'],
                         capture_output=True, timeout=45, check=True).stdout
    if not pcm:
        return []
    audio = np.frombuffer(pcm, dtype='<i2').astype(np.float32)/32768
    segments, _ = model.transcribe(audio, language=language, word_timestamps=True,
                                   condition_on_previous_text=False, beam_size=3)
    return [(origin+500*(w.start+w.end), w.word, w.probability)
            for segment in segments for w in segment.words or []]


def compare_inputs(timeline, sources, recognize):
    lines = []
    for source, group in windows(timeline, sources):
        words = recognize(source, group) if source else []
        for ref, start, end in group:
            selected = [(word, p) for mid, word, p in words if start <= mid < end]
            text = ''.join(word for word, _ in selected).strip()
            if len(text)>500 or any(p < .35 for _, p in selected):
                text = ''
            lines.append(dict(**ref, heard=text))
            if len(lines) == 50:
                yield dict(revision=timeline['revision'], lines=lines)
                lines = []
    if lines:
        yield dict(revision=timeline['revision'], lines=lines)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('originals', nargs='+', type=Path)
    parser.add_argument('--language', default='auto')
    parser.add_argument('--verified', nargs=2, metavar=('CONTENT','STAMP'),
                        help='content id the caller hashed the single original to, and its stamp at that time')
    parser.add_argument('--speech', action='store_true')
    parser.add_argument('--offset-ms', type=int, default=0)
    args = parser.parse_args()
    data = json.load(sys.stdin)
    if data.get('status') != 'ok' or not data.get('revision') or not data.get('clips'):
        parser.error('Expected timeline_read detail=full')
    from .speech_alignment import language_code
    language = language_code(args.language)
    from faster_whisper import WhisperModel
    def identify(path):
        if args.verified and file_stamp(path.stat()) == args.verified[1]:
            return args.verified[0]
        return media_id(path)
    files = {identify(p): p.resolve() for p in args.originals if p.is_file() and not p.is_symlink()}
    if not any(c.get('contentId') in files for c in data['clips']):
        parser.error('No matching local original')
    from .speech_review import decode, model_name, scan
    name = model_name()
    model = WhisperModel(name, device='cpu', compute_type='int8', cpu_threads=4, local_files_only=True)
    if args.speech:
        clip, = data['clips']
        from .dialogue_timing import review
        report, evidence = [], []
        result = scan(clip, args.offset_ms, lambda a,b: decode(
            model, files[clip['contentId']], a,b,language,report,evidence))
        result['dialogueReview'] = review(clip, result, evidence)
        print(json.dumps(dict(speech_review=result, revision=data['revision'], model=name,
                    timing='clip-relative ms; see windows for alignment method', windows=report,
                    status='needs_listening', language=args.language),ensure_ascii=False))
        sys.exit(0)
    for batch in compare_inputs(data, files, lambda p, g: listen(model, p, g, language)):
        print(json.dumps({'caption_check':batch}, ensure_ascii=False), flush=True)
