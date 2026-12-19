import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { APP_NAME, APP_VERSION, logf, openFolder, openWindow, dayKey, run, writeJSON } from './util.js';
import { incidentsCSV, reportHTML, loadI18n } from './report.js';
import { readCard, recommend, validChanges, applyCard } from './cards.js';
import { setShortcut, info as installInfo, installTo, launchAfterExit, uninstall, pickFolder } from './install.js';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.json': 'application/json'
};

const LOCKED = `<!doctype html><html><head><meta charset="utf-8"><title>Linewatch</title><style>body{font:16px system-ui,sans-serif;background:#16191D;color:#F5F3EF;display:grid;place-items:center;height:100vh;margin:0}p{color:#A3AAB1}</style></head><body><div><h2>Linewatch</h2><p>Open Linewatch from its launcher.</p></div></body></html>`;

export class App {
  constructor(paths, settings, store) {
    this.paths = paths;
    this.settings = settings;
    this.store = store;
    this.monitor = null;
    this.clients = new Set();
    this.everSeen = false;
    this.lastAlone = Date.now();
    this.token = crypto.randomBytes(16).toString('hex');
    this.port = 0;
    this.onQuit = () => {};
    this.dayCache = new Map();
    loadI18n(paths);
  }

  broadcast(ev) {
    if (!this.clients.size) return;
    const data = 'data: ' + JSON.stringify(ev) + '\n\n';
    for (const res of this.clients) {
      try { res.write(data); } catch {}
    }
  }

  start(port) {
    const server = http.createServer((req, res) => this.handle(req, res).catch(e => {
      logf('request error: ' + (e && e.stack || e));
      if (!res.headersSent) this.json(res, 500, { error: 'internal' });
      else try { res.end(); } catch {}
    }));
    server.keepAliveTimeout = 5000;
    return new Promise((resolve, reject) => {
      const tryListen = p => {
        server.once('error', e => {
          if (p !== 0 && e.code === 'EADDRINUSE') tryListen(0);
          else reject(e);
        });
        server.listen(p, '127.0.0.1', () => {
          this.port = server.address().port;
          this.server = server;
          writeJSON(path.join(this.paths.data, 'session.json'), { port: this.port, token: this.token, pid: process.pid });
          setInterval(() => this.watchClients(), 5000).unref();
          logf(`listening on 127.0.0.1:${this.port}`);
          resolve(this.port);
        });
      };
      tryListen(port);
    });
  }

  watchClients() {
    if (this.settings.get().keepRunning) return;
    const limit = this.everSeen ? 45000 : 180000;
    if (!this.clients.size && Date.now() - this.lastAlone > limit) {
      logf('window closed and background recording is off, stopping');
      this.onQuit();
    }
  }

  shutdown() {
    try {
      const f = path.join(this.paths.data, 'session.json');
      if (fs.readFileSync(f, 'utf8').includes(this.token)) fs.unlinkSync(f);
    } catch {}
    for (const res of this.clients) try { res.end(); } catch {}
    if (this.server) this.server.close();
  }

  json(res, code, body) {
    res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  }

  authorized(req) {
    const cookie = String(req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith('lw='));
    const v = cookie ? cookie.slice(3) : req.headers['x-token'];
    if (!v || v.length !== this.token.length) return false;
    return crypto.timingSafeEqual(Buffer.from(v), Buffer.from(this.token));
  }

  readBody(req, limit) {
    return new Promise(resolve => {
      let body = '';
      req.setEncoding('utf8');
      req.on('data', d => { body += d; if (body.length > limit) req.destroy(); });
      req.on('end', () => { try { resolve(body ? JSON.parse(body) : {}); } catch { resolve(null); } });
      req.on('error', () => resolve(null));
    });
  }

  serveFile(res, root, rel) {
    const base = path.resolve(root);
    let file;
    try { file = path.resolve(base, '.' + path.posix.normalize('/' + decodeURIComponent(rel))); } catch { res.writeHead(400); return res.end(); }
    if (!file.startsWith(base + path.sep)) { res.writeHead(403); return res.end(); }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(data);
    });
  }

  async handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    const host = String(req.headers.host || '').replace(/:\d+$/, '');
    if (host !== '127.0.0.1' && host !== 'localhost') { res.writeHead(403); return res.end('forbidden'); }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'");
    if (p === '/api/hello') return this.json(res, 200, { app: APP_NAME, version: APP_VERSION });
    if (p.startsWith('/assets/')) return this.serveFile(res, this.paths.assets, p.slice('/assets/'.length));
    if (p === '/' && url.searchParams.get('t') === this.token) {
      res.writeHead(302, { 'Set-Cookie': `lw=${this.token}; Path=/; HttpOnly; SameSite=Strict`, Location: '/' });
      return res.end();
    }
    if (!this.authorized(req)) {
      if (p.startsWith('/api/')) return this.json(res, 401, { error: 'unauthorized' });
      res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(LOCKED);
    }
    if (req.method !== 'GET' && req.headers['x-lw'] !== '1') { res.writeHead(403); return res.end('forbidden'); }
    if (!p.startsWith('/api/')) return this.serveFile(res, this.paths.web, p === '/' ? 'index.html' : p.slice(1));
    return this.api(req, res, url);
  }

  dayStats(day) {
    const today = dayKey();
    if (day !== today && this.dayCache.has(day)) return this.dayCache.get(day);
    const b = this.store.readDay(day);
    let mon = 0, down = 0, deg = 0;
    for (const x of b) { mon += x.c || 0; down += x.dn || 0; deg += x.dg || 0; }
    const st = { day, mon, down, deg };
    if (day !== today) this.dayCache.set(day, st);
    return st;
  }

  incidentsIn(from, to) {
    return this.store.incidents.filter(i => i.end >= from && i.start <= to).concat(this.monitor ? this.monitor.status().open.filter(o => !this.store.incidents.find(i => i.id === o.id)) : []);
  }

  setShortcut(kind, on) {
    return setShortcut(kind, on, this.paths.install);
  }

  async api(req, res, url) {
    const p = url.pathname;
    const m = req.method;
    const mon = this.monitor;
    if (p === '/api/state') {
      return this.json(res, 200, { app: APP_NAME, version: APP_VERSION, settings: this.settings.get(), status: mon.status(), live: mon.liveHistory(), paths: { data: this.paths.data, logs: this.paths.logs }, startedAt: mon.startedAt });
    }
    if (p === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      res.write(': hi\n\n');
      this.clients.add(res);
      this.everSeen = true;
      const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch {} }, 15000);
      req.on('close', () => {
        clearInterval(ping);
        this.clients.delete(res);
        if (!this.clients.size) this.lastAlone = Date.now();
      });
      return;
    }
    if (p === '/api/tray') {
      const st = mon.status();
      const last = this.store.incidents.filter(i => !i.ongoing).sort((a, b) => b.end - a.end)[0];
      return this.json(res, 200, { state: st.state, layer: st.layer, ms: st.stats.avg, loss: st.stats.loss, lang: this.settings.get().language, notify: this.settings.get().notify, last: last ? { id: last.id, kind: last.kind, dur: last.dur, cause: last.cause ? last.cause.code : '', excluded: !!last.excluded, end: last.end } : null, port: this.port });
    }
    if (p === '/api/incidents' && m === 'GET') {
      const from = Number(url.searchParams.get('from')) || 0;
      const to = Number(url.searchParams.get('to')) || Date.now() + 86400000;
      return this.json(res, 200, this.incidentsIn(from, to).sort((a, b) => b.start - a.start));
    }
    if (p === '/api/incidents/clear' && m === 'POST') {
      const n = this.store.clearIncidents();
      this.dayCache.clear();
      logf('incidents cleared: ' + n);
      return this.json(res, 200, { ok: true, removed: n });
    }
    const im = p.match(/^\/api\/incidents\/([a-z0-9]+)$/);
    if (im) {
      const id = im[1];
      if (m === 'DELETE') { this.store.removeIncident(id); return this.json(res, 200, { ok: true }); }
      const inc = this.store.incidents.find(i => i.id === id) || mon.status().open.find(o => o.id === id);
      if (!inc) return this.json(res, 404, { error: 'not-found' });
      const to = (inc.ongoing ? Date.now() : inc.end);
      const events = this.store.journal.filter(j => j.ts >= inc.start - 120000 && j.ts <= to + 90000);
      const liveS = mon.liveHistory().filter(s => s.t >= inc.start - 120000 && s.t <= to + 120000);
      let buckets = [];
      if (liveS.length < 20) {
        const days = new Set([dayKey(inc.start - 600000), dayKey(to + 600000)]);
        for (const d of days) buckets = buckets.concat(this.store.readDay(d).filter(b => b.t >= inc.start - 600000 && b.t <= to + 600000));
      }
      return this.json(res, 200, { incident: inc, events, samples: liveS, buckets });
    }
    if (p === '/api/journal') {
      const from = Number(url.searchParams.get('from')) || 0;
      const to = Number(url.searchParams.get('to')) || Date.now() + 86400000;
      const list = this.store.journal.filter(j => j.ts >= from && j.ts <= to);
      return this.json(res, 200, list.slice(-3000).reverse());
    }
    if (p === '/api/day') {
      const d = url.searchParams.get('d') || dayKey();
      const start = new Date(d + 'T00:00:00').getTime();
      return this.json(res, 200, { day: d, start, buckets: this.store.readDay(d), incidents: this.incidentsIn(start, start + 86400000), stats: this.dayStats(d) });
    }
    if (p === '/api/days') {
      const n = Math.min(365, Number(url.searchParams.get('n')) || 30);
      const out = [];
      const now = new Date();
      for (let i = 0; i < n; i++) {
        const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
        const d = dayKey(dt.getTime());
        const st = this.dayStats(d);
        const start = dt.getTime();
        const inc = this.incidentsIn(start, start + 86400000).filter(x => !x.excluded);
        out.push(Object.assign({}, st, { outages: inc.filter(x => x.kind === 'outage').length, quality: inc.filter(x => x.kind !== 'outage').length }));
      }
      return this.json(res, 200, out);
    }
    if (p === '/api/health') return this.json(res, 200, mon.health());
    if (p === '/api/card') {
      const q = m === 'POST' ? (await this.readBody(req, 65536)) || {} : { id: url.searchParams.get('id') };
      const ad = mon.adapterById(q.id);
      if (!ad) return this.json(res, 404, { error: 'not-found' });
      const card = await readCard(ad.name);
      if (!card) return this.json(res, 500, { error: 'read' });
      const recs = recommend(card.props, card.pm, ad.kind, card.plan);
      if (m !== 'POST') return this.json(res, 200, Object.assign({ id: ad.id, name: ad.name, kind: ad.kind, recs }, card));
      const list = Array.isArray(q.changes) ? q.changes : [];
      const changes = validChanges(card, list);
      const plan = ad.kind === 'wifi' && list.some(c => c && c.kw === '#plan');
      if (!changes.length && !plan) return this.json(res, 400, { error: 'nothing' });
      const from = Date.now();
      mon.markCardChange(from, from + 180000);
      logf('card change ' + ad.name + ': ' + changes.map(c => c.kw + '=' + c.value).join(', ') + (plan ? ' +plan' : ''));
      const r = await applyCard(this.paths, ad.name, changes, plan);
      mon.markCardChange(from, Date.now() + 45000);
      logf('card change result ' + JSON.stringify(r));
      if (!r.cancelled) setTimeout(() => mon.restartSampler(), 3000);
      return this.json(res, r.ok || r.cancelled ? 200 : 500, r);
    }
    if (p === '/api/export') {
      const fmt = url.searchParams.get('format') || 'html';
      const days = Math.min(365, Number(url.searchParams.get('days')) || 7);
      const to = Date.now();
      const from = to - days * 86400000;
      const list = this.incidentsIn(from, to);
      const lang = this.settings.get().language;
      const stamp = dayKey();
      if (fmt === 'csv') {
        res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="linewatch-${stamp}.csv"` });
        return res.end(incidentsCSV(list, lang));
      }
      if (fmt === 'json') {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="linewatch-${stamp}.json"` });
        return res.end(JSON.stringify({ app: APP_NAME, version: APP_VERSION, from, to, incidents: list, journal: this.store.journal.filter(j => j.ts >= from) }, null, 2));
      }
      let monitored = 0, down = 0, deg = 0;
      for (let i = 0; i <= days; i++) {
        const st = this.dayStats(dayKey(to - i * 86400000));
        monitored += st.mon; down += st.down; deg += st.deg;
      }
      const html = reportHTML({ lang, from, to, incidents: list, monitored, down, degraded: deg, health: mon.health(), status: mon.status() });
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Disposition': `attachment; filename="linewatch-report-${stamp}.html"` });
      return res.end(html);
    }
    if (p === '/api/settings') {
      if (m !== 'POST') return this.json(res, 200, this.settings.get());
      const body = await this.readBody(req, 8192);
      if (!body) return this.json(res, 400, { error: 'bad-request' });
      const before = this.settings.get();
      let next;
      try { next = this.settings.set(body); } catch (e) { logf('settings save: ' + e.message); return this.json(res, 500, { error: 'save' }); }
      if (before.targets.join(',') !== next.targets.join(',')) mon.restartSampler();
      if (before.incidentDays !== next.incidentDays) { this.store.prune(next.keepDays, next.incidentDays); this.dayCache.clear(); }
      const failed = {};
      for (const kind of ['autostart', 'desktopIcon', 'startMenu']) {
        if (before[kind] !== next[kind] && !(await this.setShortcut(kind, next[kind]))) failed[kind] = before[kind];
      }
      if (Object.keys(failed).length) { next = this.settings.set(failed); return this.json(res, 500, { error: 'shortcut', settings: next }); }
      return this.json(res, 200, next);
    }
    if (p === '/api/install' && m === 'GET') return this.json(res, 200, await installInfo(this.paths));
    if (p === '/api/install/pick' && m === 'POST') {
      const body = await this.readBody(req, 4096) || {};
      const title = this.settings.get().language === 'fr' ? 'Où installer Linewatch ?' : 'Where should Linewatch be installed?';
      const picked = await pickFolder(body.start || '', title);
      return this.json(res, 200, { path: picked });
    }
    if (p === '/api/install' && m === 'POST') {
      const body = await this.readBody(req, 8192);
      if (!body) return this.json(res, 400, { error: 'bad-request' });
      const pick = {};
      for (const k of ['desktopIcon', 'startMenu', 'autostart', 'keepRunning']) pick[k] = body[k] === true;
      if (body.mode === 'copy') {
        const s = this.settings.get();
        let out;
        try { out = await installTo(this.paths, body.target, Object.assign({ language: s.language, theme: s.theme }, pick), this.store); }
        catch (e) { logf('install failed: ' + e.message); return this.json(res, 500, { error: e.message === 'same-folder' ? 'same-folder' : 'install' }); }
        this.settings.set({ installed: true });
        await launchAfterExit(out.target);
        this.json(res, 200, { ok: true, moved: true, target: out.target, failed: out.failed });
        setTimeout(() => this.onQuit(), 400);
        return;
      }
      const before = this.settings.get();
      let next = this.settings.set(Object.assign({ installed: true }, pick));
      const failed = [];
      for (const kind of ['autostart', 'desktopIcon', 'startMenu']) {
        if (before[kind] !== next[kind] && !(await this.setShortcut(kind, next[kind]))) failed.push(kind);
      }
      if (failed.length) next = this.settings.set(Object.fromEntries(failed.map(k => [k, before[k]])));
      return this.json(res, 200, { ok: true, moved: false, failed, settings: next });
    }
    if (p === '/api/uninstall' && m === 'POST' && this.paths.store) return this.json(res, 400, { error: 'store' });
    if (p === '/api/uninstall' && m === 'POST') {
      await uninstall(this.paths);
      this.settings.set({ installed: false, desktopIcon: false, startMenu: false, autostart: false });
      this.json(res, 200, { ok: true });
      setTimeout(() => this.onQuit(), 400);
      return;
    }
    if (p === '/api/clear' && m === 'POST') {
      this.store.clearAll();
      this.dayCache.clear();
      logf('history cleared');
      return this.json(res, 200, { ok: true });
    }
    if (p === '/api/open' && m === 'POST') {
      const target = url.searchParams.get('what') === 'data' ? this.paths.data : this.paths.logs;
      if (!openFolder(target)) return this.json(res, 500, { error: 'open' });
      return this.json(res, 200, { ok: true });
    }
    if (p === '/api/window' && m === 'POST') {
      openWindow(`http://127.0.0.1:${this.port}/?t=${this.token}`, this.paths);
      return this.json(res, 200, { ok: true });
    }
    if (p === '/api/quit' && m === 'POST') {
      this.json(res, 200, { ok: true });
      setTimeout(() => this.onQuit(), 200);
      return;
    }
    return this.json(res, 404, { error: 'not-found' });
  }
}
