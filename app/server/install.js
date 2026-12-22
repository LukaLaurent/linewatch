import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { APP_NAME, APP_VERSION, run, logf } from './util.js';

const KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Linewatch';
const SYS = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
const q = s => String(s).replace(/'/g, "''");

function testDir() {
  return process.env.LINEWATCH_SHORTCUTS || '';
}

export function defaultTarget() {
  if (testDir()) return path.join(testDir(), 'Programs', APP_NAME);
  const base = process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE || '', 'AppData', 'Local');
  return path.join(base, 'Programs', APP_NAME);
}

function same(a, b) {
  return !!a && !!b && path.resolve(a).replace(/\\+$/, '').toLowerCase() === path.resolve(b).replace(/\\+$/, '').toLowerCase();
}

export function shortcutFile(kind) {
  const t = testDir();
  if (t) return path.join(t, kind, 'Linewatch.lnk');
  const programs = path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs');
  if (kind === 'autostart') return path.join(programs, 'Startup', 'Linewatch.lnk');
  if (kind === 'startMenu') return path.join(programs, 'Linewatch.lnk');
  return null;
}

function launcher(root, args) {
  const node = path.join(root, 'app', 'node', 'node.exe');
  if (!fs.existsSync(node)) return { file: path.join(root, 'Linewatch.cmd'), args };
  return { file: path.join(SYS, 'conhost.exe'), args: `--headless "${node}" "${path.join(root, 'app', 'server', 'main.js')}"${args ? ' ' + args : ''}` };
}

function storeExe(root) {
  return path.join(root, 'Linewatch.exe');
}

export async function storeStartup(root) {
  const r = await run(storeExe(root), ['--startup', 'get'], { timeout: 15000 });
  return /on/.test(r.out || '') ? true : /off/.test(r.out || '') ? false : null;
}

async function storeShortcut(kind, on, root) {
  if (kind === 'startMenu') return true;
  if (kind === 'autostart') {
    const r = await run(storeExe(root), ['--startup', on ? 'on' : 'off'], { timeout: 60000 });
    if (r.code !== 0) logf('store startup ' + on + ': ' + r.code + ' ' + (r.out || '').slice(0, 200));
    return r.code === 0;
  }
  const local = path.join(process.env.LOCALAPPDATA || '', 'Packages', process.env.LINEWATCH_PFN, 'LocalState');
  const icon = path.join(local, 'icon.ico');
  try { fs.mkdirSync(local, { recursive: true }); fs.copyFileSync(path.join(root, 'assets', 'icon.ico'), icon); } catch {}
  const where = `(Join-Path ([Environment]::GetFolderPath('Desktop')) 'Linewatch.lnk')`;
  const target = path.join(SYS, '..', 'explorer.exe');
  const ps = on
    ? `$p=${where};$s=(New-Object -ComObject WScript.Shell).CreateShortcut($p);$s.TargetPath='${q(path.resolve(target))}';$s.Arguments='shell:AppsFolder\\${q(process.env.LINEWATCH_PFN)}!Linewatch';$s.IconLocation='${q(icon)}';$s.Description='Linewatch';$s.Save();if(!(Test-Path $p)){exit 1}`
    : `$p=${where};if(Test-Path $p){Remove-Item -LiteralPath $p -Force}`;
  const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 15000 });
  if (r.code !== 0) logf(`shortcut ${kind} ${on}: ${(r.out || '').slice(0, 200)}`);
  return r.code === 0;
}

export async function setShortcut(kind, on, root) {
  if (process.env.LINEWATCH_PFN) return storeShortcut(kind, on, root);
  const fixed = shortcutFile(kind);
  const where = fixed ? `'${q(fixed)}'` : `(Join-Path ([Environment]::GetFolderPath('Desktop')) 'Linewatch.lnk')`;
  const icon = path.join(root, 'assets', 'icon.ico');
  const start = launcher(root, kind === 'autostart' ? '--background' : '');
  const ps = on
    ? `$p=${where};New-Item -ItemType Directory -Force (Split-Path $p) | Out-Null;$s=(New-Object -ComObject WScript.Shell).CreateShortcut($p);$s.TargetPath='${q(start.file)}';$s.Arguments='${q(start.args)}';$s.WorkingDirectory='${q(root)}';$s.WindowStyle=7;$s.IconLocation='${q(icon)}';$s.Description='Linewatch';$s.Save();if(!(Test-Path $p)){exit 1}`
    : `$p=${where};if(Test-Path $p){Remove-Item -LiteralPath $p -Force}`;
  const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 15000 });
  if (r.code !== 0) logf(`shortcut ${kind} ${on}: ${(r.out || '').slice(0, 200)}`);
  return r.code === 0;
}

export async function installedFolder() {
  let loc = '';
  const t = testDir();
  if (t) {
    try { loc = JSON.parse(fs.readFileSync(path.join(t, 'uninstall.json'), 'utf8')).InstallLocation || ''; } catch {}
  } else {
    const r = await run('reg.exe', ['query', KEY, '/v', 'InstallLocation'], { timeout: 8000 });
    const m = /InstallLocation\s+REG_SZ\s+(.+)/i.exec(r.out || '');
    if (m) loc = m[1].trim();
  }
  if (loc && fs.existsSync(path.join(loc, 'Linewatch.cmd'))) return loc;
  const d = defaultTarget();
  return fs.existsSync(path.join(d, 'Linewatch.cmd')) ? d : '';
}

export async function info(paths) {
  const inst = await installedFolder();
  return { defaultTarget: defaultTarget(), installed: inst, here: paths.install, fromInstall: same(inst, paths.install) || same(defaultTarget(), paths.install) };
}

function copyDir(from, to, skip) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    if (skip && skip.includes(e.name)) continue;
    const a = path.join(from, e.name), b = path.join(to, e.name);
    if (e.isDirectory()) copyDir(a, b);
    else if (e.isFile()) fs.copyFileSync(a, b);
  }
}

export function cleanTarget(raw) {
  let t = path.resolve(String(raw || '').trim() || defaultTarget());
  if (path.basename(t).toLowerCase() !== APP_NAME.toLowerCase()) t = path.join(t, APP_NAME);
  return t;
}

function hello(port, token) {
  return new Promise(resolve => {
    const req = http.request({ host: '127.0.0.1', port, path: '/api/quit', method: 'POST', timeout: 1500, headers: { 'X-Token': token, 'X-LW': '1', Host: `127.0.0.1:${port}` } }, res => { res.resume(); res.on('end', () => resolve(true)); });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(false));
    req.end();
  });
}

export async function stopInstance(home) {
  let s;
  try { s = JSON.parse(fs.readFileSync(path.join(home, 'data', 'session.json'), 'utf8')); } catch { return; }
  if (s.pid === process.pid) return;
  if (s.port && s.token && await hello(s.port, s.token)) {
    for (let i = 0; i < 20; i++) {
      try { process.kill(s.pid, 0); } catch { return; }
      await new Promise(r => setTimeout(r, 250));
    }
  }
}

async function register(target) {
  const ico = path.join(target, 'assets', 'icon.ico');
  const start = launcher(target, '--uninstall');
  const uninstall = start.file.endsWith('.exe') ? `"${start.file}" ${start.args}` : `"${path.join(SYS, 'conhost.exe')}" --headless "${path.join(SYS, 'cmd.exe')}" /c ""${path.join(target, 'Linewatch.cmd')}" --uninstall"`;
  const values = { DisplayName: APP_NAME, DisplayVersion: APP_VERSION, Publisher: 'NovaFox', DisplayIcon: ico, InstallLocation: target, UninstallString: uninstall };
  const t = testDir();
  if (t) {
    fs.mkdirSync(t, { recursive: true });
    fs.writeFileSync(path.join(t, 'uninstall.json'), JSON.stringify(values, null, 1));
    return true;
  }
  let ok = true;
  for (const [k, v] of Object.entries(values)) {
    const r = await run('reg.exe', ['add', KEY, '/v', k, '/t', 'REG_SZ', '/d', v, '/f'], { timeout: 8000 });
    if (r.code !== 0) ok = false;
  }
  for (const k of ['NoModify', 'NoRepair']) await run('reg.exe', ['add', KEY, '/v', k, '/t', 'REG_DWORD', '/d', '1', '/f'], { timeout: 8000 });
  return ok;
}

async function unregister() {
  const t = testDir();
  if (t) { try { fs.unlinkSync(path.join(t, 'uninstall.json')); } catch {} return; }
  await run('reg.exe', ['delete', KEY, '/f'], { timeout: 8000 });
}

export async function installTo(paths, rawTarget, settingsValue, store) {
  const target = cleanTarget(rawTarget);
  if (same(target, paths.install)) throw new Error('same-folder');
  await stopInstance(target);
  if (store) store.flush();
  fs.mkdirSync(target, { recursive: true });
  fs.copyFileSync(path.join(paths.install, 'Linewatch.cmd'), path.join(target, 'Linewatch.cmd'));
  copyDir(path.join(paths.install, 'app'), path.join(target, 'app'));
  copyDir(path.join(paths.install, 'assets'), path.join(target, 'assets'));
  const dataTo = path.join(target, 'data');
  if (!fs.existsSync(path.join(dataTo, 'settings.json'))) copyDir(paths.data, dataTo, ['window', 'session.json']);
  let current = {};
  try { current = JSON.parse(fs.readFileSync(path.join(dataTo, 'settings.json'), 'utf8')); } catch {}
  fs.writeFileSync(path.join(dataTo, 'settings.json'), JSON.stringify(Object.assign(current, settingsValue, { installed: true }), null, 1));
  const failed = [];
  for (const kind of ['desktopIcon', 'startMenu', 'autostart']) {
    if (!(await setShortcut(kind, !!settingsValue[kind], target))) failed.push(kind);
  }
  if (!(await register(target))) failed.push('register');
  logf(`installed to ${target}${failed.length ? ' with problems: ' + failed.join(',') : ''}`);
  return { target, failed };
}

async function startOutside(ps) {
  const env = testDir() ? `$env:LINEWATCH_SHORTCUTS='${q(testDir())}'; ` : '';
  const enc = Buffer.from(env + ps, 'utf16le').toString('base64');
  const line = `"${path.join(SYS, 'WindowsPowerShell', 'v1.0', 'powershell.exe')}" -NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand ${enc}`;
  const outer = `$si = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 }; $r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = '${q(line)}'; CurrentDirectory = '${q(process.env.TEMP || SYS)}'; ProcessStartupInformation = $si }; exit [int]$r.ReturnValue`;
  const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', outer], { timeout: 30000 });
  if (r.code !== 0) logf('start outside failed: ' + r.code + ' ' + (r.out || '').slice(0, 200));
  return r.code === 0;
}

export function launchAfterExit(target) {
  const start = launcher(target, '');
  return startOutside(`try { Wait-Process -Id ${process.pid} -Timeout 30 } catch { }; Start-Sleep -Milliseconds 400; Start-Process -FilePath '${q(start.file)}'${start.args ? ` -ArgumentList '${q(start.args)}'` : ''} -WorkingDirectory '${q(target)}' -WindowStyle Hidden`);
}

export async function uninstall(paths) {
  const folder = await installedFolder();
  for (const kind of ['desktopIcon', 'startMenu', 'autostart']) await setShortcut(kind, false, paths.install);
  await unregister();
  const targets = [];
  if (folder) targets.push(folder);
  if (!same(paths.home, paths.install) && same(folder, paths.install)) targets.push(paths.home);
  logf('uninstall: ' + (targets.join(', ') || 'shortcuts only'));
  if (!targets.some(t => same(t, paths.home))) {
    const f = path.join(paths.data, 'settings.json');
    try { const s = JSON.parse(fs.readFileSync(f, 'utf8')); Object.assign(s, { installed: false, desktopIcon: false, startMenu: false, autostart: false }); fs.writeFileSync(f, JSON.stringify(s)); } catch {}
  }
  if (!targets.length) return;
  const list = targets.map(t => `'${q(t)}'`).join(',');
  await startOutside(`try { Wait-Process -Id ${process.pid} -Timeout 60 } catch { }; Start-Sleep -Milliseconds 800; foreach ($f in @(${list})) { for ($i = 0; $i -lt 12 -and (Test-Path -LiteralPath $f); $i++) { Remove-Item -LiteralPath $f -Recurse -Force -ErrorAction SilentlyContinue; Start-Sleep -Milliseconds 500 } }`);
}

export async function pickFolder(start, title) {
  const ps = `[Console]::OutputEncoding = [Text.Encoding]::UTF8; Add-Type -AssemblyName System.Windows.Forms; $o = New-Object System.Windows.Forms.Form; $o.TopMost = $true; $o.ShowInTaskbar = $false; $o.Opacity = 0; $o.StartPosition = 'CenterScreen'; $o.Show(); $o.Activate(); $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = '${q(title)}'; $d.ShowNewFolderButton = $true; $d.SelectedPath = '${q(start)}'; if ($d.ShowDialog($o) -eq 'OK') { Write-Output $d.SelectedPath }; $o.Close()`;
  const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', ps], { timeout: 300000, encoding: 'utf8' });
  const p = (r.out || '').trim().split(/\r?\n/).pop();
  return p ? cleanTarget(p) : '';
}

export async function confirmUninstall(lang) {
  const fr = lang === 'fr';
  const title = fr ? 'Désinstaller Linewatch ?' : 'Uninstall Linewatch?';
  const text = fr ? 'Cela retire Linewatch de ce PC, avec ses raccourcis et tout son historique.' : 'This removes Linewatch from this PC, with its shortcuts and all of its history.';
  const ps = `Add-Type -AssemblyName System.Windows.Forms; $r = [System.Windows.Forms.MessageBox]::Show('${q(text)}', '${q(title)}', 'YesNo', 'Question', 'Button2'); if ($r -eq 'Yes') { exit 0 } else { exit 3 }`;
  const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', ps], { timeout: 300000 });
  return r.code === 0;
}
