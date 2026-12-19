// macOS autostart: a per-user LaunchAgent that runs `renderer.mjs serve` at
// login and restarts it if it stops. No sudo: the plist lives in
// ~/Library/LaunchAgents and is loaded into the user's own GUI domain.
import {execFile} from 'node:child_process';
import {mkdir, realpath, rm, writeFile, rename} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const AGENT_LABEL = 'app.nekostudio.renderer';
// Kept from the installing shell so the agent finds the same folders and Python.
const PASS_ENV = ['NEKO_RENDERER_HOME', 'NEKO_RENDERER_OUTPUT', 'NEKO_RENDERER_CACHE', 'NEKO_RENDERER_STUDIO_ROOT', 'NEKO_RENDERER_PYTHON', 'LANG'];
// launchd starts agents with a bare PATH; FFmpeg usually lives in Homebrew.
const AGENT_PATH = '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin';

export function agentPaths(home = os.homedir()) {
  return {plist: path.join(home, 'Library', 'LaunchAgents', AGENT_LABEL + '.plist'), logs: path.join(home, 'Library', 'Logs', 'neko-studio-renderer')};
}

const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const string = (s) => `<string>${xml(s)}</string>`;

/**
 * The LaunchAgent plist. node and script are absolute paths: launchd does not
 * search PATH for the program, and a version manager's shim may not exist there.
 */
export function agentPlist({node, script, studioRoot, python, env = {}, home = os.homedir()}) {
  for (const [name, value] of Object.entries({node, script, studioRoot})) {
    if (typeof value !== 'string' || !path.isAbsolute(value)) throw new Error(`${name} must be an absolute path`);
  }
  if (python !== undefined && !path.isAbsolute(python)) throw new Error('python must be an absolute path');
  const {logs} = agentPaths(home);
  const args = [node, script, 'serve', '--studio-root', studioRoot, ...(python ? ['--python', python] : [])];
  const vars = {PATH: AGENT_PATH, NEKO_RENDERER_AGENT: '1'};
  for (const key of PASS_ENV) if (env[key]) vars[key] = env[key];
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>${string(AGENT_LABEL)}
  <key>ProgramArguments</key>
  <array>
${args.map((a) => '    ' + string(a)).join('\n')}
  </array>
  <key>WorkingDirectory</key>${string(studioRoot)}
  <key>EnvironmentVariables</key>
  <dict>
${Object.entries(vars).map(([k, v]) => `    <key>${xml(k)}</key>${string(v)}`).join('\n')}
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>StandardOutPath</key>${string(path.join(logs, 'renderer.log'))}
  <key>StandardErrorPath</key>${string(path.join(logs, 'renderer.log'))}
</dict>
</plist>
`;
}

/**
 * The node to run: a stable link (Homebrew's bin/node) when it points at the
 * running binary, so `brew upgrade node` does not break the agent; else execPath.
 */
export async function stableNode(exec = process.execPath, links = ['/opt/homebrew/bin/node', '/usr/local/bin/node']) {
  const real = await realpath(exec).catch(() => exec);
  for (const link of links) if (await realpath(link).catch(() => null) === real) return link;
  return exec;
}

const run = (file, args) => new Promise((resolve) => {
  execFile(file, args, {timeout: 30_000}, (error, stdout, stderr) => resolve({code: error ? (error.code ?? 1) : 0, stdout, stderr}));
});

function macOnly(platform) {
  if (platform !== 'darwin') throw Object.assign(new Error('install-agent is for macOS. On other systems run `renderer.mjs serve` from your own service manager.'), {usage: true});
}

/** Writes the plist and (re)loads it into gui/<uid>. Returns the plist path. */
export async function installAgent({script, studioRoot, python, env = process.env, node, home = os.homedir(),
  uid = process.getuid?.(), platform = process.platform, exec = run, print = () => {}} = {}) {
  macOnly(platform);
  node ??= await stableNode();
  const {plist, logs} = agentPaths(home);
  const body = agentPlist({node, script, studioRoot, python, env, home});
  await mkdir(path.dirname(plist), {recursive: true});
  await mkdir(logs, {recursive: true, mode: 0o700});
  const temp = plist + '.' + process.pid + '.tmp';
  await writeFile(temp, body, {mode: 0o644});
  await rename(temp, plist);
  const domain = `gui/${uid}`;
  await exec('/bin/launchctl', ['bootout', `${domain}/${AGENT_LABEL}`]); // not loaded yet: ignored
  const loaded = await exec('/bin/launchctl', ['bootstrap', domain, plist]);
  if (loaded.code !== 0) throw new Error(`launchctl bootstrap failed: ${(loaded.stderr || loaded.stdout || '').trim() || 'exit ' + loaded.code}`);
  print(`Installed ${plist}`);
  print(`The renderer now starts at login and restarts if it stops. Logs: ${path.join(logs, 'renderer.log')}`);
  print(`Node: ${node} (re-run install-agent after moving or upgrading Node)`);
  return plist;
}

export async function uninstallAgent({home = os.homedir(), uid = process.getuid?.(), platform = process.platform, exec = run, print = () => {}} = {}) {
  macOnly(platform);
  const {plist} = agentPaths(home);
  await exec('/bin/launchctl', ['bootout', `gui/${uid}/${AGENT_LABEL}`]);
  await rm(plist, {force: true});
  print(`Removed ${plist}. Logs stay in ${agentPaths(home).logs}.`);
}
