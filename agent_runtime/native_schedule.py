"""Native scheduling with an explicit fallback for pre-scheduler libraries."""
import ctypes as ct
import os
from dataclasses import replace
from functools import lru_cache

from .frame_engine import _native, _library


@lru_cache(maxsize=1)
def _scheduler():
    engine = _native()
    fn = getattr(_library(), 'neko_schedule_v1', None) if engine else None
    if fn:
        u = ct.c_uint32
        fn.argtypes = [ct.POINTER(u), ct.c_size_t, u, u, u, u, ct.POINTER(u)]
        fn.restype = ct.c_bool
    return fn


def schedule(plan, sources, batch, bounds=(0, 0)):
    mode = os.environ.get('NEKO_FRAME_ENGINE', 'auto')
    fn = None if mode == 'python' else _scheduler()
    if fn is None:
        if mode == 'rust':
            raise RuntimeError('Rebuild render-core for native scheduling')
        return None
    n = len(plan.shots)
    rows = (ct.c_uint32 * (3*n))()
    out = (ct.c_uint32 * (n+2))()
    for i, shot in enumerate(plan.shots):
        rows[3*i:3*i+3] = shot.frames, bool(shot.head_frames or shot.tail_frames), sources[i]
    if not fn(rows, n, plan.fps, bool(batch), *bounds, out):
        raise ValueError('Invalid render schedule')
    return out


def encoder_groups(plan, sources, batch, fallback):
    out = schedule(plan, sources, batch)
    if out is None:
        yield from fallback(plan, sources, batch)
        return
    group = []
    last = 0
    for shot, number in zip(plan.shots, out[2:]):
        if not number:
            continue
        if number != last and group:
            yield group
            group = []
        group.append(shot)
        last = number
    if group:
        yield group


def window(plan, bounds):
    """Rebase complete input shots, never round a source seek to milliseconds."""
    n = len(plan.shots)
    out = schedule(plan, range(n), False, bounds)
    if out is None:
        return plan, bounds, 0
    begin, end = out[:2]
    delta = plan.shots[begin].start_frame
    shots = tuple(replace(s, index=i, start_frame=s.start_frame-delta)
                  for i, s in enumerate(plan.shots[begin:end]))
    # Keep complete shots so captions crossing the requested range retain
    # their animation phase. Shift on the frame grid, not rounded ms.
    from .cut_render import _ms_to_frames, _frames_to_ms
    def shift(ms):
        return _frames_to_ms(_ms_to_frames(ms, plan.fps) - delta, plan.fps)
    limit = shots[-1].start_frame + shots[-1].frames
    cues = tuple(replace(c, start_ms=shift(c.start_ms), end_ms=shift(c.end_ms))
                 for c in plan.cues if delta <= _ms_to_frames(c.start_ms, plan.fps) < delta + limit)
    sub = replace(plan, shots=shots, cues=cues, transitions=plan.transitions[begin:end-1],
                  total_frames=shots[-1].start_frame + shots[-1].frames)
    return sub, (bounds[0]-delta, bounds[1]-delta), begin


@lru_cache(maxsize=1)
def _piece_builder():
    fn = getattr(_library(), 'neko_pieces_v1', None) if _native() else None
    if fn:
        fn.argtypes = [ct.POINTER(ct.c_uint32), ct.c_double, ct.c_void_p, ct.c_size_t]
        fn.restype = ct.c_size_t
    return fn


def piece_filters(shot, fps, audible):
    mode = os.environ.get('NEKO_FRAME_ENGINE', 'auto')
    fn = None if mode == 'python' else _piece_builder()
    if fn is None:
        if mode == 'rust':
            raise RuntimeError('Rebuild render-core for native shot audio and splits')
        return None
    args = (ct.c_uint32 * 6)(shot.frames, shot.head_frames, shot.tail_frames,
                             fps, shot.gain, bool(audible))
    buf = ct.create_string_buffer(2048)
    size = fn(args, shot.rate, buf, len(buf))
    if not size:
        raise ValueError('Invalid native shot filters')
    return buf.raw[:size].decode('ascii')


def has_piece_builder():
    return os.environ.get('NEKO_FRAME_ENGINE') != 'python' and bool(_piece_builder())


def cache_victims(entries, limit):
    n = len(entries)
    if not 0 < n <= 65536 or not 0 <= limit < 2**64 or os.getenv('NEKO_FRAME_ENGINE') == 'python':
        return None
    fn = getattr(_library(), 'neko_cache_v1', None) if _native() else None
    if not fn:
        return None
    fn.argtypes = [ct.POINTER(ct.c_uint64), ct.c_size_t, ct.c_uint64, ct.POINTER(ct.c_uint8)]
    fn.restype = ct.c_bool
    ordered = sorted(entries, key=lambda entry: entry[2])
    rows = (ct.c_uint64 * (2*n))()
    keep = (ct.c_uint8 * n)()
    for i, (mtime, size, _) in enumerate(ordered):
        if not 0 <= mtime < 2**64:
            return None
        rows[2*i:2*i+2] = mtime, size
    if not fn(rows, n, limit, keep):
        return None
    return [entry[2] for i, entry in enumerate(ordered) if not keep[i]]
