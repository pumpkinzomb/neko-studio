import subprocess as sp
import tempfile
import unittest
from pathlib import Path
from PIL import Image
from agent_runtime.cut_render import render_cut,plan_cut
from agent_runtime.edit_layers import video_stack

class VideoStackTest(unittest.TestCase):
    def setUp(self):
        self.item=dict(kind='video',path='uploads/red.mp4',lane=2,shot=0,at=300,duration=1100,
                       sourceMs=100,size=60,x=50,y=50,opacity=100)

    def test_invalid_insert(self):
        plan=plan_cut([dict(path='/sample.mp4',durationMs=2000,cues=[])],[])
        for bad in [dict(lane=1),dict(size=110),dict(at=-1),dict(opacity=101),dict(path='../x.mp4'),dict(sourceMs=-1)]:
            with self.assertRaises(ValueError):
                video_stack([],plan,[{**self.item,**bad}],Path('.'),30,None)

    def test_two_overlays(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory).resolve()
            (root/'uploads').mkdir()
            (root/'exports').mkdir()
            image=root/'bg.png'
            Image.new('RGB',(360,640),'black').save(image)
            for color in ('red','blue'):
                sp.run(['ffmpeg','-loglevel','error','-f','lavfi','-i',f'color={color}:s=180x180:r=30',
                        '-f','lavfi','-i','sine=frequency=700','-t','2','-c:v','libx264','-c:a','aac',
                        str(root/'uploads'/f'{color}.mp4')],check=True)
            layers=[dict(self.item,lane=3,path='uploads/blue.mp4',at=600,duration=400,size=25),self.item]
            for preview in (True,False):
                out=root/'exports'/f'video-{preview}.mp4'
                result=render_cut([dict(path=str(image),durationMs=1800,cues=[])],[],out,
                    preview=preview,look=dict(layers=layers))
                self.assertEqual(result['durationMs'],1800)
                def pixel(t):
                    return sp.check_output(['ffmpeg','-v','error','-ss',str(t),'-i',str(out),
                        '-vf','crop=4:4','-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','-'])[:3]
                self.assertLess(max(pixel(.1)),20)
                self.assertGreater(pixel(.45)[0],220)
                self.assertGreater(pixel(.75)[2],220)
                self.assertGreater(pixel(1.2)[0],220)
                self.assertLess(max(pixel(1.6)),20)
                audio=sp.check_output(['ffmpeg','-v','error','-i',str(out),'-f','s16le','-'])
                self.assertTrue(audio and not any(audio))


    def test_linked_audio_only_during_insert(self):
        import array
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory).resolve()
            (root/'uploads').mkdir()
            (root/'exports').mkdir()
            image=root/'bg.png'
            Image.new('RGB',(360,640),'black').save(image)
            for sound, rate, preview in [(True,1.25,True),(True,1,False),(False,1,True)]:
                source=root/'uploads/red.mp4'
                sp.run(['ffmpeg','-y','-loglevel','error','-f','lavfi','-i','color=red:s=180x180:r=30',
                    *(['-f','lavfi','-i','sine=frequency=500'] if sound else []),
                    '-t','3','-c:v','libx264','-c:a','aac',str(source)],check=True)
                out=root/'exports'/f'{sound}-{rate}.mp4'
                render_cut([dict(path=str(image),durationMs=1800,cues=[])],[],out,
                    preview=preview,look=dict(layers=[dict(self.item,sourceAudio=True,gain=50,rate=rate)]))
                pcm=array.array('h',sp.check_output(['ffmpeg','-v','error','-i',str(out),'-ac','1','-ar','16000','-f','s16le','-']))
                self.assertLess(max(map(abs,pcm[:3200])),10)
                self.assertEqual(max(map(abs,pcm[8000:19200]))>300,sound)
                self.assertLess(max(map(abs,pcm[24800:])),10)


    def test_no_second_input_for_linked_audio(self):
        from agent_runtime.edit_layers import compose
        plan=plan_cut([dict(path='/sample.mp4',durationMs=2000,cues=[])],[])
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory).resolve()
            (root/'uploads').mkdir()
            (root/self.item['path']).touch()
            for gain in (0,75):
                inputs=['-i','main']
                _,_,mix=video_stack(inputs,plan,[dict(self.item,sourceAudio=True,gain=gain)],root,30,
                                   lambda _: dict(duration=3,still=False,audio=True))
                self.assertEqual(len(mix),int(gain>0))
                graph,_,_=compose('',inputs,plan,mix,root,root,30)
                self.assertEqual(inputs.count('-i'),2)
                self.assertEqual('[1:a:0]' in graph,gain>0)
