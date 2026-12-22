"""Bounded, device-only cache of completed, transition-free intermediates."""
from dataclasses import replace
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import tempfile


_GIB = 1024**3


def cache_budget(root):
    # Leave headroom for the active render and OS. A full disk must not
    # trigger a fallback copy of a multi-GB intermediate.
    try:
        usage = shutil.disk_usage(root)
    except OSError:
        return 0
    reserve = min(8 * _GIB, usage.total // 10)
    return min(8 * _GIB, max(0, usage.free - reserve) // 10)

_ENTRY = re.compile(r'[0-9a-f]{64}-[0-9a-f]{64}\.mov')


def _digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


class PieceCache:
    def __init__(self, directory, media, plan, binary, social, story):
        self.root = Path(directory) / 'pieces-v1'
        self.root.mkdir(mode=0o700, parents=True, exist_ok=True)
        if self.root.is_symlink():
            raise OSError('Unsafe cache')
        self.limit = cache_budget(self.root)
        self.media = {str(path): key for key, path in media.items()}
        info = Path(binary).stat()
        self.profile = (binary, info.st_size, info.st_mtime_ns, plan.width, plan.height,
                        plan.preview, plan.fps, plan.quality, social, bool(story),
                        bool(story and story.get('comic') is True))
        self.entries = {p.name[:64]: p for p in self.root.iterdir()
                        if _ENTRY.fullmatch(p.name) and not p.is_symlink() and p.is_file()}

    def key(self, shot, pan):
        source = self.media.get(shot.path)
        if not source or shot.head_frames or shot.tail_frames:
            return None
        body = replace(shot, path=source, index=0, start_frame=0, cues=())
        data = json.dumps([self.profile, vars(body), pan], sort_keys=True)
        return hashlib.sha256(data.encode()).hexdigest()

    def restore(self, key, dest):
        entry = self.entries.get(key)
        if not entry:
            return False
        try:
            if entry.is_symlink():
                return False
            try:
                os.link(entry, dest)
            except OSError:
                shutil.copyfile(entry, dest)
            if _digest(dest) == entry.name[65:-4]:
                entry.touch(exist_ok=True)
                return True
        except OSError:
            pass
        dest.unlink(missing_ok=True)
        return False

    def save(self, key, src):
        if not key:
            return
        try:
            if src.stat().st_size > min(self.limit, cache_budget(self.root)):
                return
            dest = self.root / (key + '-' + _digest(src) + '.mov')
            with tempfile.TemporaryDirectory(dir=self.root) as tmp:
                stage = Path(tmp) / 'part'
                try:
                    os.link(src, stage)
                except OSError:
                    shutil.copyfile(src, stage)
                os.replace(stage, dest)
        except OSError:
            pass  # A full or unavailable cache must not break a render.

    def prune(self):
        try:
            entries = []
            for path in self.root.iterdir():
                if _ENTRY.fullmatch(path.name) and not path.is_symlink() and path.is_file():
                    info = path.stat()
                    entries.append((info.st_mtime_ns, info.st_size, path))
            for path in expired(entries, min(self.limit, cache_budget(self.root))):
                path.unlink(missing_ok=True)
        except OSError:
            pass


def expired(entries, limit):
    # Small caches do not need a sort, FFI call, or a second metadata scan.
    if sum(size for _, size, _ in entries) <= limit:
        return
    from .native_schedule import cache_victims
    victims = cache_victims(entries, limit)
    if victims is not None:
        yield from victims
        return
    total = 0
    for _, size, path in sorted(entries, reverse=True):
        total += size
        if total > limit:
            yield path
