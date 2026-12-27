// Account workers have separate roots. Keep the CAS lock shared with production
// writes so a shot cannot disappear between validation and commit.
import {lstat, mkdir, open, readFile, realpath, rename, rm, rmdir, writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {generatedAsset} from './asset-paths.mjs';
import {sameOriginJson} from './director.mjs';
import {readSavedProduction, planRevision} from './production-projects.mjs';

const failure = (status, publicCode) => Object.assign(Error(publicCode), {status, publicCode});
const invalid = () => { throw failure(400, 'invalid'); };
const stale = () => { throw failure(409, 'stale'); };
const record = x => !!x && typeof x === 'object' && !Array.isArray(x);
const unique = xs => Array.isArray(xs) && new Set(xs).size === xs.length;
const kinds = ['character', 'product', 'location', 'prop'];
const validPath = p => typeof p === 'string' && p.length <= 512 &&
  (/^uploads\/[^/\\\x00-\x1f]+\.(png|jpe?g|webp|gif|avif)$/i.test(p) && !p.includes('..') ||
   generatedAsset(p) && /\.(png|jpe?g|webp|gif)$/i.test(p));
const validAsset = a => record(a) && validPath(a.path) && kinds.includes(a.kind) &&
  typeof a.note === 'string' && a.note.length <= 280;
const shotIds = saved => new Set(saved?.production.scenes.flatMap(s => s.shots.map(x => x.id)).filter(id => id !== '_draft'));
const empty = () => ({version:0, imported:false, assets:[], bindings:{}});
const maxBytes = 1_000_000;

async function project(root, id) {
  const base = path.join(await realpath(root), '.working_dir', id);
  if (await realpath(base) !== base) throw failure(409, 'workspace');
  const dir = path.join(base, 'production');
  const st = await lstat(dir).catch(e => { if (e.code !== 'ENOENT') throw e; });
  if (st && !st.isDirectory()) throw failure(409, 'workspace');
  return {base, dir, file:path.join(dir, 'shot-references.json')};
}

export async function withProductionLock(root, id, work) {
  const paths = await project(root, id);
  try { await mkdir(paths.dir, {mode:0o700}); }
  catch (e) { if (e.code !== 'EEXIST') throw e; }
  if (await realpath(paths.dir) !== paths.dir) throw failure(409, 'workspace');
  const lock = path.join(paths.dir, '.production.lock');
  try { await mkdir(lock, {mode:0o700}); }
  catch (e) { if (e.code === 'EEXIST') throw failure(409, 'conflict'); throw e; }
  try { return await work(paths); }
  finally { await rmdir(lock); }
}

async function readState(file) {
  const st = await lstat(file).catch(e => { if (e.code !== 'ENOENT') throw e; });
  if (!st) return empty();
  if (!st.isFile() || st.nlink !== 1 || st.size > maxBytes) throw failure(409, 'storage');
  const raw = await readFile(file, 'utf8');
  let s;
  try { s = JSON.parse(raw); } catch { throw failure(409, 'storage'); }
  if (!Number.isSafeInteger(s?.version) || s.version < 1 || typeof s.imported !== 'boolean' ||
      !Array.isArray(s.assets) || s.assets.length > 48 || !s.assets.every(validAsset) ||
      !unique(s.assets.map(a => a.path)) || !record(s.bindings) ||
      !Object.values(s.bindings).every(xs => unique(xs) && xs.length <= 9 && xs.every(validPath)))
    throw failure(409, 'storage');
  return s;
}

// Inspect a bounded header, including for tray-only formats that cannot be sent
// to the paid provider. shotInputs separately checks its own size/type limits.
async function image(base, name) {
  if (!validPath(name)) return false;
  const file = path.join(base, name);
  try {
    if (await realpath(file) !== file) return false;
    const st = await lstat(file);
    if (!st.isFile() || st.nlink !== 1 || st.size < 16) return false;
    const handle = await open(file, 'r');
    try {
      const b = Buffer.alloc(32);
      await handle.read(b, 0, b.length, 0);
      const tag = (start,end) => b.toString('latin1', start, end);
      switch (path.extname(file).toLowerCase()) {
        case '.png': return b.subarray(0,8).toString('hex') === '89504e470d0a1a0a' && tag(12,16) === 'IHDR';
        case '.jpg': case '.jpeg': {
          const tail = Buffer.alloc(2);
          await handle.read(tail, 0, 2, st.size - 2);
          return b.readUIntBE(0,3) === 0xffd8ff && tail.readUInt16BE() === 0xffd9;
        }
        case '.webp': return tag(0,4) === 'RIFF' && tag(8,12) === 'WEBP';
        case '.gif': return /^GIF8[79]a$/.test(tag(0,6));
        case '.avif': return tag(4,8) === 'ftyp' && ['avif','avis'].includes(tag(8,12));
      }
    } finally { await handle.close(); }
  } catch (e) {
    if (['ENOENT','ENOTDIR','ELOOP'].includes(e.code)) return false;
    throw e;
  }
}

async function change(base, saved, current, body) {
  const {action, version, assets, bindings, from, to, shots} = body;
  const importing = action === 'import';
  if (importing && current.imported) return current;
  if (importing && (!Array.isArray(assets) || !record(bindings))) invalid();
  if (version !== current.version) throw failure(409, 'conflict');
  const ids = shotIds(saved);
  const checked = new Map();
  async function available(p) {
    if (!checked.has(p)) checked.set(p,await image(base,p));
    return checked.get(p);
  }
  const tray = new Map(current.assets.map(a => [a.path, a]));
  const links = new Map(Object.entries(current.bindings));
  if (action === 'replace') {
    if (!unique(shots) || !shots.length || !tray.has(to) || !await available(to)) invalid();
    for (const id of shots) {
      const paths = links.get(id);
      if (!ids.has(id) || !paths?.includes(from) || paths.includes(to)) invalid();
      links.set(id, paths.map(p => p === from ? to : p));
    }
  } else {
    if ((!importing && action !== 'save') || (assets === undefined && bindings === undefined) ||
        (assets !== undefined && !Array.isArray(assets)) || (bindings !== undefined && !record(bindings))) invalid();
    if (assets && assets.length > 48 && !importing) invalid();
    if (assets && !importing) tray.clear();
    for (const item of (assets ?? []).slice(0,48)) {
      if (!validAsset(item) || tray.has(item.path) || tray.size >= 48 || !await available(item.path)) {
        if (importing) continue;
        invalid();
      }
      const {path,kind,note} = item;
      tray.set(path,{path,kind,note});
    }
    for (const [id, paths] of Object.entries(bindings ?? {})) {
      if (importing && (links.has(id) || !ids.has(id) || !Array.isArray(paths))) continue;
      if (!ids.has(id) || (!importing && (!unique(paths) || paths.length > 9))) invalid();
      const next = [];
      for (const p of paths) {
        if (importing && next.length === 9) break;
        if (importing && next.includes(p)) continue;
        if (!tray.has(p) || !await available(p)) {
          if (importing) continue;
          invalid();
        }
        next.push(p);
      }
      if (!importing || next.length) links.set(id,next);
    }
  }
  const result = {version, imported:current.imported || importing,
    assets:[...tray.values()], bindings:Object.fromEntries(links)};
  if (JSON.stringify(result) !== JSON.stringify(current)) result.version++;
  return result;
}

export function createShotReferences({root, exists, readBody, send}) {
  return async (req,res,url) => {
    res.setHeader('Cache-Control','private, no-store');
    const id = url.searchParams.get('session');
    try {
      if (!id || !/^[A-Za-z0-9][A-Za-z0-9-]{0,95}$/.test(id) || !await exists(id)) throw failure(404,'project');
      if (req.method === 'GET') return send(res,200,await readState((await project(root,id)).file));
      if (req.method !== 'POST' || req.headers.origin !== url.origin || !sameOriginJson(req.headers,url.origin))
        throw failure(403,'origin');
      let body;
      try { body = JSON.parse((await readBody(req,maxBytes)).toString()); } catch { invalid(); }
      if (!record(body) || !Number.isSafeInteger(body.version)) invalid();
      const state = await withProductionLock(root,id,async ({base,file}) => {
        const current = await readState(file);
        const next = await change(base,await readSavedProduction(root,id),current,body);
        if (next.version === current.version) return current;
        const bytes = JSON.stringify(next);
        if (Buffer.byteLength(bytes) > maxBytes || !Number.isSafeInteger(next.version)) invalid();
        const tmp = file + '.' + randomUUID();
        try {
          await writeFile(tmp,bytes,{flag:'wx',mode:0o600});
          await rename(tmp,file);
        } finally { await rm(tmp,{force:true}); }
        return next;
      });
      return send(res,200,state);
    } catch (e) { return send(res,e.status ?? e.statusCode ?? 500,{error:e.publicCode ?? 'storage'}); }
  };
}

// Bind tickets to the production file incarnation too. saveProduction uses
// atomic replacement, so even restoring an old plan invalidates prior reviews.
export async function approvalRevision(root, {session,shot,referenceVersion,references = []}) {
  const {file,dir} = await project(root,session);
  const state = await readState(file);
  const saved = await readSavedProduction(root,session);
  if (shot !== undefined) {
    if ((saved || state.version) && !shotIds(saved).has(shot)) stale();
    if ((state.version || referenceVersion !== undefined) && referenceVersion !== state.version) stale();
    if (state.version) {
      const paths = Object.hasOwn(state.bindings,shot) ? state.bindings[shot] : [];
      if (!Array.isArray(references) || references.length !== paths.length) stale();
      for (const [index,p] of paths.entries()) {
        const asset = state.assets.find(a => a.path === p);
        const ref = references[index];
        if (!asset || ref?.path !== p || ref.kind !== asset.kind || ref.note !== asset.note) stale();
      }
    }
  }
  const stat = saved && await lstat(path.join(dir,'production.json'),{bigint:true});
  return JSON.stringify([state.version,shot,saved && planRevision(saved.production),
    stat && String(stat.ino),stat && String(stat.ctimeNs)]);
}
