import os
from pathlib import Path
from tempfile import TemporaryDirectory
import subprocess
from r2_prompt import ask,s3,crypt
from r2_store import check_config


def main():
    os.umask(0o077)
    target=Path('/etc/neko/studio-r2')
    if target.exists():
        raise SystemExit('Already provisioned; refusing to replace')
    account=ask('Cloudflare Account ID',r'[0-9a-f]{32}')
    with TemporaryDirectory(dir=target.parent) as work:
        root=Path(work)
        for name,remote,bucket in [('media','studio-media','neko-studio-media'),
                                   ('backup','studio-vault','neko-studio-backups')]:
            path=root/(name+'.conf')
            path.write_text(s3(remote,account))
            subprocess.run(['rclone','--config',str(path),'lsf',remote+':'+bucket,
                            '--max-depth','1','--retries','1'],check=True,
                           stdout=subprocess.DEVNULL,timeout=60)
            if name=='backup':
                with path.open('a') as out:
                    out.write(crypt())
            check_config(path,name)
        root.rename(target)
    print('Bucket listing verified. Private configs ready. No upload started.')


if __name__=='__main__':
    try:
        main()
    except (EOFError,KeyboardInterrupt):
        raise SystemExit('Registration interrupted. Check status before retrying.')
