import json
import re
import subprocess

REPO='ghcr.io/pumpkinzomb/neko-studio'


def docker(*args):
    return subprocess.check_output(['docker',*args],text=True,timeout=90).strip()


def expired(rows,protected):
    for row in rows[5:]:
        image,tag,digest=row.split()
        if tag=='<none>' and re.fullmatch('sha256:[a-f0-9]{64}',digest) and image not in protected:
            yield image,REPO+'@'+digest


def clean(app,history,apply):
    rows=docker('image','ls','--no-trunc','--digests','--format',
                '{{.ID}} {{.Tag}} {{.Digest}}',REPO).splitlines()
    ids=docker('ps','-aq').split()
    used=set(docker('inspect','-f','{{.Image}}',*ids).split())
    if app not in used:
        raise RuntimeError('Studio changed during inventory')
    for image,ref in expired(rows,used|set(history)):
        obj=json.loads(docker('image','inspect',ref))[0]
        if obj['RepoTags'] or obj['RepoDigests']!=[ref] or obj['Id']!=image:
            continue
        print('Expired Studio image:',ref)
        if apply:
            docker('image','rm','--no-prune',ref)
