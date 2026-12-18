from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
from ops import release

GOOD = release.REPO+'@sha256:'+'a'*64
NEW = release.REPO+'@sha256:'+'b'*64


class ReleaseChecks(unittest.TestCase):
    def test_failed_candidate_reactivates_previous_only(self):
        calls=[]
        def switch(ref):
            calls.append(ref)
            if ref == NEW:
                raise subprocess.CalledProcessError(1,'unhealthy')
        with self.assertRaises(subprocess.CalledProcessError):
            release.rollout(NEW,GOOD,switch)
        self.assertEqual(calls,[NEW,GOOD])

    def test_healthy_candidate_not_reverted(self):
        calls=[]
        release.rollout(NEW,GOOD,calls.append)
        self.assertEqual(calls,[NEW])

    def test_untrusted_or_mutable_image_never_launched(self):
        for ref in ['other:latest',release.REPO+':stable',NEW+'-invalid']:
            with self.assertRaises(ValueError):
                release.rollout(ref,GOOD,lambda r:self.fail('unexpected launch'))

    def test_snapshot_restarts_service_on_failure(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(release,'run'), \
                patch.object(release,'activate') as start, patch.object(release,'codec',side_effect=OSError):
            with self.assertRaises(OSError):
                release.snapshot(GOOD,'neko-data',Path(tmp))
            start.assert_called_once_with(GOOD)
            self.assertFalse(list(Path(tmp).glob('*.tar.gz')))

    def test_restore_requires_distinct_volume_and_checksum(self):
        with tempfile.TemporaryDirectory() as tmp,patch.object(release,'run'),patch.object(release,'activate'):
            folder=Path(tmp)
            def fake(ref,volume,op,f):
                if op=='backup': f.write(b'test fixture')
                else: self.assertEqual(f.read(),b'test fixture')
            with patch.object(release,'codec',side_effect=fake):
                release.snapshot(GOOD,'neko-data',folder)
                archive,=folder.glob('*.tar.gz')
                release.restore(archive,'neko-restore-check','neko-data')
                with self.assertRaises(ValueError):
                    release.restore(archive,'neko-data','neko-data')
                archive.write_bytes(b'damaged')
                with self.assertRaisesRegex(ValueError,'checksum'):
                    release.restore(archive,'neko-restore-check','neko-data')

    def test_digest_selection(self):
        row='Digest:  '+GOOD.split('@')[1]+'\n'
        self.assertEqual(release.published_digest(row),GOOD)
        with self.assertRaises(ValueError):
            release.published_digest(row+row)

    def test_disabled_by_default(self):
        with patch.dict('os.environ',{},clear=True),patch('sys.argv',['release','sync']),patch.object(release,'run') as docker:
            with self.assertRaises(SystemExit):
                release.main()
            docker.assert_not_called()
