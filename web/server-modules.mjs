// Copies the packages the server loads while it runs, with what those need, out of a full install:
//   node server-modules.mjs <target node_modules>
// Everything else in package.json is for the browser and already inside the built app. Used by the Dockerfile.
import {cp, readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

export const SERVER_PACKAGES = ['jose', 'pdfjs-dist', 'pg', 'yaml'];

/** Install paths (as in package-lock.json) of `names` and everything they depend on. */
export function closure(lock, names = SERVER_PACKAGES) {
  const found = new Set();
  const add = (name, from) => {
    // Node looks next to the package that asks first, then in every folder above it.
    for (let at = from; ; at = at.slice(0, Math.max(0, at.lastIndexOf('/node_modules/')))) {
      const key = (at ? at + '/' : '') + 'node_modules/' + name;
      if (lock.packages[key]) {
        if (!found.has(key)) { found.add(key); for (const next of Object.keys(lock.packages[key].dependencies ?? {})) add(next, key); }
        return;
      }
      if (!at) throw Error('Not in package-lock.json: ' + name);
    }
  };
  for (const name of names) add(name, '');
  return [...found].sort();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const web = path.dirname(fileURLToPath(import.meta.url)), target = path.resolve(process.argv[2]);
  const paths = closure(JSON.parse(await readFile(path.join(web, 'package-lock.json'), 'utf8')));
  for (const each of paths) await cp(path.join(web, each), path.join(target, each.slice('node_modules/'.length)), {recursive: true, filter: file => !file.endsWith('.map')});
  console.log('Server packages: ' + paths.map(p => p.slice('node_modules/'.length)).join(', '));
}
