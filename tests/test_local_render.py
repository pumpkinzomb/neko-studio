import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from PIL import Image

from agent_runtime.local_render import media_id, run, run_payload
from agent_runtime import cut_render

HAS_FFMPEG = Path(cut_render.FFMPEG).exists()


class LocalRender(unittest.TestCase):
    def test_offline(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            photo, stamp, target = root/'image.png', root/'stamp.png', root/'movie.mp4'
            Image.new('RGB', (640,360), '#102030').save(photo)
            Image.new('RGB', (80,80), 'red').save(stamp)
            recipe = root/'demo.neko.json'
            shot = dict(path=media_id(photo), durationMs=1000, startMs=0, fit=True,
                        cues=[dict(startMs=0,endMs=900,text='기기에서 편집')])
            job = dict(shots=[shot], transitions=[], portrait=False,
                       look=dict(style='plain', heading='', safe=dict(top=.05,bottom=.05,left=.04,right=.04), output=dict(resolution=720,fps=24,quality='standard'),
                                 layers=[dict(shot=0,at=100,duration=500,kind='image',
                                              path=media_id(stamp),position='center')]))
            def save():
                recipe.write_text(json.dumps(dict(version=1,job=job)))
            save()
            with self.assertRaises(ValueError):
                run(recipe,[photo],target)
            result = subprocess.run([sys.executable,'-B','-m','agent_runtime.local_render',str(recipe),
                                     '--media',str(photo),str(stamp),'--output',str(target)],
                                    check=True,stdout=subprocess.PIPE)
            self.assertEqual(json.loads(result.stdout)['fps'],24)
            self.assertTrue(target.stat().st_size>1000)
            with self.assertRaises(FileExistsError):
                run(recipe,[photo,stamp],target)
            shot['path']=str(photo)
            save()
            with self.assertRaises(ValueError):
                run(recipe,[photo,stamp],root/'unapproved.mp4')


class RecipeShapes(unittest.TestCase):
    """Recipes that used to raise KeyError/AttributeError in the renderer now fail as ValueError.
    The account server refuses them first (web/render-look.mjs)."""
    def test_malformed_looks_are_value_errors(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            photo, stamp = root/'p.png', root/'s.png'
            Image.new('RGB', (320,180), '#123').save(photo)
            Image.new('RGB', (40,40), 'red').save(stamp)
            def job(**look_changes):
                look = dict(style='social', heading='T', safe=dict(top=.1,bottom=.1,left=.05,right=.05),
                            output=dict(resolution=720,fps=24,quality='compact'), layers=[])
                look.update(look_changes)
                return dict(shots=[dict(path=media_id(photo),startMs=0,durationMs=500,fit=True,
                                        cues=[dict(startMs=0,endMs=400,text='hi')])],
                            transitions=[], portrait=True, look={k:v for k,v in look.items() if v is not None})
            cases = {
                'no look': {**job(), 'look': None},
                'social without safe': job(safe=None),
                'plain without safe': job(style='plain', safe=None),
                'layers not a list': job(layers='x'),
                'layer not an object': job(layers=['x']),
                'image without position': job(layers=[dict(shot=0,at=0,duration=100,kind='image',path=media_id(stamp))]),
                'story not an object': job(style='plain', story='x'),
                'output not an object': job(output='x'),
                'music not an object': {**job(), 'music': 'x'},
                'music outside the job': {**job(), 'music': dict(path='local/'+'0'*64+'.mp4', startMs=0)},
            }
            typography = job(style='classic')
            typography['shots'][0]['cues'][0]['typography'] = 'x'
            cases['classic caption typography not an object'] = typography
            for name, value in cases.items():
                with self.subTest(name), self.assertRaises(ValueError):
                    run_payload(dict(version=1, job=value), [photo, stamp], root/(name.replace(' ', '-')+'.mp4'), preview=True)

    @unittest.skipUnless(HAS_FFMPEG, 'ffmpeg missing')
    def test_music_by_content_id_replaces_the_sound(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            photo, music, out = root/'p.png', root/'song.m4a', root/'out.mp4'
            Image.new('RGB', (320,180), '#123').save(photo)
            subprocess.run([cut_render.FFMPEG, '-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'sine=f=660:d=4',
                            '-c:a', 'aac', str(music)], check=True)
            job = dict(shots=[dict(path=media_id(photo),startMs=0,durationMs=1500,fit=True,cues=[])], transitions=[], portrait=False,
                       look=dict(style='plain', safe=dict(top=.05,bottom=.05,left=.04,right=.04), output=dict(resolution=720,fps=24,quality='compact')),
                       music=dict(path=media_id(music), startMs=1000))
            # A music path is resolved only by content id: a recipe path is never opened.
            with self.assertRaises(ValueError):
                run_payload(dict(version=1, job={**job, 'music': dict(path=str(music), startMs=0)}), [photo, music], out, preview=True)
            result = run_payload(dict(version=1, job=job), [photo, music], out, preview=True)
            self.assertEqual(result['durationMs'], 1500)
            info = json.loads(subprocess.run([cut_render.FFPROBE, '-v', 'error', '-show_streams', '-of', 'json', str(out)],
                                             check=True, capture_output=True).stdout)
            audio = next(s for s in info['streams'] if s['codec_type'] == 'audio')
            self.assertAlmostEqual(float(audio['duration']), 1.5, delta=0.1)
            level = subprocess.run([cut_render.FFMPEG, '-v', 'info', '-i', str(out), '-af', 'volumedetect', '-f', 'null', '-'],
                                   capture_output=True, text=True).stderr
            self.assertGreater(float(level.split('mean_volume:')[1].split('dB')[0]), -40)


def test_range_recipe_matches_local_bridge(tmp_path):
    photo = tmp_path/'photo.png'
    Image.new('RGB', (640, 360), '#102030').save(photo)
    job = dict(shots=[dict(path=media_id(photo), durationMs=1500, startMs=0, fit=True, cues=[])],
               transitions=[], portrait=False,
               look=dict(style='plain', heading='', safe=dict(top=.05, bottom=.05, left=.04, right=.04),
                         output=dict(resolution=720, fps=24, quality='standard'), layers=[],
                         renderRange=dict(startFrame=6, endFrame=18)))
    for version in [1, 2]:
        result = run_payload(dict(version=version, job=job), [photo], tmp_path/f'preview{version}.mp4', preview=True)
        assert result['durationMs'] == 500
