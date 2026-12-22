import unittest

from ops.studio_tag import studio_tag


class StudioTagTests(unittest.TestCase):
    def test_uses_exact_series_not_date_or_sort_order(self):
        rows = ["v1.4.1.9 old", "v2026.12.19 ignored", "v1.4.1.11 newer",
                "v1.4.1 base", "v1.4.10.50 future", "v1.4.1.2 older"]
        self.assertEqual(studio_tag("1.4.1", rows, "new"), ("v1.4.1.12", True))
        self.assertEqual(studio_tag("1.4.1", rows, "older"), ("v1.4.1.2", False))

    def test_new_series_and_rerun(self):
        self.assertEqual(studio_tag("1.5.0", ["v1.4.1.12 a"], "b"), ("v1.5.0.1", True))
        self.assertEqual(studio_tag("1.5.0", ["v1.5.0 a"], "a"), ("v1.5.0", False))
        with self.assertRaises(ValueError):
            studio_tag("1.4.1-rc1", [], "a")
