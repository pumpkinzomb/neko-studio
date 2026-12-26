// Mirror the runtime modules selected by .dockerignore. Never copy local state.
import {cp,copyFile, mkdir, readdir, symlink} from 'node:fs/promises';
import path from 'node:path';

export async function installRuntime(source, client) {
  for (const dir of ['', 'publishing', 'db', 'db/migrations']) {
    const destination = path.join(client, dir);
    await mkdir(destination, {recursive:true});
    const entries = await readdir(path.join(source, dir), {withFileTypes:true});
    for (const file of entries) {
      if (!file.isFile() || file.name.startsWith('.') || file.name.endsWith('.test.mjs')) continue;
      if (!file.name.endsWith(dir === 'db/migrations' ? '.sql' : '.mjs')) continue;
      await copyFile(path.join(source,dir,file.name), path.join(destination,file.name));
    }
  }
  await cp(path.join(source,'video-library'),path.join(client,'video-library'),{recursive:true});
  await symlink(path.join(source,'node_modules'),path.join(client,'node_modules'),'junction');
}
