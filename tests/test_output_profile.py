import json
import subprocess as sp
import tempfile
import unittest
import sys
from pathlib import Path
from PIL import Image
from agent_runtime.cut_render import plan_cut, _x264

class OutputProfile(unittest.TestCase):
    def test_validate_and_isolate(self):
        shots=[dict(path='/x',durationMs=1000,cues=[])]
        for bad in [dict(fps=True),dict(fps=0),dict(fps=29.97),dict(quality='ultra'),dict(resolution=480)]:
            with self.assertRaises(ValueError):
                plan_cut(shots,[],**bad)
        for fps in [24,25,30,50,60]:
            p=plan_cut(shots,[],fps=fps,resolution=2160,quality='high')
            self.assertEqual((p.total_frames,p.width,p.height,p.samples_per_frame*fps),(fps,2160,3840,48000))
            self.assertIn('16',_x264(p,True))
        self.assertEqual(plan_cut(shots,[]).fps,30)

    def test_absolute_timing(self):
        shots=[dict(path='/x',durationMs=605,cues=[])]*40
        joins=[dict(type='dissolve',durationMs=201)]*39
        for fps in (24,25,30,50,60):
            plan=plan_cut(shots,joins,fps=fps)
            self.assertEqual(plan.total_frames,round((605*40-201*39)*fps/1000))
            for i,shot in enumerate(plan.shots):
                self.assertLessEqual(abs(shot.start_frame-i*.404*fps),.500001)

    def test_cut_job_mp4(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp).resolve()
            photo=root/'frame.png'
            Image.new('RGB',(400,240),'#263041').save(photo)
            for fps,res,quality,preview in [(24,720,'compact',False),(60,1080,'high',False),(25,1440,'standard',False),(50,2160,'standard',True),(30,2160,'standard',False)]:
                with self.subTest(fps=fps,res=res,preview=preview):
                    out=root/f'{fps}.mp4'
                    shot=dict(path=str(photo),durationMs=600,cues=[dict(startMs=20,endMs=410,text='프레임')])
                    job=dict(shots=[shot,shot],transitions=[dict(type='dissolve',durationMs=200)],
                        output=str(out),portrait=False,preview=preview,
                        look=dict(output=dict(resolution=res,fps=fps,quality=quality)))
                    sp.run([sys.executable,'-m','agent_runtime.cut_job'],input=json.dumps(job).encode(),check=True,stdout=sp.PIPE)
                    streams=json.loads(sp.check_output(['ffprobe','-v','error','-show_streams','-of','json',str(out)]))['streams']
                    video,audio=streams
                    h=540 if preview else res
                    self.assertEqual((video['width'],video['height'],video['r_frame_rate']),(h*16//9,h,str(fps)+'/1'))
                    self.assertEqual(int(video['nb_frames']),fps)
                    self.assertLess(abs(float(audio['duration'])-float(video['duration'])),.05)
                    print(f"{video['width']}x{h} {fps}fps frames={video['nb_frames']} audio={audio['duration']}")
