"""Real decoding of synthetic clips. Needs ffmpeg only."""
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from agent_runtime import media_evidence as m


def make(target, *args):
    subprocess.run(['ffmpeg', '-v', 'error', '-nostdin', '-y', *args, str(target)], check=True, timeout=60)


class Pure(unittest.TestCase):
    def test_sound_events_keep_silence_and_rise_apart(self):
        silences, rises = m.sound_events([-20] * 10 + [-90] * 20 + [-12] * 10, 1000)
        self.assertEqual(silences, [{'start_ms': 1500, 'end_ms': 2500}])
        self.assertEqual([r['at'] for r in rises], [2500])

    def test_moments_never_invent_a_channel(self):
        first, second = m.fuse(0, 1000, 500, [], [-20] * 10 + [-80] * 10, [{'start_ms': 0, 'end_ms': 400, 'text': 'hi'}])
        self.assertEqual(first['speech'], ['hi'])
        self.assertNotIn('picture', first)
        self.assertNotIn('speech', second)
        self.assertTrue(second['sound']['silent'])

    def test_sum_of_squares_is_exact_with_and_without_the_fast_path(self):
        for block in ([], [-32768] * 400, [32767, -1, 0], list(range(-200, 200))):
            self.assertEqual(m.SQUARES(m.array('h', block)), m.squares(block))

    def event(self, at, weight=1, **more):
        return {'reason': 'picture_change', 'at': at, 'show': at + 60, 'until': at + 1600, 'before': at - 40, 'weight': weight, **more}

    def test_frame_times_stay_spread_and_catch_events_within_the_same_budget(self):
        self.assertEqual(m.choose(0, 6000, 3, []), [1000, 3000, 5000])
        for found in ([], [self.event(281_000)], [self.event(100_000 + i * 700, 1 / (i + 1)) for i in range(60)]):
            times = m.choose(0, 300_000, 12, found)
            self.assertEqual(len(times), 12)
            # No quiet stretch is given up for a burst elsewhere.
            self.assertLessEqual(max(b - a for a, b in zip([-m.REACH, *times], [*times, 300_000 + m.REACH])), 2 * m.REACH)
            self.assertTrue(not found or m.shown(found[0], times))
        both = m.choose(0, 300_000, 12, [self.event(281_000)])
        self.assertTrue({281_060, 280_960} <= set(both))

    def test_two_compared_files_get_the_same_times_and_equal_turns(self):
        mine, other = [self.event(10_000 + i * 9000, 1 - i / 100) for i in range(20)], [self.event(250_000, .1)]
        self.assertEqual(m.choose(0, 300_000, 12, mine, other), m.choose(0, 300_000, 12, other, mine))
        self.assertTrue(m.shown(other[0], m.choose(0, 300_000, 12, mine, other)))


    def test_size_jumps_skip_what_follows_a_keyframe_and_trust_a_noisy_film_less(self):
        quiet = [(i * 40, 4000 if i % 250 == 0 else 900 if i % 250 == 1 else 20, i % 250 == 0) for i in range(5000)]
        quiet[1234] = (1234 * 40, 300, False)
        quiet[2001] = (2001 * 40, 3000, False)
        self.assertEqual([(j['at'], j['sure']) for j in m.jumps(quiet)], [(49_360, 1), (80_040, 1)])
        self.assertEqual([j['at'] for j in m.jumps([(0, 900, True), (4000, 900, True), (4200, 900, True), (9000, 900, True)])], [4000])
        noisy = [(at, 200 if i % 40 == 9 else size, key) for i, (at, size, key) in enumerate(quiet)]
        self.assertLess(m.jumps(noisy)[0]['sure'], .5)

    def test_a_close_look_is_bounded_spread_and_the_same_for_both_of_two_files(self):
        hint = lambda at, why='size_jump', weight=.9: {'why': why, 'at': at, 'start_ms': at - 1500, 'end_ms': at + 4500, 'weight': weight}  # noqa: E731
        burst = [hint(100_000 + i * 2000) for i in range(200)]
        late = [hint(1_100_000, 'sound_rise', .5)]
        windows, left = m.aim(0, 1_200_000, burst + late)
        self.assertEqual((len(windows), windows), (m.FOCUS_WINDOWS, m.aim(0, 1_200_000, late + burst[::-1])[0]))
        self.assertTrue(left)
        self.assertLessEqual(max(w['end_ms'] - w['start_ms'] for w in windows), m.FOCUS_LENGTH)
        self.assertTrue(all(a['end_ms'] <= b['start_ms'] for a, b in zip(windows, windows[1:])))
        self.assertTrue(any(w['start_ms'] <= 1_100_000 < w['end_ms'] for w in windows))
        self.assertEqual(sum(w['why'] == ['long_gap'] for w in windows), m.FOCUS_GAPS)
        times = m.choose(0, 1_200_000, 12, [self.event(100_000 + i * 700, 1 / (i + 1)) for i in range(60)], free=True)
        self.assertEqual(len(times), 12)
        self.assertLessEqual(max(b - a for a, b in zip([0, *times], [*times, 1_200_000])), 300_000)


@unittest.skipUnless(shutil.which('ffmpeg') and shutil.which('ffprobe'), 'needs ffmpeg')
class Decoded(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.folder = tempfile.TemporaryDirectory()
        root = cls.root = Path(cls.folder.name)
        # Red 2 s, blue 2 s, green 2 s. Silent, then a tone from 3 s.
        make(root / 'ad.mp4', '-f', 'lavfi', '-i', 'color=red:s=160x90:r=25:d=2', '-f', 'lavfi', '-i', 'color=blue:s=160x90:r=25:d=2',
             '-f', 'lavfi', '-i', 'color=green:s=160x90:r=25:d=2', '-f', 'lavfi', '-i', 'sine=440:r=44100:d=6',
             '-filter_complex', "[0][1][2]concat=n=3[v];[3]volume='if(lt(t,3),0,1)':eval=frame[a]", '-map', '[v]', '-map', '[a]',
             '-c:v', 'mpeg4', '-c:a', 'aac')
        make(root / 'mute.mp4', '-f', 'lavfi', '-i', 'color=gray:s=160x90:r=25:d=3', '-c:v', 'mpeg4')
        make(root / 'song.wav', '-f', 'lavfi', '-i', 'sine=300:d=2')
        make(root / 'still.png', '-f', 'lavfi', '-i', 'color=orange:s=300x200', '-frames:v', '1')

        # Off the half-second grid: a cut at 2.12 s, and 6 minutes with everything in the last one: a
        # 200 ms flash at 330.36 s, a figure stepping in at 340.2 s and a tone from 350 s. No words anywhere.
        make(root / 'odd.mp4', '-f', 'lavfi', '-i', 'color=red:s=160x90:r=25:d=2.12', '-f', 'lavfi', '-i', 'color=blue:s=160x90:r=25:d=3',
             '-filter_complex', '[0][1]concat=n=2', '-c:v', 'mpeg4')
        make(root / 'long.mp4', '-f', 'lavfi', '-i', 'color=gray:s=160x90:r=25:d=360', '-f', 'lavfi', '-i', 'sine=440:r=8000:d=360', '-filter_complex',
             "[0]drawbox=c=white:t=fill:enable='between(t,330.35,330.55)',drawbox=x=60:y=30:w=30:h=40:c=black:t=fill:enable='gte(t,340.19)'[v];"
             "[1]volume='if(lt(t,350),0,1)':eval=frame[a]", '-map', '[v]', '-map', '[a]', '-c:v', 'mpeg4', '-g', '250', '-c:a', 'aac')

    @classmethod
    def tearDownClass(cls):
        cls.folder.cleanup()

    def look(self, name, **options):
        return m.inspect({'path': str((self.root / name).resolve()), 'key': name, **options})

    def test_binds_picture_and_sound_of_a_film_without_words(self):
        r = self.look('ad.mp4', frames=3)
        self.assertEqual([round(c['at'], -3) for c in r['picture_changes']], [2000, 4000])
        self.assertTrue(any(abs(s['start_ms']) < 200 and abs(s['end_ms'] - 3000) < 250 for s in r['silences']))
        self.assertTrue(any(abs(x['at'] - 3000) < 250 for x in r['sound_rises']))
        self.assertEqual(r['speech'], {'status': 'not_requested', 'phrases': []})
        self.assertFalse(any('speech' in x for x in r['moments']))
        early, late = r['moments'][2], r['moments'][-2]
        self.assertTrue(early['sound']['silent'])
        self.assertFalse(late['sound']['silent'])
        self.assertGreater(early['picture']['rgb'][0], 150)
        self.assertEqual(len(r['frames']), 3)
        self.assertEqual(r['coverage']['frames_ms'], [f['at'] for f in r['frames']])

    def test_revisits_one_stretch_finer_on_the_same_clock(self):
        first = self.look('ad.mp4', frames=0)
        spot = next(v for v in first['revisit'] if abs(v['at'] - 2000) < 600)
        again = self.look('ad.mp4', frames=0, start_ms=spot['start_ms'], duration_ms=spot['end_ms'] - spot['start_ms'], step_ms=100)
        self.assertLess(abs(again['picture_changes'][0]['at'] - 2000), 150)
        self.assertEqual(first['next_start_ms'], None)
        self.assertEqual(self.look('ad.mp4', frames=0, duration_ms=2000)['next_start_ms'], 2000)

    def colour(self, name, at):
        return list(m.run(['ffmpeg', '-v', 'error', '-ss', str(at / 1000), '-i', str(self.root / name), '-frames:v', '1',
                           '-vf', 'scale=1:1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1']))

    def test_shows_both_sides_of_a_cut_that_falls_between_samples(self):
        r = self.look('odd.mp4', frames=6)
        self.assertEqual([c['at'] <= 2120 < c['at'] + 100 for c in r['picture_changes']], [True])
        event, times = r['events'][0], r['coverage']['frames_ms']
        self.assertTrue({event['show'], event['before']} <= set(times))
        self.assertGreater(self.colour('odd.mp4', event['before'])[0], 200)
        self.assertGreater(self.colour('odd.mp4', event['show'])[2], 200)

    def test_finds_a_flash_a_reaction_and_a_sound_late_in_a_wordless_film(self):
        r = self.look('long.mp4', start_ms=60_000, duration_ms=300_000, frames=12)
        self.assertEqual((len(r['frames']), r['coverage']['picture_basis'], r['coverage']['unshown_ms']), (12, 'all_pictures', []))
        seen = {e['reason']: e for e in r['events']}
        self.assertLess(abs(seen['motion']['at'] - 340_200), 500)
        self.assertLess(abs(seen['sound_rise']['at'] - 350_000), 200)
        self.assertTrue(any(self.colour('long.mp4', t)[0] > 220 for t in r['coverage']['frames_ms']))
        few = self.look('long.mp4', start_ms=60_000, duration_ms=300_000, frames=1)
        self.assertEqual(few['coverage']['events']['shown'] + len(few['coverage']['unshown_ms']), few['coverage']['events']['found'])
        self.assertTrue(any(not v['shown'] and v['start_ms'] <= 330_360 < v['end_ms'] for v in few['revisit']))
        self.assertTrue(any(v['reason'] == 'unseen' for v in few['revisit']))

    def test_surveys_a_long_film_end_to_end_and_says_how_coarsely(self):
        r = self.look('long.mp4', duration_ms=m.SURVEY, frames=12)
        self.assertEqual((r['end_ms'], r['next_start_ms'], r['coverage']['picture_basis'], r['coverage']['compared_every_ms']), (360_000, None, 'keyframes', 1000))
        self.assertTrue(any(350_000 <= t < 351_500 for t in r['coverage']['frames_ms']))
        self.assertLess(r['coverage']['longest_gap_ms'], 90_000)
        self.assertLessEqual(len(r['moments']), 61)

    def survey(self, **options):
        return self.look('long.mp4', duration_ms=m.SURVEY, frames=12, **options)

    def test_a_survey_decodes_a_few_windows_closely_and_shows_what_falls_between_keyframes(self):
        flash = lambda r: any(self.colour('long.mp4', t)[0] > 220 for t in r['coverage']['frames_ms'])  # noqa: E731
        base, close = self.survey(), self.survey(focus=True)
        self.assertEqual((flash(base), flash(close)), (False, True))
        self.assertEqual((len(base['frames']), len(close['frames'])), (12, 12))
        self.assertEqual((base['coverage']['compared_ms'], 'focus' in base['coverage']), ([], False))
        focus = close['coverage']['focus']
        self.assertEqual(close['coverage']['compared_ms'], [[w['start_ms'], w['end_ms']] for w in focus['windows']])
        found = next(w for w in focus['windows'] if w['start_ms'] <= 330_350 < w['end_ms'])
        self.assertTrue(found['why'] and found['shown'] and found['frames_ms'])
        # Below the survey length every picture is compared already.
        self.assertNotIn('focus', self.look('long.mp4', frames=2, duration_ms=200_000, focus=True)['coverage'])

    def test_a_close_look_that_fails_or_runs_out_of_time_leaves_the_survey_as_it_was(self):
        base, real = self.survey(), m.pictures

        def broken(error):
            def pictures(*args, **options):
                if 'timeout' in options:
                    raise error
                return real(*args, **options)
            return pictures
        for error, why in ((subprocess.TimeoutExpired('ffmpeg', 1), 'time'), (subprocess.CalledProcessError(1, 'ffmpeg'), 'failed')):
            with patch.object(m, 'pictures', side_effect=broken(error)):
                r = self.survey(focus=True)
            self.assertEqual((r['coverage']['frames_ms'], r['frames'], r['events']), (base['coverage']['frames_ms'], base['frames'], base['events']))
            self.assertEqual({w['stopped'] for w in r['coverage']['focus']['skipped']}, {why})
            self.assertEqual((r['coverage']['focus']['windows'], r['coverage']['compared_ms']), ([], []))
        with patch.object(m, 'FOCUS_SECONDS', 0):
            self.assertEqual(self.survey(focus=True)['coverage']['frames_ms'], base['coverage']['frames_ms'])
        with patch.object(m, 'packets', side_effect=subprocess.CalledProcessError(1, 'ffprobe')):
            self.assertEqual(len(self.survey(focus=True)['frames']), 12)

    def test_a_close_look_stays_inside_the_named_range_and_decodes_a_window_once(self):
        real, spans = m.cut_args, []
        with tempfile.TemporaryDirectory() as cache, patch.object(m, 'WINDOW', 100_000), \
                patch.object(m, 'cut_args', side_effect=lambda path, a, b, *rest: (spans.append((a, b)), real(path, a, b, *rest))[1]):
            first = self.look('long.mp4', start_ms=100_000, duration_ms=200_000, focus=True, cache=cache)
            self.assertTrue(first['coverage']['focus']['windows'])
            self.assertTrue(all(100_000 <= a < b <= 300_000 for a, b in spans))
            self.assertTrue(all(100_000 <= t < 300_000 for t in first['coverage']['frames_ms']))
            spans.clear()
            again = self.look('long.mp4', start_ms=100_000, duration_ms=200_000, focus=True, cache=cache)
            self.assertEqual((spans, again['coverage']), ([], first['coverage']))
        for wrong in ({'windows': [{'start_ms': 0, 'end_ms': 60_000}]}, {'windows': [{'start_ms': 0, 'end_ms': 100}] * 40}, {'leads': 'x'}):
            with self.assertRaises(ValueError):
                self.survey(focus=wrong)

    def test_notices_a_change_of_a_small_area(self):
        make(self.root / 'small.mp4', '-f', 'lavfi', '-i', 'color=gray:s=640x360:r=25:d=20', '-vf',
             "noise=alls=6:allf=t,drawbox=x=300:y=120:w=36:h=24:c=black:t=fill:enable='between(t,8,9)'", '-c:v', 'mpeg4', '-q:v', '3')
        r = self.look('small.mp4', frames=6)
        self.assertEqual([(e['reason'], round(e['at'], -3)) for e in r['events']], [('local_change', 8000), ('local_change', 9000)])
        self.assertTrue(any(8000 <= t < 9000 for t in r['coverage']['frames_ms']))

    def test_costs_one_decode_per_channel_and_one_seek_per_frame(self):
        real, calls = m.run, []
        with patch.object(m, 'run', side_effect=lambda args, *a, **k: (calls.append(args), real(args, *a, **k))[1]):
            self.look('long.mp4', start_ms=60_000, duration_ms=300_000, frames=12)
        self.assertEqual((sum(a[0] == 'ffprobe' for a in calls), sum('rawvideo' in a for a in calls), sum('s16le' in a for a in calls),
                          sum('mjpeg' in a for a in calls)), (1, 1, 1, 12))

    def test_absent_sound_silence_and_missing_recogniser_are_different_answers(self):
        self.assertEqual((self.look('mute.mp4', speech=True)['sound'], self.look('mute.mp4', speech=True)['speech']['status']), ('no_audio', 'no_audio'))
        self.assertEqual(self.look('ad.mp4', speech=True, duration_ms=2000)['speech']['status'], 'silent')
        with patch.dict(sys.modules, {'faster_whisper': None}):
            self.assertEqual(self.look('song.wav', speech=True)['speech']['status'], 'unavailable')

    def test_reads_stills_and_sound_files(self):
        still = self.look('still.png')
        self.assertEqual((still['kind'], still['coverage']['frames_ms'], len(still['frames'])), ('image', [0], 1))
        song = self.look('song.wav')
        self.assertEqual((song['kind'], song['frames'], song['sound']), ('audio', [], 'signal'))

    def test_caches_signals_per_file_and_repairs_a_damaged_entry(self):
        with tempfile.TemporaryDirectory() as cache:
            first = self.look('ad.mp4', cache=cache, frames=0)
            with patch.object(m, 'pictures', side_effect=AssertionError('decoded again')):
                second = self.look('ad.mp4', cache=cache, frames=0)
                with self.assertRaises(AssertionError):
                    m.inspect({'path': str((self.root / 'ad.mp4').resolve()), 'key': 'changed file', 'cache': cache, 'frames': 0})
            self.assertEqual((first['cached'], second['cached']), (False, True))
            self.assertEqual(first['moments'], second['moments'])
            for file in Path(cache).glob('*.json'):
                file.write_text('{broken')
            self.assertFalse(self.look('ad.mp4', cache=cache, frames=0)['cached'])
            with patch.dict(sys.modules, {'faster_whisper': None}):
                self.look('song.wav', cache=cache, speech=True)
            with patch.object(m, 'listen', return_value={'status': 'none_recognised', 'phrases': []}) as heard:
                self.assertEqual(self.look('song.wav', cache=cache, speech=True)['speech']['status'], 'none_recognised')
                self.look('song.wav', cache=cache, speech=True)
                self.assertEqual(heard.call_count, 1)

    def test_a_time_past_the_last_picture_is_missing_and_not_a_failure(self):
        # H.264 in 4:2:0, like a real export: some ffmpeg versions fail here instead of returning nothing.
        make(self.root / 'end.mp4', '-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=25:d=3', '-pix_fmt', 'yuv420p', '-c:v', 'mpeg4')
        r = self.look('end.mp4', times_ms=[1000, 2999])
        self.assertEqual((r['coverage']['frames_ms'], r['coverage']['missing_frames_ms']), ([1000], [2999]))
        self.assertEqual(self.look('end.mp4', frames=12)['coverage']['missing_frames_ms'], [])

    def test_errors_never_disclose_the_path(self):
        bad = self.root / 'private-name.mp4'
        bad.write_bytes(b'not a video')
        out = subprocess.run([sys.executable, '-m', 'agent_runtime.media_evidence'], input=json.dumps({'path': str(bad.resolve()), 'key': 'x'}),
                             capture_output=True, text=True)
        self.assertEqual(out.returncode, 2)
        self.assertNotIn('private-name', out.stdout)
        for wrong in ({'start_ms': 9000}, {'times_ms': [7000]}, {'step_ms': 1}, {'frames': 40}):
            with self.assertRaises(ValueError):
                self.look('ad.mp4', **wrong)


@unittest.skipUnless(shutil.which('ffmpeg') and shutil.which('ffprobe'), 'needs ffmpeg')
class DisguisedPlaylists(unittest.TestCase):
    """An upload named .mp4 whose text points at someone else's file must not open that file."""

    def test_reads_media_but_never_follows_a_playlist_to_another_path(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder).resolve()
            (root / 'other').mkdir(), (root / 'mine').mkdir()
            other = root / 'other/v.mp4'
            make(other, '-f', 'lavfi', '-i', 'color=red:s=64x64:r=25:d=2', '-c:v', 'mpeg4', '-movflags', '+frag_keyframe+empty_moov+default_base_moof')
            self.assertEqual(m.probe(other)[0], 'video')
            lists = {
                'hls': f'#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\nfile://{other}\n#EXT-X-ENDLIST\n',
                'dash': '<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT2S" minBufferTime="PT1S" '
                        'profiles="urn:mpeg:dash:profile:isoff-on-demand:2011"><Period><AdaptationSet mimeType="video/mp4"><Representation id="1" bandwidth="1000" '
                        f'width="64" height="64"><BaseURL>file://{other}</BaseURL></Representation></AdaptationSet></Period></MPD>',
                'concat': f'ffconcat version 1.0\nfile {other}\n',
                'relative': 'ffconcat version 1.0\nfile v.mp4\n',
            }
            shutil.copy(other, root / 'mine/v.mp4')
            for name, text in lists.items():
                with self.subTest(name):
                    file = root / 'mine' / f'{name}.mp4'
                    file.write_text(text)
                    with self.assertRaises(subprocess.CalledProcessError):
                        m.probe(file)

    def test_every_decoder_of_uploads_uses_the_same_guard(self):
        folder = Path(m.__file__).parent
        for name in ('media_evidence', 'reference_match', 'speech_review'):
            code = (folder / f'{name}.py').read_text()
            self.assertIn('*SAFE_INPUT', code, name)
            self.assertNotIn("'-protocol_whitelist'", code, name)


if __name__ == '__main__':
    unittest.main()
