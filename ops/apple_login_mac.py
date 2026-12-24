"""Register the Apple sign-in key on the Studio VM. The owner runs this on their own Mac.

Without --apply it only checks the local key file and the ids: no network, nothing sent.
With --apply this file and the values go to the VM over stdin, never on a command line, in the
environment or in a log. The VM side changes /etc/neko/login.env only; it restarts nothing.
Guide: docs/studio-container.md, "Apple sign-in".
"""
import argparse
import base64
import binascii
import fcntl
import json
import os
from pathlib import Path
import re
import secrets
import shlex
import stat
import subprocess as sp
import sys

DOMAIN='nekostudio.app'
NAMES=('NEKO_APPLE_CLIENT_ID','NEKO_APPLE_TEAM_ID','NEKO_APPLE_KEY_ID','NEKO_APPLE_PRIVATE_KEY')
ID=r'[A-Z0-9]{10}'
CLIENT=r'[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+'
P256_ORDER=0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551
# Same VM as r2_mac.py.
SSH=('compute','ssh','neko-studio-beta','--project=neko-studio-518202','--zone=asia-northeast3-c',
     '--tunnel-through-iap','--quiet','--ssh-flag=-T')
# Runs the program that arrives on stdin, then lets it read the values from the rest of stdin.
BOOTSTRAP=('import sys;r=sys.stdin.buffer;'
           'exec(compile(r.read(int(r.readline())),"apple_login","exec"),{"__name__":"apple_login_remote"})')


class Refused(Exception):
    """Safe to print: names the problem, never a value."""


# ---------------------------------------------------------------- key format

def _der(data, tag):
    """(content, rest) of one DER element with a definite, minimal length."""
    if len(data)<2 or data[0]!=tag:
        raise ValueError
    size,at=data[1],2
    if size==0x81:
        size,at=data[2],3
        if size<0x80:
            raise ValueError
    elif size>0x7f:
        raise ValueError
    if len(data)<at+size:
        raise ValueError
    return data[at:at+size],data[at+size:]


def clean_key(text):
    """The key as canonical PEM. Accepts only an unencrypted PKCS#8 P-256 private key."""
    try:
        found=re.fullmatch(r'-----BEGIN PRIVATE KEY-----\s+([A-Za-z0-9+/=\s]+?)\s+-----END PRIVATE KEY-----\s*',text)
        body=''.join(found.group(1).split())
        outer,rest=_der(base64.b64decode(body,validate=True),0x30)
        version,inner=_der(outer,0x02)
        kind,inner=_der(inner,0x30)
        # id-ecPublicKey with the named curve prime256v1
        if rest or version!=b'\0' or kind!=bytes.fromhex('06072a8648ce3d020106082a8648ce3d030107'):
            raise ValueError
        wrapped,rest=_der(inner,0x04)
        key,extra=_der(wrapped,0x30)
        version,key=_der(key,0x02)
        number,key=_der(key,0x04)
        if rest or extra or version!=b'\1' or len(number)!=32 or not 0<int.from_bytes(number,'big')<P256_ORDER:
            raise ValueError
        if key[:1]==b'\xa0':
            curve,key=_der(key,0xa0)
            if curve!=bytes.fromhex('06082a8648ce3d030107'):
                raise ValueError
        if key:
            point,key=_der(key,0xa1)
            bits,tail=_der(point,0x03)
            if key or tail or len(bits)!=66 or bits[:2]!=b'\0\4':
                raise ValueError
    except (AttributeError,IndexError,ValueError,binascii.Error):
        raise Refused('The key file is not an unencrypted P-256 private key in PKCS#8 (.p8) format') from None
    lines=[body[i:i+64] for i in range(0,len(body),64)]
    return '\n'.join(['-----BEGIN PRIVATE KEY-----',*lines,'-----END PRIVATE KEY-----',''])


def check_values(values):
    if not isinstance(values,dict) or set(values)!=set(NAMES) or not all(isinstance(v,str) for v in values.values()):
        raise Refused('Expected exactly the four Apple settings')
    client,team,key,pem=(values[n] for n in NAMES)
    if not re.fullmatch(ID,team):
        raise Refused('The team ID is 10 capital letters and digits')
    if not re.fullmatch(ID,key):
        raise Refused('The key ID is 10 capital letters and digits')
    if len(client)>255 or not re.fullmatch(CLIENT,client) or client.startswith(team+'.'):
        raise Refused('The client ID is the Services ID, such as app.example.web, without the team ID')
    return {**values,NAMES[3]:clean_key(pem)}


# ---------------------------------------------------------------- on the Mac

def read_key(path, key_id):
    path=Path(path).expanduser()
    if path.name!='AuthKey_'+key_id+'.p8':
        raise Refused('The key file must keep its Apple name, AuthKey_<key ID>.p8, and match --key-id')
    repo=Path(__file__).resolve().parents[1]
    if repo in path.resolve().parents:
        raise Refused('Keep the key file outside this repository')
    try:
        fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    except OSError:
        raise Refused('Cannot open the key file (a symbolic link is not accepted)') from None
    with open(fd,'rb') as file:
        info=os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_uid!=os.getuid() or info.st_size>4096:
            raise Refused('The key file must be a small regular file that you own')
        if info.st_mode & 0o077:
            raise Refused('The key file is readable by others. Run chmod 600 on it first')
        try:
            return file.read(4097).decode('ascii')
        except UnicodeDecodeError:
            return clean_key('')


def send(values):
    home=Path.home()
    gcloud=home/'google-cloud-sdk/bin/gcloud'
    if not gcloud.is_file():
        raise Refused('gcloud not found at '+str(gcloud))
    program=Path(__file__).read_bytes()
    env={**os.environ,'CLOUDSDK_CONFIG':str(home/'.config/gcloud-neko-studio'),'CLOUDSDK_PYTHON':'/opt/homebrew/bin/python3.12'}
    command='sudo -n python3 -I -B -c '+shlex.quote(BOOTSTRAP)
    done=sp.run([str(gcloud),*SSH,'--command='+command],env=env,
                input=str(len(program)).encode()+b'\n'+program+json.dumps(values).encode())
    if done.returncode:
        raise Refused('Not confirmed. Read the message above. If the connection dropped, run the same command '
                      'again: values that are already saved are left as they are')


def main(argv=None):
    parser=argparse.ArgumentParser(description='Check an Apple sign-in key, and with --apply save it on the Studio VM.',allow_abbrev=False)
    parser.add_argument('--key-file',required=True,help='AuthKey_<key ID>.p8 downloaded from Apple, chmod 600')
    parser.add_argument('--client-id',required=True,help='the Services ID, not the App ID')
    parser.add_argument('--team-id',required=True)
    parser.add_argument('--key-id',required=True)
    parser.add_argument('--apply',action='store_true',help='save to /etc/neko/login.env on the VM; without it nothing is sent')
    args=parser.parse_args(argv)
    # Check the ids before opening the key: the file name is built from the key ID.
    if not re.fullmatch(ID,args.key_id):
        raise Refused('The key ID is 10 capital letters and digits')
    values=check_values(dict(zip(NAMES,(args.client_id,args.team_id,args.key_id,read_key(args.key_file,args.key_id)))))
    print('Key file and ids look right. Target: '+DOMAIN+' on '+SSH[2]+', /etc/neko/login.env',flush=True)
    if not args.apply:
        print('Checked locally only. Nothing was sent. Add --apply to save.')
        return
    send(values)


# ---------------------------------------------------------------- on the VM

def parse(text):
    """{name: raw value} of a login.env where every setting is one line. Anything ambiguous is refused."""
    if '\r' in text or '\0' in text:
        raise Refused('login.env has unexpected control characters')
    found={}
    for number,line in enumerate(text.split('\n'),1):
        if not line.strip() or line.lstrip().startswith('#'):
            continue
        match=re.fullmatch(r'\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*',line)
        if not match:
            raise Refused('login.env line %d is not a single-line setting' % number)
        name,value=match.groups()
        if value[:1] in ('"',"'",'`') and value.find(value[0],1)<0:
            raise Refused('login.env line %d opens a multi-line value' % number)
        if name in found:
            raise Refused('login.env sets '+name+' more than once')
        found[name]=value
    return found


def plain(raw):
    """The value Studio reads (Node's parseEnv): quotes removed, \\n expanded inside double quotes."""
    if raw[:1] in ('"',"'",'`'):
        value=raw[1:raw.index(raw[0],1)]
        return value.replace('\\n','\n') if raw[0]=='"' else value
    return raw.split('#',1)[0].strip()


def check_target(vm_env):
    def setting(name):
        rows=re.findall(r'^[ \t]*'+name+r'=(.*)$',vm_env,re.M)
        return rows[0].strip().strip('"\'') if len(rows)==1 else None
    if setting('NEKO_DOMAIN')!=DOMAIN or setting('STUDIO_LOGIN')!='yes':
        raise Refused('This VM is not set up as '+DOMAIN+' with STUDIO_LOGIN=yes')


def merged(old, values):
    """The new file content, or None when the same values are already there."""
    try:
        text=old.decode('utf-8')
    except UnicodeDecodeError:
        raise Refused('login.env is not UTF-8 text') from None
    current=parse(text)
    if plain(current.get('NEKO_LOGIN_MODE',''))!='google':
        raise Refused('login.env does not set NEKO_LOGIN_MODE=google')
    for name in ('NEKO_GOOGLE_CLIENT_ID','NEKO_LOGIN_MASTER'):
        if not plain(current.get(name,'')):
            raise Refused('login.env does not set '+name)
    apple=sorted(n for n in current if n.startswith('NEKO_APPLE_'))
    if apple:
        def same(name):
            value=plain(current[name])
            if name==NAMES[3]:
                try:
                    value=clean_key(value.replace('\\n','\n'))
                except Refused:
                    return False
            return value==values[name]
        if set(apple)==set(NAMES) and all(same(n) for n in NAMES):
            return None
        raise Refused('login.env already has other Apple settings ('+', '.join(apple)+'). Nothing was changed')
    rows=[n+'='+values[n] for n in NAMES[:3]]+[NAMES[3]+'="'+values[NAMES[3]].replace('\n','\\n')+'"']
    return old+(b'' if not old or old.endswith(b'\n') else b'\n')+('\n'.join(rows)+'\n').encode()


def _open_private(folder, uid):
    try:
        fd=os.open('login.env',os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK,dir_fd=folder)
    except OSError:
        raise Refused('login.env is missing or is a link') from None
    info=os.fstat(fd)
    if not stat.S_ISREG(info.st_mode) or info.st_nlink!=1 or info.st_uid!=uid or stat.S_IMODE(info.st_mode)!=0o600 or info.st_size>65536:
        os.close(fd)
        raise Refused('login.env must be one regular 0600 file owned by UID %d' % uid)
    return fd,info


def _read(folder, uid):
    fd,info=_open_private(folder,uid)
    with open(fd,'rb') as file:
        return file.read(),info


def update(root, values, uid=10001, owner=0):
    """Adds the Apple settings to root/login.env in one atomic step. True when the file changed."""
    values=check_values(values)
    try:
        folder=os.open(root,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    except OSError:
        raise Refused('The settings folder is missing or is a link') from None
    temp=None
    try:
        info=os.fstat(folder)
        if info.st_uid!=owner or info.st_mode & 0o022:
            raise Refused('The settings folder must be writable by its owner only')
        try:
            fcntl.flock(folder,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except OSError:
            raise Refused('Another registration is running') from None
        old,before=_read(folder,uid)
        new=merged(old,values)
        if new is None:
            return False
        name='.login.env.'+secrets.token_hex(8)
        fd=os.open(name,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600,dir_fd=folder)
        temp=name
        with open(fd,'wb') as file:
            file.write(new)
            file.flush()
            os.fchown(fd,before.st_uid,before.st_gid)
            os.fchmod(fd,0o600)
            os.fsync(fd)
        # An editor that saved meanwhile wins: start over instead of dropping its change.
        again,after=_read(folder,uid)
        if again!=old or (after.st_ino,after.st_mtime_ns,after.st_ctime_ns)!=(before.st_ino,before.st_mtime_ns,before.st_ctime_ns):
            raise Refused('login.env changed while it was being updated. Nothing was changed; run it again')
        os.replace(name,'login.env',src_dir_fd=folder,dst_dir_fd=folder)
        temp=None
        os.fsync(folder)
        if _read(folder,uid)[0]!=new:
            raise Refused('login.env was replaced but reads back differently. Check it before restarting Studio')
        return True
    finally:
        if temp:
            os.unlink(temp,dir_fd=folder)
        os.close(folder)


def remote():
    if os.geteuid()!=0:
        raise Refused('Needs root on the VM')
    os.umask(0o077)
    try:
        values=json.loads(sys.stdin.buffer.read(16384))
    except ValueError:
        raise Refused('The values did not arrive complete. Nothing was changed') from None
    root=Path('/etc/neko')
    check_target((root/'vm.env').read_text())
    if update(root,values):
        print('Saved. The running Studio still uses the old settings until its container is recreated.')
    else:
        print('The same Apple settings are already saved. Nothing was changed.')


if __name__ in ('__main__','apple_login_remote'):
    try:
        (main if __name__=='__main__' else remote)()
    except Refused as error:
        raise SystemExit('Stopped: '+str(error))
    except KeyboardInterrupt:
        raise SystemExit('Stopped. Run the same command again to see whether the values were saved.')
    except Exception as error:
        # A traceback could quote a value.
        raise SystemExit('Stopped: '+type(error).__name__)
