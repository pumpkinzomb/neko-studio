import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from PIL import Image

from agent_runtime.local_render import media_id, run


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
