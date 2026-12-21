import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'ops'))
from storage_images import expired
from storage_media import stale
from storage_report import level


class Guard(unittest.TestCase):
    def test_levels(self):
        self.assertEqual(list(map(level,[69,70,84,85])),['normal','warning','warning','critical'])

    def test_keep_recent_used_and_tagged(self):
        digest='sha256:'+'f'*64
        rows=[f'{i} <none> {digest}' for i in range(7)]+['7 stable '+digest,'8 <none> invalid']
        self.assertEqual([i for i,_ in expired(rows,{'5'})],['6'])

    def test_only_known_orphans(self):
        with tempfile.TemporaryDirectory() as root:
            folder=Path(root).resolve()/'.cut-render-abcdef12'
            folder.mkdir()
            p=folder/'mix.mov'
            p.touch()
            self.assertFalse(stale(folder,1))
            os.utime(p,(1,1))
            os.utime(folder,(1,1))
            self.assertEqual(stale(folder,2),[p])
            (folder/'user.mp4').touch()
            self.assertFalse(stale(folder,10**11))
