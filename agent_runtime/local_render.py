"""Offline recipe renderer. Never resolves a path supplied by the recipe itself."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
import sys
from pathlib import Path

from .cut_render import MAX_SHOTS, render_cut

MUSIC_SUFFIXES = {'.mp4', '.mov', '.m4v', '.m4a'}


BLOCK = 4 * 1024 * 1024
HASH_WORKERS = 3  # at most this many blocks in memory; hashing releases the GIL


def media_id(file: Path) -> str:
    digest = hashlib.sha256()
    with file.open('rb') as stream:
        before = os.fstat(stream.fileno())
        if before.st_size > 16 * BLOCK and hasattr(os, 'pread'):
            # The outer hash is over block hashes in order, so the blocks themselves can be hashed side by side.
            def leaf(at):
                block = os.pread(stream.fileno(), BLOCK, at)
                if len(block) != min(BLOCK, before.st_size - at):
                    raise OSError('Incomplete read')
                return hashlib.sha256(block).digest()
            with ThreadPoolExecutor(HASH_WORKERS) as pool:
                for each in pool.map(leaf, range(0, before.st_size, BLOCK)):
                    digest.update(each)
            if file_stamp(os.fstat(stream.fileno())) != file_stamp(before):
                raise OSError('File changed while it was read')
        else:
            for block in iter(lambda: stream.read(BLOCK), b''):
                digest.update(hashlib.sha256(block).digest())
    return 'local/' + digest.hexdigest() + file.suffix.lower()


def file_stamp(info) -> str:
    """Changes whenever the bytes can have changed. Same text as stamp() in neko-studio-renderer/media.mjs."""
    return ':'.join(map(str, (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns)))


def is_original(file: Path, content: str, verified: str | None = None) -> bool:
    """Are these the bytes of `content`? `verified` is the stamp of the file when the calling process hashed it to
    that id. Only while the stamp still matches exactly is the file not read again."""
    if file.is_symlink() or not file.is_file():
        return False
    if verified and file.suffix.lower() == Path(content).suffix and file_stamp(file.stat()) == verified:
        return True
    return media_id(file) == content


def run(recipe: Path, files: list[Path], output: Path, preview=False):
    if recipe.stat().st_size > 16_777_216:
        raise ValueError('Oversized recipe')
    payload = json.loads(recipe.read_text(encoding='utf8'))
    return run_payload(payload, files, output, preview)


def run_payload(payload, files, output, preview=False, progress=None):
    spec = payload.get('job')
    style = spec.get('look') if isinstance(spec, dict) else None
    # A running local Studio can still wrap an in-process request as v1. New
    # portable range recipes use v2 so older renderers cannot export the whole cut.
    peak = isinstance(style, dict) and style.get('peakNormalize') is True
    versions = (3,) if peak else (1, 2) if isinstance(style, dict) and 'renderRange' in style else (1,)
    if payload.get('version') not in versions:
        raise ValueError('Unknown recipe version')
    job = payload.get('job')
    if not isinstance(job, dict) or not isinstance(job.get('shots'), list) or not 1 <= len(job['shots']) <= MAX_SHOTS:
        raise ValueError('Unsupported recipe')
    if output.exists():
        raise FileExistsError(output)
    media = {}
    for file in files:
        if file.is_symlink() or not file.is_file() or not file.stat().st_size:
            raise ValueError('Select regular nonempty files')
        file = file.resolve()
        media[media_id(file)] = file
    shots = []
    for shot in job['shots']:
        key = shot.get('path')
        if key not in media or media[key].suffix.lower() not in {
                '.mp4', '.mov', '.m4v', '.webm', '.png', '.jpg', '.jpeg', '.gif', '.webp'}:
            raise ValueError('Select all matching local originals')
        shots.append({**shot, 'path': str(media[key])})
    look = job.get('look')
    if not isinstance(look, dict):
        raise ValueError('Invalid look')
    layers = look.get('layers', [])
    if not isinstance(layers, list) or not all(isinstance(layer, dict) for layer in layers):
        raise ValueError('Invalid layers')
    for layer in layers:
        if layer.get('path') and layer['path'] not in media:
            raise ValueError('Select all matching layer files')
    settings = look.get('output', {})
    if not isinstance(settings, dict):
        raise ValueError('Invalid output settings')
    music = job.get('music')
    if music is not None:
        # The replacement soundtrack, by content id like every other file (cut_render._final_pass).
        start = music.get('startMs') if isinstance(music, dict) else None
        key = music.get('path') if isinstance(music, dict) else None
        if (not isinstance(key, str) or key not in media or media[key].suffix.lower() not in MUSIC_SUFFIXES
                or type(start) is not int or not 0 <= start <= 86_400_000):
            raise ValueError('Select the matching music file')
        music = {'path': str(media[key]), 'startMs': start}
    return render_cut(shots, job.get('transitions'), output.resolve(), portrait=job.get('portrait') is True,
                      look=look, local_media=media, preview=preview, normalize=False, progress=progress, music=music,
                      resolution=settings.get('resolution', 1080), fps=settings.get('fps', 30), quality=settings.get('quality', 'standard'))


if __name__ == '__main__':
    if sys.argv[1:] == ['--stdio']:
        # stdout: one JSON object per line, {"progress": shot} (0 = final encode) then {"result": {...}}.
        request = json.load(sys.stdin)
        result = run_payload(request['recipe'], [Path(f) for f in request['files']],
                             Path(request['output']), request['preview'],
                             progress=lambda index: print(json.dumps({'progress': index}), flush=True))
        print(json.dumps({'result': {k: result[k] for k in ('width', 'height', 'fps', 'durationMs')}}), flush=True)
        sys.exit(0)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('recipe', type=Path)
    parser.add_argument('--media', type=Path, nargs='+', required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--preview', action='store_true')
    args = parser.parse_args()
    result = run(args.recipe, args.media, args.output, args.preview)
    print(json.dumps({k: result[k] for k in ('width', 'height', 'fps', 'durationMs')}))
