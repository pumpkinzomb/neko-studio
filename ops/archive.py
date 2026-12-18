"""Offline archive codec for a *stopped* Studio volume. Run inside the image."""
import sqlite3
import sys
import tarfile
from pathlib import Path


def pack(root, stream):
    store = root / '.vimax'
    if not store.is_dir() or store.is_symlink():
        raise ValueError('Not an initialized Studio volume')
    def only_data(info):
        if info.isdir() or info.isfile():
            return info
        raise ValueError('Refusing links and non-data entries')
    with tarfile.open(fileobj=stream, mode='w|gz', dereference=False) as archive:
        archive.add(store, arcname='.vimax', filter=only_data)


def unpack(root, stream):
    if not root.is_dir() or root.is_symlink() or any(root.iterdir()):
        raise ValueError('Restore requires an empty volume')
    def only_data(info, destination):
        parts = Path(info.name).parts
        if not parts or parts[0] != '.vimax' or '..' in parts or not (info.isdir() or info.isfile()):
            raise ValueError('Invalid archive entry')
        return tarfile.data_filter(info, destination)
    with tarfile.open(fileobj=stream, mode='r|gz') as archive:
        archive.extractall(root, filter=only_data)
    if not (root / '.vimax/accounts').is_dir():
        raise ValueError('Missing Studio accounts')
    for db in root.rglob('studio.sqlite3'):
        with sqlite3.connect(db) as conn:
            if conn.execute('PRAGMA integrity_check').fetchall() != [('ok',)]:
                raise ValueError('SQLite integrity failure')


if __name__ == '__main__':
    if sys.argv[1:] == ['backup']:
        pack(Path('/data'), sys.stdout.buffer)
    elif sys.argv[1:] == ['restore']:
        unpack(Path('/data'), sys.stdin.buffer)
    else:
        raise SystemExit('Expected backup or restore')
