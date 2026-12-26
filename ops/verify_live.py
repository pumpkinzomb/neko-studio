"""Confirm the tested main revision on the public origin, without VM credentials."""
import http.client
import re
import sys
import time


def fetch(host, path, accept='text/plain'):
    conn = http.client.HTTPSConnection(host, timeout=10)
    try:
        conn.request('GET', path, headers={'Accept':accept, 'User-Agent':'neko-studio-release-check',
                                           'Cache-Control':'no-cache'})
        res = conn.getresponse()
        return res.status, res.getheader('X-Studio-Revision'), res.read(128).strip()
    finally:
        conn.close()


def wake(revision, key, post=None):
    """Signal the VM again. Never fails the check: the VM timer stays the fallback."""
    import hashlib, hmac
    body = f'{int(time.time())}:{revision}'.encode()
    headers = {'X-Studio-Signature': hmac.new(key.strip().encode(), body, hashlib.sha256).hexdigest(),
               'Content-Length': str(len(body)), 'User-Agent': 'neko-studio-release-check'}
    try:
        if post:
            return post(body, headers)
        conn = http.client.HTTPSConnection('nekostudio.app', timeout=8)
        try:
            conn.request('POST', '/ops/studio-wake', body=body, headers=headers)
            return conn.getresponse().status
        finally:
            conn.close()
    except (OSError, http.client.HTTPException):
        return None


def check(revision, timeout=1440, sleep=time.sleep, clock=time.monotonic, again=None, every=40, most=3):
    if not re.fullmatch('[a-f0-9]{40}', revision):
        raise ValueError('Expected full commit SHA')
    deadline = clock() + timeout
    matches = attempts = 0
    asked = clock()
    while clock() < deadline:
        attempts += 1
        try:
            if attempts % 3 == 1:
                status, _, head = fetch('api.github.com', '/repos/pumpkinzomb/neko-studio/commits/main',
                                        'application/vnd.github.sha')
                if status == 200 and re.fullmatch(b'[a-f0-9]{40}', head) and head != revision.encode():
                    return 'Superseded by newer main; not verified as live.'
            status, actual, body = fetch('nekostudio.app', '/healthz')
            good = status == 200 and body == b'ok' and actual == revision
            matches = matches + 1 if good else 0
            if matches >= 2:
                return f'Live: https://nekostudio.app/healthz — HTTP 200 twice, revision `{revision}`.'
        except (OSError, http.client.HTTPException):
            matches = 0
        # A signal sent while a sync was running is lost: ask again, a few times only. Each signal can start
        # a full sync (backup, switch, roll back), so a release that cannot go live is left to the timer.
        if again and most > 0 and not matches and clock() - asked >= every:
            asked = clock()
            most -= 1
            again()
        sleep(5 if matches else 10)
    raise SystemExit('VM sync not confirmed: check release health and the sync timer. No forced deployment.')


if __name__ == '__main__':
    import os
    key = os.environ.get('WAKE_KEY', '')
    print(check(sys.argv[1], again=(lambda: wake(sys.argv[1], key)) if key else None))
