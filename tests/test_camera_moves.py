"""Exercise the actual per-frame filter with a stationary subject and real output frames."""
import shutil
import subprocess

import numpy as np
import pytest
from PIL import Image, ImageDraw
from agent_runtime.cut_render import plan_cut, render_cut


def shot(kind):
    camera = dict(kind=kind, sourceMs=0, spanMs=600)
    if kind in ('pan','tilt'):
        camera['from'] = 0
    return dict(path='/test.png', durationMs=900, startMs=0, cues=[], zoom=1.5, camera=camera)


@pytest.mark.parametrize('bad', [dict(kind='dolly'), dict(spanMs=0), dict(spanMs=True), dict(sourceMs=-1),
                                 dict(kind='pan'), dict(kind='tilt', **{'from':1.01})])
def test_camera_validation(bad):
    s = shot('push')
    s['camera'].update(bad)
    with pytest.raises(ValueError, match='camera'):
        plan_cut([s], [])


@pytest.mark.skipif(not shutil.which('ffmpeg'), reason='requires FFmpeg')
@pytest.mark.parametrize('kind', ['push','pull','snap','pan','tilt'])
def test_camera_render(tmp_path, kind):
    src = tmp_path/'mark.png'
    im = Image.new('RGB', (640,360))
    ImageDraw.Draw(im).rectangle((300,160,340,200), fill='white')
    im.save(src)
    s = dict(shot(kind), path=str(src))
    out = tmp_path/'exports'/'move.mp4'
    out.parent.mkdir()
    render_cut([s], [], out, preview=True, portrait=False, look={'framing':[dict(x=.5,y=.5)]})
    raw = subprocess.check_output(['ffmpeg','-v','error','-i',str(out),'-vf','scale=320:180',
                                   '-pix_fmt','gray','-f','rawvideo','-'])
    frames = np.frombuffer(raw,np.uint8).reshape(-1,180,320)
    assert len(frames) == 27
    def mark(i):
        y,x = np.nonzero(frames[i]>128)
        return np.array([x.mean(),y.mean(),np.ptp(x)+1])
    first,half,last = map(mark,(0,9,18))
    assert np.allclose(last,mark(25),atol=1)
    if kind in ('pan','tilt'):
        axis = int(kind=='tilt')
        assert first[axis]>half[axis]>last[axis]
        assert abs(first[1-axis]-last[1-axis])<1
    else:
        assert np.allclose(first[:2],last[:2],atol=1)
        assert np.allclose([first[2],last[2]], [31,20] if kind=='pull' else [20,31],atol=1.5)
        assert abs(half[2]-(29 if kind=='snap' else 26))<=2
