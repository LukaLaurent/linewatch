const S = {
  settings: { language: 'en', theme: 'system' },
  status: null,
  live: [],
  version: '',
  startedAt: 0,
  view: 'live',
  incidents: [],
  incFilter: 'all',
  incSel: null,
  incDetail: null,
  days: [],
  day: null,
  journal: [],
  jrFilter: 'all',
  jrLimit: 200,
  health: null,
  lastTick: 0,
  charts: {}
};

const $ = id => document.getElementById(id);

function t(k, p) {
  const d = I18N[S.settings.language] || I18N.en;
  let s = d[k] !== undefined ? d[k] : (I18N.en[k] !== undefined ? I18N.en[k] : k);
  if (p && typeof s === 'string') for (const [a, b] of Object.entries(p)) s = s.split('{' + a + '}').join(b == null ? '' : String(b));
  return s;
}

function applyI18n() {
  document.documentElement.lang = S.settings.language;
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of document.querySelectorAll('[data-i18n-ph]')) el.placeholder = t(el.dataset.i18nPh);
  for (const el of document.querySelectorAll('[data-i18n-title]')) { el.title = t(el.dataset.i18nTitle); el.setAttribute('aria-label', el.title); }
  for (const b of document.querySelectorAll('.tab')) b.title = b.querySelector('.lbl').textContent;
  if (S.version) $('aboutVersion').textContent = t('about.version', { v: S.version });
  fitTabs();
}

function applyTheme() {
  const th = S.settings.theme;
  if (th === 'system') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', th);
  for (const c of Object.values(S.charts)) c.draw();
  const dark = th === 'dark' || (th === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  hostSend(dark ? 'dark' : 'light');
}

const HOST = window.chrome && window.chrome.webview ? window.chrome.webview : null;
if (HOST) document.body.classList.add('framed');

function hostSend(m) {
  if (HOST) try { HOST.postMessage(m); } catch {}
}

function initHost() {
  if (!HOST) return;
  document.body.classList.add('framed');
  HOST.addEventListener('message', e => { $('maxIcon').textContent = e.data === 'max' ? 'filter_none' : 'crop_square'; });
  $('winbtns').addEventListener('click', e => { const b = e.target.closest('[data-win]'); if (b) hostSend(b.dataset.win); });
  $('titlebar').addEventListener('dblclick', e => { if (!e.target.closest('button')) hostSend('max'); });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (S.settings) applyTheme(); });
  hostSend('state');
}

async function api(path, opts) {
  const o = Object.assign({ headers: {} }, opts || {});
  if (o.method && o.method !== 'GET') o.headers['X-LW'] = '1';
  if (o.body && typeof o.body !== 'string') { o.body = JSON.stringify(o.body); o.headers['Content-Type'] = 'application/json'; }
  const r = await fetch(path, o);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.error || 'http'); e.body = j; throw e; }
  return j;
}

function toast(msg, ok) {
  const el = $('toast');
  el.innerHTML = ok === false ? `<span class="fox">${nova('oops')}</span><span>${esc(msg)}</span>` : `<span class="ms">check_circle</span><span>${esc(msg)}</span>`;
  el.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.remove('show'), 2600);
}

function confirmBox(text) {
  return new Promise(resolve => {
    $('modalText').textContent = text;
    $('modalNova').innerHTML = nova('thinking');
    $('modal').classList.remove('hidden');
    const done = v => { $('modal').classList.add('hidden'); $('modalYes').onclick = null; $('modalNo').onclick = null; resolve(v); };
    $('modalYes').onclick = () => done(true);
    $('modalNo').onclick = () => done(false);
  });
}

function fmtMs(v) {
  if (v == null || v < 0) return '-';
  return v < 10 ? (Math.round(v * 10) / 10).toString() : Math.round(v).toString();
}

function fmtRate(bps) {
  if (bps == null) return ['-', ''];
  if (bps >= 1e9) return [(bps / 1e9).toFixed(2), 'Gbps'];
  if (bps >= 1e6) return [(bps / 1e6).toFixed(bps >= 1e8 ? 0 : 1), 'Mbps'];
  if (bps >= 1e3) return [Math.round(bps / 1e3).toString(), 'kbps'];
  return [Math.round(bps).toString(), 'bps'];
}

function fmtSpeed(bps) {
  if (!bps) return '-';
  if (bps >= 1e9) return (bps / 1e9) + ' Gbps';
  return Math.round(bps / 1e6) + ' Mbps';
}

function fmtDur(s) {
  s = Math.max(0, Math.round(s));
  if (s < 60) return t('time.s', { n: s });
  if (s < 3600) { const m = Math.floor(s / 60), r = s % 60; return r ? `${m} min ${String(r).padStart(2, '0')} s` : t('time.m', { n: m }); }
  if (s < 86400) { const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return `${h} h ${String(m).padStart(2, '0')} min`; }
  const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600);
  return `${t('time.d', { n: d })} ${h} h`;
}

const locale = () => S.settings.language === 'fr' ? 'fr-FR' : 'en-GB';
const fmtTime = ts => new Date(ts).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const fmtHM = ts => new Date(ts).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
const fmtDate = ts => new Date(ts).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' });
const fmtShort = ts => new Date(ts).toLocaleString(locale(), { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });

function dayKey(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const SIDE_ICON = { pc: 'computer', cable: 'cable', wifi: 'wifi', router: 'router', lan: 'lan', isp: 'public', dns: 'dns', usage: 'speed', remote: 'cloud_off', unknown: 'help' };
const KIND_LEVEL = { outage: 'bad', quality: 'warn', dns: 'warn' };
const JT_ICON = {
  app_start: 'play_circle', app_stop: 'stop_circle', app_off: 'pause_circle', gap: 'bedtime', primary_change: 'swap_horiz', ip_change: 'pin', apipa: 'error', gw_change: 'router', dns_change: 'dns',
  driver_change: 'system_update', adapter_disabled: 'block', adapter_enabled: 'check_circle', adapter_removed: 'link_off', gwmac_change: 'router', wifi_ssid: 'wifi', wifi_roam: 'wifi_tethering',
  speed_change: 'speed', publicip_change: 'public', target_down: 'cloud_off', target_up: 'cloud_done', link_down: 'link_off', link_up: 'link', driver_reset: 'restart_alt', driver_reset_done: 'restart_alt',
  downshift: 'trending_down', driver_error: 'memory', driver: 'memory', sleep: 'bedtime', resume: 'wb_sunny', crash: 'warning', shutdown: 'power_settings_new', boot: 'power', ip_conflict: 'call_split',
  port_exhaust: 'hub', tcp: 'hub', dhcp_fail: 'pin', dns_timeout: 'dns', wifi_conn: 'wifi', wifi_disc: 'wifi_off', wifi_fail: 'wifi_off', wifi_auth: 'lock', wifi: 'wifi', net_connected: 'lan', net_disconnected: 'lan', other: 'info'
};
const JR_GROUPS = {
  problems: e => e.lvl === 'bad' || e.lvl === 'warn',
  cable: e => /^(link_|driver|downshift|speed_change|adapter_)/.test(e.tag),
  wifi: e => /^wifi/.test(e.tag),
  ip: e => /^(ip_change|apipa|gw_change|dns_change|gwmac_change|publicip_change|dhcp_fail|ip_conflict|dns_timeout|primary_change|target_|net_|port_exhaust|tcp)/.test(e.tag),
  power: e => /^(sleep|resume|crash|shutdown|boot|gap)$/.test(e.tag),
  app: e => e.src === 'app' && /^(app_|gap)/.test(e.tag)
};

function journalText(e) {
  const p = Object.assign({}, e.p || {});
  if (p.s != null) p.d = fmtDur(p.s);
  return t('jt.' + e.tag, p);
}

function incTitle(i) {
  return i.cause ? t('cause.' + i.cause.code + '.t') : t('kind.' + i.kind);
}

function incLevel(i) {
  if (i.excluded) return 'info';
  return KIND_LEVEL[i.kind] || 'warn';
}

function incIcon(i) {
  if (i.excluded) return 'bedtime';
  return SIDE_ICON[i.cause ? i.cause.side : 'unknown'] || 'help';
}

function color(name) { return cssVar(name); }

function initCharts() {
  const ms = (v, tip) => tip ? fmtMs(v) + ' ms' : fmtMs(v);
  const rate = (v, tip) => { const r = fmtRate(v); return tip ? r.join(' ') : (v === 0 ? '0' : r[0] + (r[1] === 'Mbps' ? 'M' : r[1] === 'kbps' ? 'k' : r[1] === 'Gbps' ? 'G' : '')); };
  S.charts.lat = new TimeChart($('latChart'), { minMax: 20, fmtY: ms, empty: t('live.noData') });
  S.charts.traf = new TimeChart($('trafChart'), { minMax: 100000, fmtY: rate, ticks: 3 });
  S.charts.sig = new TimeChart($('sigChart'), { minMax: 100, fmtY: (v, tip) => Math.round(v) + (tip ? ' %' : ''), ticks: 2 });
  S.charts.dayLat = new TimeChart($('dayLat'), { minMax: 20, fmtY: ms, fmtX: tt => fmtHM(tt), empty: t('hist.noData') });
  S.charts.dayTraf = new TimeChart($('dayTraf'), { minMax: 100000, fmtY: rate, fmtX: tt => fmtHM(tt), ticks: 3 });
}

function legend(el, items) {
  el.innerHTML = items.map(([c, n]) => `<span><i style="background:${c}"></i>${esc(n)}</span>`).join('');
}

function bandsFrom(samples, key) {
  const out = [];
  let cur = null;
  const dangerSoft = 'rgba(214, 69, 69, 0.14)', warnSoft = 'rgba(224, 165, 38, 0.14)';
  for (const s of samples) {
    const st = s.st === 'down' ? 'down' : s.st === 'degraded' ? 'deg' : '';
    if (st && cur && cur.st === st && s.t - cur.to < 3000) { cur.to = s.t + 1000; continue; }
    if (cur) out.push(cur);
    cur = st ? { st, from: s.t, to: s.t + 1000 } : null;
  }
  if (cur) out.push(cur);
  return out.map(b => ({ from: b.from, to: b.to, color: b.st === 'down' ? dangerSoft : warnSoft, solid: b.st === 'down' ? color('--danger') : color('--warning'), label: t(b.st === 'down' ? 'st.down' : 'st.degraded') }));
}

function drawLiveCharts() {
  const L = S.live;
  const now = L.length ? L[L.length - 1].t : Date.now();
  const from = now - 15 * 60000;
  const orange = color('--orange'), teal = color('--teal'), danger = color('--danger');
  S.charts.lat.opts.empty = t('live.noData');
  S.charts.lat.set({
    from, to: now,
    series: [
      { name: t('live.internet'), color: orange, data: L.map(s => [s.t, s.n >= 0 ? s.n : null]), width: 1.8 },
      { name: t('live.gateway'), color: teal, data: L.map(s => [s.t, s.g != null && s.g >= 0 ? s.g : null]), width: 1.4 }
    ],
    bands: bandsFrom(L),
    marks: L.filter(s => !s.ly && s.p.some((v, i) => v < 0 && !(S.status && S.status.targets.find(x => x.ip === s.ip[i] && (x.intercepted || x.down))))).map(s => ({ t: s.t, color: danger }))
  });
  legend($('latLegend'), [[orange, t('live.internet')], [teal, t('live.gateway')], [danger, t('live.lost')]]);
  S.charts.traf.set({
    from, to: now,
    series: [
      { name: t('tile.down'), color: orange, data: L.map(s => [s.t, s.rx]), fill: 'rgba(242, 140, 40, 0.12)', width: 1.4 },
      { name: t('tile.up'), color: teal, data: L.map(s => [s.t, s.tx]), width: 1.4 }
    ]
  });
  legend($('trafLegend'), [[orange, t('tile.down')], [teal, t('tile.up')]]);
  const wifi = S.status && S.status.adapter.kind === 'wifi';
  $('sigCard').classList.toggle('hidden', !wifi);
  $('trafChart').parentElement.classList.toggle('span-2', !wifi);
  if (wifi) S.charts.sig.set({ from, to: now, series: [{ name: t('live.signalv'), color: teal, data: L.map(s => [s.t, s.w]), fill: 'rgba(82, 124, 130, 0.12)' }] });
}

function renderPill() {
  const st = S.status ? S.status.state : 'starting';
  const p = $('statusPill');
  p.className = 'pill ' + st;
  let txt = t('st.' + st);
  if (st === 'ok' && S.status.stats.avg != null) txt += ' · ' + fmtMs(S.status.stats.avg) + ' ms';
  $('statusText').textContent = txt;
}

function renderHero() {
  const s = S.status;
  const st = s ? s.state : 'starting';
  $('hero').className = 'hero card ' + st;
  const icon = { ok: 'check_circle', degraded: 'warning', down: 'error', starting: 'hourglass_top' }[st] || 'hourglass_top';
  $('heroIcon').innerHTML = `<span class="ms fill">${icon}</span>`;
  $('heroTitle').textContent = st === 'down' && s.layer ? t('layer.' + s.layer) : t('hero.' + st);
  let sub = '';
  if (s && s.since && st !== 'starting') sub = t('hero.since', { d: fmtDur((Date.now() - s.since) / 1000) });
  if (S.startedAt) sub += (sub ? ' · ' : '') + t('hero.recording', { t: fmtShort(S.startedAt) });
  if (S.lastTick && Date.now() - S.lastTick > 15000) sub = t('hero.stale');
  $('heroSub').textContent = sub;
  renderChain();
  const open = s ? s.open : [];
  $('openList').innerHTML = open.map(i => `<button class="open-item" data-inc="${i.id}"><span class="ico ${incLevel(i)}" style="width:36px;height:36px;border-radius:8px;display:grid;place-items:center"><span class="ms">${incIcon(i)}</span></span><span class="grow"><b>${esc(incTitle(i))}</b><span class="muted">${esc(t('live.open'))} · ${esc(fmtDur(i.dur))}</span></span><span class="ms">chevron_right</span></button>`).join('');
}

function renderChain() {
  const s = S.status;
  if (!s) { $('chain').innerHTML = ''; return; }
  const L = s.layer;
  const wifi = s.adapter.kind === 'wifi';
  const order = ['link', 'ip', 'gateway', 'internet'];
  const failAt = L ? order.indexOf(L) : -1;
  const node = (cls, icon, name, sub) => `<div class="cnode ${cls}"><span class="dot"><span class="ms">${icon}</span></span><b>${esc(name)}</b><small>${esc(sub || '')}</small></div>`;
  const link = cls => `<div class="clink ${cls}"></div>`;
  const pc = s.ready ? 'ok' : '';
  let linkCls = failAt === 0 ? 'bad' : 'ok';
  if (wifi && s.wifi && s.wifi.signal < 50 && failAt !== 0) linkCls = 'deg';
  let gwCls = failAt === 0 ? 'off' : (failAt === 1 || failAt === 2) ? 'bad' : (s.gateway.ms != null && s.gateway.ms >= 0) ? 'ok' : s.gateway.pingable === false ? '' : 'ok';
  const qual = s.open.some(o => o.kind === 'quality');
  let netCls = failAt >= 0 && failAt < 3 ? 'off' : failAt === 3 ? 'bad' : qual ? 'deg' : 'ok';
  const dnsDown = s.dns.fails >= 3 || s.open.some(o => o.kind === 'dns');
  let dnsCls = failAt >= 0 ? 'off' : dnsDown ? 'bad' : s.dns.last ? 'ok' : '';
  const linkSub = wifi ? (s.wifi ? s.wifi.signal + ' %' : '') : fmtSpeed(s.adapter.speed);
  const gwSub = s.gateway.ms != null && s.gateway.ms >= 0 ? fmtMs(s.gateway.ms) + ' ms' : (s.gateway.ip || '');
  const netSub = s.stats.avg != null ? fmtMs(s.stats.avg) + ' ms' : '';
  const dnsSub = s.dns.last && s.dns.last.ok ? s.dns.last.ms + ' ms' : '';
  const lk = (a, b) => b === 'off' ? '' : b === 'bad' ? 'bad' : (a === 'deg' || b === 'deg') ? 'deg' : 'ok';
  $('chain').innerHTML = [
    node(pc, 'computer', t('chain.pc'), s.adapter.name),
    link(lk(pc, linkCls)),
    node(linkCls, wifi ? 'wifi' : 'cable', t(wifi ? 'chain.wifi' : 'chain.link'), linkSub),
    link(lk(linkCls, gwCls)),
    node(gwCls, 'router', t('chain.router'), gwSub),
    link(lk(gwCls, netCls)),
    node(netCls, 'public', t('chain.internet'), netSub),
    link(lk(netCls, dnsCls)),
    node(dnsCls, 'dns', t('chain.dns'), dnsSub)
  ].join('');
}

function tile(icon, label, v, unit, sub, cls) {
  return `<div class="tile ${cls || ''}"><div class="label"><span class="ms">${icon}</span>${esc(label)}</div><div class="v">${esc(v)}${unit ? `<small>${esc(unit)}</small>` : ''}</div><div class="s">${esc(sub || '')}</div></div>`;
}

function renderTiles() {
  const s = S.status;
  if (!s) return;
  const st = s.stats;
  const base = st.baseline != null ? fmtMs(st.baseline) + ' ms' : '';
  const latCls = st.avg == null ? '' : st.avg > Math.max(150, (st.baseline || 0) * 3) ? 'warn' : '';
  const lossCls = st.loss >= 5 ? 'bad' : st.loss > 0 ? 'warn' : 'good';
  const rx = fmtRate(s.rates.rx), tx = fmtRate(s.rates.tx);
  const up = s.today.mon ? (s.today.mon - s.today.down) / s.today.mon * 100 : null;
  const upCls = up == null ? '' : up >= 99.9 ? 'good' : up >= 99 ? 'warn' : 'bad';
  $('tiles').innerHTML = [
    tile('timer', t('tile.latency'), fmtMs(st.avg), 'ms', base ? t('tile.baseline', { v: base }) : t('tile.last60'), latCls),
    tile('ssid_chart', t('tile.jitter'), fmtMs(st.jitter), 'ms', t('tile.last60')),
    tile('grain', t('tile.loss'), st.loss != null ? String(st.loss) : '-', '%', t('tile.last60'), lossCls),
    tile('download', t('tile.down'), rx[0], rx[1], t('tile.now')),
    tile('upload', t('tile.up'), tx[0], tx[1], t('tile.now')),
    tile('event_available', t('tile.today'), up == null ? '-' : up.toFixed(up >= 99.95 || up === 100 ? (up === 100 ? 0 : 2) : 2), '%', s.today.down ? fmtDur(s.today.down) + ' ' + t('st.down').toLowerCase() : fmtDur(s.today.mon), upCls)
  ].join('');
}

function renderConn() {
  const s = S.status;
  if (!s) return;
  const a = s.adapter;
  const rows = [
    [t('live.adapter'), `${a.name}<br><small class="faint">${esc(a.desc)}</small>`],
    [t('live.ip'), (a.ip || []).join(', ') + (a.dhcp != null ? ` <small class="faint">${esc(a.dhcp ? t('live.dhcp') : t('live.static'))}</small>` : '')],
    [t('live.gateway'), (s.gateway.ip || '-') + (s.gateway.mac ? ` <small class="faint mono">${esc(s.gateway.mac)}</small>` : '')]
  ];
  if (a.kind === 'wifi' && s.wifi) {
    const w = s.wifi;
    rows.push([t('live.ssid'), esc(w.ssid) + (w.bssid ? ` <small class="faint mono">${esc(w.bssid)}</small>` : '')]);
    rows.push([t('live.signalv'), `${w.signal} %${w.rssi != null ? ' · ' + w.rssi + ' dBm' : ''}`]);
    rows.push([t('live.channel'), `${w.channel || '-'} ${w.band ? '· ' + esc(w.band) : ''} ${w.radio ? '· ' + esc(w.radio) : ''}`]);
    rows.push([t('live.rate'), `${w.rx || '-'} / ${w.tx || '-'} Mbps`]);
  } else {
    rows.push([t('live.speed'), fmtSpeed(a.speed)]);
  }
  if (a.mac) rows.push([t('live.mac'), `<span class="mono">${esc(a.mac.match(/.{2}/g).join(':'))}</span>`]);
  if (s.publicIp) rows.push([t('live.publicIp'), `<span class="mono">${esc(s.publicIp)}</span>`]);
  $('connKv').innerHTML = rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v.replace(/<br>/g, '<br>')}</dd>`).join('');
}

function renderTargets() {
  const s = S.status;
  if (!s) return;
  const gw = s.gateway;
  const rows = [];
  if (gw.ip) {
    const ok = gw.ms != null && gw.ms >= 0;
    rows.push(`<div class="trow"><i class="${ok ? 'ok' : gw.pingable === false ? 'off' : 'bad'}"></i><div class="nm"><b>${esc(gw.ip)}</b><small>${esc(t('live.gateway'))}</small></div><span class="val">${ok ? fmtMs(gw.ms) + ' ms' : '-'}</span><span class="ls">${s.stats.gwAvg != null ? fmtMs(s.stats.gwAvg) + ' ms' : ''}</span></div>`);
  }
  for (const x of s.targets) {
    const ok = x.ms != null && x.ms >= 0;
    const cls = x.intercepted ? 'off' : x.down ? 'bad' : !ok ? 'bad' : x.loss > 5 ? 'deg' : 'ok';
    const sub = x.intercepted ? t('live.intercepted') : x.down ? t('live.targetDown') : t('live.internet');
    rows.push(`<div class="trow ${x.intercepted ? 'dim' : ''}" ${x.intercepted ? `data-tip="${esc(t('live.interceptedTip'))}"` : ''}><i class="${cls}"></i><div class="nm"><b>${esc(x.ip)}</b><small>${esc(sub)}</small></div><span class="val">${ok ? fmtMs(x.ms) + ' ms' : '-'}</span><span class="ls">${x.loss} % ${esc(t('live.lost').toLowerCase())}</span></div>`);
  }
  $('targetRows').innerHTML = rows.join('');
  $('dnsRows').innerHTML = s.dns.servers.map(d => {
    const cls = d.lastOk == null ? 'off' : d.lastOk ? 'ok' : 'bad';
    const total = (d.ok || 0) + (d.fail || 0);
    return `<div class="trow"><i class="${cls}"></i><div class="nm"><b>${esc(d.ip)}</b><small>${d.lastOk === false ? esc(d.err || '') : ''}</small></div><span class="val">${d.ms != null ? d.ms + ' ms' : '-'}</span><span class="ls">${total ? Math.round((d.fail || 0) / total * 100) : 0} % ${esc(t('live.lost').toLowerCase())}</span></div>`;
  }).join('') || `<p class="note">-</p>`;
}

let liveDrawQueued = false;
function renderLive() {
  renderPill();
  if (S.view !== 'live') return;
  renderHero();
  renderTiles();
  renderConn();
  renderTargets();
  if (!liveDrawQueued) {
    liveDrawQueued = true;
    requestAnimationFrame(() => { liveDrawQueued = false; drawLiveCharts(); });
  }
}

async function loadIncidents() {
  S.incidents = await api('/api/incidents');
  renderIncidents();
}

function renderIncCount() {
  const recent = S.incidents.filter(i => !i.excluded && Date.now() - i.start < 86400000).length;
  const el = $('incCount');
  el.textContent = recent;
  el.classList.toggle('hidden', !recent);
}

function renderIncidents() {
  renderIncCount();
  const filters = [['all', 'inc.all'], ['outage', 'inc.outages'], ['quality', 'inc.quality'], ['dns', 'inc.dns']];
  const showSleep = $('incSleep').checked;
  const base = S.incidents.filter(i => showSleep || !i.excluded);
  $('incFilters').innerHTML = filters.map(([k, l]) => `<button class="chip ${S.incFilter === k ? 'on' : ''}" data-f="${k}">${esc(t(l))}<span class="n">${k === 'all' ? base.length : base.filter(i => i.kind === k).length}</span></button>`).join('');
  const list = base.filter(i => S.incFilter === 'all' || i.kind === S.incFilter);
  if (!list.length) {
    $('incList').innerHTML = `<div class="empty"><div class="box"><div class="fox">${nova('sleeping')}</div><h3>${esc(t('inc.empty'))}</h3><p>${esc(t('inc.emptyText'))}</p></div></div>`;
  } else {
    let lastDay = '';
    const html = [];
    for (const i of list) {
      const d = dayKey(i.start);
      if (d !== lastDay) { html.push(`<div class="day-sep">${esc(fmtDate(i.start))}</div>`); lastDay = d; }
      html.push(incRow(i));
    }
    $('incList').innerHTML = html.join('');
  }
  if (!S.incSel && S.view === 'incidents') renderIncDetailEmpty();
}

function incRow(i, mini) {
  const lvl = incLevel(i);
  const conf = i.cause ? `<span class="badge ${i.cause.conf === 'high' ? 'b-orange' : 'b-grey'}">${esc(t('conf.' + i.cause.conf))}</span>` : '';
  const side = i.cause ? `<span class="badge b-teal">${esc(t('side.' + i.cause.side))}</span>` : '';
  const ongoing = i.ongoing ? `<span class="badge b-bad dot">${esc(t('inc.ongoing'))}</span>` : '';
  const excl = i.excluded ? `<span class="badge b-grey">${esc(t('inc.excluded'))}</span>` : '';
  return `<button class="inc ${S.incSel === i.id ? 'sel' : ''} ${i.excluded ? 'dim' : ''}" data-inc="${i.id}">
    <span class="ico ${lvl}"><span class="ms">${incIcon(i)}</span></span>
    <span class="t"><b>${esc(incTitle(i))}</b><span class="m"><span>${esc(fmtTime(i.start))}</span><span>${esc(t('kind.' + i.kind))}</span><span>${esc(fmtDur(i.dur))}</span></span>${mini ? '' : `<span class="bd">${ongoing}${side}${conf}${excl}</span>`}</span>
    ${mini ? `<span class="dur">${esc(fmtDur(i.dur))}</span>` : ''}
  </button>`;
}

function renderIncDetailEmpty() {
  $('incDetail').innerHTML = `<div class="empty"><div class="box"><div class="fox">${nova('default')}</div><p>${esc(t('inc.pick'))}</p></div></div>`;
}

async function openIncident(id) {
  S.incSel = id;
  if (S.view !== 'incidents') setView('incidents');
  for (const el of document.querySelectorAll('#incList .inc')) el.classList.toggle('sel', el.dataset.inc === id);
  document.querySelector('.split').classList.add('detail-open');
  try {
    S.incDetail = await api('/api/incidents/' + id);
    renderIncDetail();
  } catch {
    S.incSel = null;
    renderIncDetailEmpty();
  }
}

function whereHtml(side, lvl) {
  const steps = [['pc', 'computer', 'side.pc'], ['cable', 'cable', 'side.cable'], ['router', 'router', 'side.router'], ['isp', 'public', 'side.isp'], ['dns', 'dns', 'side.dns']];
  const map = { pc: 0, cable: 1, wifi: 1, lan: 2, router: 2, usage: 3, isp: 3, dns: 4, remote: 4 };
  const hit = map[side];
  return `<div class="where">${steps.map((s, i) => {
    const icon = i === 1 && side === 'wifi' ? 'wifi' : s[1];
    const label = i === 1 && side === 'wifi' ? t('side.wifi') : i === 3 && side === 'usage' ? t('side.usage') : t(s[2]);
    return (i ? '<span class="ln"></span>' : '') + `<div class="w ${hit === i ? 'hit ' + (lvl === 'warn' ? 'warn' : '') : ''}"><span class="ms">${icon}</span><span>${esc(label)}</span></div>`;
  }).join('')}</div>`;
}

function renderIncDetail() {
  const d = S.incDetail;
  if (!d) return renderIncDetailEmpty();
  const i = d.incident;
  const c = i.cause || { code: 'unknown', conf: 'low', side: 'unknown', ev: [], alt: [] };
  const lvl = incLevel(i);
  const end = i.ongoing ? Date.now() : i.end;
  const parts = [];
  parts.push(`<button class="btn btn-ghost btn-sm back" id="incBack"><span class="ms">arrow_back</span>${esc(t('inc.title'))}</button>`);
  parts.push(`<div class="d-head"><span class="ico ${lvl}"><span class="ms">${incIcon(i)}</span></span><div class="t"><h2>${esc(incTitle(i))}</h2>
    <div class="muted">${esc(fmtDate(i.start))} · ${esc(fmtTime(i.start))} · ${esc(fmtDur(i.dur))}</div>
    <div class="bd"><span class="badge b-${lvl === 'info' ? 'grey' : lvl}">${esc(t('kind.' + i.kind))}</span><span class="badge b-teal">${esc(t('inc.side'))}: ${esc(t('side.' + c.side))}</span><span class="badge ${c.conf === 'high' ? 'b-orange' : 'b-grey'}">${esc(t('inc.conf'))}: ${esc(t('conf.' + c.conf))}</span>${i.ongoing ? `<span class="badge b-bad dot">${esc(t('inc.ongoing'))}</span>` : ''}${i.excluded ? `<span class="badge b-grey">${esc(t('inc.excluded'))}</span>` : ''}${i.cut ? `<span class="badge b-grey">${esc(t('inc.cut'))}</span>` : ''}</div></div>
    <button class="btn btn-ghost btn-sm" id="incDelete"><span class="ms">delete</span>${esc(t('inc.delete'))}</button></div>`);
  parts.push(`<div class="card">${whereHtml(c.side, lvl)}<p class="d-explain" style="margin-top:16px">${esc(t('cause.' + c.code + '.d'))}</p></div>`);
  if (c.ev && c.ev.length) parts.push(`<div class="card"><div class="card-head"><h3>${esc(t('inc.why'))}</h3></div><ul class="list-ev">${c.ev.map(e => `<li><span class="ms">search</span><span>${esc(t(e.k, e.p))}</span></li>`).join('')}</ul></div>`);
  const todo = t('cause.' + c.code + '.a');
  if (Array.isArray(todo)) parts.push(`<div class="card"><div class="card-head"><h3>${esc(t('inc.todo'))}</h3></div><ul class="list-ev todo">${todo.map(a => `<li><span class="ms">build</span><span>${esc(a)}</span></li>`).join('')}</ul>${c.alt && c.alt.length ? `<div class="card-head sub"><h3>${esc(t('inc.other'))}</h3></div><div class="alt">${c.alt.map(a => `<span class="badge b-grey">${esc(t('cause.' + a + '.t'))}</span>`).join('')}</div>` : ''}</div>`);
  parts.push(`<div class="card chart-card"><div class="card-head"><h3>${esc(t('inc.timeline'))}</h3><div class="legend" id="incLegend"></div></div><div class="chart" id="incChart"></div></div>`);
  const ly = i.layers || {};
  const lyTotal = Object.values(ly).reduce((a, b) => a + b, 0);
  if (lyTotal) {
    const keys = ['link', 'ip', 'gateway', 'internet'].filter(k => ly[k]);
    parts.push(`<div class="card"><div class="card-head"><h3>${esc(t('inc.layers'))}</h3></div><div class="layers">${keys.map(k => `<i class="ly-${k}" style="width:${ly[k] / lyTotal * 100}%"></i>`).join('')}</div><div class="layer-legend">${keys.map(k => `<span><i class="ly-${k}"></i>${esc(t('layer.' + k))} · ${esc(fmtDur(ly[k]))}</span>`).join('')}</div></div>`);
  }
  const x = i.ctx || {};
  const facts = [];
  if (x.adapterName) facts.push([t('inc.adapter'), x.adapterName]);
  if (x.speedBefore) facts.push([t('inc.speedBefore'), fmtSpeed(x.speedBefore)]);
  if (x.speedAfter) facts.push([t('inc.speedAfter'), fmtSpeed(x.speedAfter)]);
  if (x.ipBefore) facts.push([t('inc.ipBefore'), x.ipBefore]);
  if (x.ipAfter && x.ipAfter !== x.ipBefore) facts.push([t('inc.ipAfter'), x.ipAfter]);
  if (x.pubBefore) facts.push([t('inc.pubBefore'), x.pubBefore]);
  if (x.pubAfter) facts.push([t('inc.pubAfter'), x.pubAfter]);
  if (x.wifiMin != null) facts.push([t('inc.wifiMin'), x.wifiMin + ' %']);
  if (i.flaps) facts.push([t('inc.flaps'), i.flaps]);
  if (i.metrics) {
    if (i.metrics.errs) facts.push([t('inc.errors'), i.metrics.errs]);
    if (i.metrics.maxLoss) facts.push([t('inc.maxLoss'), i.metrics.maxLoss + ' %']);
    if (i.metrics.maxMs) facts.push([t('inc.maxMs'), i.metrics.maxMs + ' ms']);
    if (i.metrics.baseline) facts.push([t('inc.baseline'), i.metrics.baseline + ' ms']);
    if (i.metrics.rxAvg != null) facts.push([t('inc.traffic'), `${fmtRate(i.metrics.rxAvg).join(' ')} / ${fmtRate(i.metrics.txAvg).join(' ')}`]);
  }
  if (facts.length) parts.push(`<div class="card"><div class="card-head"><h3>${esc(t('inc.facts'))}</h3></div><dl class="kv">${facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd class="mono">${esc(v)}</dd>`).join('')}</dl></div>`);
  if (i.trace && i.trace.hops && i.trace.hops.length) {
    parts.push(`<div class="card"><div class="card-head"><h3>${esc(t('inc.trace'))}</h3><span class="faint mono">${esc(fmtTime(i.trace.at))}</span></div><div class="hops">${i.trace.hops.map(h => `<div class="hop ${h.ip ? '' : 'dead'}"><span>${esc(t('inc.hop'))} ${h.n}</span><span>${esc(h.ip || t('inc.noReply'))}</span><span>${h.ms != null ? h.ms + ' ms' : '*'}</span></div>`).join('')}</div></div>`);
  }
  const evs = d.events.slice().sort((a, b) => a.ts - b.ts);
  parts.push(`<div class="card"><div class="card-head"><h3>${esc(t('inc.events'))}</h3></div>${evs.length ? `<div class="evs">${evs.map(e => `<div class="evr ${e.ts >= i.start && e.ts <= end ? 'inside' : ''}"><span class="tm">${esc(fmtTime(e.ts))}</span><span class="ms lv-${e.lvl}">${JT_ICON[e.tag] || 'info'}</span><span class="tx">${esc(journalText(e))}${e.src === 'win' ? `<small>${esc(e.prov)} ${e.eid} · ${esc(e.reason || e.msg || '')}</small>` : ''}</span></div>`).join('')}</div>` : `<p class="note">${esc(t('inc.noEvents'))}</p>`}</div>`);
  $('incDetail').innerHTML = `<div class="detail">${parts.join('')}</div>`;
  $('incBack').onclick = () => { document.querySelector('.split').classList.remove('detail-open'); };
  $('incDelete').onclick = async () => {
    if (!(await confirmBox(t('inc.delete') + ' ?'))) return;
    await api('/api/incidents/' + i.id, { method: 'DELETE' });
    S.incSel = null;
    S.incDetail = null;
    document.querySelector('.split').classList.remove('detail-open');
    loadIncidents();
  };
  const orange = color('--orange'), teal = color('--teal');
  const ch = new TimeChart($('incChart'), { minMax: 20, fmtY: (v, tip) => fmtMs(v) + (tip ? ' ms' : '') });
  let series, from, to;
  if (d.samples.length >= 20) {
    from = d.samples[0].t; to = d.samples[d.samples.length - 1].t;
    series = [
      { name: t('live.internet'), color: orange, data: d.samples.map(s => [s.t, s.n >= 0 ? s.n : null]), width: 1.8 },
      { name: t('live.gateway'), color: teal, data: d.samples.map(s => [s.t, s.g != null && s.g >= 0 ? s.g : null]) }
    ];
  } else {
    const b = d.buckets;
    from = b.length ? b[0].t : i.start - 600000; to = b.length ? b[b.length - 1].t + 10000 : end + 600000;
    series = [
      { name: t('live.internet'), color: orange, data: b.map(x => [x.t, x.n[0]]), width: 1.8 },
      { name: t('live.gateway'), color: teal, data: b.map(x => [x.t, x.g[0]]) }
    ];
  }
  ch.set({ from: Math.min(from, i.start - 60000), to: Math.max(to, end + 30000), series, bands: [{ from: i.start, to: end, color: lvl === 'bad' ? 'rgba(214, 69, 69, 0.16)' : 'rgba(224, 165, 38, 0.18)', solid: lvl === 'bad' ? color('--danger') : color('--warning'), label: incTitle(i) }] });
  S.charts.inc = ch;
  legend($('incLegend'), [[orange, t('live.internet')], [teal, t('live.gateway')]]);
}

async function loadDays() {
  S.days = await api('/api/days?n=30');
  if (!S.day) S.day = dayKey(Date.now());
  renderDays();
  loadDay(S.day);
}

function renderDays() {
  const days = S.days.slice().reverse();
  const html = days.map(d => {
    const up = d.mon ? (d.mon - d.down) / d.mon * 100 : null;
    const cls = up == null ? 'none' : up >= 99.9 ? '' : up >= 99 ? 'deg' : 'bad';
    const h = up == null ? 6 : Math.max(10, Math.min(100, d.mon / 8640 * 100));
    const tip = `${fmtDate(new Date(d.day + 'T12:00:00').getTime())}<br>${up == null ? t('hist.legendNone') : t('hist.uptime') + ' ' + up.toFixed(2) + ' %'}${d.outages ? '<br>' + t('hist.outages') + ' ' + d.outages : ''}`;
    return `<button class="dbar ${S.day === d.day ? 'sel' : ''}" data-day="${d.day}" data-tip="${esc(tip)}">${d.outages ? `<b>${d.outages}</b>` : ''}<i class="${cls}" style="height:${h}%"></i></button>`;
  }).join('');
  $('days').innerHTML = html;
}

async function loadDay(day) {
  S.day = day;
  renderDays();
  const d = await api('/api/day?d=' + day);
  S.dayData = d;
  renderDay();
}

function renderDay() {
  const d = S.dayData;
  if (!d) return;
  const start = d.start;
  $('dayTitle').textContent = fmtDate(start + 43200000);
  $('dayNext').disabled = d.day >= dayKey(Date.now());
  const b = d.buckets;
  const st = d.stats;
  const up = st.mon ? (st.mon - st.down) / st.mon * 100 : null;
  const inc = d.incidents.filter(i => !i.excluded);
  const nms = b.map(x => x.n[0]).filter(v => v != null);
  const loss = b.map(x => x.n[2]).filter(v => v != null);
  const avgLat = nms.length ? nms.reduce((a, c) => a + c, 0) / nms.length : null;
  const avgLoss = loss.length ? loss.reduce((a, c) => a + c, 0) / loss.length : null;
  $('dayTiles').innerHTML = [
    tile('event_available', t('hist.uptime'), up == null ? '-' : up.toFixed(up === 100 ? 0 : 2), '%', '', up == null ? '' : up >= 99.9 ? 'good' : up >= 99 ? 'warn' : 'bad'),
    tile('visibility', t('hist.monitored'), st.mon ? fmtDur(st.mon) : '-', '', ''),
    tile('link_off', t('hist.outages'), String(inc.filter(i => i.kind === 'outage').length), '', '', inc.some(i => i.kind === 'outage') ? 'bad' : ''),
    tile('timer_off', t('hist.downtime'), st.down ? fmtDur(st.down) : '0', '', ''),
    tile('timer', t('hist.avg'), fmtMs(avgLat), 'ms', ''),
    tile('grain', t('hist.loss'), avgLoss == null ? '-' : avgLoss.toFixed(2), '%', '')
  ].join('');
  drawStrip(b, start);
  $('dayAxis').innerHTML = [0, 3, 6, 9, 12, 15, 18, 21, 24].map(h => `<span>${String(h).padStart(2, '0')}h</span>`).join('');
  const orange = color('--orange'), teal = color('--teal'), danger = color('--danger');
  const bands = [];
  for (const x of b) if (x.dn) bands.push({ from: x.t, to: x.t + 10000, color: 'rgba(214, 69, 69, 0.18)', solid: danger, label: t('st.down') });
  S.charts.dayLat.opts.empty = t('hist.noData');
  S.charts.dayLat.set({
    from: start, to: start + 86400000, bands,
    series: [
      { name: t('live.internet'), color: orange, data: withGaps(b, x => x.n[0]), width: 1.4 },
      { name: t('live.gateway'), color: teal, data: withGaps(b, x => x.g[0]), width: 1.2 }
    ]
  });
  legend($('dayLatLegend'), [[orange, t('live.internet')], [teal, t('live.gateway')]]);
  S.charts.dayTraf.set({
    from: start, to: start + 86400000,
    series: [
      { name: t('tile.down'), color: orange, data: withGaps(b, x => x.rx), fill: 'rgba(242, 140, 40, 0.12)', width: 1.2 },
      { name: t('tile.up'), color: teal, data: withGaps(b, x => x.tx), width: 1.2 }
    ]
  });
  legend($('dayTrafLegend'), [[orange, t('tile.down')], [teal, t('tile.up')]]);
  $('dayInc').innerHTML = d.incidents.length ? d.incidents.sort((a, c) => c.start - a.start).map(i => incRow(i, true)).join('') : `<p class="note">${esc(t('inc.empty'))}</p>`;
}

function withGaps(b, f) {
  const out = [];
  let prev = 0;
  for (const x of b) {
    if (prev && x.t - prev > 30000) out.push([prev + 10000, null]);
    out.push([x.t, f(x)]);
    prev = x.t;
  }
  return out;
}

function drawStrip(b, start) {
  const wrap = $('dayStrip');
  let c = wrap.querySelector('canvas');
  if (!c) { c = document.createElement('canvas'); wrap.appendChild(c); }
  const r = wrap.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr);
  const g = c.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, r.width, r.height);
  const ok = color('--success'), deg = color('--warning'), bad = color('--danger');
  for (const x of b) {
    const x1 = (x.t - start) / 86400000 * r.width;
    const w = Math.max(1, 10000 / 86400000 * r.width);
    g.fillStyle = x.dn ? bad : x.dg ? deg : ok;
    g.globalAlpha = x.dn || x.dg ? 1 : 0.55;
    g.fillRect(x1, 0, w + 0.5, r.height);
  }
  g.globalAlpha = 1;
  wrap.onmousemove = e => {
    const rr = wrap.getBoundingClientRect();
    const ts = start + (e.clientX - rr.left) / rr.width * 86400000;
    const near = b.find(x => ts >= x.t && ts < x.t + 10000);
    showTip(`<div class="h">${esc(fmtTime(ts))}</div>${near ? `<div class="r">${esc(t('live.internet'))}: <b>${fmtMs(near.n[0])} ms</b></div><div class="r">${esc(t('tile.loss'))}: <b>${near.n[2] ?? '-'} %</b></div>` : `<div class="r">${esc(t('hist.legendNone'))}</div>`}`, e.clientX, e.clientY);
  };
  wrap.onmouseleave = hideTip;
}

async function loadJournal() {
  S.journal = await api('/api/journal');
  renderJournal();
}

function renderJournal() {
  const groups = ['all', 'problems', 'cable', 'wifi', 'ip', 'power', 'app'];
  const labels = { all: 'jr.all', problems: 'jr.problems', cable: 'jr.cable', wifi: 'jr.wifi', ip: 'jr.ip', power: 'jr.power', app: 'jr.app' };
  $('jrFilters').innerHTML = groups.map(g => `<button class="chip ${S.jrFilter === g ? 'on' : ''}" data-g="${g}">${esc(t(labels[g]))}<span class="n">${g === 'all' ? S.journal.length : S.journal.filter(JR_GROUPS[g]).length}</span></button>`).join('');
  const q = $('jrSearch').value.trim().toLowerCase();
  let list = S.journal.filter(e => S.jrFilter === 'all' || JR_GROUPS[S.jrFilter](e));
  if (q) list = list.filter(e => (journalText(e) + ' ' + (e.msg || '') + ' ' + (e.prov || '')).toLowerCase().includes(q));
  const shown = list.slice(0, S.jrLimit);
  if (!shown.length) {
    $('jrList').innerHTML = `<div class="empty"><div class="box"><div class="fox">${nova('sleeping')}</div><h3>${esc(t('jr.empty'))}</h3></div></div>`;
    return;
  }
  $('jrList').innerHTML = shown.map(e => `<div class="jr"><span class="tm">${esc(fmtShort(e.ts))}</span><span class="ms lv-${e.lvl}">${JT_ICON[e.tag] || 'info'}</span><span class="tx">${esc(journalText(e))}${e.src === 'win' && e.msg ? `<small class="clamp">${esc(e.reason ? e.reason + ' · ' : '')}${esc(e.msg)}</small>` : ''}</span><span class="src badge ${e.src === 'win' ? 'b-grey' : 'b-teal'}">${esc(e.src === 'win' ? t('jr.win') + ' ' + e.eid : 'Linewatch')}</span></div>`).join('') + (list.length > shown.length ? `<button class="btn btn-outline btn-sm more" id="jrMore">${esc(t('jr.more'))}</button>` : '');
  const more = $('jrMore');
  if (more) more.onclick = () => { S.jrLimit += 300; renderJournal(); };
}

async function loadHealth() {
  S.health = await api('/api/health');
  renderHealth();
}

const LVL_ICON = { bad: 'error', warn: 'warning', info: 'info', ok: 'check_circle' };

function renderHealth() {
  const h = S.health;
  if (!h) return;
  const bad = h.checks.filter(c => c.level === 'bad').length;
  const warn = h.checks.filter(c => c.level === 'warn').length;
  const cnt = $('healthCount');
  cnt.textContent = bad + warn;
  cnt.classList.toggle('hidden', !(bad + warn));
  cnt.classList.toggle('warn', !bad);
  $('hcSum').innerHTML = (bad ? `<span class="badge b-bad dot">${esc(t('hc.sumBad', { n: bad }))}</span>` : '') + (warn ? `<span class="badge b-warn dot">${esc(t('hc.sumWarn', { n: warn }))}</span>` : '') + (!bad && !warn ? `<span class="badge b-ok dot">${esc(t('hc.sumOk'))}</span>` : '');
  $('hcChecks').innerHTML = h.checks.map(c => `<div class="chk"><span class="ms lv-${c.level}">${LVL_ICON[c.level]}</span><div><div>${esc(t(c.k, c.p))}</div>${c.adv ? `<small>${esc(t(c.adv))}</small>` : ''}</div></div>`).join('');
  const eth = h.adapters.find(a => a.primary && a.kind === 'ethernet') || h.adapters.find(a => a.kind === 'ethernet' && a.up) || h.adapters.find(a => a.kind === 'ethernet');
  $('hcCable').innerHTML = eth && eth.cable ? cableCard(eth) : '';
  $('hcAdapters').innerHTML = h.adapters.map(adapterCard).join('');
}

const PAIR_COLORS = { orange: '#F28C28', green: '#3E9B6A', blue: '#3D6FD6', brown: '#8B5A2B' };

function rjSvg(pairs) {
  const pins = [['orange', true], ['orange', false], ['green', true], ['blue', false], ['blue', true], ['green', false], ['brown', true], ['brown', false]];
  const st = {};
  for (const p of pairs) st[p.color] = p.st;
  const w = 320, h = 210;
  let s = `<svg viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg" role="img">`;
  s += `<rect x="20" y="20" width="280" height="150" rx="18" fill="none" stroke="currentColor" stroke-opacity="0.25" stroke-width="2"/>`;
  s += `<rect x="120" y="170" width="80" height="26" rx="6" fill="none" stroke="currentColor" stroke-opacity="0.25" stroke-width="2"/>`;
  pins.forEach(([c, striped], i) => {
    const x = 46 + i * 32;
    const col = PAIR_COLORS[c];
    const state = st[c] || 'unknown';
    const dim = state === 'unused' || state === 'unknown';
    const id = 'st' + i;
    if (striped) s += `<defs><pattern id="${id}" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="8" height="8" fill="#F5F3EF"/><rect width="4" height="8" fill="${col}"/></pattern></defs>`;
    s += `<rect x="${x}" y="44" width="20" height="96" rx="6" fill="${striped ? `url(#${id})` : col}" opacity="${dim ? 0.3 : 1}" stroke="currentColor" stroke-opacity="0.15"/>`;
    s += `<text x="${x + 10}" y="160" text-anchor="middle" font-size="12" font-family="JetBrains Mono, monospace" fill="currentColor" fill-opacity="0.6">${i + 1}</text>`;
    if (state === 'suspect' || state === 'noisy') s += `<g stroke="#D64545" stroke-width="3.5" stroke-linecap="round"><path d="M${x + 2} 84L${x + 18} 100M${x + 18} 84L${x + 2} 100"/></g>`;
  });
  s += `</svg>`;
  return s;
}

function cableCard(a) {
  const c = a.cable;
  const stLvl = { ok: 'b-ok', limited: 'b-grey', degraded: 'b-warn', bad: 'b-bad', down: 'b-bad', unknown: 'b-grey' }[c.state];
  const order = { orange: 0, green: 1, blue: 2, brown: 3 };
  const pairs = c.pairs.slice().sort((x, y) => order[x.color] - order[y.color]);
  return `<div class="card"><div class="card-head"><h3>${esc(t('cable.title'))} · ${esc(a.name)}</h3><span class="badge ${stLvl} dot">${esc(c.speed ? fmtSpeed(c.speed) + ' · ' + (c.duplex === 'full' ? t('card.full') : t('card.half')) : t('card.down'))}</span><span class="badge b-grey">${esc(t('inc.conf'))}: ${esc(t('conf.' + c.confidence))}</span></div>
    <div class="cable-card"><div class="rj" style="color:var(--text)">${rjSvg(c.pairs)}</div>
    <div><div class="label" style="margin-bottom:12px">${esc(t('cable.pairsTitle'))}</div><div class="pairs">${pairs.map(p => `<div class="pair"><span class="sw2" style="background:${PAIR_COLORS[p.color]}"></span><span class="pt"><b>${esc(t('color.' + p.color))}</b>${esc(t('cable.pins', { p: p.pins }))}</span><span class="st ${p.st}">${esc(t('pair.' + p.st))}</span></div>`).join('')}</div>
    <div class="finds">${c.findings.map(f => `<p><span class="ms">lightbulb</span><span>${esc(t(f.k, f.p))}</span></p>`).join('')}</div>
    <p class="cable-note">${esc(t('cable.measured'))}</p></div></div></div>`;
}

function adapterCard(a) {
  const st = a.status === 'Disabled' ? `<span class="badge b-grey">${esc(t('card.disabled'))}</span>` : a.up ? `<span class="badge b-ok dot">${esc(a.speed ? fmtSpeed(a.speed) : t('st.ok'))}</span>` : `<span class="badge b-grey">${esc(t('card.down'))}</span>`;
  const rows = [
    [t('card.driver'), `<span class="nw">${esc(a.driver.version || '-')}</span> · <span class="nw">${esc(a.driver.date || '-')}</span><br><small class="faint">${esc(a.driver.provider || '')} ${esc(a.driver.file || '')}</small>`],
    [t('card.capable'), a.capable ? fmtSpeed(a.capable) : '-'],
    [t('card.duplex'), a.fullDuplex ? t('card.full') : t('card.half')]
  ];
  if (a.history && a.history.maxSpeed) rows.push([t('card.best'), fmtSpeed(a.history.maxSpeed)]);
  if (a.counters) rows.push([t('card.counters'), `${t('card.packets', { n: a.counters.pkts.toLocaleString(locale()) })} · ${t('card.errs', { n: a.counters.errs })} · ${t('card.disc', { n: a.counters.disc })}`]);
  if (a.kind === 'ethernet') rows.push([t('card.flaps'), String(a.flaps24)]);
  if (a.pm) rows.push([t('card.power'), /enabled|true/i.test(a.pm.allowOff) ? t('card.yes') : /disabled|false/i.test(a.pm.allowOff) ? t('card.no') : esc(a.pm.allowOff)]);
  if (a.mtu) rows.push([t('card.mtu'), String(a.mtu)]);
  const adv = Object.values(a.adv || {}).map(p => `<span class="tag" title="${esc(p.name)}">${esc(p.name)}: ${esc(p.display)}</span>`).join('');
  return `<div class="card adc"><h3><span class="ms">${a.kind === 'wifi' ? 'wifi' : 'settings_ethernet'}</span>${esc(a.name)} ${st} ${a.primary ? `<span class="badge b-orange">${esc(t('card.primary'))}</span>` : ''}</h3><div class="sub">${esc(a.desc)}</div>
    <dl class="kv">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join('')}</dl>
    ${adv ? `<div class="label" style="margin-top:16px">${esc(t('card.settings'))}</div><div class="adv-list">${adv}</div>` : ''}
    ${a.status === 'Disabled' ? '' : `<div class="card-act ${a.recs && a.recs.length ? 'warn' : 'ok'}"><span class="ms fill">${a.recs && a.recs.length ? 'bolt' : 'verified'}</span><span class="tx">${esc(a.recs && a.recs.length ? t('card.recCount', { n: a.recs.length }) : t('card.recNone'))}</span>
      <div class="btns">${a.recs && a.recs.length ? `<button class="btn btn-primary btn-sm" data-card-rec="${esc(a.id)}"><span class="ms">auto_fix_high</span><span>${esc(t('card.recBtn'))}</span></button>` : ''}<button class="btn btn-outline btn-sm" data-card-edit="${esc(a.id)}"><span class="ms">tune</span><span>${esc(t('card.edit'))}</span></button></div></div>`}</div>`;
}

const CARD = { data: null, edits: {}, busy: false };

function cardOpen(html) {
  $('cardSheet').innerHTML = html;
  $('cardModal').classList.remove('hidden');
}

function cardClose() {
  if (CARD.busy) return;
  $('cardModal').classList.add('hidden');
  CARD.data = null;
  CARD.edits = {};
}

function sheetHead(title, sub) {
  return `<div class="sheet-head"><div><h3>${esc(title)}</h3>${sub ? `<p class="muted">${esc(sub)}</p>` : ''}</div><button class="btn btn-ghost btn-sm btn-icon" data-card-close data-tip="${esc(t('btn.close'))}"><span class="ms">close</span></button></div>`;
}

async function cardLoad(id) {
  const name = (S.health && S.health.adapters.find(a => a.id === id) || {}).name || '';
  cardOpen(sheetHead(t('card.title', { name })) + `<div class="sheet-wait"><div class="spin"></div><p class="muted">${esc(t('card.loading'))}</p></div>`);
  try { CARD.data = await api('/api/card?id=' + encodeURIComponent(id)); }
  catch { CARD.data = null; cardOpen(sheetHead(t('card.title', { name })) + `<div class="sheet-wait"><div class="fox">${nova('oops')}</div><p>${esc(t('card.readFail'))}</p></div>`); return null; }
  CARD.edits = {};
  return CARD.data;
}

function recLine(r) {
  if (r.kw === '#pm') return t('rec.pm');
  if (r.kw === '#plan') return t('rec.plan');
  return t(r.why, { name: r.name, to: r.display, from: r.from });
}

async function cardRec(id) {
  const d = await cardLoad(id);
  if (!d) return;
  if (!d.recs.length) {
    cardOpen(sheetHead(t('card.recTitle'), d.name) + `<div class="sheet-wait"><div class="fox">${nova('happy')}</div><p>${esc(t('card.recDone'))}</p></div><div class="sheet-foot"><button class="btn btn-primary btn-sm" data-card-close>${esc(t('btn.close'))}</button></div>`);
    return;
  }
  cardOpen(sheetHead(t('card.recTitle'), d.name) + `<div class="sheet-body"><p>${esc(t('card.recIntro'))}</p><ul class="rec-list">${d.recs.map(r => `<li><span class="ms">check_circle</span><span>${esc(recLine(r))}</span></li>`).join('')}</ul><p class="note"><span class="ms">info</span><span>${esc(t('card.recNote'))}</span></p></div>
    <div class="sheet-foot"><button class="btn btn-ghost btn-sm" data-card-close>${esc(t('btn.cancel'))}</button><button class="btn btn-primary" data-card-apply="rec"><span class="ms">auto_fix_high</span><span>${esc(t('card.applyRec'))}</span></button></div>`);
}

function propControl(p) {
  const v = p.kw in CARD.edits ? CARD.edits[p.kw] : p.value;
  if (p.valid.length) return `<select class="select sel-sm" data-prop="${esc(p.kw)}">${p.valid.map((x, i) => `<option value="${esc(x)}" ${x === v ? 'selected' : ''}>${esc(p.validDisplay[i] || x)}</option>`).join('')}</select>`;
  if (!p.locked) return `<input class="input num-in" type="number" data-prop="${esc(p.kw)}" value="${esc(v)}" ${p.min != null ? `min="${p.min}"` : ''} ${p.max != null ? `max="${p.max}"` : ''} ${p.step ? `step="${p.step}"` : ''}>`;
  return `<span class="mono faint">${esc(p.display || p.value || '-')}</span>`;
}

async function cardEdit(id) {
  const d = await cardLoad(id);
  if (d) renderCardEdit();
}

function renderCardEdit() {
  const d = CARD.data;
  const recOf = kw => d.recs.find(r => r.kw === kw);
  const props = d.props.slice().sort((a, b) => (recOf(b.kw) ? 1 : 0) - (recOf(a.kw) ? 1 : 0) || a.name.localeCompare(b.name));
  const rows = [];
  if (d.pm) {
    const on = '#pm' in CARD.edits ? CARD.edits['#pm'] === 'on' : /enabled|true/i.test(d.pm.allowOff);
    const r = recOf('#pm');
    rows.push(`<div class="prow ${r ? 'rec' : ''}"><div class="rt"><b>${esc(t('card.pm'))}</b>${r ? `<small>${esc(t('card.recommended', { v: t('card.off') }))}</small>` : ''}</div><label class="switch"><input type="checkbox" data-pm ${on ? 'checked' : ''}><span></span></label></div>`);
  }
  for (const p of props) {
    const r = recOf(p.kw);
    rows.push(`<div class="prow ${r ? 'rec' : ''}"><div class="rt"><b>${esc(p.name)}</b>${r ? `<small>${esc(t('card.recommended', { v: r.display }))}</small>` : ''}</div>${propControl(p)}</div>`);
  }
  const n = Object.keys(CARD.edits).length;
  cardOpen(sheetHead(t('card.title', { name: d.name }), t('card.sub')) + `<div class="sheet-body">${d.recs.length ? `<div class="rec-box"><span class="ms fill">bolt</span><span>${esc(t('card.recCount', { n: d.recs.length }))}</span><button class="btn btn-primary btn-sm" data-card-apply="rec"><span class="ms">auto_fix_high</span><span>${esc(t('card.recBtn'))}</span></button></div>` : ''}<div class="props">${rows.join('')}</div></div>
    <div class="sheet-foot"><button class="btn btn-ghost btn-sm" data-card-close>${esc(t('btn.cancel'))}</button><button class="btn btn-primary btn-sm" data-card-apply="edits" ${n ? '' : 'disabled'}><span class="ms">check</span><span>${esc(n ? t('card.applyN', { n }) : t('card.apply'))}</span></button></div>`);
}

function cardEditChange(el) {
  const d = CARD.data;
  if (!d) return;
  if (el.matches('[data-pm]')) {
    const orig = /enabled|true/i.test(d.pm.allowOff);
    if (el.checked === orig) delete CARD.edits['#pm']; else CARD.edits['#pm'] = el.checked ? 'on' : 'off';
  } else {
    const p = d.props.find(x => x.kw === el.dataset.prop);
    if (!p) return;
    if (el.value === p.value || el.value === '') delete CARD.edits[p.kw]; else CARD.edits[p.kw] = el.value;
  }
  const n = Object.keys(CARD.edits).length;
  const b = document.querySelector('[data-card-apply="edits"]');
  if (b) { b.disabled = !n; b.lastElementChild.textContent = n ? t('card.applyN', { n }) : t('card.apply'); }
}

async function cardApply(mode, btn) {
  const d = CARD.data;
  if (!d || CARD.busy) return;
  const changes = mode === 'rec' ? d.recs.map(r => ({ kw: r.kw, value: r.value })) : Object.entries(CARD.edits).map(([kw, value]) => ({ kw, value }));
  if (!changes.length) return;
  CARD.busy = true;
  for (const b of document.querySelectorAll('#cardSheet button')) b.disabled = true;
  btn.innerHTML = `<span class="spin sm"></span><span>${esc(t('card.applying'))}</span>`;
  let r = null;
  try { r = await api('/api/card', { method: 'POST', body: { id: d.id, changes } }); } catch (e) { r = e.body || { ok: false }; }
  CARD.busy = false;
  if (r.cancelled) { toast(t('card.cancelled'), false); cardClose(); return; }
  toast(t(r.ok ? 'card.applied' : 'card.failed'), !!r.ok);
  cardClose();
  setTimeout(() => { if (S.view === 'health') loadHealth().catch(() => {}); }, 9000);
}

function renderSettings() {
  const s = S.settings;
  for (const b of $('segLang').children) b.classList.toggle('on', b.dataset.v === s.language);
  for (const b of $('segTheme').children) b.classList.toggle('on', b.dataset.v === s.theme);
  for (const el of document.querySelectorAll('[data-set]')) el.checked = !!s[el.dataset.set];
  for (const el of document.querySelectorAll('[data-num]')) if (document.activeElement !== el) el.value = s[el.dataset.num];
  $('incDays').value = String(s.incidentDays || 0);
  if (document.activeElement !== $('setTargets')) $('setTargets').value = s.targets.join('\n');
  if (document.activeElement !== $('setDns')) $('setDns').value = s.dnsNames.join('\n');
}

async function saveSettings(patch, quiet) {
  try {
    S.settings = await api('/api/settings', { method: 'POST', body: patch });
    if (!quiet) toast(t('set.saved'));
  } catch (e) {
    if (e.body && e.body.settings) S.settings = e.body.settings;
    toast(t(e.message === 'shortcut' ? 'err.autostart' : 'err.save'), false);
  }
  applyI18n();
  applyTheme();
  renderSettings();
  refreshCurrent();
}

function setView(v) {
  S.view = v;
  for (const b of document.querySelectorAll('.tab')) b.classList.toggle('on', b.dataset.view === v);
  for (const s of document.querySelectorAll('.view')) s.classList.toggle('on', s.id === 'view-' + v);
  hideTip();
  refreshCurrent();
}

function refreshCurrent() {
  const v = S.view;
  if (v === 'live') { renderLive(); drawLiveCharts(); }
  if (v === 'incidents') { loadIncidents().then(() => { if (S.incSel) openIncident(S.incSel); }); }
  if (v === 'history') loadDays();
  if (v === 'journal') loadJournal();
  if (v === 'health') loadHealth();
  if (v === 'settings') renderSettings();
}

function connect() {
  const es = new EventSource('/api/events');
  es.onmessage = m => {
    let ev;
    try { ev = JSON.parse(m.data); } catch { return; }
    if (ev.type === 'tick') {
      S.lastTick = Date.now();
      S.live.push(ev.s);
      if (S.live.length > 900) S.live.shift();
      S.status = ev.status;
      renderLive();
    } else if (ev.type === 'incident') {
      const i = ev.incident;
      const k = S.incidents.findIndex(x => x.id === i.id);
      if (k >= 0) S.incidents[k] = i; else S.incidents.unshift(i);
      S.incidents.sort((a, b) => b.start - a.start);
      renderIncCount();
      if (S.view === 'incidents') {
        renderIncidents();
        if (S.incSel === i.id && (ev.closed || ev.updated)) openIncident(i.id);
      }
    } else if (ev.type === 'journal') {
      if (S.view === 'journal') loadJournal();
    }
  };
  es.onerror = () => {
    es.close();
    if (S.moving) return;
    $('statusPill').className = 'pill';
    $('statusText').textContent = t('err.offline');
    setTimeout(connect, 3000);
  };
}

function fitTabs() {
  const n = $('tabs');
  n.classList.remove('compact');
  if (n.scrollWidth > n.clientWidth + 1) n.classList.add('compact');
}

function bind() {
  initHost();
  new ResizeObserver(fitTabs).observe($('tabs'));
  $('tabs').addEventListener('click', e => { const b = e.target.closest('.tab'); if (b) setView(b.dataset.view); });
  document.addEventListener('click', e => {
    const inc = e.target.closest('[data-inc]');
    if (inc) openIncident(inc.dataset.inc);
    const day = e.target.closest('[data-day]');
    if (day) loadDay(day.dataset.day);
  });
  document.addEventListener('mouseover', e => {
    const el = e.target.closest('[data-tip]');
    if (el) { const r = el.getBoundingClientRect(); showTip(el.dataset.tip, r.left + r.width / 2, r.bottom); }
  });
  document.addEventListener('mouseout', e => { if (e.target.closest('[data-tip]')) hideTip(); });
  $('incFilters').addEventListener('click', e => { const c = e.target.closest('.chip'); if (c) { S.incFilter = c.dataset.f; renderIncidents(); } });
  $('incSleep').addEventListener('change', renderIncidents);
  $('incClear').onclick = async () => {
    if (!(await confirmBox(t('inc.clearConfirm')))) return;
    try { await api('/api/incidents/clear', { method: 'POST' }); } catch { toast(t('err.save'), false); return; }
    S.incSel = null;
    document.querySelector('.split').classList.remove('detail-open');
    await loadIncidents();
    renderIncDetailEmpty();
    toast(t('inc.cleared'));
  };
  $('incDays').onchange = e => saveSettings({ incidentDays: Number(e.target.value) });
  $('jrFilters').addEventListener('click', e => { const c = e.target.closest('.chip'); if (c) { S.jrFilter = c.dataset.g; S.jrLimit = 200; renderJournal(); } });
  $('jrList').addEventListener('click', e => { const c = e.target.closest('small.clamp'); if (c) c.classList.toggle('open'); });
  $('btnUninstall').onclick = uninstallApp;
  $('jrSearch').addEventListener('input', () => { S.jrLimit = 200; renderJournal(); });
  $('dayPrev').onclick = () => { const d = new Date(S.day + 'T12:00:00'); d.setDate(d.getDate() - 1); loadDay(dayKey(d.getTime())); };
  $('dayNext').onclick = () => { const d = new Date(S.day + 'T12:00:00'); d.setDate(d.getDate() + 1); if (dayKey(d.getTime()) <= dayKey(Date.now())) loadDay(dayKey(d.getTime())); };
  $('dayToday').onclick = () => loadDay(dayKey(Date.now()));
  $('hcRefresh').onclick = () => loadHealth();
  $('hcAdapters').addEventListener('click', e => {
    const ed = e.target.closest('[data-card-edit]');
    if (ed) cardEdit(ed.dataset.cardEdit);
    const rc = e.target.closest('[data-card-rec]');
    if (rc) cardRec(rc.dataset.cardRec);
  });
  $('cardModal').addEventListener('click', e => {
    if (e.target === $('cardModal') || e.target.closest('[data-card-close]')) return cardClose();
    const ap = e.target.closest('[data-card-apply]');
    if (ap) cardApply(ap.dataset.cardApply, ap);
  });
  $('cardModal').addEventListener('change', e => { if (e.target.matches('[data-prop], [data-pm]')) cardEditChange(e.target); });
  $('cardModal').addEventListener('input', e => { if (e.target.matches('input[data-prop]')) cardEditChange(e.target); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('cardModal').classList.contains('hidden')) cardClose(); });
  $('segLang').addEventListener('click', e => { const b = e.target.closest('button'); if (b) saveSettings({ language: b.dataset.v }, true); });
  $('segTheme').addEventListener('click', e => { const b = e.target.closest('button'); if (b) saveSettings({ theme: b.dataset.v }, true); });
  for (const el of document.querySelectorAll('[data-set]')) el.addEventListener('change', () => saveSettings({ [el.dataset.set]: el.checked }));
  for (const el of document.querySelectorAll('[data-num]')) el.addEventListener('change', () => saveSettings({ [el.dataset.num]: parseInt(el.value, 10) }));
  $('saveLists').onclick = () => {
    const tg = $('setTargets').value.split(/[\s,]+/).filter(Boolean);
    const dn = $('setDns').value.split(/[\s,]+/).filter(Boolean);
    const badT = tg.some(x => !/^\d{1,3}(\.\d{1,3}){3}$/.test(x));
    $('setTargets').classList.toggle('error', badT || !tg.length);
    if (badT || !tg.length) { toast(t('set.invalid'), false); return; }
    saveSettings({ targets: tg, dnsNames: dn });
  };
  for (const b of document.querySelectorAll('[data-exp]')) b.onclick = () => { window.location.href = `/api/export?format=${b.dataset.exp}&days=${$('expDays').value}`; };
  $('openData').onclick = () => api('/api/open?what=data', { method: 'POST' }).catch(() => toast(t('err.open'), false));
  $('openLogs').onclick = () => api('/api/open?what=logs', { method: 'POST' }).catch(() => toast(t('err.open'), false));
  $('clearAll').onclick = async () => {
    if (!(await confirmBox(t('set.clearConfirm')))) return;
    await api('/api/clear', { method: 'POST' });
    S.incidents = []; S.journal = []; S.incSel = null;
    toast(t('set.cleared'));
    renderIncCount();
  };
  $('quitBtn').onclick = async () => {
    if (!(await confirmBox(t('about.quitConfirm')))) return;
    await api('/api/quit', { method: 'POST' }).catch(() => {});
    setTimeout(() => { hostSend('close'); window.close(); }, 300);
  };
  setInterval(() => { if (S.view === 'live') renderHero(); }, 5000);
  window.addEventListener('resize', () => { if (S.view === 'history' && S.dayData) drawStrip(S.dayData.buckets, S.dayData.start); });
}

async function boot() {
  let st;
  try { st = await api('/api/state'); } catch { setTimeout(boot, 2000); return; }
  S.settings = st.settings;
  S.version = st.version;
  S.status = st.status;
  S.live = st.live || [];
  S.startedAt = st.startedAt;
  applyI18n();
  applyTheme();
  $('aboutVersion').textContent = t('about.version', { v: st.version });
  $('aboutNova').innerHTML = nova('default');
  if (S.settings.showSplash && !sessionStorage.getItem('lwSplash')) {
    sessionStorage.setItem('lwSplash', '1');
    $('splashNova').innerHTML = nova('happy');
    $('splash').classList.remove('hidden');
    setTimeout(() => { $('splash').classList.add('out'); setTimeout(() => $('splash').classList.add('hidden'), 450); }, 1300);
  }
  initCharts();
  bind();
  if (S.settings.store) document.querySelector('[data-set="startMenu"]').closest('.row').style.display = 'none';
  if (S.settings.store) $('btnUninstall').closest('.row').style.display = 'none';
  if (!S.settings.installed) showInstall();
  renderLive();
  drawLiveCharts();
  connect();
  api('/api/incidents').then(l => { S.incidents = l; renderIncCount(); }).catch(() => {});
  api('/api/health').then(h => { S.health = h; renderHealth(); }).catch(() => {});
}

async function showInstall() {
  const box = $('install');
  let inf = { fromInstall: false, defaultTarget: '', installed: '' };
  try { inf = await api('/api/install'); } catch {}
  let mode = inf.fromInstall ? 'here' : 'copy';
  let target = inf.installed || inf.defaultTarget;
  const paint = () => {
    for (const b of $('insLang').querySelectorAll('button')) b.classList.toggle('on', b.dataset.v === S.settings.language);
    $('insOpts').hidden = inf.fromInstall;
    for (const o of $('insOpts').querySelectorAll('.iopt')) {
      const on = o.dataset.mode === mode;
      o.classList.toggle('on', on);
      o.querySelector('.rd').textContent = on ? 'radio_button_checked' : 'radio_button_unchecked';
    }
    const upd = inf.installed && target.toLowerCase() === inf.installed.toLowerCase();
    $('insOpts').querySelector('[data-mode=copy] b').textContent = t(upd ? 'ins.update' : 'ins.copy');
    $('insCopyD').textContent = t(upd ? 'ins.updateD' : 'ins.copyD');
    $('insPath').innerHTML = target.split('\\').map(esc).join('\\<wbr>');
    $('insPath').title = target;
  };
  paint();
  $('insLang').onclick = async e => {
    const b = e.target.closest('button');
    if (!b) return;
    await saveSettings({ language: b.dataset.v }, true);
    paint();
  };
  $('insOpts').onclick = async e => {
    if (e.target.closest('#insPick')) {
      e.stopPropagation();
      try {
        const r = await api('/api/install/pick', { method: 'POST', body: { start: target } });
        if (r.path) target = r.path;
      } catch {}
      mode = 'copy';
      paint();
      return;
    }
    const o = e.target.closest('.iopt');
    if (o) { mode = o.dataset.mode; paint(); }
  };
  $('insPick').onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('insPick').click(); } };
  const busy = on => { $('insGo').disabled = $('insSkip').disabled = on; };
  $('insGo').onclick = async () => {
    const body = { mode, target };
    for (const el of box.querySelectorAll('[data-ins]')) body[el.dataset.ins] = el.checked;
    busy(true);
    let r;
    try { r = await api('/api/install', { method: 'POST', body }); }
    catch (err) { busy(false); toast(t(err.message === 'same-folder' ? 'ins.errSame' : 'ins.err'), false); return; }
    if (r.moved) {
      S.moving = true;
      $('insMain').hidden = true;
      $('insMovingD').textContent = t('ins.movingD', { p: r.target });
      $('insMoving').hidden = false;
      setTimeout(() => { try { window.close(); } catch {} }, 2500);
      return;
    }
    if (r.settings) S.settings = r.settings;
    renderSettings();
    box.classList.add('hidden');
    toast(t(r.failed && r.failed.length ? 'ins.fail' : 'ins.done'), r.failed && r.failed.length ? false : undefined);
  };
  $('insSkip').onclick = async () => {
    busy(true);
    try { S.settings = await api('/api/settings', { method: 'POST', body: { installed: true } }); } catch {}
    box.classList.add('hidden');
  };
  box.classList.remove('hidden');
}

async function uninstallApp() {
  if (!(await confirmBox(t('set.uninstallT')))) return;
  try { await api('/api/uninstall', { method: 'POST' }); } catch { toast(t('err.save'), false); return; }
  S.moving = true;
  toast(t('set.uninstalled'));
  setTimeout(() => { try { window.close(); } catch {} }, 2500);
}

boot();
