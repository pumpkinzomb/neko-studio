"""End-to-end test of the real cut job using local synthetic media only."""
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest

from agent_runtime.cut_render import FFMPEG, FFPROBE


class CutJobTest(unittest.TestCase):
    def test_music_copy_and_caption_effects(self):
        with tempfile.TemporaryDirectory() as folder:
            src = Path(folder) / 'source.mp4'
            subprocess.run([FFMPEG,'-v','error','-f','lavfi','-i','color=black:s=320x180:r=30:d=3',
                            '-f','lavfi','-i','sine=frequency=550:duration=3','-c:v','libx264','-c:a','aac',str(src)],check=True)
            def packets(p):
                return re.findall(b'SHA256:[a-f0-9]{64}',subprocess.check_output(
                    [FFPROBE,'-v','error','-select_streams','a','-show_entries','packet=data_hash',
                     '-show_data_hash','sha256','-of','csv=p=0',str(p)]))
            for index, effect in enumerate(['pop','rise']):
                out = Path(folder) / f'{index}.mp4'
                shot = dict(path=str(src),durationMs=900,fit=True,cues=[dict(startMs=100,endMs=650,text='별빛 하나')])
                job = dict(shots=[shot,shot],transitions=[dict(type='dissolve',durationMs=200)],
                           portrait=True,preview=True,output=str(out),music=dict(path=str(src),startMs=300),
                           look=dict(style='focus',effect=effect),normalize=bool(index))
                subprocess.run([sys.executable,'-B','-m','agent_runtime.cut_job'],input=json.dumps(job).encode(),check=True)
                if not index:
                    a,b=packets(src),packets(out)
                    start=a.index(b[0])
                    self.assertEqual(a[start:start+len(b)],b)
                data=subprocess.check_output([FFMPEG,'-v','error','-i',str(out),'-vf','scale=108:192','-pix_fmt','gray','-f','rawvideo','-'])
                n=108*192
                self.assertEqual(len(data),48*n)
                self.assertLess(max(data[:n]),50)
                self.assertGreater(max(data[10*n:11*n]),120)
