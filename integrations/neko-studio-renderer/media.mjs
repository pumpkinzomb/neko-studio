// Media for render jobs, always by content id: `local/<sha256><ext>`, where the
// hash is SHA-256 over the SHA-256 of each 4 MiB block (same as
// agent_runtime.local_render.media_id, the browser's localMedia.localId and the
// account server's render-jobs.mjs). A path written in a recipe is never opened.
import {createHash, randomBytes, webcrypto} from 'node:crypto';
import {chmod, lstat, mkdir, open, readdir, readFile, rename, stat, unlink, utimes} from 'node:fs/promises';
import path from 'node:path';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {Transform} from 'node:stream';
import {createWriteStream} from 'node:fs';

const BLOCK = 4 * 1024 * 1024;
export const MEDIA_EXT = /\.(mp4|mov|m4v|webm|png|jpe?g|gif|webp|mp3|wav|aac|m4a|ogg|flac)$/i;
export const MEDIA_ID = /^local\/([a-f0-9]{64})(\.(?:mp4|mov|m4v|webm|png|jpe?g|gif|webp|mp3|wav|aac|m4a|ogg|flac))$/;
const MAX_DEPTH = 12;
const MAX_FILES = 200_000;
export const MAX_DOWNLOAD_BYTES = 16 * 1024 ** 3;

export class MediaError extends Error {
  constructor(code, message, missing = []) { super(message); this.code = code; this.missing = missing; }
}

// Keep only leaf digests in memory. This is a hint for playback, never
// authority for export: each emitted block and final render are verified.
const fingerprints = new Map();
let leafCount = 0;
const maxLeaves = 32768;
function stamp(s) {
  return [s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs].join(':');
}
// Blocks are hashed off the main thread, a few at a time, so a large original takes less time and
// heartbeats and playback go on meanwhile. Memory stays at HASH_WORKERS blocks (twice, while hashing).
const HASH_WORKERS=3;
/** `whole`: also the plain SHA-256 of the file, from the same read. */
export async function fingerprint(handle, reuse=false, {whole=false}={}) {
  const key=stamp(await handle.stat({bigint:true}));
  const cached=fingerprints.get(key);
  if(reuse && cached){
    fingerprints.delete(key);fingerprints.set(key,cached);
    return cached;
  }
  const size=Number(key.split(':')[2]), leaves=new Array(Math.ceil(size/BLOCK));
  const plain=whole?createHash('sha256'):null;
  let next=0, turn=Promise.resolve();
  const work=async()=>{
    const buffer=Buffer.allocUnsafe(Math.min(BLOCK,size));
    while(next<leaves.length){
      const i=next++, before=turn;
      let read;
      turn=new Promise(done=>{read=done}); // the plain hash takes the blocks in order
      try{
        const at=i*BLOCK, wanted=Math.min(BLOCK,size-at);
        let filled=0;
        while(filled<wanted){
          const {bytesRead}=await handle.read(buffer,filled,wanted-filled,at+filled);
          if(!bytesRead)throw Error('Original changed during scan');
          filled+=bytesRead;
        }
        const block=buffer.subarray(0,filled);
        const leaf=webcrypto.subtle.digest('SHA-256',block);
        if(plain){await before;plain.update(block)}
        leaves[i]=Buffer.from(await leaf);
      }finally{read()}
    }
  };
  const failed=(await Promise.allSettled(Array.from({length:Math.min(HASH_WORKERS,leaves.length)},work))).find(r=>r.status==='rejected');
  if(failed)throw failed.reason;
  if(stamp(await handle.stat({bigint:true}))!==key)throw Error('Original changed during scan');
  const outer=createHash('sha256');
  for(const leaf of leaves)outer.update(leaf);
  const result={hex:outer.digest('hex'),leaves};
  if(leaves.length && leaves.length<=maxLeaves){
    leafCount-=fingerprints.get(key)?.leaves.length??0;
    fingerprints.delete(key);
    fingerprints.set(key,result);leafCount+=leaves.length;
    while(leafCount>maxLeaves||fingerprints.size>128){
      const oldest=fingerprints.keys().next().value;
      leafCount-=fingerprints.get(oldest).leaves.length;
      fingerprints.delete(oldest);
    }
  }
  return plain?{...result,sha256:plain.digest('hex')}:result;
}

/**
 * The stamp under which this process hashed the bytes of `file` to `id`, or null when it has not or the
 * file changed since. A tool started for the same call can accept that instead of reading everything again.
 */
export async function verifiedStamp(file,id){
  try{
    const info=await lstat(file,{bigint:true}),key=stamp(info);
    return info.isFile()&&path.extname(file).toLowerCase()===path.extname(id)&&fingerprints.get(key)?.hex===id.slice(6,70)?key:null;
  }catch{return null}
}

/** Content id of `file`. `ext` defaults to the file's own extension, lowercased. */
export async function mediaId(file, ext = path.extname(file)) {
  const handle = await open(file, 'r');
  try {
    return 'local/' + (await fingerprint(handle)).hex + ext.toLowerCase();
  } finally {
    await handle.close();
  }
}

/** Content id and plain SHA-256 of `file` from one read. */
export async function hashes(file) {
  const handle = await open(file, 'r');
  try {
    const {hex, sha256} = await fingerprint(handle, false, {whole: true});
    return {id: 'local/' + hex + path.extname(file).toLowerCase(), sha256};
  } finally {
    await handle.close();
  }
}

async function* walk(dir, depth, budget) {
  if (depth > MAX_DEPTH) return;
  let entries;
  try { entries = await readdir(dir, {withFileTypes: true}); } catch { return; }
  for (const entry of entries) {
    if (entry.name.startsWith('.') || budget.left <= 0) continue;
    const full = path.join(dir, entry.name);
    // Never follow links: a folder may only contribute files that are really inside it.
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) yield* walk(full, depth + 1, budget);
    else if (entry.isFile() && MEDIA_EXT.test(entry.name)) { budget.left--; yield full; }
  }
}

/**
 * Finds the wanted content ids in the user's folders. The index file caches
 * ids by path + size + mtime, so unchanged files are hashed once.
 * Only files whose extension matches a wanted id are hashed.
 * Returns Map(id -> absolute path).
 */
export async function findInFolders(folders, wanted, {indexFile} = {}) {
  const found = new Map();
  if (!wanted.size) return found;
  const exts = new Set([...wanted].map((id) => path.extname(id)));
  let index = {};
  if (indexFile) {
    try {
      const value = JSON.parse(await readFile(indexFile, 'utf8'));
      if (value && typeof value === 'object' && value.version === 1 && value.files && typeof value.files === 'object') index = value.files;
    } catch { /* rebuild */ }
  }
  const next = {};
  const budget = {left: MAX_FILES};
  for (const folder of folders) {
    for await (const file of walk(folder, 0, budget)) {
      const ext = path.extname(file).toLowerCase();
      const cached = index[file];
      let info;
      try { info = await stat(file); } catch { continue; }
      if (!info.size) continue;
      let id = cached && cached.size === info.size && cached.mtimeMs === info.mtimeMs && cached.ctimeMs === info.ctimeMs && cached.ino === info.ino && cached.dev === info.dev ? cached.id : null;
      if (!id && exts.has(ext)) {
        try { id = await mediaId(file); } catch { continue; }
      }
      if (id) {
        next[file] = {size: info.size, mtimeMs: info.mtimeMs, ctimeMs: info.ctimeMs, ino: info.ino, dev: info.dev, id};
        if (wanted.has(id) && !found.has(id)) found.set(id, file);
      }
    }
  }
  if (indexFile) await writePrivateJson(indexFile, {version: 1, files: next}).catch(() => {});
  return found;
}

export async function writePrivateJson(file, value) {
  await mkdir(path.dirname(file), {recursive: true, mode: 0o700});
  const temp = `${file}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  const handle = await open(temp, 'wx', 0o600);
  try {
    await handle.writeFile(JSON.stringify(value) + '\n');
    await handle.sync();
  } finally {
    await handle.close();
  }
  try { await rename(temp, file); } catch (e) { await unlink(temp).catch(() => {}); throw e; }
}

const allowedUrl = (value) => {
  try {
    const url = new URL(value);
    if (url.username || url.password) return false;
    return url.protocol === 'https:' || (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname));
  } catch { return false; }
};

/**
 * Server media: downloads `url` into the content-addressed cache and checks
 * that the bytes hash to `id`. A cached file is trusted by name and size (it
 * was verified when written). Returns the cache path.
 */
export async function fetchToCache({id, url, bytes}, cacheDir, {fetchImpl = fetch} = {}) {
  const match = MEDIA_ID.exec(id);
  if (!match) throw new MediaError('invalid_recipe', 'Invalid media id');
  const [, hash, ext] = match;
  const target = path.join(cacheDir, hash + ext);
  const existing = await lstat(target).catch(() => null);
  if (existing?.isFile() && (!Number.isSafeInteger(bytes) || existing.size === bytes) && existing.size > 0) {
    await utimes(target, new Date(), new Date()).catch(() => {}); // most recently used
    return target;
  }
  if (!allowedUrl(url)) throw new MediaError('download_failed', 'Unexpected media URL');
  await mkdir(cacheDir, {recursive: true, mode: 0o700});
  await chmod(cacheDir, 0o700).catch(() => {});
  const temp = path.join(cacheDir, `.part-${randomBytes(8).toString('hex')}${ext}`);
  try {
    let res;
    try { res = await fetchImpl(url, {redirect: 'error'}); } catch (e) { throw new MediaError('download_failed', 'Download failed: ' + e.message); }
    if (res.status === 403) throw new MediaError('expired', 'Media URL expired');
    if (!res.ok || !res.body) throw new MediaError('download_failed', `Download failed (HTTP ${res.status})`);
    const limit = Number.isSafeInteger(bytes) && bytes > 0 ? bytes : MAX_DOWNLOAD_BYTES;
    let size = 0;
    const counter = new Transform({transform(chunk, _enc, done) {
      size += chunk.length;
      if (size > limit) return done(new MediaError('hash_mismatch', 'Media is larger than announced'));
      done(null, chunk);
    }});
    await pipeline(Readable.fromWeb(res.body), counter, createWriteStream(temp, {flags: 'wx', mode: 0o600}));
    if (Number.isSafeInteger(bytes) && size !== bytes) throw new MediaError('hash_mismatch', 'Media size does not match');
    if (await mediaId(temp, ext) !== id) throw new MediaError('hash_mismatch', 'Media content does not match its id');
    await rename(temp, target);
    return target;
  } catch (e) {
    await unlink(temp).catch(() => {});
    throw e instanceof MediaError ? e : new MediaError('download_failed', 'Download failed: ' + e.message);
  }
}

const CACHED = /^[a-f0-9]{64}\.[a-z0-9]{3,4}$/;
const PARTIAL = /^\.part-[a-f0-9]{16}\.[a-z0-9]{3,4}$/;
const STALE_PARTIAL_MS = 24 * 60 * 60 * 1000;
export const CACHE_BYTES = 20 * 1024 ** 3;

/**
 * Keeps the downloads folder within `limit` bytes: files that were used longest ago go first, and Studio
 * still has them. Never those in `keep` (the running job). Also removes downloads a crash left unfinished.
 * Only names this renderer gives are touched.
 */
export async function pruneCache(cacheDir, {keep = new Set(), limit = CACHE_BYTES, now = Date.now()} = {}) {
  const kept = [];
  let total = 0, removed = 0;
  for (const name of await readdir(cacheDir).catch(() => [])) {
    const file = path.join(cacheDir, name);
    const info = CACHED.test(name) || PARTIAL.test(name) ? await lstat(file).catch(() => null) : null;
    if (!info?.isFile()) continue;
    if (PARTIAL.test(name)) {
      if (now - info.mtimeMs > STALE_PARTIAL_MS) await unlink(file).then(() => { removed += info.size; }, () => {});
      continue;
    }
    total += info.size;
    if (!keep.has(file)) kept.push({file, size: info.size, used: info.mtimeMs});
  }
  for (const {file, size} of kept.sort((a, b) => a.used - b.used)) {
    if (total <= limit) break;
    await unlink(file).then(() => { total -= size; removed += size; }, () => {});
  }
  return removed;
}
