"""Single Linux VM only. Disabled until explicitly provisioned. No cloud credentials."""
import argparse
import datetime as dt
import fcntl
import hashlib
import json
import time
import shutil
import urllib.request
import os
from pathlib import Path
import re
import subprocess
import sys

BASE = Path(__file__).resolve().parent
REPO = 'ghcr.io/pumpkinzomb/neko-studio'
COMPOSE = ['docker','compose','--project-name','neko-studio-vm','-f',str(BASE / 'compose.vm.yaml')]


def compose():
    mode=os.getenv('STUDIO_LOGIN','no')
    if mode not in ('yes','no'):
        raise ValueError('STUDIO_LOGIN must be yes or no')
    if mode=='yes':
        file=Path('/etc/neko/login.env')
        if not file.is_file() or file.is_symlink():
            raise ValueError('Missing private login configuration')
        info=file.stat()
        if info.st_uid!=10001 or info.st_mode & 0o077 or not info.st_mode & 0o400:
            raise ValueError('Expected private login file readable by UID 10001')
        return [*COMPOSE,'-f',str(BASE / 'compose.login.yaml')]
    return COMPOSE


def database_secrets(root=Path('/etc/neko')):
    # Same password in two private files: one for Studio (UID 10001), one for the postgres image (UID 999).
    for name,uid in (('db-password',10001),('db-password.postgres',999)):
        file=root/name
        if not file.is_file() or file.is_symlink():
            raise ValueError('Missing private database password file '+str(file))
        info=file.stat()
        if info.st_uid!=uid or info.st_mode & 0o077 or not info.st_mode & 0o400:
            raise ValueError('Expected '+str(file)+' private and readable by UID '+str(uid))


def run(*args, **kwargs):
    return subprocess.run(args,check=True,**kwargs)


def image(ref):
    if not re.fullmatch(re.escape(REPO) + '@sha256:[a-f0-9]{64}',ref):
        raise ValueError('Expected a Studio manifest digest')
    return ref


def installed(ref):
    # A locally built, already-running bootstrap image is rollback-only.
    if ref == os.getenv('STUDIO_BOOTSTRAP') and re.fullmatch(r'neko-studio:[a-z0-9-]{1,60}',ref):
        actual=run('docker','image','inspect','--format','{{.Id}}',ref,stdout=subprocess.PIPE,text=True).stdout.strip()
        if not re.fullmatch(r'sha256:[0-9a-f]{64}',actual) or actual!=os.getenv('STUDIO_BOOTSTRAP_ID'):
            raise ValueError('Bootstrap image changed')
        return ref
    return image(ref)


def resolve_candidate(info, head):
    labels=info['Config']['Labels']
    if not re.fullmatch('[0-9a-f]{40}',head) or labels.get('org.opencontainers.image.revision')!=head:
        raise ValueError('Candidate is not the current main commit')
    if labels.get('org.opencontainers.image.source')!='https://github.com/pumpkinzomb/neko-studio':
        raise ValueError('Unexpected image source')
    refs=[r for r in info['RepoDigests'] if r.startswith(REPO+'@')]
    if len(refs)!=1:
        raise ValueError('Expected one Studio digest')
    return image(refs[0])


def candidate():
    # Read only the public main ref. Never follow an unversioned tag at activation.
    req=urllib.request.Request('https://api.github.com/repos/pumpkinzomb/neko-studio/commits/main',
        headers={'Accept':'application/vnd.github.sha','User-Agent':'neko-studio-release'})
    with urllib.request.urlopen(req,timeout=20) as response:
        head=response.read(100).decode().strip()
    if not re.fullmatch('[0-9a-f]{40}',head):
        raise ValueError('No valid main revision')
    tag=REPO+':stable'
    return settled(head,lambda:(run('docker','pull',tag),
        json.loads(run('docker','image','inspect',tag,stdout=subprocess.PIPE,text=True).stdout)[0])[1])


def settled(head, read, tries=7, sleep=time.sleep):
    # CI moves the stable tag seconds after main: a sync that starts in between looks again for a minute.
    for left in range(tries-1,-1,-1):
        info=read()
        if not left or info['Config']['Labels'].get('org.opencontainers.image.revision')==head:
            return resolve_candidate(info,head)
        sleep(10)


def save_current(path,ref):
    ref=image(ref)
    if os.getenv('STUDIO_COMPOSE_ENV'):
        old=path.read_text()
        text,count=re.subn(r'^STUDIO_IMAGE=.*$', 'STUDIO_IMAGE='+ref,old,flags=re.M)
        if count!=1: raise ValueError('Expected one STUDIO_IMAGE entry')
    else:
        text=ref+'\n'
    tmp=path.with_name(path.name+'.next')
    with tmp.open('x') as f:
        f.write(text)
        f.flush()
        os.fsync(f.fileno())
    tmp.replace(path)


def active_ref(path):
    if not os.getenv('STUDIO_COMPOSE_ENV'):
        return installed(path.read_text().strip()) if path.exists() else None
    refs=re.findall(r'^STUDIO_IMAGE=(.+)$',path.read_text(),re.M)
    if len(refs)!=1: raise ValueError('Ambiguous active release')
    return installed(refs[0])


def published_digest(report):
    digests=re.findall(r'^Digest:[ \t]+(sha256:[a-f0-9]{64})[ \t]*$', report, re.MULTILINE)
    if len(digests)!=1:
        raise ValueError('No unique manifest digest')
    return image(REPO+'@'+digests[0])


def activate(ref):
    run(*compose(),'up','-d','--no-build','--pull','never','--wait','--wait-timeout','90',
        env={**os.environ,'STUDIO_IMAGE':installed(ref)})


def rollout(candidate, previous, switch=activate):
    candidate=image(candidate)
    if previous:
        installed(previous)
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
        installed(ref),'/app/ops/archive.py',operation,**({'stdout':stream} if operation=='backup' else {'stdin':stream}))


DB=['-U','neko','-d','neko_studio']


def dump_database(ref, stream):
    # Runs while the Studio writer is stopped, so files and rows match.
    run(*compose(),'exec','-T','postgres','pg_dump',*DB,'--format=custom','--no-owner',
        stdout=stream,env={**os.environ,'STUDIO_IMAGE':installed(ref)})


def restore_database(ref, dump, name):
    # Always a NEW database next to the live one; the live database is never touched.
    if not re.fullmatch(r'neko_restore_[a-z0-9_]{3,50}',name):
        raise ValueError('Use a separate neko_restore_* database')
    env={**os.environ,'STUDIO_IMAGE':installed(ref)}
    run(*compose(),'exec','-T','postgres','createdb','-U','neko',name,env=env)
    with dump.open('rb') as stream:
        run(*compose(),'exec','-T','postgres','pg_restore','-U','neko','-d',name,'--no-owner','--exit-on-error',stdin=stream,env=env)


def checksum(file):
    with file.open('rb') as f:
        return hashlib.file_digest(f,'sha256').hexdigest()


def snapshot(ref, volume, folder):
    stamp = dt.datetime.now(dt.timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    archive = folder / (stamp+'.tar.gz')
    partial = folder / (stamp+'.partial')
    dump = folder / (stamp+'.pgdump')
    dump_partial = folder / (stamp+'.pgdump.partial')
    if shutil.disk_usage(folder).free < int(os.getenv('STUDIO_RESERVE_BYTES','0')):
        raise OSError('Insufficient backup space; service left running')
    run('docker','volume','inspect',volume,stdout=subprocess.DEVNULL)
    run(*compose(),'stop','-t','90','studio',env={**os.environ,'STUDIO_IMAGE':installed(ref)})
    try:
        with partial.open('xb') as output:
            codec(ref,volume,'backup',output)
            output.flush()
            os.fsync(output.fileno())
        with dump_partial.open('xb') as output:
            dump_database(ref,output)
            output.flush()
            os.fsync(output.fileno())
    finally:
        activate(ref)
    digest=checksum(partial)
    db_digest=checksum(dump_partial)
    partial.replace(archive)
    dump_partial.replace(dump)
    # Line 3: the PostgreSQL dump taken in the same stopped-writer window.
    archive.with_suffix('.sha256').write_text(digest+'\n'+ref+'\n'+db_digest+'\n')
    print('Snapshot:',archive)


def restore(archive,target,source):
    if target==source or not re.fullmatch(r'neko-restore-[a-z0-9-]{3,50}',target):
        raise ValueError('Use a separate empty neko-restore-* volume')
    digest,ref,*rest=archive.with_suffix('.sha256').read_text().splitlines()
    if digest!=checksum(archive):
        raise ValueError('Snapshot checksum mismatch')
    dump=archive.with_name(archive.name.removesuffix('.tar.gz')+'.pgdump')
    if rest and rest[0]!=checksum(dump):
        raise ValueError('Database dump checksum mismatch')
    installed(ref)
    run('docker','volume','inspect',target,stdout=subprocess.DEVNULL)
    with archive.open('rb') as stream:
        codec(ref,target,'restore',stream)
    if rest:
        restore_database(ref,dump,target.replace('-','_'))
    print('Restore verified; live volume and database unchanged.')


def hold(lock, wait, sleep=time.sleep, take=fcntl.flock):
    # Storage upkeep holds the same lock for a few seconds every ten minutes. A sync waits for it; a
    # release signal that lands in that moment used to fail and leave the release to the next timer.
    while True:
        try:
            return take(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BlockingIOError:
            if wait<=0: raise
            wait-=5
            sleep(5)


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
    if not re.fullmatch('neko-[a-z0-9-]{3,64}',os.environ.get('STUDIO_DB_VOLUME','')) or os.environ['STUDIO_DB_VOLUME']==volume:
        raise ValueError('Set STUDIO_DB_VOLUME to a separate neko-* volume')
    database_secrets()
    for folder in (state,backups):
        if not folder.is_absolute() or not folder.is_dir() or folder.is_symlink():
            raise ValueError('Provision absolute private storage directories')
    with (state/'lock').open('a') as lock:
        hold(lock,180 if args.action=='sync' else 0)
        current=Path(os.getenv('STUDIO_COMPOSE_ENV',state/'current'))
        prior=active_ref(current)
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
            ref=candidate()
        else:
            ref=image(args.args[0])
        if prior==ref: return
        run('docker','pull',ref)
        if prior: snapshot(prior,volume,backups)
        rollout(ref,prior)
        try:
            save_current(current,ref)
        except Exception:
            if prior: activate(prior)
            raise


if __name__=='__main__':
    main()
