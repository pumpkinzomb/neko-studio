"""Off-site copy. No VM source deletions, no upload until explicitly enabled."""
import argparse
import configparser
import hashlib
import os
from pathlib import Path
import re
import subprocess as sp
import time

MEDIA = {'.mp4','.m4v','.mov','.webm','.png','.jpg','.jpeg','.webp','.gif',
         '.mp3','.wav','.aac','.ogg','.flac','.m4a','.srt','.vtt'}
AREAS = {'uploads','exports','production','idea2video','script2video','novel2video','experimental'}
STAMP = re.compile(r'[0-9]{8}T[0-9]{12}Z')


def inventory(accounts):
    for account in sorted(accounts.iterdir()):
        if not re.fullmatch('[a-z][a-z0-9-]{2,29}',account.name):
            continue
        work=account/'work'/'.working_dir'
        if not work.is_dir() or work.resolve()!=work:
            continue
        for project in sorted(work.iterdir()):
            if not re.fullmatch('[A-Za-z0-9][A-Za-z0-9-]{0,95}',project.name):
                continue
            if project.is_symlink() or not project.is_dir():
                continue
            files=[]
            for base,dirs,names in os.walk(project):
                dirs[:]=[x for x in dirs if not x.startswith('.') and
                         (Path(base)!=project or x in AREAS)]
                for name in names:
                    path=Path(base)/name
                    rel=path.relative_to(project)
                    if len(rel.parts)<2 or name.startswith('.') or path.suffix.lower() not in MEDIA:
                        continue
                    if path.is_symlink() or not path.is_file() or path.stat().st_nlink!=1:
                        continue
                    if any(ord(c)<32 for c in str(rel)) or '\\' in str(rel):
                        raise ValueError('Unsupported media path')
                    if time.time()-path.stat().st_mtime>=90:
                        files.append(rel.as_posix())
            if files:
                yield account.name,project,sorted(files)


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream,'sha256').hexdigest()


def snapshot_parts(folder,stamp):
    if not STAMP.fullmatch(stamp):
        raise ValueError('Invalid snapshot identifier')
    parts=[folder/(stamp+ext) for ext in ('.tar.gz','.pgdump','.tar.sha256')]
    if any(p.is_symlink() or not p.is_file() or p.stat().st_size==0 for p in parts):
        raise ValueError('Expected a complete backup pair and manifest')
    hashes=parts[2].read_text().splitlines()
    if len(hashes)!=3 or hashes[0]!=digest(parts[0]) or hashes[2]!=digest(parts[1]):
        raise ValueError('Invalid snapshot checksum')
    return parts


def check_config(config,action):
    if config.is_symlink() or not config.is_file() or config.stat().st_mode & 0o077:
        raise ValueError('Require a private rclone configuration (0600)')
    c=configparser.ConfigParser(interpolation=None)
    c.read(config)
    if action in ('media','verify'):
        name='studio-media'
    else:
        crypt=c['studio-backup']
        if (crypt.get('type')!='crypt' or not crypt.get('password') or
                crypt.get('remote','').rstrip('/')!='studio-vault:neko-studio-backups'):
            raise ValueError('Encrypted Studio backup remote required')
        name='studio-vault'
    remote=c[name]
    if (remote.get('type')!='s3' or remote.get('provider')!='Cloudflare' or
            remote.get('acl','private') not in ('','private') or not re.fullmatch(
            r'https://[0-9a-f]{32}[.]r2[.]cloudflarestorage[.]com/?',remote.get('endpoint',''))):
        raise ValueError('Expected a private Cloudflare R2 remote')


def run(*args, data=None):
    sp.run(['rclone','--config',os.environ['STUDIO_R2_CONFIG'],'--retries','3',
            '--log-level','ERROR',*args],input=data,check=True,timeout=21600)


def mirror(accounts,check=False):
    for account,project,files in inventory(accounts):
        target='studio-media:neko-studio-media/accounts/'+account+'/'+project.name
        source=(str(project),target,'--files-from-raw','-')
        data=('\n'.join(files)+'\n').encode()
        if check:
            run('check',*source,'--one-way','--download',data=data)
        else:
            run('copy',*source,'--backup-dir',
                'studio-media:neko-studio-media/versions/'+account+'/'+project.name+'/'+str(time.time_ns()),data=data)
        print('Checked' if check else 'Scanned',len(files),'media files')


def backup(folder,stamp):
    parts=snapshot_parts(folder,stamp)
    dest='studio-backup:snapshots/'+stamp+'/'
    # The checksum manifest appears last, only after both files round-trip.
    for path in parts:
        run('copyto',str(path),dest+path.name,'--immutable')
        run('check',str(folder),dest,'--one-way','--download','--include','/'+path.name)


def recover(folder,stamp):
    if not STAMP.fullmatch(stamp):
        raise ValueError('Invalid snapshot identifier')
    folder.mkdir(mode=0o700,exist_ok=False)
    run('copy','studio-backup:snapshots/'+stamp+'/',str(folder),'--immutable')
    snapshot_parts(folder,stamp)
    print('Verified staging files only. Live services untouched.')


if __name__=='__main__':
    os.umask(0o077)
    p=argparse.ArgumentParser()
    p.add_argument('action',choices=['plan','media','verify','backup','recover'])
    p.add_argument('path',type=Path)
    p.add_argument('--stamp')
    a=p.parse_args()
    root=a.path.absolute()
    if a.action=='plan':
        print('Eligible media:',sum(len(files) for _,_,files in inventory(root)))
        raise SystemExit(0)
    elif os.environ.get('STUDIO_R2_ENABLED')!='yes':
        raise SystemExit('Explicit R2 opt-in required')
    check_config(Path(os.environ['STUDIO_R2_CONFIG']),a.action)
    if a.action in ('media','verify'):
        mirror(root,a.action=='verify')
    elif a.action=='recover':
        recover(root,a.stamp or '')
    else:
        stamps=sorted(x.name.split('.')[0] for x in root.glob('*.tar.sha256') if STAMP.fullmatch(x.name.split('.')[0]))
        if not stamps and not a.stamp:
            raise SystemExit('No complete backup found')
        backup(root,a.stamp or stamps[-1])
