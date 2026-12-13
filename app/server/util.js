import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const APP_NAME = 'Linewatch';
export const APP_VERSION = '1.1.0';

export function resolvePaths(override) {
  const install = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const home = path.resolve(override || process.env.LINEWATCH_HOME || install);
  const p = {
    home,
    install,
    data: path.join(home, 'data'),
    logs: path.join(home, 'logs'),
    days: path.join(home, 'data', 'days'),
    web: path.join(install, 'app', 'web'),
    server: path.join(install, 'app', 'server'),
    assets: path.join(install, 'assets')
  };
  for (const d of [p.data, p.logs, p.days]) fs.mkdirSync(d, { recursive: true });
  return p;
}

const logState = { dir: '', day: '', fd: null };

export function startLogging(dir) {
  logState.dir = dir;
  pruneLogs(dir, 14);
}

export function dayKey(ts) {
  const d = ts ? new Date(ts) : new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function logf(msg) {
  if (!logState.dir) return;
  try {
    const day = dayKey();
    if (logState.day !== day || logState.fd === null) {
      if (logState.fd !== null) fs.closeSync(logState.fd);
      logState.fd = fs.openSync(path.join(logState.dir, `linewatch-${day}.log`), 'a');
      logState.day = day;
    }
    const d = new Date();
    const time = d.toTimeString().slice(0, 8) + '.' + String(d.getMilliseconds()).padStart(3, '0');
    fs.writeSync(logState.fd, `${time} ${String(msg).replace(/\s+$/, '')}\n`);
  } catch {}
}

function pruneLogs(dir, keepDays) {
  const limit = Date.now() - keepDays * 86400000;
  try {
    for (const name of fs.readdirSync(dir)) {
      if (!name.startsWith('linewatch-')) continue;
      const file = path.join(dir, name);
      if (fs.statSync(file).mtimeMs < limit) fs.unlinkSync(file);
    }
  } catch {}
}

export function run(cmd, args, opts = {}) {
  return new Promise(resolve => {
    let out = '';
    let child;
    try {
      child = spawn(cmd, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch {
      return resolve({ code: -1, out: '' });
    }
    const timer = opts.timeout ? setTimeout(() => { try { child.kill(); } catch {} }, opts.timeout) : null;
    child.stdout.on('data', d => { out += d.toString(opts.encoding || 'latin1'); });
    child.stderr.on('data', d => { out += d.toString(opts.encoding || 'latin1'); });
    child.on('error', () => { if (timer) clearTimeout(timer); resolve({ code: -1, out }); });
    child.on('close', code => { if (timer) clearTimeout(timer); resolve({ code, out }); });
  });
}

export function detached(cmd, args) {
  try {
    const c = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: false });
    c.on('error', () => {});
    c.unref();
    return true;
  } catch {
    return false;
  }
}

function browserCandidates() {
  const roots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean);
  const rel = ['Microsoft\\Edge\\Application\\msedge.exe', 'Google\\Chrome\\Application\\chrome.exe', 'BraveSoftware\\Brave-Browser\\Application\\brave.exe', 'Chromium\\Application\\chrome.exe', 'Vivaldi\\Application\\vivaldi.exe'];
  const out = [];
  for (const r of rel) for (const root of roots) {
    const p = path.join(root, r);
    if (fs.existsSync(p)) out.push(p);
  }
  return out;
}

export function openWindow(url, paths) {
  const profile = path.join(paths.data, 'window');
  for (const b of browserCandidates()) {
    const args = ['--app=' + url, '--user-data-dir=' + profile, '--window-size=1360,900', '--no-first-run', '--no-default-browser-check'];
    if (detached(b, args)) return true;
  }
  return detached('explorer.exe', [url]);
}

export function openFolder(p) {
  return detached('explorer.exe', [p]);
}

export function writeJSON(file, value) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value));
  fs.renameSync(tmp, file);
}

export function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

export function median(a) {
  if (!a.length) return null;
  const s = a.slice().sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function avg(a) {
  return a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
}

export function jitterOf(a) {
  if (a.length < 2) return null;
  let s = 0;
  for (let i = 1; i < a.length; i++) s += Math.abs(a[i] - a[i - 1]);
  return s / (a.length - 1);
}

export function percentile(a, p) {
  if (!a.length) return null;
  const s = a.slice().sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
}
