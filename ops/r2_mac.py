import os
from pathlib import Path
import secrets
import subprocess as sp
import uuid
from r2_prompt import ask


def main():
    fields=[ask('Cloudflare Account ID',r'[0-9a-f]{32}')]
    for name in ['neko-studio-media','neko-studio-backups']:
        fields.extend([ask(name+' Access Key ID',r'[a-zA-Z0-9]{16,64}'),
                       ask(name+' Secret Access Key',r'[a-zA-Z0-9+/=_-]{32,128}')])
    pair=[secrets.token_hex(32) for _ in range(2)]
    item=str(uuid.uuid4())
    sp.run(['/usr/bin/swift',str(Path(__file__).with_name('r2_keychain.swift')),item],
           input=':'.join(pair)+'\n',text=True,check=True)
    print('Keychain: Neko Studio R2 recovery '+item,flush=True)
    home=Path.home()
    os.environ.update(CLOUDSDK_CONFIG=str(home/'.config/gcloud-neko-studio'),
                      CLOUDSDK_PYTHON='/opt/homebrew/bin/python3.12')
    sp.run([str(home/'google-cloud-sdk/bin/gcloud'),'compute','ssh','neko-studio-beta',
            '--project=neko-studio-518202','--zone=asia-northeast3-c','--tunnel-through-iap',
            '--quiet','--ssh-flag=-T','--command=sudo -n python3 -B /opt/neko-studio/storage/r2_setup.py --pipe'],
           input='\n'.join(fields+pair)+'\n',text=True,check=True)


if __name__=='__main__':
    try:
        main()
    except (KeyboardInterrupt,EOFError,sp.CalledProcessError):
        raise SystemExit('Stopped. Verify registration before retrying.')
