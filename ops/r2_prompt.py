from getpass import getpass
import re
import subprocess
import sys


PIPE=sys.argv[1:]==['--pipe'] and not sys.stdin.isatty()


def ask(label,pattern):
    if PIPE:
        value=sys.stdin.readline(140).rstrip("\n")
    elif not sys.stdin.isatty():
        raise SystemExit('Interactive terminal required')
    else:
        value=getpass(label+': ')
    if not re.fullmatch(pattern,value):
        raise SystemExit('Unexpected format: '+label)
    return value


def obscure(label):
    value=ask(label,r'[!-~]{32,128}')
    if not PIPE and value!=getpass('Confirm '+label+': '):
        raise SystemExit('Values differ')
    return subprocess.check_output(['rclone','obscure','-'],input=value,text=True).strip()


def s3(name,account):
    key=ask(name+' Access Key ID',r'[a-zA-Z0-9]{16,64}')
    secret=ask(name+' Secret Access Key',r'[a-zA-Z0-9+/=_-]{32,128}')
    return f"""[{name}]
type = s3
provider = Cloudflare
access_key_id = {key}
secret_access_key = {secret}
endpoint = https://{account}.r2.cloudflarestorage.com
region = auto
no_check_bucket = true
"""


def crypt():
    pw=obscure('Backup recovery password')
    salt=obscure('Separate recovery salt')
    return f"""[studio-backup]
type = crypt
remote = studio-vault:neko-studio-backups
filename_encryption = standard
directory_name_encryption = true
password = {pw}
password2 = {salt}
"""
