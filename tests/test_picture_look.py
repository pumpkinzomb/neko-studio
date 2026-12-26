"""Crop and frame of overlay pictures: the graph, and where they land in a real render."""
import shutil
import subprocess as sp

import numpy as np
import pytest
from PIL import Image

from agent_runtime import cut_render as cut
from agent_runtime.edit_layers import video_stack

LOOK = dict(crop=dict(x=50, y=0, w=50, h=100), frame=dict(width=10, color='#00ff00'))
LAYER = dict(kind='picture', path='uploads/two.png', lane=2, z=0, shot=0, timeline=True, at=0, duration=900,
             sourceMs=0, x=50, y=50, size=50, opacity=100)


@pytest.fixture
def root(tmp_path):
    root = tmp_path.resolve()
    (root/'uploads').mkdir()
    (root/'exports').mkdir()
    # Left half red, right half blue, so a wrong crop shows its colour.
    two = Image.new('RGB', (320, 160), 'red')
    two.paste('blue', (160, 0, 320, 160))
    two.save(root/'uploads/two.png')
    Image.new('RGB', (640, 360), 'black').save(root/'bg.png')
    return root


def graph(root, **extra):
    plan = cut.plan_cut([dict(path='/a.mp4', durationMs=1000)], [], fps=30)
    return plan, video_stack(['-i', str(root/'base.mp4')], plan, [{**LAYER, **extra}], root, 30, None)[0]


def test_graph_has_crop_then_scale_then_frame(root):
    plan, text = graph(root, **LOOK)
    thick = max(1, round(plan.width*.01))
    assert 'iw*50/100' in text and f'color=0x00ff00@1:t={thick}:replace=1' in text
    assert text.index('crop=') < text.index('scale=') < text.index('drawbox=') < text.index('colorchannelmixer=')
    plain = graph(root)[1]
    assert 'crop=' not in plain and 'drawbox=' not in plain


def test_moving_and_masked_layers_keep_both(root):
    key = dict(x=0, y=50, size=50, opacity=100)
    moved = graph(root, **LOOK, keyframes=[dict(key, ms=0), dict(key, ms=800, x=100)])[1]
    masked = graph(root, **LOOK, mask=dict(shape='circle', size=100, feather=0))[1]
    for text in (moved, masked):
        assert text.index('crop=') < text.index('drawbox=')
    assert masked.index('drawbox=') < masked.index('alphaextract')
    grown = graph(root, **LOOK, keyframes=[dict(key, ms=0), dict(key, ms=800, size=100)])[1]
    assert 'crop=' in grown and 'geq=r=' in grown


@pytest.mark.parametrize('bad', [dict(crop=dict(x=60, y=0, w=50, h=50)), dict(crop=dict(x=0, y=0, w=4, h=50)), dict(crop=[]),
                                 dict(frame=dict(width=13, color='#ffffff')), dict(frame=dict(width=2, color='red;')),
                                 dict(kind='title', label='x', **LOOK)])
def test_bad_fields(root, bad):
    with pytest.raises(ValueError):
        graph(root, **bad)


@pytest.mark.skipif(not shutil.which('ffmpeg'), reason='needs ffmpeg')
@pytest.mark.parametrize('sizes', [(50, 50), (25, 100)])
def test_rendered_place(root, sizes):
    first, last = sizes
    # Held at both ends, so a sample never falls inside the growth.
    keys = {} if first == last else dict(keyframes=[dict(ms=ms, x=50, y=50, size=size, opacity=100)
                                                    for ms, size in [(0, first), (300, first), (500, last), (800, last)]])
    out = root/'exports/cut.mp4'
    cut.render_cut([dict(path=str(root/'bg.png'), durationMs=1000, cues=[], fit=True)], [], out, preview=True,
                   portrait=False, look=dict(layers=[{**LAYER, **LOOK, **keys}]))
    width, height = map(int, sp.check_output(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries',
                                              'stream=width,height', '-of', 'csv=p=0', str(out)]).decode().strip().split(','))
    def seen(t):
        raw = sp.check_output(['ffmpeg', '-v', 'error', '-ss', str(t), '-i', str(out), '-frames:v', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'])
        return np.frombuffer(raw, np.uint8).reshape(height, width, 3).astype(int)
    for t, size in [(.1, first), (.7, last)] if keys else [(.4, first)]:
        frame = seen(t)
        side = min(width, height)*size/100   # the crop is square
        assert (frame[:, :, 0] > 120).sum() == 0          # the red half is cropped away
        ys, xs = np.where(frame[:, :, 1] > 120)           # the green frame is the outer edge
        for got, want in [(np.ptp(xs)+1, side), (np.ptp(ys)+1, side), ((xs.min()+xs.max()+1)/2, width/2), ((ys.min()+ys.max()+1)/2, height/2)]:
            assert abs(got-want) <= 4, (t, got, want)
        row = frame[height//2, :width//2, 1] > 120
        assert abs(row.sum()-width*.01) <= 2, t           # as thick at every size
        assert frame[height//2, width//2, 2] > 180
