import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const APP_NAME = 'Linewatch';
export const APP_VERSION = '1.3.3';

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
    assets: path.join(install, 'assets'),
    pfn: process.env.LINEWATCH_PFN || '',
    store: !!process.env.LINEWATCH_PFN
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

function webviewReady(paths) {
  const lib = path.join(paths.install, 'app', 'lib', 'webview2');
  if (!fs.existsSync(path.join(lib, 'Microsoft.Web.WebView2.WinForms.dll'))) return false;
  const roots = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
  return roots.some(r => {
    try { return fs.readdirSync(path.join(r, 'Microsoft', 'EdgeWebView', 'Application')).some(n => /^\d+\./.test(n)); } catch { return false; }
  });
}

let hostChild = null;

export function closeWindow() {
  if (hostChild) try { hostChild.kill(); } catch {}
  hostChild = null;
}

function openHost(url, paths, fallback) {
  let theme = 'system';
  try { theme = JSON.parse(fs.readFileSync(path.join(paths.data, 'settings.json'), 'utf8')).theme || 'system'; } catch {}
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-STA', '-WindowStyle', 'Hidden', '-File', path.join(paths.server, 'window.ps1'),
    '-Url', url, '-Data', path.join(paths.data, 'window'), '-Lib', path.join(paths.install, 'app', 'lib', 'webview2'), '-Icon', path.join(paths.assets, 'icon.ico'), '-Theme', theme];
  try {
    const started = Date.now();
    const host = process.env.LINEWATCH_HOST;
    const c = host && fs.existsSync(host)
      ? spawn(host, ['--window', url, path.join(paths.data, 'window'), path.join(paths.install, 'app', 'lib', 'webview2'), path.join(paths.assets, 'icon.ico'), theme], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true })
      : spawn('powershell.exe', args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    let err = '';
    c.stderr.on('data', d => { if (err.length < 2000) err += d.toString('latin1'); });
    c.stderr.unref();
    if (!hostChild) hostChild = c;
    c.on('error', () => fallback());
    c.on('close', code => {
      if (hostChild === c) hostChild = null;
      if (code && Date.now() - started < 30000) { logf('window host failed code=' + code + ' ' + err.replace(/\s+/g, ' ').slice(0, 600)); fallback(); }
    });
    c.unref();
    return true;
  } catch {
    return false;
  }
}

export function openWindow(url, paths) {
  if (process.env.LINEWATCH_BROWSER !== '1' && webviewReady(paths) && openHost(url, paths, () => openBrowser(url, paths))) return true;
  return openBrowser(url, paths);
}

function openBrowser(url, paths) {
  logf('opening in the browser');
  const profile = path.join(paths.data, 'window');
  for (const b of browserCandidates()) {
    const args = ['--app=' + url, '--user-data-dir=' + profile, '--window-size=1360,900', '--no-first-run', '--no-default-browser-check'];
    if (detached(b, args)) return true;
  }
  return detached('explorer.exe', [url]);
}

export function showError(text) {
  const q = s => String(s).replace(/'/g, "''");
  return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', `Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.MessageBox]::Show('${q(text)}', 'Linewatch', 'OK', 'Error')`]);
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
