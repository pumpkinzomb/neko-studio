import subprocess as sp
import tempfile
import unittest
from pathlib import Path
import numpy as np
from PIL import Image
from agent_runtime.cut_render import render_cut
from agent_runtime.edit_layers import _keys

class LayerMotion(unittest.TestCase):
    def test_bad_keys(self):
        key=dict(ms=1,size=25,x=0,y=0,opacity=100)
        for keys in ([key,key],[dict(key,x='3')],[dict(key,opacity=101)],None,[dict(key,ms=i) for i in range(33)]):
            with self.assertRaises(ValueError):
                _keys(dict(keyframes=keys))

    def test_interpolation(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp).resolve()
            (root/'uploads').mkdir()
            (root/'exports').mkdir()
            Image.new('RGB',(360,640),'black').save(root/'bg.png')
            Image.new('RGB',(120,120),'red').save(root/'uploads/red.png')
            sp.run(['ffmpeg','-v','error','-f','lavfi','-i','color=red:s=120x120:r=30:d=0.5',str(root/'uploads/red.mp4')],check=True)
            for kind in ['picture','video','title']:
                layer=dict(kind=kind,path='uploads/red.'+('mp4' if kind=='video' else 'png'),label='TEST',
                    lane=2,shot=0,z=0,timeline=True,at=200,duration=1200,sourceMs=0,x=0,y=50,size=30,opacity=100,
                    keyframes=[dict(ms=0,x=15,y=30,size=30,opacity=100),dict(ms=1000,x=85,y=70,size=60,opacity=40)])
                out=root/'exports'/(kind+'.mp4')
                render_cut([dict(path=str(root/'bg.png'),durationMs=1600,cues=[],fit=True)],[],out,
                           preview=True,look=dict(layers=[layer]))
                def frame(t):
                    raw=sp.check_output(['ffmpeg','-v','error','-ss',str(t),'-i',str(out),'-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','-'])
                    return np.frombuffer(raw,np.uint8).reshape(960,540,3)[:,:,0]
                self.assertLess(frame(.1).max(),15)
                self.assertLess(frame(1.5).max(),15)
                widths=[]
                for t,x,y,size,alpha in [(.2,15,30,30,100),(.7,50,50,45,70),(1.2,85,70,60,40)]:
                    img=frame(t)
                    ys,xs=np.where(img>45)
                    self.assertGreater(xs.size,0,(kind,t))
                    widths.append(np.ptp(xs))
                    def center(pos):
                        return pos/100 if kind=='title' else (size/2+(100-size)*pos/100)/100
                    self.assertAlmostEqual((xs.min()+xs.max())/2,540*center(x),delta=9,msg=(kind,t))
                    self.assertAlmostEqual((ys.min()+ys.max())/2,960*center(y),delta=15,msg=(kind,t))
                    self.assertAlmostEqual(float(np.percentile(img[ys,xs],95)),2.55*alpha,delta=18,msg=(kind,t))
                self.assertGreater(widths[2],widths[0]*1.7)

    def test_curves_and_masks(self):
        from agent_runtime.edit_layers import _mask_factor
        with self.assertRaises(ValueError):
            _keys(dict(keyframes=[dict(ms=0,x=0,y=0,opacity=100,size=50,ease='unknown')]))
        for mask in [None,dict(shape='circle',size=0,feather=20),dict(shape='rect',size=50,feather=-1)]:
            with self.assertRaises(ValueError):
                _mask_factor(dict(kind='picture',mask=mask))
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp).resolve()
            (root/'uploads').mkdir()
            (root/'exports').mkdir()
            Image.new('RGB',(360,640),'black').save(root/'bg.png')
            Image.new('RGB',(400,200),'red').save(root/'uploads/red.png')
            sp.run(['ffmpeg','-v','error','-f','lavfi','-i','color=red:s=400x200:r=30:d=1.6',str(root/'uploads/red.mp4')],check=True)
            for curve,u in [('in',.0625),('out',.4375),('smooth',.15625)]:
                layer=dict(kind='video',path='uploads/red.mp4',lane=2,shot=0,z=0,timeline=True,
                           at=0,duration=1400,sourceMs=0,x=50,y=50,size=50,opacity=100,
                           mask=dict(shape='circle',size=80,feather=20),
                           keyframes=[dict(ms=0,x=0,y=50,size=50,opacity=100,ease=curve),
                                      dict(ms=1200,x=100,y=50,size=50,opacity=40)])
                def render(name):
                    out=root/'exports'/(name+'.mp4')
                    render_cut([dict(path=str(root/'bg.png'),durationMs=1500,cues=[],fit=True)],[],out,
                               preview=True,look=dict(layers=[layer]))
                    raw=sp.check_output(['ffmpeg','-v','error','-ss','0.3','-i',str(out),'-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','-'])
                    return np.frombuffer(raw,np.uint8).reshape(960,540,3)[:,:,0]
                img=render(curve)
                ys,xs=np.where(img>30)
                self.assertAlmostEqual(np.ptp(xs),np.ptp(ys),delta=4)
                x=round(135+270*u)
                self.assertAlmostEqual((xs.min()+xs.max())/2,x,delta=4)
                self.assertAlmostEqual(float(img[480,x]),255*(1-.6*u),delta=12)
                self.assertTrue(10<img[480,x+48]<img[480,x])
                self.assertLess(img[480,x+70],12)
            layer['keyframes'][0]['curve']=[0,0]
            layer['mask']=dict(shape='diamond',size=80,rotation=30,feather=0,cx=50,cy=50)
            layer['rate']=.75
            img=render('diamond')
            ys,xs=np.where(img>30)
            self.assertAlmostEqual((xs.min()+xs.max())/2,135+270*.25**3,delta=4)
            layer.pop('rate')
            layer.pop('keyframes')
            layer.update(kind='picture',path='uploads/red.png',mask=dict(shape='rect',size=60,feather=0))
            img=render('rect')
            self.assertGreater(img[480,340],220)
            self.assertLess(img[480,365],15)
            self.assertLess(img[535,270],15)

    def test_speed_preserves_pitch(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp).resolve()
            source=root/'source.mp4'
            sp.run(['ffmpeg','-v','error','-f','lavfi','-i','testsrc2=s=320x180:r=30:d=2.2',
                    '-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=2.2',
                    '-c:v','libx264','-c:a','aac',str(source)],check=True)
            for rate in [.5,2]:
                out=root/f'rate-{rate}.mp4'
                result=render_cut([dict(path=str(source),durationMs=1000,rate=rate,cues=[])],[],out,preview=True)
                self.assertEqual(result['durationMs'],1000)
                raw=sp.check_output(['ffmpeg','-v','error','-i',str(out),'-ac','1','-ar','48000','-f','f32le','-'])
                samples=np.frombuffer(raw,np.float32)[4800:43200]
                hz=np.argmax(abs(np.fft.rfft(samples)))*48000/len(samples)
                self.assertAlmostEqual(hz,440,delta=3)


def test_native_curves_match_reference(monkeypatch):
    from agent_runtime.frame_engine import motion_curves, _motion_builder
    from agent_runtime.edit_layers import _curve
    import pytest
    if not _motion_builder():
        pytest.skip('Build render-core')
    monkeypatch.setenv('NEKO_FRAME_ENGINE','rust')
    for fps in (24,25,30,50,60):
        keys=[dict(ms=i*137-21,x=i*3,y=99-i,size=30+i,opacity=100-i,
                   ease=['linear','in','out','smooth'][i%4]) for i in range(32)]
        for i in range(0,28,5):
            keys[i]['curve']=[i,100-i]
        main=f'(t*{fps}-138)*1000/{fps}'
        clocks=[main,main,f'n*1000/{fps}',f'N*1000/{fps}',main]
        expected=[_curve(keys,k,t) for k,t in zip(['x','y','size','opacity','size'],clocks)]
        assert motion_curves(keys,138,fps)==expected
