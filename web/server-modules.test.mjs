import {readFile, readdir} from 'node:fs/promises';
import {builtinModules} from 'node:module';
import ts from 'typescript';
import {expect, it} from 'vitest';
import {SERVER_PACKAGES, closure} from './server-modules.mjs';

const here = new URL('./', import.meta.url);

it('names every package that server code loads in the image', async () => {
  const used = new Set();
  // Vite only runs with --dev, and Pi only in the personal Studio, which installs it itself.
  const elsewhere = ['vite', 'esbuild', '@earendil-works/pi-coding-agent'];
  for (const dir of ['', 'db/', 'publishing/'])
    for (const name of await readdir(new URL(dir || './', here))) {
      if (!name.endsWith('.mjs') || name.endsWith('.test.mjs')) continue;
      const code = await readFile(new URL(dir + name, here), 'utf8');
      for (const {fileName: spec} of ts.preProcessFile(code, true, true).importedFiles) {
        if (/^[./]|^node:/.test(spec) || builtinModules.includes(spec)) continue;
        used.add(spec.split('/').slice(0, spec[0] === '@' ? 2 : 1).join('/'));
      }
    }
  expect([...used].filter(n => !elsewhere.includes(n)).sort()).toEqual(SERVER_PACKAGES);
});

it('follows dependencies the way Node finds them', async () => {
  const lock = {packages: {'': {}, 'node_modules/a': {dependencies: {b: '1', c: '1'}}, 'node_modules/b': {}, 'node_modules/a/node_modules/b': {dependencies: {c: '1'}},
    'node_modules/c': {optionalDependencies: {d: '1'}}, 'node_modules/d': {}}};
  expect(closure(lock, ['a'])).toEqual(['node_modules/a', 'node_modules/a/node_modules/b', 'node_modules/c']);
  expect(() => closure(lock, ['z'])).toThrow('z');
  const real = closure(JSON.parse(await readFile(new URL('package-lock.json', here), 'utf8')));
  expect(real).toContain('node_modules/pg-protocol');
  expect(real).not.toContain('node_modules/react');
});
