"""Needs numpy, and ffmpeg for the decoded case."""
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np

from agent_runtime import local_render, reference_match as r, source_scan
from agent_runtime.local_render import file_stamp, is_original, media_id


def scene(seed, count, drift=True):
    """A moving synthetic scene with its own layout."""
    rng = np.random.default_rng(seed)
    a, b = rng.uniform(0, 255, (2, r.H, r.W))
    return [np.clip(a + (b - a) * (i / count if drift else 0), 0, 255) for i in range(count)]


def film(path, frames, extra=()):
    raw = np.stack(frames).astype(np.uint8).tobytes()
    subprocess.run(['ffmpeg', '-v', 'error', '-nostdin', '-y', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', f'{r.W}x{r.H}', '-r', '5', '-i', 'pipe:0',
                    '-vf', ','.join(['scale=320:180:flags=neighbor', *extra]), '-r', '25', '-c:v', 'mpeg4', '-q:v', '3', str(path)],
                   input=raw, check=True, timeout=60)


class Places(unittest.TestCase):
    def test_says_why_a_shot_has_no_single_place(self):
        source, _ = r.shape(np.stack([f.ravel() for f in scene(1, 20) + scene(2, 20) + scene(1, 20)]).astype(np.float32))
        def ask(frames):
            layout, flat = r.shape(np.stack([f.ravel() for f in frames]).astype(np.float32))
            return r.place(layout, flat, source, 0, len(frames))
        self.assertEqual(ask(scene(2, 20)[4:14])[0][0], 24)
        self.assertEqual(ask(scene(1, 20)[4:14])[1], 'several_places')
        self.assertEqual(ask(scene(9, 10))[1], 'not_found')
        self.assertEqual(ask([np.zeros((r.H, r.W))] * 10)[1], 'no_detail')
        self.assertEqual(ask(scene(2, 20)[:2])[1], 'too_short')


@unittest.skipUnless(shutil.which('ffmpeg') and shutil.which('ffprobe'), 'needs ffmpeg')
class Decoded(unittest.TestCase):
    def test_finds_reordered_regraded_shots_and_leaves_new_material_unplaced(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder).resolve()
            a, b, c, new = scene(1, 30), scene(2, 30), scene(3, 30), scene(9, 10)
            film(root / 'raw.mp4', a + b + c)
            film(root / 'edit.mp4', c[10:25] + new + a[5:20], ['eq=brightness=0.05:contrast=0.85'])
            found = r.match(root / 'raw.mp4', root / 'edit.mp4')
            self.assertEqual(len(found['shots']), 3)
            first, added, last = found['shots']
            self.assertLessEqual(abs(first['source_start_ms'] - 14000), 400)
            self.assertEqual(added['unplaced'], 'not_found')
            self.assertLessEqual(abs(last['source_start_ms'] - 1000), 400)
            part = r.match(root / 'raw.mp4', root / 'edit.mp4', 0, 6000)
            self.assertEqual((part['searched_ms'], part['next_start_ms']), ([0, 6000], 6000))
            self.assertIn('unplaced', part['shots'][0])
            with self.assertRaises(ValueError):
                r.match(root / 'raw.mp4', root / 'edit.mp4', 999999)


@unittest.skipUnless(shutil.which('ffmpeg') and shutil.which('ffprobe'), 'needs ffmpeg')
class Survey(unittest.TestCase):
    def test_measures_a_window_of_one_original_once(self):
        with tempfile.TemporaryDirectory() as folder:
            file = Path(folder).resolve() / 'film.mp4'
            subprocess.run(['ffmpeg', '-v', 'error', '-nostdin', '-y', '-f', 'lavfi', '-i', 'color=black:s=160x90:r=25:d=6', '-f', 'lavfi', '-i', 'color=white:s=160x90:r=25:d=6',
                            '-f', 'lavfi', '-i', 'sine=440:d=12', '-filter_complex', "[0][1]concat[v];[2]volume='if(lt(t,5),0,1)':eval=frame[a]", '-map', '[v]', '-map', '[a]',
                            '-c:v', 'mpeg4', '-bf', '2', '-c:a', 'aac', str(file)], check=True, timeout=60)
            ask = {'contentId': media_id(file), 'mode': 'survey', 'cache': str(Path(folder) / 'cache')}
            first = source_scan.inspect(file, ask)
            self.assertEqual((first['cached'], first['sampleFps'], first['nextStartMs'], len(first['buckets'])), (False, 2, None, 3))
            quiet, cut, _ = first['buckets']
            self.assertLess(quiet['rmsDb'], -60)
            self.assertGreater(cut['rmsDb'], -30)
            self.assertGreater(cut['change'], 150)
            self.assertEqual(cut['changeMs'], 6000)
            with patch.object(source_scan, 'signals', side_effect=AssertionError('decoded again')):
                again = source_scan.inspect(file, ask)
                self.assertEqual((again['buckets'], again['cached']), (first['buckets'], True))
                with self.assertRaises(AssertionError):
                    source_scan.inspect(file, {**ask, 'start_ms': 1000})
                # A cached window of another film never answers for this one.
                with self.assertRaises(ValueError):
                    source_scan.inspect(file, {**ask, 'contentId': 'local/' + '0' * 64 + '.mp4'})
            self.assertFalse(source_scan.inspect(file, {**ask, 'cache': None})['cached'])


class Identity(unittest.TestCase):
    def test_hashes_large_and_small_files_to_the_same_kind_of_id(self):
        import hashlib
        with tempfile.TemporaryDirectory() as folder:
            file = Path(folder) / 'big.MOV'
            data = np.random.default_rng(1).bytes(local_render.BLOCK * 17 + 5)
            file.write_bytes(data)
            outer = hashlib.sha256(b''.join(hashlib.sha256(data[i:i + local_render.BLOCK]).digest() for i in range(0, len(data), local_render.BLOCK)))
            self.assertEqual(media_id(file), 'local/' + outer.hexdigest() + '.mov')
            with patch.object(local_render, 'file_stamp', side_effect=['before', 'after']), self.assertRaises(OSError):
                media_id(file)

    def test_takes_the_word_of_the_caller_only_for_an_unchanged_file(self):
        with tempfile.TemporaryDirectory() as folder:
            file = Path(folder).resolve() / 'raw.mp4'
            file.write_bytes(b'raw')
            content, info = media_id(file), file.stat()
            stamp = f'{info.st_dev}:{info.st_ino}:{info.st_size}:{info.st_mtime_ns}:{info.st_ctime_ns}'
            self.assertEqual(file_stamp(info), stamp)
            with patch.object(local_render, 'media_id', side_effect=AssertionError('read again')):
                self.assertTrue(is_original(file, content, stamp))
                for other in (None, stamp[:-1], stamp + '0'):
                    with self.assertRaises(AssertionError):
                        is_original(file, content, other)
                with self.assertRaises(AssertionError):
                    is_original(file, content.replace('.mp4', '.mov'), stamp)
            file.write_bytes(b'war')  # same size, other bytes
            self.assertFalse(is_original(file, content, stamp))
            (Path(folder) / 'link.mp4').symlink_to(file)
            self.assertFalse(is_original(Path(folder) / 'link.mp4', media_id(file), file_stamp(file.stat())))

    def test_refuses_an_edit_other_than_the_named_one(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder).resolve()
            (root / 'raw.mp4').write_bytes(b'raw')
            (root / 'edit.mp4').write_bytes(b'edit')
            request = {'original': str(root / 'raw.mp4'), 'edit': str(root / 'edit.mp4'),
                       'content': media_id(root / 'raw.mp4'), 'edit_content': media_id(root / 'raw.mp4')}
            done = subprocess.run([sys.executable, '-m', 'agent_runtime.reference_match'], input=json.dumps(request), capture_output=True, text=True)
            self.assertEqual((done.returncode, json.loads(done.stdout)), (2, {'error': 'Selected edit does not match'}))


if __name__ == '__main__':
    unittest.main()
