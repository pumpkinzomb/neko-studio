"""Local-only R2 integration fixture: use real rclone local and crypt backends."""
from pathlib import Path
import os
import shutil
import tempfile
import unittest
from unittest.mock import patch
from ops import r2_store as r


class Offsite(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name).resolve()
        self.accounts=self.root/'accounts'
        self.media=self.accounts/'alice/work/.working_dir/proj/uploads'
        self.media.mkdir(parents=True)
        self.clip=self.media/'hello world.mp4'
        self.clip.write_bytes(b'film')
        os.utime(self.clip,(100,100))
        self.stamp='20261221T000000123456Z'
        self.folder=self.root/'snapshots'
        self.folder.mkdir()
        self.archive=self.folder/(self.stamp+'.tar.gz')
        self.dump=self.folder/(self.stamp+'.pgdump')
        self.archive.write_bytes(b'archive bytes')
        self.dump.write_bytes(b'database bytes')
        self.archive.with_suffix('.sha256').write_text(r.digest(self.archive)+'\nimage\n'+r.digest(self.dump)+'\n')

    def test_requires_private_and_encrypted_storage(self):
        config=self.root/'sample'
        config.write_text('[studio-backup]\ntype = s3\n')
        config.chmod(0o600)
        with self.assertRaises(ValueError):r.check_config(config,'backup')
        config.write_text('[studio-backup]\ntype = crypt\npassword = test\nremote = studio-vault:neko-studio-backups\n'
                          '[studio-vault]\ntype = s3\nprovider = Cloudflare\nendpoint = https://'+32*'a'+'.r2.cloudflarestorage.com')
        r.check_config(config,'backup')
        config.chmod(0o644)
        with self.assertRaises(ValueError):r.check_config(config,'recover')

    def test_isolation(self):
        (self.media/'secret.json').write_text('not media')
        (self.media/'another.mp4').symlink_to(self.clip)
        (self.media/'.hidden.mp4').touch()
        (self.media.parent/'local').mkdir()
        (self.media.parent/'local'/'other.mp4').touch()
        self.assertEqual(list(r.inventory(self.accounts)),[('alice',self.media.parent,['uploads/hello world.mp4'])])
        self.dump.write_bytes(b'changed')
        with self.assertRaises(ValueError):
            r.backup(self.folder,self.stamp)
        with self.assertRaises(ValueError):
            r.recover(self.root/'out','../wrong')

    @unittest.skipUnless(shutil.which('rclone'),'requires rclone')
    def test_roundtrip(self):
        import subprocess
        config=self.root/'test.conf'
        secret=subprocess.check_output(['rclone','obscure','fixture-only'],text=True).strip()
        config.write_text('[studio-media]\ntype = alias\nremote = '+str(self.root/'media')+
            '\n[studio-backup]\ntype = crypt\nremote = '+str(self.root/'encrypted')+
            '\npassword = '+secret+'\n')
        with patch.dict(os.environ,STUDIO_R2_CONFIG=str(config)):
            r.mirror(self.accounts)
            r.mirror(self.accounts,True)
            obj=self.root/'media/neko-studio-media/accounts/alice/proj/uploads/hello world.mp4'
            self.assertEqual(obj.read_bytes(),b'film')
            self.clip.write_bytes(b'updated')
            os.utime(self.clip,(200,200))
            r.mirror(self.accounts)
            self.assertEqual(obj.read_bytes(),b'updated')
            versions=list((self.root/'media/neko-studio-media/versions').rglob('*.mp4'))
            self.assertEqual(versions[0].read_bytes(),b'film')
            r.backup(self.folder,self.stamp)
            r.backup(self.folder,self.stamp)
            dest=self.root/'restore'
            r.recover(dest,self.stamp)
            self.assertEqual((dest/self.dump.name).read_bytes(),self.dump.read_bytes())
            with self.assertRaises(FileExistsError):
                r.recover(dest,self.stamp)
            for file in (self.root/'encrypted').rglob('*'):
                if file.is_file():self.assertNotIn(b'database bytes',file.read_bytes())
