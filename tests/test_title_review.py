import unittest
from agent_runtime.title_review import runs


class TitleReviewTest(unittest.TestCase):
    def test_fade_once(self):
        self.assertEqual(runs([1,.98,.82,.5,.3,0], 2, 1.5)["status"], "pass")

    def test_reappears_for_single_frame(self):
        result=runs([1,1,0,0,.99,0],2,1)
        self.assertEqual(result["issues"],[{"reason":"reappeared","startFrame":4,"endExclusive":5,"seconds":[2,2.5]}])

    def test_overruns(self):
        self.assertEqual(runs([1,1,1,0],2,1)["issues"][0]["reason"],"overrun")

    def test_empty_is_not_pass(self):
        self.assertEqual(runs([0,0,0],2,1)["status"],"inconclusive")
