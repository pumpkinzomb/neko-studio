"""Conservative dialogue suggestions; no timeline writes or inferred quotations."""
import unicodedata


def detect(audio, start):
    from faster_whisper.vad import VadOptions, get_speech_timestamps
    spans = []
    for threshold in (.35, .6):
        opts = VadOptions(threshold=threshold, min_silence_duration_ms=180,
                          min_speech_duration_ms=120, speech_pad_ms=0)
        spans.append([(start+s['start']//16, start+s['end']//16)
                      for s in get_speech_timestamps(audio, opts)])
    return spans


def normalize(text):
    return ''.join(c for c in unicodedata.normalize('NFC', text).casefold()
                   if not c.isspace() and not unicodedata.category(c).startswith('P'))


def review(clip, result, evidence):
    origin, rate = clip['startMs'], clip.get('rate', 1)
    begin, stop = result['offsetMs'], result['endMs']
    words = result['words']
    cues = clip['cues']
    edits, checks, direction = {}, [], []
    order = sorted(range(len(cues)), key=lambda i: cues[i]['startMs'])
    for position, i in enumerate(order):
        q = cues[i]
        a, b = q['startMs'], q['endMs']
        look = (q.get('direction') or {}).get('look', 'dialogue')
        if not begin <= a < stop:
            continue
        if look not in ('dialogue', 'emphasis'):
            direction.append(dict(cue_index=i, look=look, check='separate_from_speech'))
            continue
        if look == 'emphasis':
            direction.append(dict(cue_index=i, look=look, check='verify_quote_and_reveal'))
        if b > stop:
            checks.append(dict(cue_index=i, reason='cross_page'))
            continue
        selected = [w for w in words if a <= (w[0]+w[1])/2 < b]
        heard = ''.join(w[2] for w in selected).strip()
        reason = ('unresolved' if not heard else
                  'different' if normalize(heard) != normalize(q.get('text', '')) else
                  'uncertain' if any(w[3] < .6 for w in selected) else None)
        if reason:
            checks.append(dict(cue_index=i, reason=reason, candidate=heard[:500]))
        if q.get('locked') or look != 'dialogue' or not selected:
            continue
        # Compare in source time, then express the reading lead in output time.
        source = origin + round(a*rate)
        window = next((w for w in evidence if w[0] <= source < w[1]), None)
        if not window:
            continue
        _, _, soft, strict = window
        if any(x <= source+60 and y > source+90 for x,y in soft):
            continue
        candidates = [x for x,y in soft if 110 <= x-source <= 730 and y-x >= 240
                      and any(abs(z-x) <= 96 for z,_ in strict)]
        if len(candidates) != 1:
            continue
        onset = (candidates[0]-origin)/rate
        proposed = round((onset-90)/10)*10
        if not 60 <= proposed-a <= 650 or b-proposed < max(900, 85*len(normalize(q.get('text','')))):
            continue
        if not any(x <= onset+180 and y >= onset-100 for x,y,_,_ in selected):
            continue
        if position:
            prev = order[position-1]
            p = cues[prev]
            if p['endMs'] > a:
                continue
            if proposed-p['endMs'] <= 125:
                if (p.get('locked') or p['startMs'] < begin or
                        (p.get('direction') or {}).get('look', 'dialogue') != 'dialogue'):
                    continue
                edits.setdefault(prev, {})['end_ms'] = proposed
        edits.setdefault(i, {})['start_ms'] = proposed
    gaps = []
    for left, right, soft, strict in evidence:
        for x, y in soft:
            if not left <= x < right or not any(min(y,v)-max(x,u) >= 120 for u,v in strict):
                continue
            cursor = max(begin, round((x-origin)/rate))
            end = min(stop, round((y-origin)/rate))
            for j in order + [None]:
                cue = cues[j] if j is not None else dict(startMs=end, endMs=end)
                if (cue.get('direction') or {}).get('look') not in (None, 'dialogue', 'emphasis'):
                    continue
                edge = min(cue['startMs'], end)
                if edge-cursor >= 320:
                    candidate = ''.join(w[2] for w in words if w[0] < edge and w[1] > cursor)
                    gaps.append(dict(startMs=cursor, endMs=edge, candidate=candidate.strip()[:500],
                                     reason='uncovered_audio', needsListening=True))
                cursor = max(cursor, cue['endMs'])
                if cursor >= end:
                    break
    return dict(gaps=gaps, lines=[dict(clip_id=clip['id'], cue_index=i, **patch)
                       for i,patch in sorted(edits.items())],
                textChecks=checks, directionChecks=direction,
                method='dual_vad_asr', status='suggestions_only')
