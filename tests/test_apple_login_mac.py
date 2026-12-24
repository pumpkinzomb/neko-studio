"""Fake keys, temporary folders and a stand-in gcloud only. Never touches a VM or a real key."""
import base64
import contextlib
import io
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from ops import apple_login_mac as m

KEY_ID,TEAM,CLIENT='ABC123DEFG','TEAM123456','app.example.web'
BASE=b'# keep me\nNEKO_LOGIN_MODE=google\nNEKO_GOOGLE_CLIENT_ID=x.apps.googleusercontent.com\n\nexport NEKO_LOGIN_MASTER="abab" # note\nNEKO_LOGIN_EMAILS=a@b.test'


def der(tag,*parts):
    body=b''.join(parts)
    return bytes([tag])+(bytes([len(body)]) if len(body)<128 else bytes([0x81,len(body)]))+body


def fake_pem(curve='06082a8648ce3d030107',number=None):
    oid=bytes.fromhex(curve)
    inner=der(0x30,der(2,b'\1'),der(4,number or b'\1'+secrets.token_bytes(31)),der(0xa0,oid))
    data=der(0x30,der(2,b'\0'),der(0x30,bytes.fromhex('06072a8648ce3d0201'),oid),der(4,inner))
    text=base64.b64encode(data).decode()
    return '-----BEGIN PRIVATE KEY-----\n'+'\n'.join(text[i:i+64] for i in range(0,len(text),64))+'\n-----END PRIVATE KEY-----'


class AppleLogin(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name).resolve()
        self.etc=self.root/'etc'
        self.etc.mkdir(mode=0o700)
        self.file=self.etc/'login.env'
        self.write(BASE)
        self.pem=fake_pem()
        self.values=dict(zip(m.NAMES,(CLIENT,TEAM,KEY_ID,self.pem)))
        self.key=self.root/('AuthKey_'+KEY_ID+'.p8')
        self.key.write_text(self.pem)
        self.key.chmod(0o600)

    def write(self,data):
        self.file.write_bytes(data)
        self.file.chmod(0o600)

    def update(self,values=None):
        return m.update(self.etc,values or self.values,uid=os.getuid(),owner=os.getuid())

    def refuse(self,text,values=None):
        before=self.file.read_bytes()
        with self.assertRaisesRegex(m.Refused,text) as caught:
            self.update(values)
        self.assertEqual(self.file.read_bytes(),before)
        self.assertEqual([p.name for p in self.etc.iterdir()],['login.env'])
        self.assertNotIn(self.pem.split('\n')[1],str(caught.exception))

    def run_main(self,*extra,key=None,**ids):
        args={'--key-file':str(key or self.key),'--client-id':CLIENT,'--team-id':TEAM,'--key-id':KEY_ID,**ids}
        out=io.StringIO()
        with contextlib.redirect_stdout(out):
            m.main([part for pair in args.items() for part in pair]+list(extra))
        return out.getvalue()

    def test_accepts_only_p256_pkcs8(self):
        self.assertEqual(m.clean_key(self.pem),self.pem+'\n')
        self.assertEqual(m.clean_key(self.pem.replace('\n','\r\n')),self.pem+'\n')
        lines=self.pem.split('\n')
        short='\n'.join([lines[0],base64.b64encode(base64.b64decode(''.join(lines[1:-1]))[:-3]).decode(),lines[-1]])
        for i,bad in enumerate(['',short,self.pem[:-40],self.pem.replace('PRIVATE','EC PRIVATE'),self.pem.replace('PRIVATE','ENCRYPTED PRIVATE'),self.pem+'\n'+self.pem,
                    fake_pem(curve='06052b81040022'),fake_pem(number=b'\0'*32),fake_pem(number=b'\xff'*32),fake_pem(number=b'\1'*31)]):
            with self.subTest(i),self.assertRaises(m.Refused):
                m.clean_key(bad)

    def test_default_checks_locally_and_sends_nothing(self):
        with patch.object(m.sp,'run',side_effect=AssertionError('no network')):
            out=self.run_main()
            self.assertIn('Nothing was sent',out)
            self.assertNotIn(self.pem.split('\n')[1],out)
            for ids in [{'--team-id':'team123456'},{'--key-id':'../../../et'},{'--client-id':'nodots'},{'--client-id':'a.b\nX=1'},{'--client-id':TEAM+'.app.x'}]:
                with self.assertRaises(m.Refused):
                    self.run_main('--apply',**ids)

    def test_key_file_must_be_private_owned_and_named_after_its_id(self):
        with self.assertRaisesRegex(m.Refused,'match --key-id'):
            self.run_main(**{'--key-id':'ZZZZZZZZZZ'})
        self.key.chmod(0o644)
        with self.assertRaisesRegex(m.Refused,'chmod 600'):
            self.run_main()
        self.key.chmod(0o600)
        (self.root/'links').mkdir()
        link=self.root/'links'/self.key.name
        link.symlink_to(self.key)
        with self.assertRaisesRegex(m.Refused,'symbolic link'):
            self.run_main(key=link)
        with self.assertRaisesRegex(m.Refused,'outside this repository'):
            self.run_main(key=Path(m.__file__).parent/self.key.name)

    def test_apply_sends_the_key_only_on_stdin(self):
        gcloud=self.root/'google-cloud-sdk/bin/gcloud'
        gcloud.parent.mkdir(parents=True)
        gcloud.touch()
        with patch.object(m.Path,'home',return_value=self.root),patch.object(m.sp,'run') as run:
            run.return_value.returncode=0
            self.run_main('--apply')
            (command,),options=run.call_args
            run.return_value.returncode=1
            with self.assertRaisesRegex(m.Refused,'Not confirmed'):
                self.run_main('--apply')
        body=self.pem.split('\n')[1]
        self.assertNotIn(body,' '.join(command)+json.dumps(options['env'])+json.dumps(dict(os.environ)))
        self.assertIn(body.encode(),options['input'])
        self.assertEqual(command[:8],[str(gcloud),*m.SSH[:7]])
        self.assertTrue(options['env']['CLOUDSDK_CONFIG'].endswith('gcloud-neko-studio'))
        # The program really starts from that stdin. Not root here, so it stops before /etc/neko.
        if os.geteuid():
            done=subprocess.run([sys.executable,'-I','-B','-c',m.BOOTSTRAP],input=options['input'],capture_output=True)
            self.assertEqual((done.returncode,done.stdout,done.stderr),(1,b'',b'Stopped: Needs root on the VM\n'))

    def test_adds_settings_atomically_and_keeps_every_other_line(self):
        old=self.file.stat().st_ino
        self.assertTrue(self.update())
        data=self.file.read_bytes()
        self.assertTrue(data.startswith(BASE+b'\nNEKO_APPLE_CLIENT_ID='))
        self.assertEqual(data.count(b'\n'),BASE.count(b'\n')+5)
        info=self.file.stat()
        self.assertNotEqual(info.st_ino,old)
        self.assertEqual((info.st_mode&0o777,info.st_uid),(0o600,os.getuid()))
        self.assertEqual([p.name for p in self.etc.iterdir()],['login.env'])
        # Again with the same values: no write.
        self.assertFalse(self.update())
        self.assertEqual(self.file.stat().st_ino,info.st_ino)

    @unittest.skipUnless(shutil.which('node'),'requires node')
    def test_studio_reads_the_saved_key(self):
        self.write(BASE)
        self.update()
        code=('const e=require("util").parseEnv(require("fs").readFileSync(process.argv[1],"utf8"));'
              'const k=require("crypto").createPrivateKey(e.NEKO_APPLE_PRIVATE_KEY.replaceAll("\\\\n","\\n"));'
              'console.log(k.asymmetricKeyDetails.namedCurve,e.NEKO_APPLE_CLIENT_ID,e.NEKO_APPLE_TEAM_ID,e.NEKO_APPLE_KEY_ID,e.NEKO_LOGIN_MASTER,e.NEKO_LOGIN_EMAILS)')
        out=subprocess.run(['node','-e',code,str(self.file)],check=True,capture_output=True,text=True).stdout
        self.assertEqual(out.split(),['prime256v1',CLIENT,TEAM,KEY_ID,'abab','a@b.test'])

    def test_refuses_other_apple_values_even_partial_or_empty(self):
        for line in [b'NEKO_APPLE_CLIENT_ID=app.other.web',b'NEKO_APPLE_TEAM_ID=',b'NEKO_APPLE_CLIENT_ID='+CLIENT.encode(),b'NEKO_APPLE_OTHER=1']:
            self.write(BASE+b'\n'+line+b'\n')
            self.refuse('already has other Apple settings')
        self.write(BASE)
        self.update()
        self.refuse('already has other',{**self.values,m.NAMES[3]:fake_pem()})

    def test_refuses_ambiguous_files(self):
        for extra,text in [(b'\nNEKO_LOGIN_MODE=google\n','more than once'),(b'\nX="open\nY=1"\n','multi-line'),(b'\nstray text\n','single-line setting'),
                           (b'\r\nX=1\n','control characters'),(b'\nX=\xff\n','UTF-8')]:
            self.write(BASE+extra)
            self.refuse(text)
        self.write(BASE.replace(b'=google\n',b'=password\n'))
        self.refuse('NEKO_LOGIN_MODE=google')
        self.write(BASE.replace(b'"abab"',b''))
        self.refuse('NEKO_LOGIN_MASTER')

    def test_refuses_unsafe_files_and_folders(self):
        self.file.chmod(0o640)
        self.refuse('0600')
        self.file.chmod(0o600)
        with self.assertRaisesRegex(m.Refused,'owned by UID'):
            m.update(self.etc,self.values,uid=os.getuid()+1,owner=os.getuid())
        with self.assertRaisesRegex(m.Refused,'settings folder'):
            m.update(self.etc,self.values,uid=os.getuid(),owner=os.getuid()+1)
        os.link(self.file,self.root/'second')
        self.refuse('one regular')
        (self.root/'second').unlink()
        self.etc.chmod(0o770)
        self.refuse('settings folder')
        self.etc.chmod(0o700)
        self.file.rename(self.root/'real')
        self.file.symlink_to(self.root/'real')
        self.refuse('is a link')

    def test_concurrent_changes_win(self):
        def edit(_):
            self.write(BASE+b'\nADDED=1\n')
            return 'x'
        with patch.object(m.secrets,'token_hex',side_effect=edit),self.assertRaisesRegex(m.Refused,'changed while'):
            self.update()
        self.assertEqual(self.file.read_bytes(),BASE+b'\nADDED=1\n')
        self.assertEqual([p.name for p in self.etc.iterdir()],['login.env'])
        import fcntl
        held=os.open(self.etc,os.O_RDONLY)
        self.addCleanup(os.close,held)
        fcntl.flock(held,fcntl.LOCK_EX)
        self.refuse('Another registration')

    def test_checks_the_target_vm(self):
        m.check_target('NEKO_DOMAIN=nekostudio.app\nSTUDIO_LOGIN="yes"\n')
        for text in ['','NEKO_DOMAIN=other.test\nSTUDIO_LOGIN=yes\n','NEKO_DOMAIN=nekostudio.app\nSTUDIO_LOGIN=no\n','NEKO_DOMAIN=nekostudio.app\nNEKO_DOMAIN=x\nSTUDIO_LOGIN=yes\n']:
            with self.assertRaises(m.Refused):
                m.check_target(text)


if __name__=='__main__':
    unittest.main()
