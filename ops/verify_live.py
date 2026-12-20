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


def check(revision, timeout=1440, sleep=time.sleep, clock=time.monotonic):
    if not re.fullmatch('[a-f0-9]{40}', revision):
        raise ValueError('Expected full commit SHA')
    deadline = clock() + timeout
    matches = attempts = 0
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
        sleep(10 if matches else 40)
    raise SystemExit('VM sync not confirmed: check release health and the sync timer. No forced deployment.')


if __name__ == '__main__':
    print(check(sys.argv[1]))
