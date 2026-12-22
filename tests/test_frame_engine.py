import pytest
from agent_runtime import frame_engine as engine


@pytest.mark.parametrize('fps', [24, 25, 30, 50, 60])
def test_quantized_boundaries(monkeypatch, fps):
    durations = [501, 1001, 333, 625, 709] * 1000
    overlaps = [0, 100, 120, 0, 150] * 1000
    cursor = 0
    expected = []
    for duration, overlap in zip(durations, overlaps[:-1] + [0]):
        first = int(cursor * fps / 1000 + .5)
        end = int((cursor + duration) * fps / 1000 + .5)
        cursor += duration - overlap
        expected.append((first, end - first, end - int(cursor * fps / 1000 + .5)))
    for mode in ['python', 'rust' if engine._native() else 'auto']:
        monkeypatch.setenv('NEKO_FRAME_ENGINE', mode)
        assert engine.frame_rows(durations, overlaps[:-1], fps) == expected


def test_missing_library(monkeypatch):
    monkeypatch.setattr(engine, '_native', lambda: None)
    monkeypatch.setenv('NEKO_FRAME_ENGINE', 'auto')
    assert engine.frame_rows([1000], [], 24) == [(0, 24, 0)]
    monkeypatch.setenv('NEKO_FRAME_ENGINE', 'rust')
    with pytest.raises(RuntimeError):
        engine.frame_rows([1000], [], 24)


@pytest.mark.parametrize('fps', [24, 25, 30, 50, 60])
def test_caption_overlap_and_metadata(monkeypatch, fps):
    from agent_runtime.cut_render import plan_cut
    if not engine._native():
        pytest.skip('Build render-core to compare native captions')
    shots = [dict(path='/clip.mp4', durationMs=1001, cues=[
        dict(startMs=0, endMs=125, text='first'),
        dict(startMs=0, endMs=125, text='second', typography={'style': 'bold'}),
        dict(startMs=125, endMs=126, text='tiny'),
        dict(startMs=625, endMs=1001, text='끝', point={'x': 0.2})]) for _ in range(30)]
    transitions = [dict(type='dissolve', durationMs=150)] * 29
    monkeypatch.setenv('NEKO_FRAME_ENGINE', 'python')
    reference = plan_cut(shots, transitions, fps=fps)
    monkeypatch.setenv('NEKO_FRAME_ENGINE', 'rust')
    assert plan_cut(shots, transitions, fps=fps) == reference


@pytest.mark.parametrize('mode', ['python', 'rust'])
def test_encoder_control(monkeypatch, mode):
    import os
    import sys
    from agent_runtime.cut_render import _run
    if mode == 'rust' and (os.name != 'posix' or not engine._native() or not engine._native()[2]):
        pytest.skip('Build the POSIX renderer to test native process control')
    monkeypatch.setenv('NEKO_FRAME_ENGINE', mode)
    args = ['두 단어', '', 'a;b', '$HOME']
    assert _run([sys.executable, '-c', 'import sys; print("|".join(sys.argv[1:]))', *args],
                timeout=5).decode().strip() == '|'.join(args)
    with pytest.raises(ValueError):
        _run([sys.executable, '-c', 'bad\0arg'], timeout=2)
    with pytest.raises(RuntimeError, match=r'failed \(7\): failed test'):
        _run([sys.executable, '-c', 'import sys; print("failed test",file=sys.stderr);sys.exit(7)'], timeout=5)
    with pytest.raises(RuntimeError, match='timed out'):
        _run([sys.executable, '-c', 'import time;time.sleep(10)'], timeout=0.1)


def test_gain_scan_uses_same_meter_in_both_engines(monkeypatch):
    import os
    from agent_runtime import cut_render as cut
    if not os.access(cut.FFMPEG, os.X_OK) or not engine._native() or not engine._native()[2]:
        pytest.skip('Needs local FFmpeg and native runner')
    gains = []
    for mode in ['python', 'rust']:
        monkeypatch.setenv('NEKO_FRAME_ENGINE', mode)
        gains.append(cut._gain_for_mix(cut.FFMPEG, ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2'],
                                      '[0:a:0]anull', 10))
    assert gains[0] == gains[1] and 0 < gains[0] <= 12


@pytest.mark.parametrize('style', ['classic', 'focus', 'lyric', 'plain'])
def test_rgba_captions_match_reference(monkeypatch, style):
    from agent_runtime import cut_render as cut
    from agent_runtime.social_frame import social_layer
    if not engine._native() or not engine._native()[4]:
        pytest.skip('Build render-core for caption comparison')
    def render(mode):
        monkeypatch.setenv('NEKO_FRAME_ENGINE', mode)
        text = '눈부신 오후 · Day 1'
        if style == 'plain':
            look = {'safe': dict.fromkeys(('top', 'bottom', 'left', 'right'), .08)}
            return social_layer((1280, 720), look, text, cut._font, point={'x': .49, 'y': .61},
                                typography={'shadow': True, 'shadowBlur': 8, 'shadowOpacity': 78, 'plate': True, 'keyword': 'Day'})
        return cut.render_caption_image(text, 1280, 720, portrait=False, style=style)
    assert render('rust').tobytes() == render('python').tobytes()


def test_native_filters_match_ffmpeg_arguments(monkeypatch, tmp_path):
    from agent_runtime import cut_render as cut
    if not engine._native() or not engine._native()[3]:
        pytest.skip('Build render-core for native filters')
    commands = []
    monkeypatch.setattr(cut, '_run', lambda args, **kw: commands.append(args))
    for mode in ['python', 'rust']:
        monkeypatch.setenv('NEKO_FRAME_ENGINE', mode)
        shots = [dict(path='/a.mp4', durationMs=1000, zoom=1.385, grade='warm'),
                 dict(path='/b.mp4', durationMs=1000, fit=True, grade='lift')]
        for kind in ['dissolve', 'black', 'wipeleft', 'slideright']:
            plan = cut.plan_cut(shots, [dict(type=kind, durationMs=350)], fps=30)
            for shot in plan.shots:
                cut._shot_pieces('ffmpeg', plan, shot, dict(still=False, duration=2, audio=True),
                                 tmp_path, 30, pan={'x': .25, 'y': .675})
            cut._transition_piece('ffmpeg', plan, 0, tmp_path/'t', tmp_path/'h', tmp_path, 30)
    assert len(commands) == 24
    assert commands[:12] == commands[12:]


def test_parallel_render_limits(monkeypatch):
    monkeypatch.setattr(engine, 'available_memory', lambda: 5 * 1024**3)
    monkeypatch.setattr(engine, '_native', lambda: (None, None, object()))
    monkeypatch.setattr(engine.os, 'cpu_count', lambda: 8)
    monkeypatch.setenv('NEKO_FRAME_ENGINE', 'auto')
    monkeypatch.delenv('NEKO_RENDER_WORKERS', raising=False)
    assert engine.parallel_enabled()
    monkeypatch.setattr(engine, 'available_memory', lambda: 512 * 1024**2)
    assert not engine.parallel_enabled()
    monkeypatch.setattr(engine, 'available_memory', lambda: None)
    monkeypatch.setenv('NEKO_RENDER_WORKERS', '1')
    assert not engine.parallel_enabled()
    monkeypatch.delenv('NEKO_RENDER_WORKERS')
    monkeypatch.setenv('NEKO_FRAME_ENGINE', 'python')
    assert not engine.parallel_enabled()
    monkeypatch.setenv('NEKO_FRAME_ENGINE', 'auto')
    monkeypatch.setattr(engine.os, 'cpu_count', lambda: 2)
    assert not engine.parallel_enabled()
    monkeypatch.setattr(engine.os, 'cpu_count', lambda: 8)
    monkeypatch.setattr(engine, '_native', lambda: None)
    assert not engine.parallel_enabled()


def test_parallel_pieces_publish_in_order(monkeypatch, tmp_path):
    from threading import Event
    from agent_runtime import cut_render as cut
    second = Event()
    seen, updates = [], []
    def encode(ffmpeg, plan, shot, media, work, timeout, **kwargs):
        if shot.index == 0:
            assert second.wait(5)
        if shot.index == 1:
            second.set()
        return {'body': work / str(shot.index)}
    def finish(ffmpeg, plan, pieces, captions, result, *args):
        seen.extend(int(p.name) for p in pieces)
        result.write_bytes(b'test')
    monkeypatch.setattr(cut, '_binary', lambda *args: 'fake')
    monkeypatch.setattr(cut, '_probe', lambda *args: {'audio': False})
    monkeypatch.setattr(cut, 'parallel_enabled', lambda: True)
    monkeypatch.setattr(cut, '_shot_pieces', encode)
    monkeypatch.setattr(cut, '_final_pass', finish)
    cut.render_cut([{'path': '/local.mp4', 'startMs': i*500, 'durationMs': 500} for i in range(4)],
                   [{'type': 'cut'}] * 3, tmp_path/'test.mp4',
                   preview=True, local_media={}, progress=updates.append)
    assert seen == [0, 1, 2, 3]
    assert updates == [1, 2, 3, 4, 0]


def test_caption_cache_keeps_separate_timings_and_styles(tmp_path):
    from agent_runtime import cut_render as cut
    shots = [dict(path='/clip.mp4', durationMs=500, cues=[
        dict(startMs=0, endMs=500, text='Caption', typography={'ink': ink})])
        for ink in ('#ff0000', '#ff0000', '#00ff00')]
    plan = cut.plan_cut(shots, [dict(type='cut')]*2, portrait=False, preview=True)
    listing = cut._write_caption_track(plan, tmp_path,
        {'style': 'plain', 'safe': dict.fromkeys(('top', 'bottom', 'left', 'right'), .05)})
    names = [line for line in listing.read_text().splitlines() if line.startswith("file 'cap_")]
    assert names == ["file 'cap_0000.png'", "file 'cap_0000.png'", "file 'cap_0002.png'", "file 'cap_blank.png'"]
    assert (tmp_path/'cap_0000.png').read_bytes() != (tmp_path/'cap_0002.png').read_bytes()
