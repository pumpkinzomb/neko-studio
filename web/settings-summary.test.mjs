// Account-worker mode: the vault is unlocked once per process, so this lives in its own file.
import {mkdtemp, mkdir, readFile, rm} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import {afterAll, expect, it} from 'vitest';

process.env.NEKO_SOCKET = 'test.sock';
const {readAgentConfig, saveAgentConfig, unlockAccount} = await import('./config-store.mjs');
const {readSettingsSummary} = await import('./settings-summary.mjs');
unlockAccount(randomBytes(32).toString('hex'));
const root = await mkdtemp(path.join(os.tmpdir(), 'vimax-summary-'));
afterAll(() => rm(root, {recursive: true, force: true}));

it('an unlocked account worker keeps a key-free settings summary for MCP on read and save', async () => {
  await mkdir(path.join(root, 'configs'), {recursive: true});
  expect(readSettingsSummary(root)).toBeNull();
  await readAgentConfig(root);
  expect(readSettingsSummary(root)).toMatchObject({roles: {llm: {hasApiKey: false}}});
  await saveAgentConfig(root, {sections: {llm: {model: 'my-model', base_url: 'https://llm.example/v1', api_key: 'sk-account-secret'}}});
  const text = await readFile(path.join(root, 'configs', 'settings-summary.json'), 'utf8');
  expect(text).not.toMatch(/sk-account-secret|https:\/\/|api_key|base_url/);
  expect(readSettingsSummary(root)).toMatchObject({roles: {llm: {model: 'my-model', host: 'llm.example', hasApiKey: true}}});
  // The sealed provider file never holds the key in clear text.
  expect(await readFile(path.join(root, 'configs', 'providers.enc'), 'utf8')).not.toContain('sk-account-secret');
});
