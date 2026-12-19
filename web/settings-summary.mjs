// The model settings an agent may see: model per role, provider host, whether a
// key is saved, motion providers configured, allowed aspect ratios. Never a key,
// token or full endpoint URL.
//
// Account workers keep provider settings sealed with the signed-in session's
// vault key (config-store.mjs), which the account MCP server does not hold. So
// the worker also writes this redacted summary next to the sealed file whenever
// it reads or saves settings, and the MCP server reads only the summary.
import {closeSync, constants, fstatSync, openSync, readFileSync} from 'node:fs';
import {lstat, mkdir, rename, rm, writeFile} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import path from 'node:path';

const FILE = 'settings-summary.json';
const MAX_BYTES = 16_384;
const ROLES = ['llm', 'image', 'video', 'embedding', 'reranker'];
const str = (v, n = 200) => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, n) : '';
const hostOf = (url) => { try { return url ? new URL(url).hostname : ''; } catch { return ''; } };

/** Redacts readAgentConfig() output. The same function backs the AI PD and MCP. */
export function redactSettings(config) {
  const roles = {};
  for (const role of ROLES) {
    const section = config?.sections?.[role];
    if (!section || typeof section !== 'object') continue;
    const model = config.models?.[role];
    roles[role] = {model: str(model?.current ?? section.model), provider: str(section.model_provider, 60),
      host: str(hostOf(section.base_url) || model?.host, 253), hasApiKey: section.has_api_key === true,
      ...(model ? {keySource: str(model.keySource, 30), lockedByEnvironment: model.locked === true} : {})};
  }
  return {roles, ...cleanRest(config)};
}

/** Re-applies the allowlist to a stored summary, so a tampered file still yields only these fields. */
function checkSummary(value) {
  const roles = {};
  for (const role of ROLES) {
    const r = value?.roles?.[role];
    if (!r || typeof r !== 'object') continue;
    roles[role] = {model: str(r.model), provider: str(r.provider, 60), host: str(r.host, 253), hasApiKey: r.hasApiKey === true,
      ...(r.keySource !== undefined ? {keySource: str(r.keySource, 30), lockedByEnvironment: r.lockedByEnvironment === true} : {})};
  }
  return {roles, ...cleanRest(value)};
}

function cleanRest(value) {
  const motion = {};
  for (const name of ['magi', 'seedance']) if (value?.motion?.[name]) motion[name] = {configured: value.motion[name].configured === true};
  const aspectRatios = Array.isArray(value?.aspectRatios) ? value.aspectRatios.filter((r) => typeof r === 'string' && /^\d{1,2}:\d{1,2}$/.test(r)).slice(0, 12) : [];
  return {motion, aspectRatios};
}

/** Either shape (readAgentConfig() output or a stored summary) through the same allowlist. */
export const settingsView = (value) => value?.sections ? redactSettings(value) : checkSummary(value);

/** Worker side: writes configs/settings-summary.json (private, atomic). */
export async function writeSettingsSummary(home, config) {
  const dir = path.join(home, 'configs');
  await mkdir(dir, {recursive: true, mode: 0o700});
  if (!(await lstat(dir)).isDirectory()) throw Error('Invalid configs folder');
  const temporary = path.join(dir, '.' + FILE + '.' + randomBytes(6).toString('hex'));
  try {
    await writeFile(temporary, JSON.stringify({version: 1, updatedAt: new Date().toISOString(), ...redactSettings(config)}), {mode: 0o600, flag: 'wx'});
    await rename(temporary, path.join(dir, FILE));
  } finally {
    await rm(temporary, {force: true});
  }
}

/** MCP side: the stored summary, or null when the worker has not written one yet. Links are refused. */
export function readSettingsSummary(home) {
  let fd;
  try {
    fd = openSync(path.join(home, 'configs', FILE), constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.size > MAX_BYTES) return null;
    const value = JSON.parse(readFileSync(fd, 'utf8'));
    if (value?.version !== 1) return null;
    return {...checkSummary(value), updatedAt: str(value.updatedAt, 40)};
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}
