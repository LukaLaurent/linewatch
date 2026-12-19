import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { logf, writeJSON } from './util.js';

export const DEFAULT_SETTINGS = {
  language: 'en',
  theme: 'system',
  targets: ['8.8.8.8', '9.9.9.9', '1.1.1.1'],
  dnsNames: ['www.google.com', 'www.wikipedia.org', 'www.cloudflare.com'],
  outageSeconds: 3,
  lossPercent: 5,
  latencyMs: 150,
  keepDays: 60,
  incidentDays: 0,
  publicIp: true,
  traceOnOutage: true,
  notify: true,
  keepRunning: true,
  autostart: false,
  desktopIcon: false,
  startMenu: false,
  installed: false,
  showSplash: true
};

function clampInt(v, lo, hi, d) {
  const n = parseInt(v, 10);
  return n >= lo && n <= hi ? n : d;
}

function cleanList(v, test, d, max) {
  if (!Array.isArray(v)) return d.slice();
  const out = [];
  for (const x of v) {
    const s = String(x || '').trim();
    if (s && test(s) && !out.includes(s)) out.push(s);
    if (out.length >= max) break;
  }
  return out.length ? out : d.slice();
}

function sanitize(v) {
  const d = DEFAULT_SETTINGS;
  const o = Object.assign({}, d, v || {});
  return {
    language: ['en', 'fr'].includes(o.language) ? o.language : d.language,
    theme: ['light', 'dark', 'system'].includes(o.theme) ? o.theme : d.theme,
    targets: cleanList(o.targets, s => net.isIPv4(s), d.targets, 6),
    dnsNames: cleanList(o.dnsNames, s => /^[a-z0-9.-]{3,253}$/i.test(s) && s.includes('.'), d.dnsNames, 6),
    outageSeconds: clampInt(o.outageSeconds, 1, 60, d.outageSeconds),
    lossPercent: clampInt(o.lossPercent, 1, 50, d.lossPercent),
    latencyMs: clampInt(o.latencyMs, 20, 2000, d.latencyMs),
    keepDays: clampInt(o.keepDays, 3, 365, d.keepDays),
    incidentDays: [0, 1, 7, 30, 90].includes(Number(o.incidentDays)) ? Number(o.incidentDays) : d.incidentDays,
    publicIp: o.publicIp !== false,
    traceOnOutage: o.traceOnOutage !== false,
    notify: o.notify !== false,
    keepRunning: o.keepRunning !== false,
    autostart: o.autostart === true,
    desktopIcon: o.desktopIcon === true,
    startMenu: o.startMenu === true,
    installed: o.installed === true,
    showSplash: o.showSplash !== false
  };
}

export class SettingsStore {
  constructor(paths) {
    this.file = path.join(paths.data, 'settings.json');
    this.store = !!paths.store;
    this.value = sanitize();
    try {
      this.value = sanitize(JSON.parse(fs.readFileSync(this.file, 'utf8')));
    } catch (e) {
      if (e.code !== 'ENOENT') logf('settings file unreadable, using defaults');
    }
  }

  get() {
    const v = JSON.parse(JSON.stringify(this.value));
    if (this.store) Object.assign(v, { installed: true, startMenu: true, store: true });
    return v;
  }

  set(v) {
    this.value = sanitize(Object.assign({}, this.value, v));
    writeJSON(this.file, this.value);
    return this.get();
  }
}
