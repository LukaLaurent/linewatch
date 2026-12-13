import fs from 'node:fs';
import path from 'node:path';
import { APP_NAME, APP_VERSION } from './util.js';

let dict = null;

export function loadI18n(paths) {
  if (dict) return dict;
  try {
    const src = fs.readFileSync(path.join(paths.web, 'js', 'i18n.js'), 'utf8');
    dict = new Function(src + '\nreturn I18N;')();
  } catch {
    dict = { en: {}, fr: {} };
  }
  return dict;
}

function tr(lang, k, p) {
  const d = dict[lang] || dict.en;
  let s = d[k] !== undefined ? d[k] : (dict.en[k] !== undefined ? dict.en[k] : k);
  if (Array.isArray(s)) s = s.join(' ');
  if (p) for (const [a, b] of Object.entries(p)) s = s.split('{' + a + '}').join(String(b));
  return s;
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fmtDur(s, lang) {
  s = Math.round(s);
  if (s < 60) return s + ' s';
  if (s < 3600) return Math.floor(s / 60) + ' min ' + String(s % 60).padStart(2, '0') + ' s';
  return Math.floor(s / 3600) + ' h ' + String(Math.floor(s % 3600 / 60)).padStart(2, '0') + ' min';
}

function fmtDate(ts, lang) {
  return new Date(ts).toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-GB', { dateStyle: 'medium', timeStyle: 'medium' });
}

export function incidentsCSV(list, lang) {
  const head = ['id', 'start', 'end', 'duration_s', 'kind', 'cause', 'confidence', 'side', 'layer_link_s', 'layer_ip_s', 'layer_gateway_s', 'layer_internet_s', 'max_loss_pct', 'max_latency_ms', 'excluded', 'evidence'];
  const rows = [head.join(',')];
  for (const i of list) {
    const ev = (i.cause && i.cause.ev || []).map(e => tr(lang, e.k, e.p)).join(' | ');
    const vals = [i.id, new Date(i.start).toISOString(), new Date(i.end).toISOString(), i.dur, i.kind, i.cause ? tr(lang, 'cause.' + i.cause.code + '.t') : '', i.cause ? i.cause.conf : '', i.cause ? i.cause.side : '',
      i.layers.link || 0, i.layers.ip || 0, i.layers.gateway || 0, i.layers.internet || 0, i.metrics && i.metrics.maxLoss || '', i.metrics && i.metrics.maxMs || '', i.excluded ? 1 : 0, ev];
    rows.push(vals.map(v => {
      const s = String(v);
      return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }).join(','));
  }
  return '﻿' + rows.join('\r\n');
}

export function reportHTML(ctx) {
  const { lang, from, to, incidents, monitored, down, degraded, health, status } = ctx;
  const t = (k, p) => esc(tr(lang, k, p));
  const counted = incidents.filter(i => !i.excluded);
  const outages = counted.filter(i => i.kind === 'outage');
  const downS = outages.reduce((n, i) => n + i.dur, 0);
  const longest = outages.reduce((m, i) => Math.max(m, i.dur), 0);
  const up = monitored ? Math.max(0, (monitored - down) / monitored * 100) : 100;
  const bySide = {};
  for (const i of counted) if (i.cause) bySide[i.cause.side] = (bySide[i.cause.side] || 0) + 1;
  const sides = Object.entries(bySide).sort((a, b) => b[1] - a[1]);
  const rows = counted.slice().sort((a, b) => b.start - a.start).map(i => `<tr>
    <td>${esc(fmtDate(i.start, lang))}</td><td>${esc(fmtDur(i.dur, lang))}</td><td>${t('kind.' + i.kind)}</td>
    <td><b>${i.cause ? t('cause.' + i.cause.code + '.t') : ''}</b><div class="s">${(i.cause && i.cause.ev || []).map(e => t(e.k, e.p)).join('<br>')}</div></td>
    <td>${i.cause ? t('side.' + i.cause.side) : ''}</td><td>${i.cause ? t('conf.' + i.cause.conf) : ''}</td></tr>`).join('');
  const ad = status && status.adapter ? status.adapter : null;
  const checks = (health && health.checks || []).filter(c => c.level === 'bad' || c.level === 'warn').map(c => `<li><b>${t('lvl.' + c.level)}</b> ${t(c.k, c.p)}</li>`).join('');
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>${APP_NAME} ${t('rep.title')}</title>
<style>
body{font:14px/1.5 'Segoe UI',system-ui,sans-serif;color:#20252B;background:#F5F3EF;margin:0;padding:32px}
.w{max-width:1000px;margin:0 auto;background:#fff;border:1px solid #E5E7EB;border-radius:20px;padding:32px}
h1{font:600 24px 'Segoe UI',sans-serif;margin:0 0 4px}h2{font:600 18px 'Segoe UI',sans-serif;margin:28px 0 12px}
.m{color:#5E656D}.g{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;margin-top:20px}
.k{background:#FAF9F7;border:1px solid #E5E7EB;border-radius:14px;padding:14px}.k b{display:block;font-size:22px}
table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:10px 8px;border-bottom:1px solid #E5E7EB;vertical-align:top}th{font-size:12px;color:#9AA0A6;text-transform:uppercase}
.s{color:#5E656D;font-size:12px;margin-top:4px}.bar{height:8px;background:#F28C28;border-radius:4px}
footer{margin-top:28px;color:#9AA0A6;font-size:12px}
@media print{body{background:#fff;padding:0}.w{border:0}}
</style></head><body><div class="w">
<h1>${APP_NAME} ${t('rep.title')}</h1>
<div class="m">${esc(fmtDate(from, lang))} - ${esc(fmtDate(to, lang))}</div>
<div class="g">
<div class="k"><span class="m">${t('rep.uptime')}</span><b>${up.toFixed(up >= 99.9 ? 3 : 2)} %</b></div>
<div class="k"><span class="m">${t('rep.monitored')}</span><b>${esc(fmtDur(monitored, lang))}</b></div>
<div class="k"><span class="m">${t('rep.outages')}</span><b>${outages.length}</b></div>
<div class="k"><span class="m">${t('rep.downtime')}</span><b>${esc(fmtDur(downS, lang))}</b></div>
<div class="k"><span class="m">${t('rep.longest')}</span><b>${esc(fmtDur(longest, lang))}</b></div>
<div class="k"><span class="m">${t('rep.quality')}</span><b>${counted.filter(i => i.kind !== 'outage').length}</b></div>
</div>
${ad ? `<h2>${t('rep.connection')}</h2><div>${esc(ad.name)} &middot; ${esc(ad.desc)} &middot; ${esc((ad.ip || []).join(', '))}${status.publicIp ? ' &middot; ' + esc(status.publicIp) : ''}</div>` : ''}
${sides.length ? `<h2>${t('rep.where')}</h2><table>${sides.map(([s, n]) => `<tr><td style="width:200px">${t('side.' + s)}</td><td><div class="bar" style="width:${Math.max(4, n / counted.length * 100)}%"></div></td><td style="width:60px">${n}</td></tr>`).join('')}</table>` : ''}
${checks ? `<h2>${t('rep.checks')}</h2><ul>${checks}</ul>` : ''}
<h2>${t('rep.list')}</h2>
${rows ? `<table><tr><th>${t('inc.when')}</th><th>${t('inc.duration')}</th><th>${t('inc.type')}</th><th>${t('inc.cause')}</th><th>${t('inc.side')}</th><th>${t('inc.conf')}</th></tr>${rows}</table>` : `<p class="m">${t('rep.none')}</p>`}
<footer>${APP_NAME} ${APP_VERSION} &middot; ${esc(fmtDate(Date.now(), lang))}</footer>
</div></body></html>`;
}
