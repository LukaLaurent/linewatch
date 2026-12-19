import path from 'node:path';
import dns from 'node:dns';
import net from 'node:net';
import https from 'node:https';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { logf, run, dayKey, median, avg, jitterOf } from './util.js';
import { classifyEvent, EVENT_LEVEL, wifiReason } from './events.js';
import { diagnose } from './diagnose.js';
import { healthChecks, cableAnalysis, adapterKind, capability, fmtSpeed } from './health.js';
import { recommendFromInfo } from './cards.js';

const EXCLUDED = new Set(['sleep', 'card_change']);

const LIVE_MAX = 900;
const TCP_TARGETS = [['1.1.1.1', 443], ['8.8.8.8', 443]];
const SAVING_KW = ['*EEE', 'AdvancedEEE', 'EnableGreenEthernet', 'GigaLite', 'EnableGigaLite', 'PowerSavingMode', 'ULPMode', 'EnableDynamicPowerGating', '*SelectiveSuspend', 'ReduceSpeedOnPowerDown'];

function isApipa(ip) { return ip.startsWith('169.254.'); }

export class Monitor {
  constructor(paths, settings, store, emit) {
    this.paths = paths;
    this.settings = settings;
    this.store = store;
    this.emit = emit;
    this.cfg = null;
    this.info = null;
    this.wifi = [];
    this.wifiRing = [];
    this.live = [];
    this.prevA = new Map();
    this.prevUp = new Map();
    this.counters = {};
    this.targets = new Map();
    this.netBase = [];
    this.gwBase = [];
    this.lastGwReply = 0;
    this.gwSince = 0;
    this.primaryId = store.state.primaryId || '';
    this.dnsState = { last: null, fails: 0, oks: 0, servers: {}, busy: false, next: 0, log: [] };
    this.tcp = { busy: false, lastOk: 0, lastFail: 0, lastAt: 0 };
    this.outage = null;
    this.downRun = 0;
    this.downStart = 0;
    this.downLayers = {};
    this.okRun = 0;
    this.okStart = 0;
    this.qual = null;
    this.qualBad = 0;
    this.qualGood = 0;
    this.dnsInc = null;
    this.bucket = null;
    this.lastTs = 0;
    this.sampler = null;
    this.stopping = false;
    this.ready = false;
    this.startedAt = Date.now();
    this.statusState = { state: 'starting', layer: '', since: Date.now() };
    this.targetEpisodes = {};
    this.today = { day: dayKey(), mon: 0, down: 0, deg: 0 };
    this.timers = [];
    this.publicIp = store.state.publicIp || '';
    this.pubBusy = false;
    if (!store.state.ad) store.setState('ad', {});
    if (!store.state.flaps) store.setState('flaps', []);
    if (!store.state.peak) store.setState('peak', { rx: 0, tx: 0 });
    this.loadToday();
  }

  loadToday() {
    for (const b of this.store.readDay(this.today.day)) {
      this.today.mon += b.c || 0;
      this.today.down += b.dn || 0;
      this.today.deg += b.dg || 0;
    }
  }

  start() {
    const prev = this.store.state.lastTs;
    if (prev && Date.now() - prev > 30000) {
      this.store.addJournal({ ts: prev, src: 'app', tag: 'app_off', lvl: 'info', p: { from: prev, to: Date.now(), s: Math.round((Date.now() - prev) / 1000) } });
    }
    for (const inc of this.store.incidents.filter(i => i.ongoing)) {
      inc.ongoing = false;
      inc.end = inc.end || prev || inc.start;
      inc.dur = Math.round((inc.end - inc.start) / 1000);
      inc.cut = true;
      this.store.saveIncident(inc);
    }
    this.store.addJournal({ ts: Date.now(), src: 'app', tag: 'app_start', lvl: 'info', p: {} });
    this.spawnSampler();
    this.timers.push(setInterval(() => this.dnsTick(), 1000));
    this.timers.push(setInterval(() => this.checkPublicIp(), 600000));
    this.timers.push(setInterval(() => this.store.prune(this.settings.get().keepDays, this.settings.get().incidentDays), 3600000));
    this.timers.push(setInterval(() => { if (this.lastTs && Date.now() - this.lastTs > 15000 && this.ready) this.emit({ type: 'stale' }); }, 5000));
    setTimeout(() => this.checkPublicIp(), 4000);
    this.store.prune(this.settings.get().keepDays, this.settings.get().incidentDays);
  }

  stop() {
    this.stopping = true;
    for (const t of this.timers) clearInterval(t);
    if (this.outage) this.closeOutage(this.lastTs || Date.now(), true);
    if (this.qual) this.closeQuality(this.lastTs || Date.now());
    if (this.dnsInc) this.closeDns(this.lastTs || Date.now());
    this.flushBucket();
    this.store.addJournal({ ts: Date.now(), src: 'app', tag: 'app_stop', lvl: 'info', p: {} });
    this.store.flush();
    if (this.sampler) try { this.sampler.kill(); } catch {}
  }

  restartSampler() {
    if (this.sampler) try { this.sampler.kill(); } catch {}
  }

  spawnSampler() {
    if (this.stopping) return;
    const s = this.settings.get();
    const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(this.paths.server, 'sampler.ps1'), '-Targets', s.targets.join(','), '-ParentPid', String(process.pid), '-Backfill', this.store.journal.some(j => j.src === 'win') ? '1' : '14'];
    let child;
    try {
      child = spawn('powershell.exe', args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      logf('sampler spawn failed: ' + e.message);
      setTimeout(() => this.spawnSampler(), 5000);
      return;
    }
    this.sampler = child;
    logf('sampler started pid ' + child.pid);
    const rl = readline.createInterface({ input: child.stdout });
    rl.on('line', line => {
      let m;
      try { m = JSON.parse(line); } catch { return; }
      try { this.onMessage(m); } catch (e) { logf('message error: ' + (e && e.stack || e)); }
    });
    let err = '';
    child.stderr.on('data', d => { err += d.toString(); if (err.length > 4000) err = err.slice(-4000); });
    child.on('exit', code => {
      logf(`sampler exited code=${code} ${err.trim().slice(0, 600)}`);
      this.sampler = null;
      if (!this.stopping) setTimeout(() => this.spawnSampler(), 2000);
    });
  }

  onMessage(m) {
    if (m.k === 'tick') return this.onTick(m);
    if (m.k === 'cfg') return this.onCfg(m);
    if (m.k === 'info') return this.onInfo(m);
    if (m.k === 'wifi') return this.onWifi(m);
    if (m.k === 'events') return this.onEvents(m);
    if (m.k === 'ready') { this.ready = true; logf('sampler ready, logs: ' + (m.logs || []).join(', ')); }
  }

  journal(tag, lvl, p, ts) {
    const e = this.store.addJournal({ ts: ts || Date.now(), src: 'app', tag, lvl, p: p || {} });
    if (e) this.emit({ type: 'journal', entry: e });
    return e;
  }

  ifName(id) {
    const i = this.cfg && this.cfg.ifs.find(x => x.id === id);
    return i ? i.name : id;
  }

  kindOf(id) {
    const i = this.cfg && this.cfg.ifs.find(x => x.id === id);
    if (i) return i.type === 'Wireless80211' ? 'wifi' : 'ethernet';
    const a = this.info && this.info.adapters.find(x => x.id === id);
    return adapterKind(a);
  }

  onCfg(m) {
    const old = this.cfg;
    this.cfg = m;
    if (m.primary && m.primary !== this.primaryId) {
      if (this.primaryId) this.journal('primary_change', 'info', { from: this.ifName(this.primaryId), to: this.ifName(m.primary) });
      this.primaryId = m.primary;
      this.store.setState('primaryId', m.primary);
    }
    if (!old) return;
    for (const n of m.ifs) {
      const o = old.ifs.find(x => x.id === n.id);
      if (!o || !n.physical) continue;
      const ov = o.v4.join(','), nv = n.v4.join(',');
      if (ov !== nv && nv) {
        const apipa = n.v4.some(x => isApipa(x));
        this.journal(apipa ? 'apipa' : 'ip_change', apipa ? 'bad' : 'info', { name: n.name, from: ov || '-', to: nv });
      }
      if (o.gw.join(',') !== n.gw.join(',') && n.gw.length) this.journal('gw_change', 'info', { name: n.name, from: o.gw.join(', ') || '-', to: n.gw.join(', ') });
      if (o.dns.join(',') !== n.dns.join(',') && n.dns.length) this.journal('dns_change', 'info', { name: n.name, from: o.dns.join(', ') || '-', to: n.dns.join(', ') });
    }
  }

  onInfo(m) {
    const old = this.info;
    this.info = m;
    const ad = this.store.state.ad;
    for (const a of m.adapters) {
      const h = ad[a.id] ||= {};
      if (h.driverVersion && h.driverVersion !== a.driverVersion) this.journal('driver_change', 'info', { name: a.name, from: h.driverVersion, to: a.driverVersion });
      h.driverVersion = a.driverVersion;
      h.name = a.name;
      if (old) {
        const o = old.adapters.find(x => x.id === a.id);
        if (o && o.status !== a.status && (a.status === 'Disabled' || o.status === 'Disabled')) this.journal(a.status === 'Disabled' ? 'adapter_disabled' : 'adapter_enabled', a.status === 'Disabled' ? 'warn' : 'info', { name: a.name });
      }
    }
    if (old) {
      for (const o of old.adapters) if (!m.adapters.find(x => x.id === o.id)) this.journal('adapter_removed', 'warn', { name: o.name });
    }
    this.store.setState('ad', ad);
    if (m.gateway && m.gateway.mac && /^[0-9A-F-]{17}$/i.test(m.gateway.mac) && m.gateway.mac !== '00-00-00-00-00-00') {
      const prev = this.store.state.gwMac;
      if (prev && prev.ip === m.gateway.ip && prev.mac !== m.gateway.mac) this.journal('gwmac_change', 'warn', { ip: m.gateway.ip, from: prev.mac, to: m.gateway.mac });
      this.store.setState('gwMac', { ip: m.gateway.ip, mac: m.gateway.mac });
    }
  }

  onWifi(m) {
    const prev = this.wifi.find(x => x.connected);
    this.wifi = m.list || [];
    const cur = this.wifi.find(x => x.connected);
    if (cur) this.wifiRing.push({ t: m.ts, sig: cur.signal, bssid: cur.bssid });
    while (this.wifiRing.length && m.ts - this.wifiRing[0].t > 1800000) this.wifiRing.shift();
    if (prev && cur) {
      if (prev.ssid !== cur.ssid) this.journal('wifi_ssid', 'info', { from: prev.ssid, to: cur.ssid });
      else if (prev.bssid && cur.bssid && prev.bssid !== cur.bssid) this.journal('wifi_roam', 'info', { from: prev.bssid, to: cur.bssid, sig: cur.signal, ch: cur.channel });
    }
  }

  onEvents(m) {
    const services = (this.info ? this.info.adapters.map(a => a.service) : []).filter(Boolean);
    const added = [];
    for (const ev of m.list || []) {
      const tag = classifyEvent(ev, services);
      const e = this.store.addJournal({ ts: ev.ts, src: 'win', tag, lvl: EVENT_LEVEL[tag] || 'info', prov: ev.prov, eid: ev.id, log: ev.log, msg: ev.msg, reason: tag === 'wifi_disc' ? wifiReason(ev.msg) : undefined, key: ev.log + ':' + ev.rid });
      if (e) added.push(e);
    }
    if (!added.length) return;
    for (const e of added) {
      if (e.tag === 'link_down' && Date.now() - e.ts < 86400000) this.addFlap(null, e.ts);
    }
    this.emit({ type: 'journal', count: added.length });
    const now = Date.now();
    for (const inc of this.store.incidents) {
      if (inc.ongoing || now - inc.end > 600000) continue;
      if (added.some(e => e.ts >= inc.start - 90000 && e.ts <= inc.end + 60000)) this.rediagnose(inc);
    }
  }

  addFlap(id, ts) {
    const flaps = this.store.state.flaps;
    if (flaps.some(f => Math.abs(f.ts - ts) < 15000)) return;
    flaps.push({ id: id || this.primaryId, ts });
    const cut = Date.now() - 86400000;
    this.store.setState('flaps', flaps.filter(f => f.ts >= cut));
  }

  targetStat(ip) {
    let t = this.targets.get(ip);
    if (!t) { t = { ip, ok: [], res: [], intercepted: (this.store.state.intercepted || []).includes(ip) }; this.targets.set(ip, t); }
    return t;
  }

  onTick(m) {
    const ts = m.ts;
    if (this.lastTs && ts - this.lastTs > 20000) this.onGap(this.lastTs, ts);
    if (m.primary) this.primaryId = m.primary;
    const pid = this.primaryId;
    const prim = m.a.find(a => a.id === pid);
    const cfgP = this.cfg && this.cfg.ifs.find(x => x.id === pid);
    const kind = this.kindOf(pid);
    const link = !!(prim && prim.up);
    const v4 = cfgP ? cfgP.v4.map(x => x.split('/')[0]) : [];
    const hasIp = link && v4.some(x => !isApipa(x));
    const apipa = link && v4.length > 0 && v4.every(x => isApipa(x));

    let rx = 0, tx = 0, errs = 0;
    for (const a of m.a) {
      const p = this.prevA.get(a.id);
      if (p) {
        const dt = Math.max(0.2, (ts - p.ts) / 1000);
        const drx = a.rx - p.rx, dtx = a.tx - p.tx;
        const de = Math.max(0, a.re - p.re), dd = Math.max(0, a.rd - p.rd);
        const dp = Math.max(0, a.ru - p.ru);
        const c = this.counters[a.id] ||= { errs: 0, disc: 0, pkts: 0 };
        if (drx >= 0 && dp >= 0) { c.errs += de; c.disc += dd; c.pkts += dp; }
        if (a.id === pid && drx >= 0 && dtx >= 0) { rx = drx * 8 / dt; tx = dtx * 8 / dt; errs = de; }
      }
      this.prevA.set(a.id, { ts, rx: a.rx, tx: a.tx, re: a.re, rd: a.rd, ru: a.ru });
      const wasUp = this.prevUp.get(a.id);
      if (wasUp === true && !a.up && this.kindOf(a.id) === 'ethernet') this.addFlap(a.id, ts);
      this.prevUp.set(a.id, a.up);
      if (a.up && a.sp > 0 && this.kindOf(a.id) === 'ethernet') {
        const h = this.store.state.ad[a.id] ||= {};
        if (h.lastSpeed && h.lastSpeed !== a.sp) this.journal('speed_change', a.sp < h.lastSpeed ? 'warn' : 'info', { name: this.ifName(a.id), from: fmtSpeed(h.lastSpeed), to: fmtSpeed(a.sp) }, ts);
        h.lastSpeed = a.sp;
        if (!h.maxSpeed || a.sp > h.maxSpeed) { h.maxSpeed = a.sp; h.maxSpeedAt = ts; }
        const c = this.counters[a.id];
        if (c && c.pkts > 5000) h.errRate = c.errs / c.pkts;
        this.store.dirty.state = true;
      }
    }
    const peak = this.store.state.peak;
    if (rx > peak.rx) { peak.rx = rx; this.store.dirty.state = true; }
    if (tx > peak.tx) { peak.tx = tx; this.store.dirty.state = true; }

    let gwMs = null;
    const pubs = [];
    for (const r of m.p) {
      if (m.gw && r.ip === m.gw && gwMs === null) { gwMs = r.ms; if (r.ttl) this.gwTtl = r.ttl; continue; }
      pubs.push(r);
    }
    if (m.gw) {
      if (gwMs >= 0) { this.lastGwReply = ts; this.gwBase.push(gwMs); if (this.gwBase.length > 600) this.gwBase.shift(); }
      if (!this.gwSince) this.gwSince = ts;
    }
    const gwMed = median(this.gwBase.slice(-60));
    for (const r of pubs) {
      const t = this.targetStat(r.ip);
      t.res.push(r.ms);
      if (t.res.length > 60) t.res.shift();
      if (r.ms >= 0) { t.ok.push(r.ms); if (t.ok.length > 60) t.ok.shift(); if (r.ttl) { t.ttls = (t.ttls || []).concat(r.ttl).slice(-20); } }
      const med = median(t.ok);
      const sameTtl = this.gwTtl && t.ttls && t.ttls.length >= 5 && t.ttls.filter(x => x === this.gwTtl).length >= t.ttls.length * 0.8;
      if (t.ok.length >= 10 && med !== null && gwMed !== null) {
        const was = t.intercepted;
        t.intercepted = (sameTtl && med - gwMed <= 4) || (med <= 2 && med - gwMed <= 1.5);
        if (was !== t.intercepted) {
          const list = new Set(this.store.state.intercepted || []);
          if (t.intercepted) list.add(r.ip); else list.delete(r.ip);
          this.store.setState('intercepted', [...list]);
        }
      }
    }
    const real = pubs.filter(r => !this.targetStat(r.ip).intercepted);
    const use = real.length ? real : pubs;
    const okMs = use.filter(r => r.ms >= 0).map(r => r.ms);
    const icmpOk = okMs.length > 0;
    const best = icmpOk ? Math.min(...okMs) : -1;
    if (!icmpOk && link && !this.tcp.busy) this.tcpCheck();
    const tcpOk = this.tcp.lastOk && ts - this.tcp.lastOk < 4000;
    const netOk = icmpOk || tcpOk;
    if (icmpOk) { this.netBase.push(best); if (this.netBase.length > 900) this.netBase.shift(); }
    const gwPingable = this.gwPingable(ts);
    const gwOk = m.gw ? gwMs >= 0 : false;

    let layer = '';
    if (!prim) layer = 'link';
    else if (!link) layer = 'link';
    else if (!hasIp) layer = 'ip';
    else if (!netOk && gwPingable !== false && m.gw && !gwOk) layer = 'gateway';
    else if (!netOk && !m.gw) layer = 'gateway';
    else if (!netOk) layer = 'internet';
    const dnsBad = !layer && this.dnsState.fails >= 3;

    const w = kind === 'wifi' ? this.wifi.find(x => x.connected) : null;
    const s = { t: ts, l: link ? 1 : 0, g: m.gw ? gwMs : null, n: best, p: pubs.map(r => r.ms), d: this.dnsState.last ? (this.dnsState.last.ok ? 1 : 0) : null, rx: Math.round(rx), tx: Math.round(tx), e: errs, w: w ? w.signal : null, ly: layer, dn: dnsBad ? 1 : 0, ip: pubs.map(r => r.ip) };
    this.live.push(s);
    if (this.live.length > LIVE_MAX) this.live.shift();

    this.trackOutage(s, { layer, prim, kind, apipa, tcpOk, ts });
    this.trackQuality(s, ts, kind);
    this.trackTargets(ts, pubs);
    const st = layer ? 'down' : (this.qual || dnsBad || this.dnsInc) ? 'degraded' : 'ok';
    s.st = st;
    if (st !== this.statusState.state || layer !== this.statusState.layer) this.statusState = { state: st, layer, since: ts };
    this.addToBucket(s);
    this.lastTs = ts;
    this.store.state.lastTs = ts;
    this.store.dirty.state = true;
    this.emit({ type: 'tick', s, status: this.status() });
  }

  gwPingable(ts) {
    if (!this.gwSince || ts - this.gwSince < 60000) return null;
    if (this.lastGwReply) return ts - this.lastGwReply < 900000 ? true : (this.outage ? true : false);
    return false;
  }

  trackTargets(ts, pubs) {
    for (const r of pubs) {
      const t = this.targetStat(r.ip);
      if (t.intercepted || t.res.length < 30) continue;
      const lost = t.res.slice(-30).filter(x => x < 0).length / 30;
      const others = pubs.filter(o => o.ip !== r.ip && !this.targetStat(o.ip).intercepted).map(o => this.targetStat(o.ip)).filter(o => o.res.length >= 30);
      const othersOk = others.length && others.every(o => o.res.slice(-30).filter(x => x < 0).length / 30 < 0.1);
      const ep = this.targetEpisodes[r.ip];
      if (lost >= 0.8 && othersOk && !ep) {
        this.targetEpisodes[r.ip] = ts;
        this.journal('target_down', 'info', { ip: r.ip }, ts);
      } else if (ep && lost < 0.2) {
        delete this.targetEpisodes[r.ip];
        this.journal('target_up', 'info', { ip: r.ip, s: Math.round((ts - ep) / 1000) }, ts);
      }
    }
  }

  onGap(from, to) {
    const s = Math.round((to - from) / 1000);
    logf(`gap of ${s}s in samples`);
    if (this.outage) this.closeOutage(from, true);
    if (this.qual) this.closeQuality(from);
    if (this.dnsInc) this.closeDns(from);
    this.downRun = 0;
    this.okRun = 0;
    this.qualBad = 0;
    this.journal('gap', 'info', { from, to, s }, from);
    this.flushBucket();
    this.prevA.clear();
    this.lastGapEnd = to;
  }

  trackOutage(s, x) {
    const { layer, ts } = x;
    if (layer) {
      this.okRun = 0;
      if (!this.downRun) { this.downStart = ts; this.downLayers = {}; this.pendingErr = 0; }
      this.downRun++;
      this.downLayers[layer] = (this.downLayers[layer] || 0) + 1;
      if (!this.outage) {
        const thr = this.settings.get().outageSeconds;
        if (this.downRun >= thr || layer === 'link' || layer === 'ip') this.openOutage(this.downStart, x);
      } else {
        const o = this.outage;
        o.layers[layer] = (o.layers[layer] || 0) + 1;
        if (layer === 'link' && o.lastLayer !== 'link') o.flaps++;
        if (o.lastLayer === 'link' && layer !== 'link') o.ctx.linkBack = ts;
        o.lastLayer = layer;
        o.metrics.errs += s.e || 0;
        if (s.w != null) o.ctx.wifiMin = o.ctx.wifiMin == null ? s.w : Math.min(o.ctx.wifiMin, s.w);
        if (o.layers.link && !o.ctx.adapterGone && !x.prim) o.ctx.adapterGone = true;
        if (layer === 'internet' && !o.traceBusy && !o.trace && this.settings.get().traceOnOutage && (o.layers.internet || 0) >= 3) this.traceFor(o);
      }
    } else {
      this.downRun = 0;
      if (this.outage) {
        const o = this.outage;
        if (o.lastLayer === 'link') o.ctx.linkBack = ts;
        if (o.ctx.linkBack && !o.ctx.gwBack && s.g >= 0) o.ctx.gwBack = ts;
        if (!this.okRun) this.okStart = ts;
        o.lastLayer = '';
        this.okRun++;
        if (this.okRun >= 5) this.closeOutage(this.okStart);
      }
    }
  }

  snapshotBefore(start) {
    const before = this.live.filter(s => s.t >= start - 60000 && s.t < start);
    const pid = this.primaryId;
    const h = this.store.state.ad[pid] || {};
    const w = this.wifiRing.filter(r => r.t >= start - 120000 && r.t <= start);
    const a = this.info && this.info.adapters.find(x => x.id === pid);
    const savingOn = [];
    if (a && a.adv) for (const kw of SAVING_KW) if (a.adv[kw] && a.adv[kw].value !== '0' && a.adv[kw].value !== '') savingOn.push(a.adv[kw].name);
    if (a && a.pm && /enabled|true/i.test(a.pm.allowOff)) savingOn.push('PM');
    const cfgP = this.cfg && this.cfg.ifs.find(x => x.id === pid);
    return {
      kind: this.kindOf(pid), adapterName: this.ifName(pid), adapterId: pid,
      speedBefore: h.lastSpeed || 0, errBefore: before.reduce((n, s) => n + (s.e || 0), 0),
      wifiMin: w.length ? Math.min(...w.map(r => r.sig)) : null, bssidBefore: w.length ? w[w.length - 1].bssid : '',
      pubBefore: this.publicIp, gwMacBefore: this.store.state.gwMac ? this.store.state.gwMac.mac : '',
      ipBefore: cfgP ? cfgP.v4.join(', ') : '', gw: cfgP && cfgP.gw[0] || '', dnsServers: cfgP ? cfgP.dns : [], savingOn,
      halfDuplex: a ? !a.fullDuplex : false, netBase: median(this.netBase.slice(-300)), gwPingable: this.gwPingable(start)
    };
  }

  openOutage(start, x) {
    if (this.qual) this.closeQuality(start);
    if (this.dnsInc) this.closeDns(start);
    const ctx = this.snapshotBefore(start);
    const o = {
      id: this.store.nextId('i'), kind: 'outage', start, end: x.ts, ongoing: true, layers: Object.assign({}, this.downLayers), flaps: this.downLayers.link ? 1 : 0,
      lastLayer: x.layer, metrics: { errs: ctx.errBefore }, ctx, trace: null
    };
    if (x.apipa) o.ctx.apipa = true;
    if (!x.prim) o.ctx.adapterGone = true;
    this.outage = o;
    logf(`outage open ${o.id} layer=${x.layer}`);
    this.refreshDiagnosis(o);
    this.store.saveIncident(this.publicIncident(o));
    this.emit({ type: 'incident', incident: this.publicIncident(o), opened: true });
  }

  closeOutage(end, cut) {
    const o = this.outage;
    if (!o) return;
    this.outage = null;
    o.end = Math.max(end, o.start + 1000);
    o.ongoing = false;
    if (cut) o.cut = true;
    const pid = o.ctx.adapterId;
    const h = this.store.state.ad[pid] || {};
    o.ctx.speedAfter = h.lastSpeed || 0;
    if (o.ctx.linkBack && o.ctx.gwBack) o.ctx.gwAfterLink = Math.round((o.ctx.gwBack - o.ctx.linkBack) / 1000);
    const w = this.wifi.find(z => z.connected);
    if (w) { o.ctx.bssidAfter = w.bssid; o.ctx.bssidChanged = !!(o.ctx.bssidBefore && w.bssid && o.ctx.bssidBefore !== w.bssid); }
    const cfgP = this.cfg && this.cfg.ifs.find(z => z.id === pid);
    o.ctx.ipAfter = cfgP ? cfgP.v4.join(', ') : '';
    o.ctx.flapsHour = this.store.state.flaps.filter(f => f.ts >= o.start - 3600000).length;
    this.refreshDiagnosis(o);
    const pub = this.publicIncident(o);
    this.store.saveIncident(pub);
    logf(`outage closed ${o.id} ${pub.dur}s cause=${pub.cause.code}`);
    this.emit({ type: 'incident', incident: pub, closed: true });
    setTimeout(() => this.rediagnose(pub), 20000);
    setTimeout(() => { this.checkPublicIp(pub.id); }, 8000);
    setTimeout(() => this.rediagnose(pub), 60000);
  }

  publicIncident(o) {
    const end = o.ongoing ? (this.lastTs || Date.now()) : o.end;
    return {
      id: o.id, kind: o.kind, start: o.start, end, dur: Math.max(1, Math.round((end - o.start) / 1000)), ongoing: o.ongoing, cut: !!o.cut,
      layers: o.layers || {}, flaps: o.flaps || 0, metrics: o.metrics, ctx: o.ctx, trace: o.trace || null, cause: o.cause, evIds: o.evIds || [], excluded: !!(o.cause && EXCLUDED.has(o.cause.code))
    };
  }

  eventsFor(inc) {
    const to = (inc.ongoing ? Date.now() : inc.end) + 60000;
    return this.store.journal.filter(j => j.ts >= inc.start - 90000 && j.ts <= to);
  }

  refreshDiagnosis(o) {
    const inc = this.publicIncident(o);
    const ctx = Object.assign({}, o.ctx, { events: this.eventsFor(inc), errDelta: o.metrics.errs || 0, trace: o.trace, flapsHour: o.ctx.flapsHour || this.store.state.flaps.filter(f => f.ts >= o.start - 3600000).length });
    if (o.ctx.pubAfter && o.ctx.pubBefore && o.ctx.pubAfter !== o.ctx.pubBefore) ctx.publicIpChanged = true;
    if (this.lastGapEnd && Math.abs(o.start - this.lastGapEnd) < 60000) ctx.gap = true;
    const oEnd = o.ongoing ? Date.now() : o.end;
    if ((this.cardWindows || []).some(w => o.start <= w.to && oEnd >= w.from)) ctx.cardChange = true;
    o.cause = diagnose(inc, ctx);
    o.evIds = ctx.events.map(e => e.id);
  }

  rediagnose(pub) {
    const stored = this.store.incidents.find(i => i.id === pub.id);
    if (!stored || stored.ongoing) return;
    this.refreshDiagnosis(stored);
    stored.excluded = EXCLUDED.has(stored.cause.code);
    this.store.saveIncident(stored);
    this.emit({ type: 'incident', incident: stored, updated: true });
  }

  async traceFor(o) {
    o.traceBusy = true;
    const r = await run('tracert', ['-d', '-h', '8', '-w', '700', '8.8.8.8'], { timeout: 40000 });
    const hops = [];
    for (const line of r.out.split(/\r?\n/)) {
      const mm = /^\s*(\d+)\s+(.*)$/.exec(line);
      if (!mm) continue;
      const ip = (/(\d+\.\d+\.\d+\.\d+)\s*$/.exec(mm[2]) || [])[1] || '';
      const times = (mm[2].match(/(<?\d+)\s*ms/g) || []).map(t => parseInt(t.replace('<', ''), 10));
      hops.push({ n: parseInt(mm[1], 10), ip, ms: times.length ? Math.min(...times) : null });
    }
    const okHops = hops.filter(h => h.ip && h.ms !== null && h.ip !== '8.8.8.8');
    o.trace = { at: Date.now(), hops, lastOk: okHops.length ? okHops[okHops.length - 1].ip : '', lastOkHop: okHops.length ? okHops[okHops.length - 1].n : 0, reached: hops.some(h => h.ip === '8.8.8.8') };
    o.traceBusy = false;
    if (this.outage === o) {
      this.refreshDiagnosis(o);
      this.store.saveIncident(this.publicIncident(o));
      this.emit({ type: 'incident', incident: this.publicIncident(o), updated: true });
    } else {
      const stored = this.store.incidents.find(i => i.id === o.id);
      if (stored) { stored.trace = o.trace; this.rediagnose(stored); }
    }
  }

  windowStats(n) {
    const w = this.live.slice(-n);
    let lost = 0, total = 0, gwLost = 0, gwTotal = 0;
    const ms = [], gms = [];
    const perTarget = {};
    for (const s of w) {
      if (s.ly) continue;
      s.p.forEach((v, i) => {
        const ip = s.ip[i];
        const t = this.targets.get(ip);
        if (t && t.intercepted) return;
        if (this.targetEpisodes[ip]) return;
        const pt = perTarget[ip] ||= { lost: 0, total: 0 };
        pt.total++;
        if (v < 0) pt.lost++;
      });
      if (s.n >= 0) ms.push(s.n);
      if (s.g !== null) { gwTotal++; if (s.g < 0) gwLost++; else gms.push(s.g); }
    }
    const entries = Object.entries(perTarget);
    const healthy = entries.some(([, v]) => v.total >= 10 && v.lost / v.total < 0.1);
    let deadTarget = '';
    const tail = 8;
    const lastRun = ip => {
      const t = this.targets.get(ip);
      return t ? t.res.slice(-tail) : [];
    };
    const othersFine = ip => entries.filter(([o]) => o !== ip).some(([o]) => { const r = lastRun(o); return r.length === tail && r.every(x => x >= 0); });
    for (const [ip, v] of entries) {
      const r = lastRun(ip);
      const fresh = r.length === tail && r.every(x => x < 0) && othersFine(ip);
      if ((healthy && v.total >= 10 && v.lost / v.total >= 0.6) || fresh) { deadTarget = ip; continue; }
      total += v.total;
      lost += v.lost;
    }
    return {
      deadTarget,
      loss: total ? lost / total * 100 : 0, gwLoss: gwTotal ? gwLost / gwTotal * 100 : 0, avg: avg(ms), max: ms.length ? Math.max(...ms) : null,
      jitter: jitterOf(ms), gwAvg: avg(gms), gwMax: gms.length ? Math.max(...gms) : null, samples: w.length, perTarget
    };
  }

  trackQuality(s, ts, kind) {
    if (this.outage || s.ly) { this.qualBad = 0; return; }
    const st = this.settings.get();
    const w = this.windowStats(30);
    if (w.samples < 15) return;
    const base = median(this.netBase.slice(-600));
    const gwBase = median(this.gwBase.slice(-600));
    const highLat = w.avg !== null && (w.avg >= st.latencyMs || (base !== null && w.avg > base * 3 && w.avg - base > 60));
    const highJit = w.jitter !== null && w.jitter >= Math.max(50, (base || 0));
    const bad = w.loss >= st.lossPercent || highLat || highJit;
    if (bad) { this.qualBad++; this.qualGood = 0; } else { this.qualGood++; this.qualBad = 0; }
    if (!this.qual && this.qualBad >= 10) {
      const ctx = this.snapshotBefore(ts - 30000);
      this.qual = { id: this.store.nextId('i'), kind: 'quality', start: ts - 30000, end: ts, ongoing: true, layers: {}, flaps: 0, metrics: { maxLoss: 0, maxMs: 0, baseline: base !== null ? Math.round(base) : null, gwLoss: 0, gwMax: 0, gwRise: 0, errs: 0, rx: [], tx: [], kinds: [] }, ctx };
      logf('quality incident open');
      this.emit({ type: 'incident', incident: this.publicIncident(this.qual), opened: true });
    }
    if (this.qual) {
      const q = this.qual;
      const m = q.metrics;
      m.maxLoss = Math.max(m.maxLoss, Math.round(w.loss));
      if (w.max !== null) m.maxMs = Math.max(m.maxMs, w.max);
      m.gwLoss = Math.max(m.gwLoss, Math.round(w.gwLoss));
      if (w.gwMax !== null) m.gwMax = Math.max(m.gwMax, w.gwMax);
      if (w.gwAvg !== null && gwBase !== null) m.gwRise = Math.max(m.gwRise, Math.round(w.gwAvg - gwBase));
      m.errs += s.e || 0;
      if (w.loss >= st.lossPercent && !m.kinds.includes('loss')) m.kinds.push('loss');
      if (highLat && !m.kinds.includes('latency')) m.kinds.push('latency');
      if (highJit && !m.kinds.includes('jitter')) m.kinds.push('jitter');
      m.rx.push(s.rx); m.tx.push(s.tx);
      if (m.rx.length > 600) { m.rx.shift(); m.tx.shift(); }
      if (s.w != null) q.ctx.wifiMin = q.ctx.wifiMin == null ? s.w : Math.min(q.ctx.wifiMin, s.w);
      const pts = Object.entries(w.perTarget);
      const badT = pts.filter(([, v]) => v.total >= 10 && v.lost / v.total >= 0.5);
      const okT = pts.filter(([, v]) => v.total >= 10 && v.lost / v.total < 0.05);
      m.onlyTarget = badT.length === 1 && okT.length >= 1 && !highLat ? badT[0][0] : '';
      if (this.qualGood >= 30) this.closeQuality(ts - 30000);
    }
  }

  closeQuality(end) {
    const q = this.qual;
    if (!q) return;
    this.qual = null;
    q.end = Math.max(end, q.start + 1000);
    q.ongoing = false;
    const m = q.metrics;
    const peak = this.store.state.peak;
    const rxA = avg(m.rx) || 0, txA = avg(m.tx) || 0;
    const util = Math.max(peak.rx > 2e6 ? rxA / peak.rx : 0, peak.tx > 1e6 ? txA / peak.tx : 0);
    q.ctx.util = util;
    q.ctx.rateText = `${(rxA / 1e6).toFixed(1)} / ${(txA / 1e6).toFixed(1)} Mbps`;
    m.rxAvg = Math.round(rxA); m.txAvg = Math.round(txA);
    delete m.rx; delete m.tx;
    this.refreshDiagnosis(q);
    const pub = this.publicIncident(q);
    this.store.saveIncident(pub);
    this.emit({ type: 'incident', incident: pub, closed: true });
  }

  openDns(ts) {
    const ctx = this.snapshotBefore(ts);
    this.dnsInc = { id: this.store.nextId('i'), kind: 'dns', start: ts, end: ts, ongoing: true, layers: {}, flaps: 0, metrics: { dnsFails: this.dnsState.fails, errors: [] }, ctx };
    this.refreshDiagnosis(this.dnsInc);
    this.emit({ type: 'incident', incident: this.publicIncident(this.dnsInc), opened: true });
  }

  closeDns(end) {
    const d = this.dnsInc;
    if (!d) return;
    this.dnsInc = null;
    d.end = Math.max(end, d.start + 1000);
    d.ongoing = false;
    this.refreshDiagnosis(d);
    const pub = this.publicIncident(d);
    this.store.saveIncident(pub);
    this.emit({ type: 'incident', incident: pub, closed: true });
  }

  async tcpCheck() {
    this.tcp.busy = true;
    const one = ([host, port]) => new Promise(resolve => {
      const sock = net.connect({ host, port, timeout: 1500 });
      const done = ok => { sock.destroy(); resolve(ok); };
      sock.once('connect', () => done(true));
      sock.once('timeout', () => done(false));
      sock.once('error', () => done(false));
    });
    const res = await Promise.all(TCP_TARGETS.map(one));
    if (res.some(Boolean)) this.tcp.lastOk = Date.now();
    else this.tcp.lastFail = Date.now();
    this.tcp.busy = false;
  }

  async dnsTick() {
    const d = this.dnsState;
    const now = Date.now();
    if (d.busy || now < d.next || !this.cfg) return;
    const p = this.cfg.ifs.find(x => x.id === this.primaryId);
    const servers = p ? p.dns : [];
    if (!servers.length || this.outage) { d.next = now + 3000; return; }
    d.busy = true;
    const names = this.settings.get().dnsNames;
    d.i = (d.i || 0) + 1;
    const server = servers[d.i % servers.length];
    const name = names[d.i % names.length];
    const r = new dns.Resolver({ timeout: 2500, tries: 1 });
    r.setServers([server]);
    const t0 = Date.now();
    const res = await new Promise(resolve => r.resolve4(name, (err, addrs) => resolve({ ok: !err && addrs && addrs.length > 0, err: err ? err.code : '', ms: Date.now() - t0 })));
    res.server = server; res.name = name; res.ts = now;
    d.last = res;
    const sv = d.servers[server] ||= { ok: 0, fail: 0, ms: null, last: 0, lastOk: null };
    if (res.ok) { sv.ok++; sv.ms = res.ms; d.fails = 0; d.oks++; } else { sv.fail++; d.fails++; d.oks = 0; d.log.push(now); }
    sv.last = now; sv.lastOk = res.ok; sv.err = res.err;
    d.log = d.log.filter(t => now - t < 86400000);
    const netFine = this.live.length && !this.live[this.live.length - 1].ly;
    if (!res.ok && netFine && d.fails >= 3 && !this.dnsInc) this.openDns(now - 6000);
    if (this.dnsInc) {
      this.dnsInc.metrics.dnsFails = Math.max(this.dnsInc.metrics.dnsFails, d.fails);
      if (!res.ok && res.err && !this.dnsInc.metrics.errors.includes(res.err)) this.dnsInc.metrics.errors.push(res.err);
      if (d.oks >= 2) this.closeDns(now);
    }
    d.next = now + (res.ok ? 5000 : 2000);
    d.busy = false;
  }

  checkPublicIp(incId) {
    if (!this.settings.get().publicIp || this.pubBusy) return;
    this.pubBusy = true;
    const req = https.get('https://api.ipify.org?format=json', { timeout: 6000, headers: { 'User-Agent': 'Linewatch' } }, res => {
      let body = '';
      res.on('data', c => { body += c; if (body.length > 2000) req.destroy(); });
      res.on('end', () => {
        this.pubBusy = false;
        let ip = '';
        try { ip = JSON.parse(body).ip || ''; } catch {}
        if (!net.isIP(ip)) return;
        if (this.publicIp && this.publicIp !== ip) this.journal('publicip_change', 'info', { from: this.publicIp, to: ip });
        this.publicIp = ip;
        this.store.setState('publicIp', ip);
        if (incId) {
          const inc = this.store.incidents.find(i => i.id === incId);
          if (inc) { inc.ctx.pubAfter = ip; this.rediagnose(inc); }
        }
      });
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => { this.pubBusy = false; });
  }

  addToBucket(s) {
    const slot = Math.floor(s.t / 10000) * 10000;
    if (this.bucket && this.bucket.t !== slot) this.flushBucket();
    if (!this.bucket) this.bucket = { t: slot, s: [] };
    this.bucket.s.push(s);
    const day = dayKey(s.t);
    if (day !== this.today.day) this.today = { day, mon: 0, down: 0, deg: 0 };
    this.today.mon++;
    if (s.st === 'down') this.today.down++;
    else if (s.st === 'degraded') this.today.deg++;
  }

  flushBucket() {
    const b = this.bucket;
    this.bucket = null;
    if (!b || !b.s.length) return;
    const ss = b.s;
    const gms = ss.filter(s => s.g >= 0).map(s => s.g);
    const gl = ss.filter(s => s.g !== null && s.g < 0).length;
    const gt = ss.filter(s => s.g !== null).length;
    const nms = ss.filter(s => s.n >= 0).map(s => s.n);
    let lost = 0, total = 0;
    for (const s of ss) s.p.forEach((v, i) => { const t = this.targets.get(s.ip[i]); if (t && t.intercepted) return; total++; if (v < 0) lost++; });
    const ws = ss.filter(s => s.w != null).map(s => s.w);
    const r1 = x => x === null ? null : Math.round(x * 10) / 10;
    this.store.addBucket({
      t: b.t, c: ss.length, dn: ss.filter(s => s.st === 'down').length, dg: ss.filter(s => s.st === 'degraded').length,
      g: [r1(avg(gms)), gms.length ? Math.max(...gms) : null, gt ? Math.round(gl / gt * 100) : null],
      n: [r1(avg(nms)), nms.length ? Math.max(...nms) : null, total ? Math.round(lost / total * 100) : null],
      j: r1(jitterOf(nms)), rx: Math.round(avg(ss.map(s => s.rx)) || 0), tx: Math.round(avg(ss.map(s => s.tx)) || 0),
      w: ws.length ? Math.min(...ws) : null, d: ss.filter(s => s.dn).length, ly: (ss.find(s => s.ly) || {}).ly || ''
    });
  }

  status() {
    const pid = this.primaryId;
    const cfgP = this.cfg && this.cfg.ifs.find(x => x.id === pid);
    const a = this.info && this.info.adapters.find(x => x.id === pid);
    const last = this.live[this.live.length - 1];
    const w60 = this.windowStats(60);
    const kind = this.kindOf(pid);
    const h = this.store.state.ad[pid] || {};
    const d = this.dnsState;
    const open = [this.outage, this.qual, this.dnsInc].filter(Boolean).map(o => this.publicIncident(o));
    const lastAd = last ? last : null;
    return {
      state: this.statusState.state, layer: this.statusState.layer, since: this.statusState.since, ready: this.ready,
      adapter: { id: pid, name: cfgP ? cfgP.name : (a ? a.name : ''), desc: cfgP ? cfgP.desc : (a ? a.desc : ''), kind, up: lastAd ? !!lastAd.l : false, speed: h.lastSpeed || 0, ip: cfgP ? cfgP.v4 : [], mac: cfgP ? cfgP.mac : '', dhcp: cfgP ? cfgP.dhcp : null },
      gateway: { ip: cfgP && cfgP.gw[0] || '', ms: last ? last.g : null, pingable: this.gwPingable(Date.now()), mac: this.store.state.gwMac ? this.store.state.gwMac.mac : '' },
      targets: [...this.targets.values()].filter(t => this.settings.get().targets.includes(t.ip)).map(t => ({ ip: t.ip, ms: t.res.length ? t.res[t.res.length - 1] : null, loss: t.res.length ? Math.round(t.res.filter(x => x < 0).length / t.res.length * 100) : 0, med: median(t.ok), intercepted: t.intercepted, down: !!this.targetEpisodes[t.ip] })),
      dns: { last: d.last, servers: cfgP ? cfgP.dns.map(ip => Object.assign({ ip }, d.servers[ip] || {})) : [], fails: d.fails, fail24: d.log.length },
      wifi: kind === 'wifi' ? this.wifi.find(x => x.connected) || null : null,
      stats: { loss: Math.round(w60.loss * 10) / 10, avg: w60.avg !== null ? Math.round(w60.avg * 10) / 10 : null, jitter: w60.jitter !== null ? Math.round(w60.jitter * 10) / 10 : null, gwAvg: w60.gwAvg !== null ? Math.round(w60.gwAvg * 10) / 10 : null, baseline: median(this.netBase.slice(-600)) },
      rates: { rx: last ? last.rx : 0, tx: last ? last.tx : 0, peakRx: this.store.state.peak.rx, peakTx: this.store.state.peak.tx },
      today: Object.assign({}, this.today),
      publicIp: this.settings.get().publicIp ? this.publicIp : '',
      open
    };
  }

  adapterById(id) {
    const a = this.info && this.info.adapters.find(x => x.id === id);
    return a ? { id: a.id, name: a.name, kind: adapterKind(a) } : null;
  }

  markCardChange(from, to) {
    this.cardWindows = (this.cardWindows || []).filter(w => w.from !== from && w.to > Date.now() - 86400000);
    this.cardWindows.push({ from, to });
  }

  health() {
    const pid = this.primaryId;
    const lastTick = this.live[this.live.length - 1];
    const liveAdapters = [];
    for (const [id, p] of this.prevA) {
      const up = this.prevUp.get(id);
      const h = this.store.state.ad[id] || {};
      liveAdapters.push({ id, up, sp: h.lastSpeed || 0 });
    }
    const flaps = {};
    for (const f of this.store.state.flaps) flaps[f.id] = (flaps[f.id] || 0) + 1;
    const history = {};
    for (const [id, h] of Object.entries(this.store.state.ad)) history[id] = Object.assign({}, h, { flaps24: flaps[id] || 0 });
    const checks = healthChecks({
      info: this.info, cfg: this.cfg, wifi: this.wifi, liveAdapters, primaryId: pid, counters: this.counters, flaps,
      journal: this.store.journal, intercepted: [...this.targets.values()].filter(t => t.intercepted).map(t => t.ip), gwPingable: this.gwPingable(Date.now()),
      dnsStats: { fail24: this.dnsState.log.length }, history
    });
    const adapters = ((this.info && this.info.adapters) || []).map(a => {
      const live = liveAdapters.find(x => x.id === a.id);
      const kind = adapterKind(a);
      return {
        id: a.id, name: a.name, desc: a.desc, kind, primary: a.id === pid, status: a.status, up: live ? live.up : a.status === 'Up',
        speed: live && live.up ? live.sp : 0, capable: capability(a), fullDuplex: a.fullDuplex, mac: a.mac, mtu: a.mtu,
        driver: { version: a.driverVersion, date: a.driverDate, provider: a.driverProvider, file: a.driverFile },
        adv: a.adv, pm: a.pm, counters: this.counters[a.id] || null, flaps24: flaps[a.id] || 0, history: history[a.id] || {},
        recs: recommendFromInfo(a, kind),
        cable: kind === 'ethernet' ? cableAnalysis(a, live && live.up ? live : null, history[a.id]) : null
      };
    });
    return { at: Date.now(), checks, adapters, routes: this.info ? this.info.routes : [], virtual: this.info ? this.info.virtual : [], lastTick: lastTick ? lastTick.t : 0 };
  }

  liveHistory() {
    return this.live;
  }
}
