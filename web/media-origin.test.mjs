import {afterEach, expect, it} from 'vitest';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createMediaSigner, serveMedia} from './media-origin.mjs';

const cleanup = [];
afterEach(async () => { for (const fn of cleanup.splice(0).reverse()) await fn(); });

it('keeps signed browser URLs working and seals MCP links so they name neither project nor file', () => {
  let clock = 1_800_000_000_000;
  const signer = createMediaSigner({key: randomBytes(32), origin: 'https://media.example', now: () => clock});
  const signed = new URL(signer.sign('alice', 'proj-1', 'uploads/clip.mp4'));
  expect(signed.searchParams.get('path')).toBe('uploads/clip.mp4');
  expect(signer.verify(signed)).toEqual({account: 'alice', session: 'proj-1', path: 'uploads/clip.mp4'});

  const sealed = new URL(signer.seal('alice', 'proj-1', 'uploads/clip.mp4'));
  expect(sealed.origin + sealed.pathname).toBe('https://media.example/media/alice');
  expect([...sealed.searchParams.keys()]).toEqual(['t']);
  expect(sealed.href).not.toMatch(/proj-1|uploads|clip/);
  expect(signer.verify(sealed)).toEqual({account: 'alice', session: 'proj-1', path: 'uploads/clip.mp4'});
  // Each link is fresh.
  expect(signer.seal('alice', 'proj-1', 'uploads/clip.mp4')).not.toBe(sealed.href);

  const token = sealed.searchParams.get('t');
  const other = new URL(sealed); other.pathname = '/media/bobby';
  expect(signer.verify(other)).toBeNull();
  const flipped = new URL(sealed);
  flipped.searchParams.set('t', token.slice(0, 20) + (token[20] === 'A' ? 'B' : 'A') + token.slice(21));
  expect(signer.verify(flipped)).toBeNull();
  const extra = new URL(sealed); extra.searchParams.set('path', '../../etc/passwd');
  expect(signer.verify(extra)).toBeNull();
  expect(createMediaSigner({key: randomBytes(32), origin: 'https://media.example'}).verify(sealed)).toBeNull();
  expect(() => signer.seal('alice', '../x', 'a.mp4')).toThrow();

  clock += 11 * 60_000;
  expect(signer.verify(sealed)).toBeNull();
});

it('serves a sealed link from the account work folder', async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'media-origin-'));
  cleanup.push(() => rm(base, {recursive: true, force: true}));
  const home = path.join(base, 'alice', 'work');
  await mkdir(path.join(home, '.working_dir', 'proj-1', 'uploads'), {recursive: true});
  await writeFile(path.join(home, '.working_dir', 'proj-1', 'uploads', 'clip.mp4'), 'video-bytes');
  let origin = '';
  const signer = createMediaSigner({key: randomBytes(32), origin: () => origin});
  const server = createServer((req, res) => void serveMedia(req, res, new URL(req.url, origin),
    {signer, workHome: (name) => path.join(base, name, 'work'), appOrigin: 'https://app.example'}));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  cleanup.push(() => server.close());
  origin = 'http://127.0.0.1:' + server.address().port;

  const ok = await fetch(signer.seal('alice', 'proj-1', 'uploads/clip.mp4'));
  expect(ok.status).toBe(200);
  expect(await ok.text()).toBe('video-bytes');
  expect((await fetch(signer.sign('alice', 'proj-1', 'uploads/clip.mp4'))).status).toBe(200);
  expect((await fetch(signer.seal('alice', 'proj-1', 'uploads/missing.mp4'))).status).toBe(404);
  expect((await fetch(origin + '/media/alice?t=' + 'A'.repeat(60))).status).toBe(403);
});
