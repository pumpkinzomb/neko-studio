"""Native cut timing with a portable reference path for Python-only installs."""
import ctypes as ct
from functools import lru_cache
import os
from pathlib import Path
import sys


@lru_cache(maxsize=1)
def _library():
    name = {'darwin': 'libneko_render_core.dylib', 'win32': 'neko_render_core.dll',
            'linux': 'libneko_render_core.so'}.get(sys.platform)
    if not name:
        return None
    library = Path(__file__).resolve().parents[1] / 'render-core' / 'target' / 'release' / name
    if not library.is_file():
        return None
    try:
        return ct.CDLL(str(library))
    except OSError:
        return None


@lru_cache(maxsize=1)
def _native():
    lib = _library()
    if lib is None:
        return None
    try:
        functions = (lib.neko_plan_v1, lib.neko_cues_v1)
    except (OSError, AttributeError):
        return None
    ptr = ct.POINTER(ct.c_uint64)
    for fn in functions:
        fn.argtypes = (ptr, ct.c_size_t, ct.c_uint32, ptr)
        fn.restype = ct.c_bool
    runner = getattr(lib, 'neko_exec_v1', None) if os.name == 'posix' else None
    if runner is not None:
        runner.argtypes = (ct.c_char_p, ct.c_size_t, ct.c_int, ct.c_int, ct.c_uint64)
        runner.restype = ct.c_int
    graph = getattr(lib, 'neko_graph_v1', None)
    if graph is not None:
        graph.argtypes = (ct.c_uint32, ct.c_uint32, ct.c_uint32, ct.c_double,
                          ct.c_double, ct.c_double, ct.c_uint32, ct.c_void_p, ct.c_size_t)
        graph.restype = ct.c_size_t
    paint = getattr(lib, 'neko_paint_v1', None)
    if paint is not None:
        paint.argtypes = (ct.c_void_p, ct.c_size_t, ct.c_char_p, ct.c_size_t, ct.c_uint32)
        paint.restype = ct.c_bool
    layer = getattr(lib, 'neko_layer_v2', None)
    if layer is not None:
        layer.argtypes = (ct.POINTER(ct.c_uint32), ct.c_double, ct.c_double, ct.c_void_p, ct.c_size_t)
        layer.restype = ct.c_size_t
    return (*functions, runner, graph, paint, layer)


def layer_filter(kind, index, source, previous, start, fps, *, stop=0, width=0,
                 height=0, x=0, y=0, level=100, duration=0., rate=1):
    mode = os.environ.get('NEKO_FRAME_ENGINE', 'auto')
    engine = None if mode == 'python' else _native()
    if not engine or not engine[5]:
        if mode == 'rust':
            raise RuntimeError('Rebuild render-core for native layer support')
        return None
    # previous is one plus the index of the last emitted layer, or zero for the base.
    fields = (kind, index, source, previous, start, stop, fps, width, height, x, y, level, int(type(rate) is float))
    if any(type(v) is not int or not 0 <= v < 2**32 for v in fields):
        raise ValueError('Invalid layer parameters')
    buf = ct.create_string_buffer(1024)
    size = engine[5]((ct.c_uint32 * len(fields))(*fields), duration, rate, buf, len(buf))
    if not size or size > len(buf):
        raise ValueError('Invalid native layer filter')
    return buf.raw[:size].decode('ascii')


def filter_graph(op, a, b, style, x=0., y=0., zoom=1.):
    mode = os.environ.get('NEKO_FRAME_ENGINE', 'auto')
    engine = None if mode == 'python' else _native()
    if not engine or not engine[3]:
        if mode == 'rust':
            raise RuntimeError('Rebuild render-core for native filter support')
        return None
    buf = ct.create_string_buffer(512)
    size = engine[3](op, a, b, x, y, zoom, style, buf, len(buf))
    if not size or size > len(buf):
        raise ValueError('Invalid filter parameters')
    return buf.raw[:size].decode('ascii')


def native_enabled():
    return os.environ.get('NEKO_FRAME_ENGINE') != 'python' and _native() is not None


@lru_cache(maxsize=1)
def _review_fn():
    fn = getattr(_library(), 'neko_review_v1', None)
    if fn:
        fn.argtypes = [ct.c_void_p] + [ct.c_size_t] * 5
        fn.restype = ct.c_int32
    return fn


def review_frame(frame):
    mode = os.environ.get('NEKO_FRAME_ENGINE', 'auto')
    fn = None if mode == 'python' else _review_fn()
    if not fn:
        if mode == 'rust':
            raise RuntimeError('Rebuild render-core for native frame checks')
        return None
    if frame.dtype.name != 'uint8' or not frame.flags.c_contiguous or frame.shape[2:] != (3,):
        return None
    h, w = frame.shape[:2]
    result = fn(frame.ctypes.data, frame.nbytes, w, h, int(.67*h), max(2, round(.007*h)))
    if result < 0:
        return None
    row = result >> 1
    return bool(result & 1), row/h if row else None


def available_memory():
    """Best-effort snapshot, once per job. Unknown hosts keep CPU policy."""
    try:
        if sys.platform == 'darwin':
            import subprocess
            import re
            try:
                report = subprocess.check_output(['/usr/bin/vm_stat'], text=True, timeout=1, stderr=subprocess.DEVNULL)
            except subprocess.SubprocessError:
                return None
            page = int(re.search(r'page size of (\d+)', report)[1])
            counts = re.findall(r'Pages (?:free|inactive|speculative):\s+(\d+)', report)
            return sum(map(int, counts)) * page if counts else None
        if sys.platform.startswith('linux'):
            for line in Path('/proc/meminfo').read_text().splitlines():
                if line.startswith('MemAvailable:'):
                    return int(line.split()[1]) * 1024
    except (OSError, ValueError, TypeError, TimeoutError):
        return None
    return None


def parallel_enabled():
    """Use parallel FFmpeg only with a loaded native runner on a capable host."""
    if (os.environ.get('NEKO_FRAME_ENGINE') == 'python'
            or os.environ.get('NEKO_RENDER_WORKERS', '2') != '2'
            or (os.cpu_count() or 1) < 4):
        return False
    engine = _native()
    if not engine or not engine[2]:
        return False
    available = available_memory()
    return available is None or available >= 3 * 1024**3


def run_encoder(args, stdout, stderr, timeout):
    """Return None only before launch: never run an encoder twice on error."""
    mode = os.environ.get('NEKO_FRAME_ENGINE', 'auto')
    engine = None if mode == 'python' else _native()
    if not engine or engine[2] is None:
        if mode == 'rust' and os.name == 'posix':
            raise RuntimeError('Rust process runner unavailable. Rebuild render-core.')
        return None
    encoded = [os.fsencode(arg) for arg in args]
    if not encoded or not encoded[0] or any(b'\0' in arg for arg in encoded):
        raise ValueError('Invalid encoder arguments')
    data = b'\0'.join(encoded)
    code = engine[2](data, len(data), stdout.fileno(), stderr.fileno(), max(0, int(timeout * 1000)))
    if code == -1000:
        raise RuntimeError(f"{Path(args[0]).name} timed out after {int(timeout)} s")
    if code == -1001:
        raise RuntimeError(f"Could not run {Path(args[0]).name}")
    return code


def frame_rows(durations, overlaps, fps):
    """One (start frame, frame count, tail frames) per validated shot."""
    n = len(durations)
    if not 1 <= n <= 5000 or len(overlaps) != n - 1 or fps not in (24, 25, 30, 50, 60):
        raise ValueError('Invalid frame plan')
    pairs = list(zip(durations, [*overlaps, 0]))
    if any(not 0 < d <= 3_601_000 or not 0 <= o <= d // 2 for d, o in pairs):
        raise ValueError('Invalid duration or overlap')
    mode = os.environ.get('NEKO_FRAME_ENGINE', 'auto')
    if mode not in ('python', 'rust', 'auto'):
        raise ValueError('Unknown frame engine')
    fn = None if mode == 'python' else _native()
    if fn is not None:
        data = (ct.c_uint64 * (2*n))(*(v for pair in pairs for v in pair))
        result = (ct.c_uint64 * (3*n))()
        if not fn[0](data, n, fps, result):
            raise ValueError('Native frame planning failed')
        return [tuple(result[i:i+3]) for i in range(0, 3*n, 3)]
    if mode == 'rust':
        raise RuntimeError('Rust frame engine unavailable. Build render-core in release mode.')
    def frame(ms):
        return (ms * fps + 500) // 1000
    cursor = 0
    rows = []
    for duration, overlap in pairs:
        start, end = frame(cursor), frame(cursor + duration)
        cursor += duration - overlap
        rows.append((start, end - start, end - frame(cursor)))
    return rows


def native_cues(shots, fps):
    """Return None for Python mode. Keep text, styles and other objects in Python."""
    if os.environ.get('NEKO_FRAME_ENGINE') == 'python' or not _native():
        return None
    items = [(shot, cue) for shot in shots for cue in shot.cues]
    n = len(items)
    if not n:
        return []
    if n > 1_000_000:
        return None
    data = (ct.c_uint64 * (4*n))(*(v for s, c in items for v in (
        s.start_frame, s.frames, c.start_ms, c.end_ms)))
    result = (ct.c_uint64 * (3*n))()
    if not _native()[1](data, n, fps, result):
        raise ValueError('Native caption planning failed')
    return [(start, end, items[index][1])
            for start, end, index in zip(*[iter(result)] * 3) if end > start]


def caption_pen(image):
    """FreeType provides coverage masks, Rust paints strokes and fills on the tile."""
    from PIL import ImageDraw
    pen = ImageDraw.Draw(image)
    mode = os.environ.get('NEKO_FRAME_ENGINE', 'auto')
    engine = None if mode == 'python' else _native()
    if engine and engine[4]:
        return _CaptionPen(image, pen, engine[4])
    if mode == 'rust':
        raise RuntimeError('Rebuild render-core for native caption support')
    return pen


class _CaptionPen:
    def __init__(self, image, pen, paint):
        self.image, self.pen, self.paint = image, pen, paint
        # Match ImageDraw's canvas interface for translucent/blurred shadows.
        self._image = image
        self.textbbox = pen.textbbox
        self.rounded_rectangle = pen.rounded_rectangle

    def text(self, xy, text, *, font, fill, anchor=None, stroke_width=0, stroke_fill=None):
        from PIL import Image, ImageColor, ImageDraw
        import math
        if not text:
            return
        ink = lambda color: ImageColor.getcolor(color, 'RGBA') if isinstance(color, str) else color
        fill = ink(fill)
        outline = ink(stroke_fill) if stroke_width and stroke_fill else fill
        left, top, right, bottom = self.textbbox(xy, text, font=font, anchor=anchor, stroke_width=stroke_width)
        # Preserve subpixel placement, and leave room for hinted edges.
        left, top = max(0, math.floor(left)-2), max(0, math.floor(top)-2)
        right = min(self.image.width, math.ceil(right)+2)
        bottom = min(self.image.height, math.ceil(bottom)+2)
        if left >= right or top >= bottom:
            return
        box = left, top, right, bottom
        size = right-left, bottom-top
        tile = bytearray(self.image.crop(box).tobytes())
        buffer = (ct.c_ubyte * len(tile)).from_buffer(tile)
        passes = [(stroke_width, outline)]
        if stroke_width and fill != outline:
            passes.append((0, fill))
        for stroke, color in passes:
            mask = Image.new('L', size)
            ImageDraw.Draw(mask).text((xy[0]-left, xy[1]-top), text, font=font, anchor=anchor,
                                      fill=255, stroke_width=stroke, stroke_fill=255)
            coverage = mask.tobytes()
            if not self.paint(buffer, len(tile), coverage, len(coverage), int.from_bytes(bytes(color),'big')):
                raise ValueError('Invalid caption tile')
        self.image.paste(Image.frombytes('RGBA', size, bytes(tile)), box)


@lru_cache(maxsize=1)
def _motion_builder():
    fn = getattr(_library(), 'neko_motion_v1', None)
    if fn:
        fn.argtypes = [ct.POINTER(ct.c_int32), ct.c_size_t, ct.c_uint32, ct.c_uint32,
                       ct.c_void_p, ct.c_size_t]
        fn.restype = ct.c_size_t
    return fn


def motion_curves(keys, start, fps):
    mode = os.environ.get('NEKO_FRAME_ENGINE', 'auto')
    fn = None if mode == 'python' else _motion_builder()
    if not fn:
        if mode == 'rust':
            raise RuntimeError('Rebuild render-core for native motion')
        return None
    if not 1 <= len(keys) <= 32 or not 0 <= start < 2**32:
        raise ValueError('Invalid motion parameters')
    rows = (ct.c_int32 * (8*len(keys)))()
    for i, k in enumerate(keys):
        ease = 4 if 'curve' in k else ('linear','in','out','smooth').index(k.get('ease','linear'))
        rows[8*i:8*i+8] = (k['ms'], k['x'], k['y'], k['size'], k['opacity'], ease,
                            *k.get('curve', (0,0)))
    buf = ct.create_string_buffer(2048 + 1600*len(keys))
    size = fn(rows,len(keys),start,fps,buf,len(buf))
    if not size or size > len(buf):
        raise ValueError('Invalid native motion curves')
    return buf.value.decode('ascii').splitlines()
