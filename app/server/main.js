import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { APP_NAME, APP_VERSION, resolvePaths, startLogging, logf, openWindow, closeWindow, showError } from './util.js';
import { SettingsStore } from './settings.js';
import { Store } from './store.js';
import { Monitor } from './monitor.js';
import { App } from './server.js';
import { confirmUninstall, stopInstance, uninstall, storeStartup } from './install.js';

function parseArgs(argv) {
  const o = { home: '', port: 47930, noBrowser: false, noTray: false, version: false, uninstall: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--home') o.home = argv[++i];
    else if (a === '--port') o.port = parseInt(argv[++i], 10) || o.port;
    else if (a === '--no-browser' || a === '--background') o.noBrowser = true;
    else if (a === '--no-tray') o.noTray = true;
    else if (a === '--version') o.version = true;
    else if (a === '--uninstall') o.uninstall = true;
  }
  return o;
}

function hello(port) {
  return new Promise(resolve => {
    const req = http.get({ host: '127.0.0.1', port, path: '/api/hello', timeout: 800 }, res => {
      let body = '';
      res.on('data', d => { body += d; });
      res.on('end', () => resolve(body.includes(APP_NAME)));
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(false));
  });
}

async function reuseRunning(paths, noBrowser) {
  let s;
  try { s = JSON.parse(fs.readFileSync(path.join(paths.data, 'session.json'), 'utf8')); } catch { return false; }
  if (!s.port || !s.token || !(await hello(s.port))) return false;
  const url = `http://127.0.0.1:${s.port}/?t=${s.token}`;
  console.log(`${APP_NAME} is already running: ${url}`);
  if (!noBrowser && !(await askWindow(s.port, s.token))) openWindow(url, paths);
  return true;
}

function askWindow(port, token) {
  return new Promise(resolve => {
    const req = http.request({ host: '127.0.0.1', port, path: '/api/window', method: 'POST', timeout: 3000, headers: { 'X-Token': token, 'X-LW': '1', 'Content-Length': 0 } }, res => {
      res.resume();
      res.on('end', () => resolve(res.statusCode === 200));
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(false));
    req.end();
  });
}

function startTray(paths, app) {
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-STA', '-WindowStyle', 'Hidden', '-File', path.join(paths.server, 'tray.ps1'), '-Port', String(app.port), '-Token', app.token, '-ParentPid', String(process.pid), '-Assets', paths.assets, '-DataHome', paths.home];
  try {
    const c = spawn('powershell.exe', args, { windowsHide: true, stdio: 'ignore' });
    c.on('exit', code => logf('tray exited code=' + code));
    return c;
  } catch (e) {
    logf('tray failed: ' + e.message);
    return null;
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.version) { console.log(APP_NAME, APP_VERSION); return; }
  const paths = resolvePaths(args.home);
  startLogging(paths.logs);
  if (args.uninstall) {
    const lang = new SettingsStore(paths).get().language;
    if (!(await confirmUninstall(lang))) return;
    await stopInstance(paths.home);
    await uninstall(paths);
    setTimeout(() => process.exit(0), 300);
    return;
  }
  if (await reuseRunning(paths, args.noBrowser)) return;
  logf(`start ${APP_NAME} ${APP_VERSION} node ${process.version}`);
  const settings = new SettingsStore(paths);
  if (paths.store) storeStartup(paths.install).then(on => { if (on !== null && on !== settings.get().autostart) settings.set({ autostart: on }); }).catch(() => {});
  const store = new Store(paths);
  const app = new App(paths, settings, store);
  const monitor = new Monitor(paths, settings, store, ev => app.broadcast(ev));
  app.monitor = monitor;
  let port;
  try {
    port = await app.start(args.port);
  } catch (e) {
    logf('server error: ' + e.message);
    console.error(`${APP_NAME}: could not start the local server, see logs`);
    process.exitCode = 1;
    if (!args.noBrowser) await showError('Linewatch could not start: ' + e.message);
    return;
  }
  monitor.start();
  const url = `http://127.0.0.1:${port}/?t=${app.token}`;
  console.log(`${APP_NAME} ${APP_VERSION}`);
  console.log('Open: ' + url);
  const tray = args.noTray ? null : startTray(paths, app);
  if (!args.noBrowser) openWindow(url, paths);
  let quitting = false;
  const quit = () => {
    if (quitting) return;
    quitting = true;
    monitor.stop();
    app.shutdown();
    if (tray) try { tray.kill(); } catch {}
    closeWindow();
    logf('exit');
    setTimeout(() => process.exit(0), 600).unref();
  };
  app.onQuit = quit;
  process.on('SIGINT', quit);
  process.on('SIGTERM', quit);
  process.on('uncaughtException', e => logf('uncaught: ' + (e && e.stack || e)));
  process.on('unhandledRejection', e => logf('unhandled: ' + (e && e.stack || e)));
}

main().catch(async e => {
  logf('start failed: ' + (e && e.stack || e));
  process.exitCode = 1;
  if (!process.argv.includes('--background') && !process.argv.includes('--no-browser')) await showError('Linewatch could not start: ' + (e && e.message || e));
  process.exit(1);
});
