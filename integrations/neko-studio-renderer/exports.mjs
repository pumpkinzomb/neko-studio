// Which saved timeline revision each render on this computer came from. A video file cannot
// say this itself, so it is written down when the file is made and the bytes are checked again
// before use. One private file per render under <renderer home>/exports/<project>/: the renderer
// and a personal Studio can both add records without rewriting a shared file, and nothing is
// left in the creator's folders. Records hold disk paths and never leave this computer.
import {randomBytes} from 'node:crypto';
import {lstat, open, readFile, readdir, realpath} from 'node:fs/promises';
import path from 'node:path';
import {fingerprint, mediaId, writePrivateJson} from './media.mjs';

const PROJECT = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/;
const HASH = /^local\/([a-f0-9]{64})\.mp4$/;
const folder = (p, project) => {
  if (typeof project !== 'string' || !PROJECT.test(project)) throw Error('Invalid project id');
  return path.join(p.home, 'exports', project);
};
const isRevision = (v) => Number.isSafeInteger(v) && v > 0;

/**
 * studio: origin of the Studio that holds the project (two Studios can number the same project differently).
 * revision: the saved revision the render was proven to come from, or null when Studio could not tell.
 * partial: only a range of the timeline was rendered.
 * contentId: when the caller has just hashed this file.
 */
export async function recordExport(p, {project, studio, revision, partial = false, preview = false, format = '', file, contentId, captions}, now = Date.now) {
  const saved = await realpath(file), completedAt = now();
  const record = {version: 1, project, studio, revision: isRevision(revision) ? revision : null, partial, preview, format,
    contentId: contentId ?? await mediaId(saved), name: path.basename(saved), file: saved, completedAt: new Date(completedAt).toISOString(),
    ...(captions ? {captions} : {})};
  await writePrivateJson(path.join(folder(p, project), completedAt + '-' + randomBytes(4).toString('hex') + '.json'), record);
  return record;
}

const usable = (r, {project, studio, revision}) => r?.version === 1 && r.project === project && r.studio === studio &&
  isRevision(revision) && r.revision === revision && r.partial === false && HASH.test(r.contentId) &&
  typeof r.file === 'string' && path.isAbsolute(r.file) && Number.isFinite(Date.parse(r.completedAt));

/** The most recent whole render of exactly this revision whose bytes are still the ones recorded, or null. */
export async function findExport(p, wanted) {
  const dir = folder(p, wanted.project), records = [];
  for (const name of await readdir(dir).catch(() => [])) {
    if (!name.endsWith('.json')) continue;
    const record = await readFile(path.join(dir, name), 'utf8').then(JSON.parse).catch(() => null);
    if (usable(record, wanted)) records.push(record);
  }
  records.sort((a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt));
  for (const record of records) {
    try {
      if (!(await lstat(record.file)).isFile() || await realpath(record.file) !== record.file) continue;
      const handle = await open(record.file, 'r');
      try { if ((await fingerprint(handle, true)).hex === HASH.exec(record.contentId)[1]) return record; }
      finally { await handle.close(); }
    } catch { /* moved or unreadable: try the one before */ }
  }
  return null;
}
