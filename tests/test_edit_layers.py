import json
import subprocess as sp
import tempfile
import unittest
from pathlib import Path

from PIL import Image
from agent_runtime.cut_render import render_cut


class Layers(unittest.TestCase):
    def test_scene_mix(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory)
            (root/'uploads').mkdir()
            (root/'exports').mkdir()
            photo=root/'uploads/photo.png'
            Image.new('RGB',(640,360),'#203040').save(photo)
            Image.new('RGBA',(180,180),'red').save(root/'uploads/stamp.png')
            shots=[dict(path=str(photo),durationMs=1600,fit=True,cues=[dict(startMs=150,endMs=900,text='첫 번째 자막'),dict(startMs=950,endMs=1350,text='다음 자막')]),dict(path=str(photo),durationMs=1400,fit=True,cues=[])]
            out=root/'exports/test.mp4'
            look=dict(style='social',heading='연결 테스트',safe=dict(left=.05,right=.16,top=.12,bottom=.26),layers=[dict(shot=1,at=200,duration=700,kind='image',path='uploads/stamp.png',position='center'),dict(shot=1,at=350,duration=350,kind='bell'),dict(shot=0,at=100,duration=100,kind='pop')])
            r=render_cut(shots,[dict(type='dissolve',durationMs=400)],out,preview=True,look=look)
            self.assertEqual(r['durationMs'],2600)
            def sample(t):
                return sp.check_output(['ffmpeg','-v','error','-ss',str(t),'-i',str(out),'-vf','crop=2:2:270:450','-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','-'])[0]
            self.assertLess(sample(.6),80)
            self.assertGreater(sample(1.7),200)
            self.assertLess(sample(2.4),80)
            def peak(t):
                import array
                return max(array.array('h',sp.check_output(['ffmpeg','-v','error','-ss',str(t),'-i',str(out),'-t','0.06','-f','s16le','-'])))
            self.assertGreater(peak(.105),200)
            self.assertGreater(peak(1.56),200)
            self.assertLess(peak(1.15),100)

    def test_caption_direction_survives_timing_and_render(self):
        from agent_runtime.cut_render import plan_cut, _font
        from agent_runtime.social_frame import social_layer
        shot=dict(path='/test.mp4',durationMs=2000,cues=[
            dict(startMs=100,endMs=900,text='질문',direction=dict(look='emphasis',placement='picture')),
            dict(startMs=950,endMs=1500,text='대답')])
        plan=plan_cut([shot],[])
        self.assertEqual([q.direction for q in plan.cues],[('emphasis','picture'),('dialogue','lower')])
        look=dict(safe=dict(left=.05,right=.16,top=.12,bottom=.26))
        a,b=[social_layer((540,960),look,q.text,_font,q.direction) for q in plan.cues]
        self.assertLess(a.getbbox()[3],b.getbbox()[1])
        self.assertIn((255,219,112,255),a.getdata())
        shot['cues'][0]['direction']['look']='unknown'
        with self.assertRaises(ValueError):
            plan_cut([shot],[])
