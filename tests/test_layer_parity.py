"""Output parity for native and portable paths, using generated local fixtures."""
from dataclasses import replace
import shutil

import pytest
from PIL import Image

from agent_runtime import cut_render as cut, frame_engine as engine
from agent_runtime.edit_layers import video_stack, compose


def modes(monkeypatch, make):
    monkeypatch.setenv('NEKO_FRAME_ENGINE', 'python')
    reference = make()
    if not engine._native():
        pytest.skip('Build render-core for native comparison')
    monkeypatch.setenv('NEKO_FRAME_ENGINE', 'rust')
    assert make() == reference


@pytest.mark.parametrize('fps', [24, 25, 30, 50, 60])
def test_layer_graph_parity(monkeypatch, tmp_path, fps):
    media = tmp_path/'uploads'
    media.mkdir()
    Image.new('RGB', (11, 9), 'red').save(media/'image.png')
    (media/'sound.wav').touch()
    plan = cut.plan_cut([dict(path='/one.mp4', durationMs=4100)], [], fps=fps)
    base = dict(shot=0, at=151, duration=1234, sourceMs=0, size=47, x=13, y=87, opacity=78)
    layers = [
        dict(base, kind='title', lane=2, label='타이틀', typography={'face':'regular'}),
        dict(base, kind='picture', lane=3, path='uploads/image.png', z=3),
        dict(base, kind='picture', lane=4, path='uploads/image.png', opacity=100, rate=1.0),
        dict(base, kind='audio', path='uploads/sound.wav', gain=100, rate=.25),
        dict(base, kind='badge', label='Test', position='top'),
        dict(base, kind='bell'),
        dict(base, kind='pop'),
        dict(base, kind='audio', path='uploads/sound.wav', gain=7, rate=1.25),
        dict(base, kind='audio', path='uploads/sound.wav', gain=75, rate=1.0),
    ]
    def make():
        inputs = ['-i', str(tmp_path/'base.mp4')]
        graph, top, extras = video_stack(inputs, plan, layers, tmp_path, fps, None)
        mix = compose(graph, inputs, plan, extras, tmp_path, tmp_path, fps)
        return inputs, top, mix, [(f.name, f.read_bytes()) for f in sorted(tmp_path.glob('*.png'))]
    modes(monkeypatch, make)


@pytest.mark.skipif(not shutil.which('ffmpeg'), reason='needs ffmpeg')
def test_render_parity(monkeypatch, tmp_path):
    calls = []
    encode = cut._shot_pieces
    def capture(*args, **kwargs):
        calls.append(args[2].index)
        return encode(*args, **kwargs)
    monkeypatch.setattr(cut, '_shot_pieces', capture)
    img = tmp_path/'source.png'
    Image.new('RGB', (320,180), '#123456').save(img)
    shots = [dict(path=str(img), durationMs=500, cues=[dict(startMs=0,endMs=400,text='One')])] * 6
    layers = [dict(kind='title', lane=2, shot=0, sourceMs=0, timeline=True, at=0, duration=1900,
                   size=50, x=50, y=35, opacity=90, label='제목', typography={'shadow':True}),
              dict(kind='bell', shot=1, at=5, duration=210)]
    def make():
        import os
        output = tmp_path/(os.environ['NEKO_FRAME_ENGINE']+'.mp4')
        progress = []
        cut.render_cut(shots, [dict(type='cut')]*5, output, fps=24, preview=True,
                       local_media={}, look=dict(layers=layers), progress=progress.append)
        assert progress == list(range(1, 7)) + [0]
        return output.read_bytes()
    modes(monkeypatch, make)
    assert calls == [0, 1, 2, 3, 4, 5, 0]


def test_body_identity_and_transition_isolation():
    shot = cut.plan_cut([dict(path='/a.mp4', durationMs=500)], []).shots[0]
    variants = [{}, dict(start_ms=1), dict(frames=shot.frames+1), dict(zoom=1.5),
                dict(focus_x=.19), dict(fit=not shot.fit), dict(gain=0), dict(rate=.5),
                dict(path='/b.mp4'), dict(grade='warm'), dict(head_frames=1),
                dict(tail_frames=1), dict(head_frames=1), dict(start_frame=250, cues=({},))]
    shots = [replace(shot, index=i, **v) for i, v in enumerate(variants)]
    assert list(cut._piece_sources(shots, None)) == list(range(13)) + [0]
    pans = [dict(x=0, y=1), dict(x=1, y=1), dict(x=False, y=1), dict(y=1, x=0)]
    assert list(cut._piece_sources([replace(shot,index=i) for i in range(4)], pans)) == [0,1,2,0]


def test_font_cache_preserves_fallback(monkeypatch):
    from agent_runtime import social_frame as social
    from PIL import ImageFont
    monkeypatch.setattr(cut, 'FONT_PATH', '/missing-test-font')
    def missing(*args, **kwargs):
        raise OSError()
    monkeypatch.setattr(ImageFont, 'truetype', missing)
    hits = social._style_face.cache_info().hits
    for name in ('first', 'second'):
        assert social.styled_font(lambda size: (name, size), 44, {'face':'regular'}) == (name, 44)
    assert social._style_face.cache_info().hits > hits
