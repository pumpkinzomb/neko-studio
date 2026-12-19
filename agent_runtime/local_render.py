"""Offline recipe renderer. Never resolves a path supplied by the recipe itself."""
import argparse
import hashlib
import json
import sys
from pathlib import Path

from .cut_render import render_cut


def media_id(file: Path) -> str:
    digest = hashlib.sha256()
    with file.open('rb') as stream:
        for block in iter(lambda: stream.read(4 * 1024 * 1024), b''):
            digest.update(hashlib.sha256(block).digest())
    return 'local/' + digest.hexdigest() + file.suffix.lower()


def run(recipe: Path, files: list[Path], output: Path, preview=False):
    if recipe.stat().st_size > 2_097_152:
        raise ValueError('Oversized recipe')
    payload = json.loads(recipe.read_text(encoding='utf8'))
    return run_payload(payload, files, output, preview)


def run_payload(payload, files, output, preview=False, progress=None):
    if payload.get('version') != 1:
        raise ValueError('Unknown recipe version')
    job = payload['job']
    if job.get('music') or not 1 <= len(job['shots']) <= 500:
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
    look = job['look']
    for layer in look.get('layers', []):
        if layer.get('path') and layer['path'] not in media:
            raise ValueError('Select all matching layer files')
    settings = look['output']
    return render_cut(shots, job['transitions'], output.resolve(), portrait=job['portrait'],
                      look=look, local_media=media, preview=preview, normalize=False, progress=progress,
                      resolution=settings['resolution'], fps=settings['fps'], quality=settings['quality'])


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
