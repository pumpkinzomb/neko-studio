"""The caption pass and the quiet-moment signals on synthetic sound and pictures. No model is needed."""
import json
import math
from pathlib import Path
import subprocess
import tempfile
import types
import unittest
from unittest.mock import patch

import numpy as np

from agent_runtime import caption_check as check, caption_pass as c, dialogue_timing, media_evidence, source_scan as s
from agent_runtime.local_render import media_id


def word(start, end, text, p=.9):
    return types.SimpleNamespace(start=start, end=end, word=text, probability=p)


class Model:
    """Hears one word per second of the window; the last one only when asked without the voice filter."""
    def __init__(self):
        self.calls = []

    def transcribe(self, audio, language=None, vad_filter=True, **_):
        seconds = len(audio)/16000
        self.calls.append((round(seconds, 1), vad_filter, language))
        words = [word(t+.1, t+.6, f' w{t}') for t in range(int(seconds))] if vad_filter else [word(0, .4, ' murmur', .8)]
        return [types.SimpleNamespace(words=words)], types.SimpleNamespace(language=language or 'ko', language_probability=.95)


class CaptionPass(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.film = self.root/'film.mp4'
        subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=gray:s=160x90:r=10:d=60', '-f', 'lavfi', '-i', 'sine=440:d=60',
                        '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', str(self.film)], check=True)
        self.request = {'cache': str(self.root/'cache'), 'screen_text': False, 'sources': [
            {'path': str(self.film), 'content': media_id(self.film), 'ranges': [{'clip_id': 'a', 'from_ms': 0, 'to_ms': 50_000}]}]}

    def listen(self, model, clock=None, **more):
        with patch.object(dialogue_timing, 'detect', side_effect=lambda audio, start: ([(start, start+len(audio)//16)],)*2):
            return c.listen_all({**self.request, **more}, model=lambda: model, **({'clock': clock} if clock else {}))

    def test_works_in_windows_stops_in_time_and_goes_on_where_it_was(self):
        now, model = [0.0], Model()
        tick = lambda: now[0]
        heard = model.transcribe

        def slow(*a, **k):
            now[0] += 50
            return heard(*a, **k)
        model.transcribe = slow
        first = self.listen(model, tick, seconds=75)
        self.assertEqual((first['windows_new'], first['listened_ms'], first['remaining_ms']), (1, 24_000, 26_000))
        second = self.listen(model, tick, seconds=75)
        self.assertEqual((second['windows_new'], second['listened_ms']), (1, 48_000))
        last = self.listen(model, tick, seconds=75)
        self.assertEqual((last['windows_new'], last['remaining_ms'], len(last['heard'])), (1, 0, 3))
        # Every window is heard once with a little context, and no word twice.
        self.assertEqual([round(x[0]) for x in model.calls], [25, 25, 3])
        words = [w['start_ms'] for h in last['heard'] for w in h['words']]
        self.assertEqual(words, sorted(set(words)))
        self.assertTrue(all(h['from_ms'] <= (w['start_ms']+w['end_ms'])/2 < h['to_ms'] for h in last['heard'] for w in h['words']))
        self.assertEqual(self.listen(None, tick)['windows_new'], 0)  # nothing left to load a model for

    def test_smaller_windows_keep_what_the_large_ones_found(self):
        ticks = iter(range(0, 9000, 60))
        self.listen(Model(), lambda: next(ticks), seconds=1)
        model = Model()
        done = self.listen(model, window_ms=8000, seconds=150)
        self.assertEqual([h['to_ms']-h['from_ms'] for h in done['heard']], [24_000, 8000, 8000, 8000, 2000])

    def test_moving_an_in_point_asks_only_for_the_first_window_again(self):
        source = self.request['sources'][0]
        with patch.object(c, 'length_of', return_value=200_000), patch.object(c, 'listen', side_effect=lambda *a: {'words': [], 'speech': [], 'languages': []}) as listen:
            def again(start, end):
                before = listen.call_count
                got = c.listen_all({**self.request, 'sources': [{**source, 'ranges': [{'clip_id': 'a', 'from_ms': start, 'to_ms': end}]}]}, model=object)
                spans = [(h['from_ms'], h['to_ms']) for h in got['heard']]
                self.assertEqual((spans[0][0], spans[-1][1]), (start, end))
                self.assertTrue(all(x[1] == y[0] for x, y in zip(spans, spans[1:])))
                return listen.call_count-before
            self.assertEqual([again(10_000, 130_000), again(10_000, 130_000), again(10_800, 130_000), again(10_000, 125_000), again(9000, 131_000)], [6, 0, 1, 1, 2])
        # A clip that fits one window stays one, wherever it lies, and no window is a scrap.
        self.assertEqual(c.windows(20_000, 40_000), [(20_000, 40_000)])
        self.assertEqual(c.windows(23_000, 97_000), [(23_000, 48_000), (48_000, 72_000), (72_000, 97_000)])

    def test_a_voice_without_words_is_asked_again_and_marked(self):
        model = Model()
        spans = [(1000, 3000), (12_000, 13_000)]
        model_words = lambda audio, language=None, vad_filter=True, **_: ([types.SimpleNamespace(words=[word(1.2, 2, ' hello')] if vad_filter else [word(.2, .9, ' murmur', .8)])],
                                                                         types.SimpleNamespace(language='en', language_probability=.9))
        model.transcribe = model_words
        with patch.object(dialogue_timing, 'detect', return_value=(spans, spans)):
            got = c.listen_all({**self.request, 'sources': [{**self.request['sources'][0], 'ranges': [{'clip_id': 'a', 'from_ms': 0, 'to_ms': 20_000}]}]}, model=lambda: model)
        said = got['heard'][0]['words']
        self.assertEqual([w['text'] for w in said], [' hello', ' murmur'])
        self.assertIn('low_confidence', said[1]['reasons'])
        self.assertLessEqual(said[1]['confidence'], .5)
        self.assertEqual(got['heard'][0]['speech'], [{'start_ms': 1000, 'end_ms': 3000}, {'start_ms': 12_000, 'end_ms': 13_000}])

    def test_marks_words_that_hardly_rise_above_the_game(self):
        t = np.arange(16_000*10)/16_000
        for bed, masked in ((.001, False), (.2, True)):
            samples = (bed*np.sin(2*np.pi*200*t)).astype('float32')
            samples[4*16_000:5*16_000] += (.2*np.sin(2*np.pi*600*t[:16_000])).astype('float32')
            under = c.bed(samples, 0, [(4000, 5000)])
            self.assertEqual(c.masked(samples, 0, under, 4000, 5000), masked)

    def test_a_replaced_file_and_a_silent_one(self):
        self.request['sources'][0]['content'] = 'local/'+'0'*64+'.mp4'
        with self.assertRaisesRegex(ValueError, 'file_changed'):
            self.listen(Model())
        mute = self.root/'mute.mp4'
        subprocess.run(['ffmpeg', '-v', 'error', '-i', str(self.film), '-an', '-c', 'copy', str(mute)], check=True)
        self.assertEqual(float(np.abs(c.audio(mute, 0, 1000)).max()), 0)

    def test_checks_neighbours_in_one_listen(self):
        cue = lambda i, a, b: {'clip_id': 'a', 'cue_index': i, 'start_ms': a, 'end_ms': b, 'text': ''}
        source, model = {**self.request['sources'][0], 'cues': [cue(0, 2000, 3000), cue(1, 5000, 6000), cue(2, 40_000, 41_000)]}, Model()
        with patch.object(Model, 'transcribe', autospec=True, side_effect=lambda self, audio, **_: (self.calls.append(len(audio)) or [types.SimpleNamespace(words=[word(1, 1.6, ' yes'), word(4, 4.6, ' no', .2)])], None)):
            got = check.check({'sources': [source]}, model=lambda: ('turbo', model))
        self.assertEqual(len(model.calls), 2)
        self.assertEqual([(x['cue_index'], x['heard']) for x in got['lines']], [(0, 'yes'), (1, ''), (2, 'yes')])
        self.assertFalse(got['same_model'])

    def test_text_in_the_picture_is_read_only_under_words(self):
        asked = []
        with patch.object(dialogue_timing, 'detect', return_value=([], [])):
            got = c.listen_all({**self.request, 'screen_text': True}, model=Model,
                               screen=lambda path, times: asked.append(times) or [{'at_ms': times[0], 'x': .2, 'y': .8, 'w': .5, 'h': .1, 'text': 'hi'}])
        self.assertTrue(all(b-a >= c.TEXT_STEP for a, b in zip(asked[0], asked[0][1:])))
        self.assertEqual(got['heard'][0]['screen_text'][0]['text'], 'hi')
        self.assertEqual(got['screen_text'], 'read')


    def test_a_film_with_more_windows_than_the_scans_keep_is_finished(self):
        # 80 minutes in the smallest windows: 600 of them, listened to in calls of a minute or so.
        now, calls, word_ = [0.0], 0, {'words': [{'start_ms': 0, 'end_ms': 1, 'text': 'a', 'confidence': 1.0}], 'speech': [], 'languages': []}
        source = {**self.request['sources'][0], 'ranges': [{'clip_id': 'a', 'from_ms': 0, 'to_ms': 80*60_000}]}

        def hear(engine, path, a, b, *_):
            now[0] += 2.0
            return {**word_, 'words': [{**word_['words'][0], 'start_ms': a+100, 'end_ms': a+900}]}
        shown = []
        with patch.object(c, 'listen', side_effect=hear) as listen, patch.object(c, 'length_of', return_value=80*60_000):
            left = None
            for calls in range(1, 40):
                got = c.listen_all({**self.request, 'sources': [source], 'window_ms': 8000, 'seconds': 70, 'screen_text': True}, model=object,
                                   clock=lambda: now[0], screen=lambda path, times: shown.extend(times) or [])
                self.assertTrue(left is None or got['remaining_ms'] < left or not left)
                left = got['remaining_ms']
                if not left and got['screen_text'] == 'read':
                    break
        self.assertEqual((left, got['screen_text'], listen.call_count, len(shown)), (0, 'read', 600, 600))
        self.assertEqual(sum(h['to_ms']-h['from_ms'] for h in got['heard']), 80*60_000)
        self.assertLess(calls, 25)

    def read(self, screen, clock, windows=30, **more):
        # Heard before; only the pictures are open.
        ask = {'clip_id': 'a', 'from_ms': 0, 'to_ms': windows*24_000, 'times_ms': list(range(1000, windows*24_000, 3000))}
        source = {**self.request['sources'][0], 'ranges': [], 'screen': [ask]}
        return c.listen_all({**self.request, 'sources': [source], 'screen_text': True, 'seconds': 70, **more}, model=None, clock=clock, screen=screen)

    def test_pictures_are_read_in_batches_that_shrink_and_go_on(self):
        now, asked = [0.0], []

        def screen(path, times):
            asked.append(len(times))
            if len(times) > 12:
                now[0] += 45
                raise TimeoutError
            now[0] += 20
            return [{'at_ms': t, 'x': .2, 'y': .8, 'w': .5, 'h': .1, 'text': 'hi'} for t in times]
        first = self.read(screen, lambda: now[0], windows=4)
        self.assertEqual((first['screen_text'], first['remaining_ms'], asked), ('later', 0, [32, 8]))
        for _ in range(4):
            last = self.read(screen, lambda: now[0], windows=4)
            if last['screen_text'] == 'read':
                break
        self.assertEqual([len(h['screen_text']) for h in last['heard']], [8, 8, 8, 8])
        # Every picture that was read once is not read again.
        self.assertEqual(asked.count(8), 4)

    def test_a_mac_that_cannot_read_pictures_now_says_so_and_is_asked_again_later(self):
        now = [0.0]

        def slow(path, times):
            now[0] += 45
            raise TimeoutError
        got = self.read(slow, lambda: now[0], windows=8)
        self.assertEqual(got['screen_text'], 'unavailable')
        self.assertFalse(any('screen_text' in h for h in got['heard']))
        self.assertLess(now[0], 150)
        self.assertEqual(self.read(lambda path, times: None, lambda: 0.0)['screen_text'], 'unavailable')
        self.assertEqual(self.read(lambda path, times: [], lambda: 0.0)['screen_text'], 'read')
        with patch.object(c.shutil, 'which', return_value='/usr/bin/swift'), patch.object(c.sys, 'platform', 'darwin'), \
                patch.object(c.subprocess, 'run', side_effect=subprocess.TimeoutExpired('swift', 1)), self.assertRaises(TimeoutError):
            c.read_screen('film.mp4', [1])


class QuietMoments(unittest.TestCase):
    def test_finds_a_long_silence_of_a_talker_and_a_voice_cut_short(self):
        rng = np.random.default_rng(1)
        samples = (rng.normal(0, .001, 16_000*120)).astype('float32')
        spans = [(t, t+2000) for t in range(0, 40_000, 2600)]+[(70_000, 71_500), (72_500, 80_000)]
        for a, b in spans:
            samples[a*16:b*16] += rng.normal(0, .1, (b-a)*16).astype('float32')
        # One voice fades out, the other stops at full loudness.
        fade = spans[15]
        samples[(fade[1]-600)*16:fade[1]*16] *= np.linspace(1, .02, 600*16).astype('float32')
        pauses, stops = s.held_silence(spans, samples, 500_000, 620_000)
        self.assertEqual([(p['atMs'], p['endMs'], p['open']) for p in sorted(pauses, key=lambda p: p['atMs'])], [(541_000, 570_000, False), (580_000, 620_000, True)])
        self.assertEqual([p['atMs'] for p in stops], [580_000])
        # Somebody who hardly speaks is not suddenly silent.
        self.assertEqual(s.held_silence([(0, 1000), (50_000, 51_000)], samples, 0, 120_000)[0], [])

    def test_finds_the_face_camera_and_what_moves_alone(self):
        rng = np.random.default_rng(2)
        frames = np.empty((240, 45, 80), dtype='int16')
        for i in range(240):
            frames[i] = 90+rng.normal(0, 6, (45, 80))+20*math.sin(i/9)
            frames[i, 28:45, 0:24] = 200+rng.normal(0, .5, (17, 24))+(i >= 100)*25
        x, y, w, h = s.camera_box(frames)
        self.assertLessEqual(abs(x)+abs(y-28)+abs(w-24)+abs(h-17), 2)
        found = s.apart(frames, (x, y, w, h), 10_000)
        self.assertEqual([(r['kind'], r['atMs']) for r in found if r['kind'] == 'face_change'], [('face_change', 60_000)])
        self.assertIsNone(s.camera_box(np.asarray(rng.normal(90, 6, (240, 45, 80)), dtype='int16')))

    def test_survey_works_with_and_without_a_voice_detector(self):
        with tempfile.TemporaryDirectory() as folder:
            film = Path(folder)/'a.wav'
            subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'sine=300:d=30', str(film)], check=True)
            ask = {'contentId': media_id(film), 'mode': 'survey', 'cache': folder+'/cache'}
            with patch.object(s, 'voice_detector', return_value=None):
                self.assertEqual(s.inspect(film, ask)['voice'], 'no_detector')
            with patch.object(s, 'voice_detector', return_value=lambda audio: [(0, 10_000)]):
                got = s.inspect(film, ask)  # not the answer kept from before
            self.assertEqual((got['voicePauses'][0]['atMs'], got['talkShare']), (10_000, .33))


class Phrases(unittest.TestCase):
    def test_a_phrase_stands_once_where_it_begins(self):
        said = [{'start_ms': 500, 'end_ms': 2600, 'text': 'long one'}]
        rows = media_evidence.fuse(0, 3000, 1000, [], [], said)
        self.assertEqual([r.get('speech') for r in rows], [['long one'], None, None])
        self.assertEqual(media_evidence.fuse(1000, 3000, 1000, [], [], said)[0]['speech'], ['long one'])


if __name__ == '__main__':
    unittest.main()
