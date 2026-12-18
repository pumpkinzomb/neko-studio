"""Single Linux VM only. Disabled until explicitly provisioned. No cloud credentials."""
import argparse
import datetime as dt
import fcntl
import hashlib
import os
from pathlib import Path
import re
import subprocess
import sys

BASE = Path(__file__).resolve().parent
REPO = 'ghcr.io/pumpkinzomb/neko-studio'
COMPOSE = ['docker','compose','--project-name','neko-studio-vm','-f',str(BASE / 'compose.vm.yaml')]


def run(*args, **kwargs):
    return subprocess.run(args,check=True,**kwargs)


def image(ref):
    if not re.fullmatch(re.escape(REPO) + '@sha256:[a-f0-9]{64}',ref):
        raise ValueError('Expected a Studio manifest digest')
    return ref


def published_digest(report):
    digests=re.findall(r'^Digest:[ \t]+(sha256:[a-f0-9]{64})[ \t]*$', report, re.MULTILINE)
    if len(digests)!=1:
        raise ValueError('No unique manifest digest')
    return image(REPO+'@'+digests[0])


def activate(ref):
    run(*COMPOSE,'up','-d','--no-build','--pull','never','--wait','--wait-timeout','90',
        env={**os.environ,'STUDIO_IMAGE':image(ref)})


def rollout(candidate, previous, switch=activate):
    candidate=image(candidate)
    if previous:
        image(previous)
    try:
        switch(candidate)
    except Exception:
        if previous and previous!=candidate:
            switch(previous)
            print('Previous image healthy again; data was not rolled back.',file=sys.stderr)
        raise


def codec(ref, volume, operation, stream):
    mount='type=volume,src='+volume+',dst=/data'
    if operation=='backup':
        mount+=',readonly'
    run('docker','run','--rm','-i','--pull=never','--network=none','--read-only','--cap-drop=ALL',
        '--security-opt=no-new-privileges:true','--mount',mount,'--entrypoint','/app/.venv/bin/python',
        image(ref),'/app/ops/archive.py',operation,**({'stdout':stream} if operation=='backup' else {'stdin':stream}))


def checksum(file):
    with file.open('rb') as f:
        return hashlib.file_digest(f,'sha256').hexdigest()


def snapshot(ref, volume, folder):
    stamp = dt.datetime.now(dt.timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    archive = folder / (stamp+'.tar.gz')
    partial = folder / (stamp+'.partial')
    run('docker','volume','inspect',volume,stdout=subprocess.DEVNULL)
    run(*COMPOSE,'stop','-t','90','studio',env={**os.environ,'STUDIO_IMAGE':image(ref)})
    try:
        with partial.open('xb') as output:
            codec(ref,volume,'backup',output)
            output.flush()
            os.fsync(output.fileno())
    finally:
        activate(ref)
    digest=checksum(partial)
    partial.replace(archive)
    archive.with_suffix('.sha256').write_text(digest+'\n'+ref+'\n')
    print('Snapshot:',archive)


def restore(archive,target,source):
    if target==source or not re.fullmatch(r'neko-restore-[a-z0-9-]{3,50}',target):
        raise ValueError('Use a separate empty neko-restore-* volume')
    digest,ref=archive.with_suffix('.sha256').read_text().splitlines()
    if digest!=checksum(archive):
        raise ValueError('Snapshot checksum mismatch')
    image(ref)
    run('docker','volume','inspect',target,stdout=subprocess.DEVNULL)
    with archive.open('rb') as stream:
        codec(ref,target,'restore',stream)
    print('Restore verified; live volume unchanged.')


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('action',choices=['deploy','backup','restore','sync'])
    parser.add_argument('args',nargs='*')
    args=parser.parse_args()
    if os.getenv('STUDIO_VM_ENABLED')!='yes':
        raise SystemExit('Disabled: provision a VM first')
    os.umask(0o077)
    state=Path(os.environ['STUDIO_STATE'])
    backups=Path(os.environ['STUDIO_BACKUPS'])
    volume=os.environ['STUDIO_VOLUME']
    if not os.environ.get('NEKO_DOMAIN') or not re.fullmatch('neko-[a-z0-9-]{3,64}',volume):
        raise ValueError('Set NEKO_DOMAIN and a neko-* volume')
    for folder in (state,backups):
        if not folder.is_absolute() or not folder.is_dir() or folder.is_symlink():
            raise ValueError('Provision absolute private storage directories')
    with (state/'lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        current=state/'current'
        prior=image(current.read_text().strip()) if current.exists() else None
        if args.action=='backup':
            if not prior: raise ValueError('No active release')
            return snapshot(prior,volume,backups)
        if args.action=='restore':
            archive,target=args.args
            if not re.fullmatch('[0-9]{8}T[0-9]{12}Z[.]tar[.]gz',archive): raise ValueError('Invalid snapshot name')
            return restore(backups/archive,target,volume)
        if args.action=='sync':
            if not prior or os.getenv('STUDIO_AUTO_DEPLOY')!='yes':
                raise SystemExit('Initial deployment and opt-in required')
            report=run('docker','buildx','imagetools','inspect',REPO+':stable',stdout=subprocess.PIPE,text=True).stdout
            ref=published_digest(report)
        else:
            ref=image(args.args[0])
        if prior==ref: return
        run('docker','pull',ref)
        if prior: snapshot(prior,volume,backups)
        rollout(ref,prior)
        temp=state/'next'
        temp.write_text(ref+'\n')
        temp.replace(current)


if __name__=='__main__':
    main()
