"""Network-free image integration test. Pipe into the image's Python; see docs/studio-container.md."""
import hashlib
from http.client import HTTPConnection
import io
import json
import os
import secrets
import sys
import tempfile
import subprocess
from ops.archive import pack, unpack
import time
from pathlib import Path
from urllib.parse import urlencode

from PIL import Image

local = sys.argv[1:] == ['--local']
if local:
    temp = tempfile.TemporaryDirectory(prefix='neko-smoke-')
    root = Path(temp.name)
else:
    root = Path('/data')
    assert os.getuid() == 10001 and os.getcwd() == '/app'
    assert not any(Path(p).exists() for p in ['.git', '.working_dir', '.vimax', 'configs/agent.local.yaml'])
    assert not list(Path('web').rglob('.env*'))
assert not list(root.iterdir()), 'Use only a fresh, empty, temporary data volume'
passphrase = secrets.token_hex(24)
password = urlencode({'name': 'alice', 'password': passphrase, 'confirm': passphrase, 'agree': 'yes'}).encode()
host = 'localhost:4174'


def http(route, method='GET', data=None, cookie='', site=None, expected=(200,), mime='application/json', to=None):
    site=site or host
    conn = HTTPConnection('127.0.0.1', to or port, timeout=60)
    try:
        if isinstance(data, dict):
            data = json.dumps(data).encode()
        conn.request(method, route, data, {'Host': site, 'Origin': scheme + site,
                                          'Content-Type': mime, 'Cookie': cookie})
        res = conn.getresponse()
        payload = res.read()
        if route == '/healthz' and os.environ.get('NEKO_BUILD_REVISION'):
            assert res.getheader('X-Studio-Revision') == os.environ['NEKO_BUILD_REVISION']
        assert res.status in expected, (route, res.status, payload[:110])
        if res.status == 302 and res.getheader('Location','').startswith('http://127.0.0.1:'):
            # Media lives on its own origin (a second loopback port here).
            target = res.getheader('Location')
            media_port = int(target.split('/')[2].split(':')[1])
            return http('/' + target.split('/', 3)[3], site=f'127.0.0.1:{media_port}', to=media_port)
        return payload, (res.getheader('Set-Cookie') or '').split(';')[0]
    finally:
        conn.close()


def start(home, domain=''):
    global scheme, host, port
    scheme = 'https://' if domain else 'http://'
    env = {k:os.environ[k] for k in ['HOME','PATH','VIMAX_PYTHON_CMD','LANG','NEKO_CONTAINER','NEKO_DATABASE_URL','NEKO_BUILD_REVISION'] if k in os.environ}
    env.update(NEKO_ACCOUNT_HOME=str(home), NEKO_DOMAIN=domain, NEKO_ACCOUNT_PORT='0' if local else '4174',
               NEKO_MEDIA_PORT='0' if local else '4175')
    if domain:
        env['NEKO_MEDIA_ORIGIN'] = 'https://media.' + domain
    else:
        # The smoke signs up through the local password form; the local default is now the Google landing.
        env['NEKO_LOGIN_MODE'] = 'password'
    app = subprocess.Popen(['node', 'web/accounts.mjs'],env=env,stdout=subprocess.PIPE,text=True)
    port=int(app.stdout.readline().strip().split(':')[-1])
    host=domain or f'localhost:{port}'
    return app


def domain_checks(home):
    # Production mode: one origin, Google landing only, old hosts redirect. No sign-in here.
    domain = 'studio.example.test'
    app = start(home, domain)
    try:
        http('/auth/create','POST',password,expected=(404,),mime='application/x-www-form-urlencoded')
        http('/',site='unrelated.example.test',expected=(403,))
        http('/x',site='id-0123456789abcdefghijklmnop.'+domain,expected=(301,))
        http('/api/sessions',expected=(401,))
        print('domain mode: single origin, no password sign-in, old hosts redirect OK',flush=True)
    finally:
        app.terminate()
        app.wait(timeout=10)


def run(home, mode):
    global clip, project, digest
    app = start(home)
    try:
        for _ in range(100):
            assert app.poll() is None, 'Gateway exited'
            try:
                assert http('/healthz', site=f'127.0.0.1:{port}')[0] == b'ok'
                break
            except ConnectionRefusedError:
                time.sleep(.1)
        else:
            raise RuntimeError('Gateway startup timeout')
        action = 'create' if mode == 'first' else 'login'
        cookie = http('/auth/' + action, 'POST', password, expected=(303,),
                      mime='application/x-www-form-urlencoded')[1]
        assert cookie
        http('/api/config', cookie='neko_session='+'0'*64, expected=(401,))
        http('/api/config', site=f'alice.localhost:{port}', cookie=cookie, expected=(301,))
        html=http('/',cookie=cookie)[0]
        assert b'/assets/' in html and b'neko-account' in html
        def api(route, method='GET', data=None):
            return json.loads(http('/api/' + route, method, data, cookie)[0])
        if mode == 'first':
            api('config', 'PUT', {'sections': {'llm': {'model':'smoke-test','api_key':secrets.token_hex(24)}}})
            project = api('agent/start','POST',{'newSession':True,'videoType':'film','projectName':'Offline film'})['sessionId']
            fields = dict.fromkeys('captions transitions look links music offset review layout'.split())
            fields['captions'] = '복원 확인'
            api('studio-edits','PUT',{'session':project,'revision':0,'data':{'work':'scene','fields':fields}})
            png = io.BytesIO()
            Image.new('RGB',(540,960),'navy').save(png,format='PNG')
            http('/api/uploads?session='+project+'&name=test.png','POST',png.getvalue(),cookie,
                 expected=(200,201),mime='image/png')
            shot = {'path':'uploads/test.png','startMs':0,'durationMs':1200,
                    'cues':[{'startMs':100,'endMs':1000,'text':'네코 스튜디오'}]}
            clip = api('cut','POST',{'sessionId':project,'portrait':True,'preview':True,
                        'shots':[shot],'transitions':[]})['url']
        profile = api('config')['sections']['llm']
        assert profile['has_api_key'] and not profile['api_key'] and profile['model']=='smoke-test'
        assert api('sessions')['sessions'][0]['sessionId'] == project
        snapshot = api('studio-edits?session='+project)
        assert snapshot['revision']==1 and snapshot['data']['fields']['captions']=='복원 확인'
        assert set(api('publishing/status')['channels'])=={'youtube','tiktok','instagram'}
        video = http(clip,cookie=cookie,expected=(200,302))[0]
        if mode=='first':
            digest = hashlib.sha256(video).digest()
            streams=json.loads(subprocess.check_output(['ffprobe','-v','error','-show_streams',
                               '-of','json','pipe:0'],input=video))['streams']
            assert {s['codec_name'] for s in streams} == {'h264','aac'}
            frame=next(s for s in streams if s['codec_type']=='video')
            assert (frame['width'],frame['height'])==(540,960)
            frames=subprocess.check_output(['ffmpeg','-v','error','-i','pipe:0','-vf','format=gray',
                                           '-f','rawvideo','pipe:1'],input=video)
            area=540*960
            assert len(frames)==36*area and max(frames[15*area:16*area])>200 and max(frames[-area:])<100
            print('H.264 540x960 / AAC / 36 frames / Korean subtitle visible then absent',flush=True)
        assert hashlib.sha256(video).digest()==digest
        print(mode, 'login, isolation, vault, PostgreSQL, project, media origin, MP4 checksum OK',flush=True)
    finally:
        app.terminate()
        app.wait(timeout=10)


run(root,'first')
run(root,'restart')
# All writers stopped. Archive into RAM; restore only this test's own newly created tree.
archive=io.BytesIO()
pack(root,archive)
archive.seek(0)
restored=root/'restore'
restored.mkdir(mode=0o700)
unpack(restored,archive)
try:
    unpack(restored,archive)
except ValueError:
    pass
else:
    raise AssertionError('Non-empty restore was not refused')
run(restored,'restore')
domain_checks(restored)
if local: temp.cleanup()
print('PASS:', 'local' if local else 'container', 'cold backup and restore')
