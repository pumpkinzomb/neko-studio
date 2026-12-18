import subprocess as sp
import tempfile
import unittest
from pathlib import Path
from PIL import Image
from agent_runtime.cut_render import render_cut, _font
from agent_runtime.social_frame import social_layer

class GenericTrackTest(unittest.TestCase):
    def test_custom_size(self):
        look=dict(safe=dict(top=.12,bottom=.26,left=.05,right=.16))
        def height(size):
            box=social_layer((540,960),look,'한글',_font,point=dict(x=.5,y=.5,size=size)).getbbox()
            return box[3]-box[1]
        self.assertGreater(height(90),height(45))
        with self.assertRaises(ValueError):
            height(500)

    def test_timed_layers(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp).resolve()
            (root/'uploads').mkdir()
            (root/'exports').mkdir()
            Image.new('RGB',(360,640),'black').save(root/'bg.png')
            Image.new('RGB',(100,100),'red').save(root/'uploads/red.png')
            sp.run(['ffmpeg','-v','error','-f','lavfi','-i','sine=frequency=700:duration=1',str(root/'uploads/test.wav')],check=True)
            pic=dict(kind='picture',path='uploads/red.png',lane=4,shot=0,at=0,duration=600,
                     sourceMs=0,size=30,x=50,y=50,opacity=100,z=0)
            layers=[pic,dict(pic,at=900,duration=500),dict(pic,kind='title',at=1500,lane=5,label='TEST',size=80,duration=400,z=1),
                    dict(pic,kind='audio',path='uploads/test.wav',duration=900,lane=6,gain=100)]
            out=root/'exports/test.mp4'
            render_cut([dict(path=str(root/'bg.png'),durationMs=2000,cues=[],fit=True)],[],out,
                       preview=True,look=dict(layers=layers,framing=[dict(x=.5,y=.5)]))
            def frame(t):
                return sp.check_output(['ffmpeg','-v','error','-ss',str(t),'-i',str(out),'-frames:v','1','-vf','crop=140:80','-pix_fmt','rgb24','-f','rawvideo','-'])
            for t in (.3,1.1):
                self.assertGreater(frame(t)[0],180)
            self.assertLess(max(frame(.75)),15)
            self.assertGreater(max(frame(1.7)),180)
            audio=sp.check_output(['ffmpeg','-v','error','-i',str(out),'-t','0.5','-f','u8','-'])
            self.assertGreater(max(audio),130)

    def test_one_clip_across_scenes(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp).resolve()
            (root/'uploads').mkdir()
            (root/'exports').mkdir()
            Image.new('RGB',(360,640),'black').save(root/'bg.png')
            sp.run(['ffmpeg','-v','error','-f','lavfi','-i','color=red:s=100x100:r=30:d=0.5','-f','lavfi','-i','color=blue:s=100x100:r=30:d=0.5','-filter_complex','[0:v][1:v]concat=n=2:v=1:a=0','-c:v','libx264',str(root/'uploads/mix.mp4')],check=True)
            layer=dict(timeline=True,kind='video',shot=0,lane=2,path='uploads/mix.mp4',at=200,duration=1000,sourceMs=0,size=40,x=50,y=50,opacity=100,z=0)
            out=root/'exports/check.mp4'
            render_cut([dict(path=str(root/'bg.png'),durationMs=500,cues=[]) for _ in range(3)],[dict(type='cut',durationMs=0)]*2,out,preview=True,look=dict(layers=[layer]))
            def pixel(t):
                return sp.check_output(['ffmpeg','-v','error','-ss',str(t),'-i',str(out),'-frames:v','1','-vf','crop=4:4','-pix_fmt','rgb24','-f','rawvideo','-'])[:3]
            self.assertGreater(pixel(.55)[0],180)
            self.assertGreater(pixel(1.1)[2],180)
            self.assertLess(max(pixel(1.35)),20)

    def test_plain_timeline_tail_and_styles(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp).resolve()
            (root/'uploads').mkdir()
            (root/'exports').mkdir()
            Image.new('RGB',(640,360),'black').save(root/'bg.png')
            Image.new('RGB',(640,360),'blue').save(root/'uploads/blue.png')
            style=dict(face='serif',ink='#ffdd00',edge='#000000',outline=5,shadow=True,plate=True,leading=130,size=55,keyword='한',accent='#ff6060',intro='rise',exit=True)
            layer=dict(timeline=True,kind='picture',shot=0,lane=2,path='uploads/blue.png',at=400,duration=1400,sourceMs=0,size=100,x=50,y=50,opacity=100,z=0)
            title=dict(layer,kind='title',lane=3,label='한글',typography=style,size=65,z=1)
            out=root/'exports/extended.mp4'
            result=render_cut([dict(path=str(root/'bg.png'),durationMs=700,cues=[dict(startMs=0,endMs=650,text='테스트',typography=style)])],[],out,preview=True,
                look=dict(style='plain',heading='테스트',headingStyle=style,safe=dict(top=.05,bottom=.05,left=.04,right=.04),
                          sourceAspect=16/9,timelineMs=1800,layers=[layer,title]))
            self.assertEqual((result['width'],result['height'],result['durationMs']),(960,540,1800))
            frame=sp.check_output(['ffmpeg','-v','error','-ss','1.5','-i',str(out),'-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','-'])
            im=Image.frombytes('RGB',(960,540),frame)
            self.assertGreater(im.getpixel((10,10))[2],180)
            for box in [(240,0,720,115),(240,200,720,340)]:
                self.assertGreater(im.crop(box).getextrema()[0][1],180)

    def test_only_second_occurrence_changes(self):
        look=dict(safe=dict(top=.1,bottom=.1,left=.04,right=.04))
        style=dict(marks={'text':'가 가','runs':[{'from':2,'to':3,'scale':160,'ink':'#ff0000'}]})
        frame=social_layer((540,960),look,'가 가',_font,typography=style)
        red=[x for x in range(540) if any(r>175 and g<50 for r,g,b,a in frame.crop((x,700,x+1,950)).getdata())]
        self.assertTrue(red)
        self.assertGreater(min(red),245)

class StoryRenderTest(unittest.TestCase):
    def test_editorial_frames(self):
        for comic in (True,False):
            with self.subTest(comic=comic), tempfile.TemporaryDirectory() as tmp:
                root=Path(tmp)
                src=root/'bg.png'
                Image.new('RGB',(640,360),'blue').save(src)
                out=root/'story.mp4'
                look=dict(style='social',heading='처음의\n질문',headingPoint=dict(x=.5,y=.15),
                    story=dict(comic=comic,at=700,ending='답',credits=['영상 출처']),
                    headingStyle=dict(face='bold' if comic else 'serif',size=72),
                    safe=dict(top=.12,bottom=.26,left=.05,right=.16))
                render_cut([dict(path=str(src),durationMs=1500,cues=[dict(startMs=100,endMs=1300,text='기억',point=dict(x=.5,y=.64),typography=dict(reaction='웃음'))])],[],out,look=look,preview=True)
                def frame(t):
                    rgb=sp.check_output(['ffmpeg','-v','error','-ss',str(t),'-i',str(out),'-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','-'])
                    return Image.frombytes('RGB',(540,960),rgb)
                a,b=frame(.3),frame(1)
                self.assertGreater(a.getpixel((250,400))[2],220)
                self.assertEqual(a.getpixel((30,30))[0]>180,comic)
                from PIL import ImageChops
                self.assertGreater(ImageChops.difference(a,b).crop((100,85,440,195)).getextrema()[0][1],90)
                self.assertGreater(a.crop((200,565,340,665)).getextrema()[0][1],160)
