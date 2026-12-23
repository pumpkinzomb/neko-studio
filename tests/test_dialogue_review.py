import unittest
from agent_runtime.speech_review import analyse, scan
from agent_runtime.dialogue_review import compare_inputs


class Review(unittest.TestCase):
    def test_no_words_still_detects_audio_and_ignores_aside(self):
        from agent_runtime.dialogue_timing import review
        clip = dict(id='a', startMs=5000, rate=2, cues=[
            dict(startMs=0, endMs=1800, direction=dict(look='aside'))])
        report = review(clip, dict(offsetMs=0, endMs=1800, words=[]),
                        [(5000, 8600, [(6000, 7600)], [(6032, 7580)])])
        gap, = report['gaps']
        self.assertEqual((gap['startMs'], gap['endMs'], gap['candidate']), (500, 1300, ''))
        self.assertEqual(report['lines'], [])
        self.assertTrue(report['directionChecks'])

    def test_timing_patch_keeps_quotes_and_closes_tiny_gap(self):
        from agent_runtime.dialogue_timing import review
        clip = dict(id='a', startMs=0, cues=[
            dict(startMs=0, endMs=1200, text='Hello'),
            dict(startMs=1200, endMs=3000, text='적었어요')])
        result = dict(offsetMs=0, endMs=3200, words=[(1390, 2000, '썼어요', .94)])
        evidence = [(0, 3200, [(1390, 2000)], [(1410, 2000)])]
        report = review(clip, result, evidence)
        self.assertEqual(report['lines'], [
            dict(clip_id='a', cue_index=0, end_ms=1300),
            dict(clip_id='a', cue_index=1, start_ms=1300)])
        self.assertEqual(report['textChecks'][1]['reason'], 'different')
        clip['cues'][0]['locked'] = True
        self.assertFalse(review(clip, result, evidence)['lines'])

    def test_source_rate_and_low_confidence(self):
        clip = dict(id='a', contentId='local/a', rate=2, startMs=43000,
                    cues=[dict(startMs=0, endMs=500), dict(startMs=500, endMs=1000)])
        timeline = dict(revision=5, clips=[clip])
        def recognize(path, group):
            self.assertEqual(group[1][1:], (44000, 45000))
            return [(43020, '적었어요', .92), (44000, 'guess', .2)]
        batch, = compare_inputs(timeline, {'local/a': 'source'}, recognize)
        self.assertEqual(batch['revision'], 5)
        self.assertEqual([line['heard'] for line in batch['lines']], ['적었어요', ''])
        missing, = compare_inputs(timeline, {}, recognize)
        self.assertTrue(all(not line['heard'] for line in missing['lines']))

    def test_uncovered_speech_and_uncertain_text(self):
        clip = dict(cues=[dict(startMs=0, endMs=5000, direction=dict(look='aside')),
                          dict(startMs=0, endMs=5000, direction=dict(look='title')),
                          dict(startMs=0, endMs=600)])
        result = analyse(clip, [(0, 400, ' 뭐야?', .4), (410, 600, ' 어', .91),
                                (1400, 1700, ' 잠깐', .95)])
        self.assertEqual([f['uncovered'] for f in result['recheck']], [False, True])
        self.assertEqual([p['text'] for p in result['phrases']], ['뭐야?', '어', '잠깐'])
        self.assertEqual(result['uncoveredCount'], 1)

    def test_no_cues_rate_pagination_and_window_boundary(self):
        clip = dict(id='a', startMs=40000, durationMs=40000, rate=2, cues=[])
        def recognize(a, b):
            self.assertTrue(40000 <= a < b <= 120000)
            return [(63950, 64050, ' 어', .95)] if a < 64000 < b else []
        result = scan(clip, 0, recognize)
        self.assertEqual(result['words'], [[11975, 12025, ' 어', .95]])
        self.assertEqual(result['uncoveredCount'], 1)
        self.assertEqual(result['nextOffsetMs'], 36000)
        tail = scan(clip, 36000, recognize)
        self.assertIsNone(tail['nextOffsetMs'])
        self.assertEqual(tail['phrases'], [])
        with self.assertRaises(ValueError):
            scan(clip, 40000, recognize)

    def test_multilingual_breaks_and_width(self):
        words = [(i*200, i*200+150, w, .98) for i,w in enumerate(
            ['本当？', 'はい。', 'أين؟', ' Here!', ' अच्छा।', '네'])]
        phrases = analyse(dict(cues=[]), words)['phrases']
        self.assertEqual(len(phrases), 6)
        words = [(0, 150, '字'*28, .98), (160, 300, '文', .98)]
        self.assertEqual(len(analyse(dict(cues=[]), words)['phrases']), 2)

    def test_alignment_preserves_words_and_rejects_changed_text_or_bad_times(self):
        from tools.compare_speech import retime
        words = [(0, .3, ' Hello', .89), (.3, .5, '!', .9)]
        unit = dict(word='Hello!', start=.1, end=.7)
        result = retime(words, [unit], 1)
        self.assertEqual([w[2:] for w in result], [w[2:] for w in words])
        self.assertAlmostEqual(result[0][1], .6)
        for change in [dict(word='Help!'), dict(end=2), dict(end=0)]:
            with self.assertRaises(ValueError):
                retime(words, [{**unit, **change}], 1)
