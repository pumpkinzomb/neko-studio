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

    def test_database_dump_is_paired_and_restored_beside_live(self):
        with tempfile.TemporaryDirectory() as tmp,patch.object(release,'activate'),patch.object(release,'codec'):
            folder=Path(tmp)
            calls=[]
            def docker(*args,**kwargs):
                calls.append(args)
                if 'pg_dump' in args: kwargs['stdout'].write(b'PGDMP fixture')
                if 'pg_restore' in args: self.assertEqual(kwargs['stdin'].read(),b'PGDMP fixture')
            with patch.object(release,'run',side_effect=docker):
                release.snapshot(GOOD,'neko-data',folder)
                archive,=folder.glob('*.tar.gz')
                dump,=folder.glob('*.pgdump')
                self.assertEqual(archive.with_suffix('.sha256').read_text().splitlines()[2],release.checksum(dump))
                # The dump is taken while the writer is stopped, before restart.
                names=[a[a.index('exec')+3] if 'exec' in a else a[-1] for a in calls if 'exec' in a or 'stop' in a]
                self.assertEqual(names[:2],['studio','pg_dump'])
                release.restore(archive,'neko-restore-check','neko-data')
                self.assertIn('neko_restore_check',[a for c in calls if 'createdb' in c for a in c])
                dump.write_bytes(b'damaged')
                with self.assertRaisesRegex(ValueError,'dump checksum'):
                    release.restore(archive,'neko-restore-check','neko-data')
            with self.assertRaises(ValueError):
                release.restore_database(GOOD,dump,'neko_studio')

    def test_database_password_files_must_be_private_per_user(self):
        from types import SimpleNamespace
        owners={'db-password':10001,'db-password.postgres':999}
        def stat(path):
            return SimpleNamespace(st_uid=owners[path.name],st_mode=0o600)
        with patch.object(Path,'is_file',return_value=True),patch.object(Path,'is_symlink',return_value=False),patch.object(Path,'stat',stat):
            release.database_secrets(Path('/etc/neko'))
            owners['db-password.postgres']=10001
            with self.assertRaises(ValueError): release.database_secrets(Path('/etc/neko'))

    def test_login_overlay_for_stop_and_restart(self):
        from types import SimpleNamespace
        with patch.dict('os.environ',{'STUDIO_LOGIN':'yes'}), patch.object(release,'run') as docker:
            with patch.object(Path,'is_file',return_value=False), self.assertRaises(ValueError):
                release.activate(GOOD)
            docker.assert_not_called()
            with patch.object(Path,'is_file',return_value=True), patch.object(Path,'is_symlink',return_value=False), patch.object(Path,'stat',return_value=SimpleNamespace(st_uid=10001,st_mode=0o600)):
                release.activate(GOOD)
                self.assertIn(str(release.BASE/'compose.login.yaml'),docker.call_args.args)
                with patch.object(Path,'stat',return_value=SimpleNamespace(st_uid=10001,st_mode=0o644)),self.assertRaises(ValueError):
                    release.activate(GOOD)

    def test_reject_stale_and_wrong_sources(self):
        labels={'org.opencontainers.image.source':'https://github.com/pumpkinzomb/neko-studio',
                'org.opencontainers.image.revision':'1'*40}
        info={'Config':{'Labels':labels},'RepoDigests':[NEW]}
        self.assertEqual(release.resolve_candidate(info,'1'*40),NEW)
        with self.assertRaises(ValueError): release.resolve_candidate(info,'2'*40)
        labels['org.opencontainers.image.source']='unrelated'
        with self.assertRaises(ValueError): release.resolve_candidate(info,'1'*40)

    def test_update_only_active_ref(self):
        with tempfile.TemporaryDirectory() as tmp:
            f=Path(tmp)/'.env'
            f.write_text('STUDIO_VOLUME=neko-data\nSTUDIO_IMAGE='+GOOD+'\n')
            with patch.dict('os.environ',{'STUDIO_COMPOSE_ENV':str(f)}):
                self.assertEqual(release.active_ref(f),GOOD)
                release.save_current(f,NEW)
                self.assertEqual(release.active_ref(f),NEW)
                self.assertIn('STUDIO_VOLUME=neko-data',f.read_text())
                with self.assertRaises(ValueError): release.save_current(f,'some:latest')

    def test_bootstrap_pin_is_rollback_only(self):
        from types import SimpleNamespace
        tag='neko-studio:bootstrap'
        with patch.dict('os.environ',{'STUDIO_BOOTSTRAP':tag,'STUDIO_BOOTSTRAP_ID':'sha256:'+'a'*64}),patch.object(release,'run') as docker:
            docker.return_value=SimpleNamespace(stdout='sha256:'+'a'*64)
            self.assertEqual(release.installed(tag),tag)
            with self.assertRaises(ValueError): release.image(tag)
            docker.return_value=SimpleNamespace(stdout='sha256:'+'b'*64)
            with self.assertRaises(ValueError): release.installed(tag)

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


class LiveChecks(unittest.TestCase):
    def test_live_requires_two_matching_healthy_responses(self):
        from ops import verify_live
        current = 'c'*40
        healthy = (200, current, b'ok')
        head = (200, None, current.encode())
        with patch.object(verify_live, 'fetch', side_effect=[
                head, (200,'b'*40,b'ok'), healthy, (502,current,b'ok'), head, healthy, healthy]) as query:
            self.assertIn('Live:', verify_live.check(current, sleep=lambda _:None))
            self.assertEqual(query.call_count, 7)

    def test_new_main_and_timeout_do_not_confirm_release(self):
        from ops import verify_live
        with patch.object(verify_live, 'fetch', return_value=(200,None,b'a'*40)):
            self.assertIn('Superseded', verify_live.check('b'*40))
        with self.assertRaises(SystemExit):
            verify_live.check('b'*40, timeout=0)


    def test_asks_the_vm_again_while_the_release_is_not_live(self):
        from ops import verify_live
        current, now, asked = 'c'*40, [0], []
        def fetch(host, path, accept='text/plain'):
            if host == 'api.github.com':
                return 200, None, current.encode()
            return (200, current, b'ok') if now[0] >= 100 else (200, 'b'*40, b'ok')
        with patch.object(verify_live, 'fetch', side_effect=fetch):
            result = verify_live.check(current, sleep=lambda s: now.__setitem__(0, now[0]+s), clock=lambda: now[0],
                                       again=lambda: asked.append(now[0]))
        self.assertIn('Live:', result)
        self.assertEqual(asked, [40, 80])
        # A release that never goes live is asked for three times, then left to the VM timer.
        now[0], asked[:] = -10000, []
        with patch.object(verify_live, 'fetch', side_effect=fetch), self.assertRaises(SystemExit):
            verify_live.check(current, timeout=1440, sleep=lambda s: now.__setitem__(0, now[0]+s), clock=lambda: now[0],
                              again=lambda: asked.append(now[0]))
        self.assertEqual(len(asked), 3)

    def test_a_wake_that_cannot_be_sent_never_fails_the_check(self):
        from ops import verify_live
        def down(body, headers):
            raise OSError('unreachable')
        self.assertIsNone(verify_live.wake('c'*40, 'k'*64, post=down))
        seen = []
        self.assertEqual(verify_live.wake('c'*40, 'k'*64, post=lambda body, headers: seen.append((body, headers)) or 202), 202)
        self.assertRegex(seen[0][0].decode(), r'^[0-9]{10}:c{40}$')
        self.assertEqual(seen[0][1]['Content-Length'], '51')

    def test_sync_looks_again_while_the_stable_tag_is_behind_main(self):
        head = 'c'*40
        def info(revision):
            return {'Config': {'Labels': {'org.opencontainers.image.revision': revision,
                    'org.opencontainers.image.source': 'https://github.com/pumpkinzomb/neko-studio'}}, 'RepoDigests': [GOOD]}
        reads, waits = [info('b'*40), info('b'*40), info(head)], []
        self.assertEqual(release.settled(head, lambda: reads.pop(0), sleep=waits.append), GOOD)
        self.assertEqual(waits, [10, 10])
        with self.assertRaises(ValueError):
            release.settled(head, lambda: info('b'*40), tries=3, sleep=waits.append)
        self.assertEqual(len(waits), 4)


    def test_sync_waits_for_storage_upkeep_to_let_go_of_the_lock(self):
        busy, waits = [True, True, False], []
        def take(lock, mode):
            if busy.pop(0):
                raise BlockingIOError()
        release.hold(None, 180, sleep=waits.append, take=take)
        self.assertEqual(waits, [5, 5])
        def never(lock, mode):
            raise BlockingIOError()
        with self.assertRaises(BlockingIOError):
            release.hold(None, 0, sleep=waits.append, take=never)
        with self.assertRaises(BlockingIOError):
            release.hold(None, 10, sleep=waits.append, take=never)
        self.assertEqual(len(waits), 4)


class WakeChecks(unittest.TestCase):
    def test_the_same_release_may_wake_again_after_a_pause(self):
        from ops.wake import again
        sha = b'a'*40
        self.assertTrue(again(None, sha, 100))
        self.assertFalse(again((sha, 100), sha, 110))
        self.assertTrue(again((sha, 100), sha, 120))
        self.assertTrue(again((sha, 100), b'b'*40, 101))

    def test_only_recent_signed_release_signals(self):
        import hmac
        from ops.wake import valid
        secret = b'x' * 32
        now = 1800000000
        body = b'1800000000:' + b'a' * 40
        sig = hmac.digest(secret, body, 'sha256').hex()
        self.assertTrue(valid(body, sig, secret, now))
        for offset in (91, -91):
            self.assertFalse(valid(body, sig, secret, now + offset))
        self.assertFalse(valid(body[:-1] + b'b', sig, secret, now))
        self.assertFalse(valid(body, '', secret, now))
        self.assertFalse(valid(body, sig, b'', now))
        self.assertFalse(valid(body + b';', sig, secret, now))
