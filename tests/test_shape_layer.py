"""Arrow, ring and box layers: the figure, the rules, and where they land in a real render."""
import shutil
import subprocess as sp

import numpy as np
import pytest
from PIL import Image

from agent_runtime import cut_render as cut
from agent_runtime.edit_layers import _arrow, _draw_shape, video_stack

ARROW = dict(kind='arrow', color='#ffd448', angle=-45, weight=5)
LAYER = dict(kind='shape', path='', lane=2, z=0, shot=0, timeline=True, at=0, duration=900, sourceMs=0,
             x=70, y=30, size=40, opacity=100, shape=ARROW)


def plan():
    return cut.plan_cut([dict(path='/a.mp4', durationMs=1000)], [], fps=30)


def ink(picture, colour, slack=60):
    """x0, y0, x1, y1 of the pixels near a colour."""
    a = np.asarray(picture.convert('RGBA') if hasattr(picture, 'convert') else picture).astype(int)
    near = np.abs(a[:, :, :3]-np.array(colour)).max(axis=2) < slack
    if a.shape[2] == 4:
        near &= a[:, :, 3] > 200
    ys, xs = np.where(near)
    return xs.min(), ys.min(), xs.max()+1, ys.max()+1


def test_arrow_outline():
    # web/src/LayerShape.test.tsx has the same numbers for the editor.
    assert [(round(a, 2), round(b, 2)) for a, b in _arrow(5)] == [
        (0, 0), (-19, -10), (-19, -2.5), (-50, -2.5), (-50, 2.5), (-19, 2.5), (-19, 10)]


@pytest.mark.parametrize('angle,corner', [(-45, (2, 1)), (45, (2, 3)), (135, (0, 3)), (-135, (0, 1))])
def test_arrow_tip_is_at_the_point(angle, corner):
    p = plan()
    box = ink(_draw_shape(p, dict(LAYER, shape=dict(ARROW, angle=angle))), (255, 212, 72))
    tip = (p.width*.7, p.height*.3)
    for got, want in zip((box[corner[0]], box[corner[1]]), tip):
        assert abs(got-want) <= 4
    half = min(p.width, p.height)*.4/2
    assert abs((box[2]-box[0]) - half*(.5+.025)*2**.5) < half*.1


def test_ring_and_box():
    p = plan()
    side = min(p.width, p.height)*.4
    ring = _draw_shape(p, dict(LAYER, x=50, y=50, shape=dict(kind='ring', color='#ff0000', weight=5)))
    box = ink(ring, (255, 0, 0))
    assert abs((box[2]-box[0])-side*.97) <= 3 and abs((box[0]+box[2])/2-p.width/2) <= 1
    assert ring.getpixel((p.width//2, p.height//2))[3] == 0
    dim = _draw_shape(p, dict(LAYER, x=50, y=50, size=100, shape=dict(kind='box', color='#000000', weight=0, fill=55)))
    assert dim.getextrema() == ((0, 0), (0, 0), (0, 0), (140, 140))
    lined = _draw_shape(p, dict(LAYER, x=50, y=50, shape=dict(kind='box', color='#00ff00', weight=5)))
    box = ink(lined, (0, 255, 0))
    assert abs((box[2]-box[0])-(p.width*.4-side*.03)) <= 3 and abs((box[3]-box[1])-(p.height*.4-side*.03)) <= 3


def test_graph_uses_the_title_path(tmp_path):
    inputs = ['-i', str(tmp_path/'base.mp4')]
    keys = [dict(ms=0, x=10, y=10, size=40, opacity=100), dict(ms=800, x=80, y=60, size=40, opacity=100)]
    text, top, rest = video_stack(inputs, plan(), [LAYER, dict(LAYER, lane=3, z=1, keyframes=keys)], tmp_path, 30, None)
    assert text.count('overlay=') == 2 and top == '[stack1]' and rest == []
    assert len(list(tmp_path.glob('shape-layer-*.png'))) == 2


@pytest.mark.parametrize('bad', [dict(kind='star'), dict(color='red'), dict(angle=181), dict(weight=13), dict(weight=0),
                                 dict(fill=101), dict(kind=None)])
def test_bad_shapes(tmp_path, bad):
    with pytest.raises(ValueError):
        video_stack(['-i', str(tmp_path/'a.mp4')], plan(), [dict(LAYER, shape={**ARROW, **bad})], tmp_path, 30, None)


def test_shape_takes_no_picture_look(tmp_path):
    for more in (dict(crop=dict(x=0, y=0, w=50, h=50)), dict(mask=dict(shape='circle', size=90, feather=0))):
        with pytest.raises(ValueError):
            video_stack(['-i', str(tmp_path/'a.mp4')], plan(), [dict(LAYER, **more)], tmp_path, 30, None)


@pytest.mark.skipif(not shutil.which('ffmpeg'), reason='needs ffmpeg')
def test_rendered_place_and_motion(tmp_path):
    root = tmp_path.resolve()
    (root/'exports').mkdir()
    Image.new('RGB', (640, 360), 'black').save(root/'bg.png')
    out = root/'exports/cut.mp4'
    keys = [dict(ms=ms, x=x, y=y, size=size, opacity=100) for ms, x, y, size in
            [(0, 30, 70, 40), (300, 30, 70, 40), (500, 80, 25, 60), (800, 80, 25, 60)]]
    cut.render_cut([dict(path=str(root/'bg.png'), durationMs=1000, cues=[], fit=True)], [], out, preview=True,
                   portrait=False, look=dict(layers=[dict(LAYER, keyframes=keys)]))
    width, height = map(int, sp.check_output(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries',
                                              'stream=width,height', '-of', 'csv=p=0', str(out)]).decode().strip().split(','))
    for t, x, y, size in [(.1, 30, 70, 40), (.7, 80, 25, 60)]:
        raw = sp.check_output(['ffmpeg', '-v', 'error', '-ss', str(t), '-i', str(out), '-frames:v', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'])
        box = ink(np.frombuffer(raw, np.uint8).reshape(height, width, 3), (255, 212, 72), 90)
        # It points up and to the right, so the tip is its right upper corner.
        assert abs(box[2]-width*x/100) <= width*.01 and abs(box[1]-height*y/100) <= width*.01, (t, box)
        assert abs((box[2]-box[0])-height*size/200*.525*2**.5) <= height*.03


@pytest.mark.skipif(not shutil.which('ffmpeg'), reason='needs ffmpeg')
@pytest.mark.parametrize('fps,start', [(30, 0), (24, 5)])
def test_size_keys_are_on_the_preview_frame(tmp_path, monkeypatch, fps, start):
    # web/src/keyframes.ts poseAt: a frame shows the pose at its own time in the layer. FFmpeg's scale counts n from 1.
    from agent_runtime.edit_layers import _animated_layer
    monkeypatch.setenv('NEKO_FRAME_ENGINE', 'python')
    p = plan()
    keys = [dict(ms=0, x=50, y=50, size=20, opacity=100), dict(ms=200, x=50, y=50, size=100, opacity=100)]
    layer = dict(kind='picture', keyframes=keys, sourceMs=0, x=50, y=50, size=20, opacity=100)
    count = 10
    graph = f'[0:v]settb=1/{fps},format=yuva420p[base]' + _animated_layer(0, 1, layer, '[base]', p, start, start+count, fps)
    w, h = p.width, p.height
    Image.new('RGB', (w, h), 'white').save(tmp_path/'white.png')
    raw = sp.check_output(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', f'color=black:s={w}x{h}:r={fps}', '-i', str(tmp_path/'white.png'),
                           '-filter_complex', graph, '-map', '[stack0]', '-frames:v', str(start+count),
                           '-pix_fmt', 'gray', '-f', 'rawvideo', '-'])
    frames = np.frombuffer(raw, np.uint8).reshape(-1, h, w)
    wide = [int((f[h//2] > 128).sum()) for f in frames[start:]]
    want = [w*(20+80*min(1, n*1000/fps/200))/100 for n in range(count)]
    assert len(wide) == count and not (frames[:start] > 128).any()
    assert all(abs(a-b) <= 3 for a, b in zip(wide, want)), list(zip(wide, map(round, want)))
