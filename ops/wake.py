"""Loopback wake only; the existing sync independently validates main and digest."""
import hashlib, hmac, os, re, time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path


def valid(body, signature, secret, now):
    if len(secret)<32 or not re.fullmatch(rb'[0-9]{10}:[a-f0-9]{40}',body):
        return False
    expected=hmac.new(secret,body,hashlib.sha256).hexdigest()
    return abs(now-int(body[:10]))<=90 and hmac.compare_digest(expected.encode(),signature.encode())


def again(last, body, now, pause=20):
    # A signal that arrived while a sync was running is lost; the same release may ask again after a pause.
    return last is None or last[0]!=body or now-last[1]>=pause


class Wake(BaseHTTPRequestHandler):
    def do_POST(self):
        if self.path!='/ops/studio-wake' or self.headers.get('Content-Length')!='51' or self.headers.get('Transfer-Encoding'):
            return self.send_error(400)
        body=self.rfile.read(51)
        if not valid(body,self.headers.get('X-Studio-Signature',''),self.server.secret,time.time()):
            return self.send_error(403)
        now=time.time()
        if again(self.server.last,body[11:],now):
            Path('/run/neko-wake/request').touch()
            self.server.last=(body[11:],now)
        self.send_response(202)
        self.end_headers()


if __name__=='__main__':
    import socket
    socket.setdefaulttimeout(5)
    with HTTPServer(('127.0.0.1',4188),Wake) as server:
        server.secret=(Path(os.environ['CREDENTIALS_DIRECTORY'])/'wake').read_bytes().strip()
        server.last=None
        server.serve_forever()
