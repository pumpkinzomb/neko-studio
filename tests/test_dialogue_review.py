import unittest
from agent_runtime.dialogue_review import compare_inputs


class Review(unittest.TestCase):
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
