import { fmtSpeed } from './health.js';

const SIDE = {
  sleep: 'pc', card_change: 'pc', driver_reset: 'pc', adapter_off: 'pc', power_saving: 'pc', dhcp: 'router', ip_conflict: 'lan',
  cable_pairs: 'cable', cable_fault: 'cable', unplugged: 'cable', duplex: 'cable',
  wifi_signal: 'wifi', wifi_drop: 'wifi', wifi_interference: 'wifi', wifi_roam: 'wifi',
  router_reboot: 'router', router_freeze: 'router', router_busy: 'router', router_dns: 'router',
  isp: 'isp', isp_resync: 'isp', isp_congestion: 'isp', dns_provider: 'dns', saturation: 'usage', remote_target: 'remote', unknown: 'unknown'
};

function pick(list) {
  const by = new Map();
  for (const c of list) {
    const m = by.get(c.code);
    if (!m) { by.set(c.code, { code: c.code, score: c.score, ev: c.ev.slice() }); continue; }
    m.score = Math.max(m.score, c.score);
    for (const e of c.ev) if (!m.ev.some(x => x.k === e.k)) m.ev.push(e);
  }
  const cands = [...by.values()];
  cands.sort((a, b) => b.score - a.score);
  const top = cands[0] || { code: 'unknown', score: 1, ev: [] };
  const conf = top.score >= 8 ? 'high' : top.score >= 5 ? 'medium' : 'low';
  const alt = [...new Set(cands.slice(1).filter(c => c.score >= Math.max(3, top.score - 4) && c.code !== top.code).map(c => c.code))].slice(0, 2);
  return { code: top.code, conf, side: SIDE[top.code] || 'unknown', ev: top.ev, alt };
}

function has(events, tag) {
  return events.filter(e => e.tag === tag);
}

export function diagnose(inc, ctx) {
  const ev = ctx.events || [];
  const cands = [];
  const c = (code, score, evidence) => cands.push({ code, score, ev: evidence.filter(Boolean) });
  const wifi = ctx.kind === 'wifi';
  const dur = Math.round((inc.end - inc.start) / 1000);
  const common = [];
  if (ctx.errDelta > 0) common.push({ k: 'ev.errors', p: { n: ctx.errDelta } });
  if (ctx.cardChange) c('card_change', 30, [{ k: 'ev.cardChange' }]);

  if (inc.kind === 'outage') {
    const sleeps = has(ev, 'sleep').concat(has(ev, 'resume'), has(ev, 'shutdown'), has(ev, 'boot'));
    if (sleeps.length || ctx.gap) c('sleep', 12, [{ k: 'ev.sleep' }]);
    const resets = has(ev, 'driver_reset');
    if (resets.length) c('driver_reset', 11, [{ k: 'ev.driverReset', p: { n: resets.length, src: resets[0].prov || '' } }]);
    if (ctx.adapterGone) c('adapter_off', 10, [{ k: 'ev.adapterGone', p: { name: ctx.adapterName } }]);
    const linkDowns = has(ev, 'link_down').length;
    const linkLost = inc.layers.link > 0;

    if (linkLost && !wifi) {
      const flapsEv = { k: 'ev.flaps', p: { n: ctx.flapsHour } };
      if (ctx.speedAfter && ctx.speedBefore && ctx.speedAfter < ctx.speedBefore) {
        c('cable_pairs', 10, [{ k: 'ev.speedDrop', p: { from: fmtSpeed(ctx.speedBefore), to: fmtSpeed(ctx.speedAfter) } }, ctx.speedAfter <= 100e6 ? { k: 'ev.pairs' } : null]);
      }
      if (ctx.flapsHour >= 3 || inc.flaps >= 2) {
        if (ctx.savingOn.length) c('power_saving', 6 + (dur < 10 ? 2 : 0), [flapsEv, { k: 'ev.savingOn', p: { list: ctx.savingOn.join(', ') } }]);
        c('cable_fault', 7 + (ctx.errDelta > 0 ? 3 : 0), [flapsEv].concat(common));
      }
      if (ctx.errDelta > 0) c('cable_fault', 8, common.concat([{ k: 'ev.linkLost' }]));
      if (dur >= 40 && (ctx.publicIpChanged || ctx.gwAfterLink >= 15)) {
        c('router_reboot', 8 + (ctx.publicIpChanged ? 2 : 0), [{ k: 'ev.linkLost' }, ctx.gwAfterLink >= 15 ? { k: 'ev.gwSlow', p: { s: ctx.gwAfterLink } } : null, ctx.publicIpChanged ? { k: 'ev.pubChanged', p: { from: ctx.pubBefore, to: ctx.pubAfter } } : null]);
      }
      if (dur < 15) {
        if (ctx.savingOn.length) c('power_saving', 5, [{ k: 'ev.shortLink', p: { s: dur } }, { k: 'ev.savingOn', p: { list: ctx.savingOn.join(', ') } }]);
        c('cable_fault', 4, [{ k: 'ev.shortLink', p: { s: dur } }]);
      } else {
        c('unplugged', dur > 60 ? 6 : 4, [{ k: 'ev.linkLostFor', p: { s: dur } }, linkDowns ? { k: 'ev.driverSaw' } : null]);
      }
    }

    if (linkLost && wifi) {
      const disc = has(ev, 'wifi_disc');
      const reason = disc.length ? disc[0].reason : '';
      if (ctx.wifiMin != null && ctx.wifiMin < 35) c('wifi_signal', 9, [{ k: 'ev.wifiWeak', p: { sig: ctx.wifiMin } }, reason ? { k: 'ev.wifiReason', p: { r: reason } } : null]);
      if (ctx.bssidChanged) c('wifi_roam', 6, [{ k: 'ev.roam', p: { from: ctx.bssidBefore, to: ctx.bssidAfter } }]);
      if (ctx.savingOn.length) c('power_saving', 4, [{ k: 'ev.savingOn', p: { list: ctx.savingOn.join(', ') } }]);
      if (dur >= 40 && ctx.publicIpChanged) c('router_reboot', 9, [{ k: 'ev.pubChanged', p: { from: ctx.pubBefore, to: ctx.pubAfter } }]);
      c('wifi_drop', 5, [{ k: 'ev.wifiLost', p: { s: dur } }, reason ? { k: 'ev.wifiReason', p: { r: reason } } : null, ctx.wifiMin != null ? { k: 'ev.wifiSig', p: { sig: ctx.wifiMin } } : null]);
    }

    if (!linkLost && inc.layers.ip > 0) {
      if (has(ev, 'ip_conflict').length) c('ip_conflict', 11, [{ k: 'ev.conflict' }]);
      c('dhcp', has(ev, 'dhcp_fail').length || ctx.apipa ? 9 : 6, [ctx.apipa ? { k: 'ev.apipa' } : { k: 'ev.noIp' }, has(ev, 'dhcp_fail').length ? { k: 'ev.dhcpEvent' } : null]);
    }

    if (!linkLost && !inc.layers.ip && inc.layers.gateway > 0) {
      const gwEv = { k: 'ev.gwNoReply', p: { s: Math.round(inc.layers.gateway) } };
      if (wifi) {
        if (ctx.wifiMin != null && ctx.wifiMin < 40) c('wifi_signal', 8, [gwEv, { k: 'ev.wifiWeak', p: { sig: ctx.wifiMin } }]);
        c('wifi_interference', 5, [gwEv, ctx.wifiMin != null ? { k: 'ev.wifiSig', p: { sig: ctx.wifiMin } } : null]);
      }
      if (ctx.publicIpChanged) c('router_reboot', 10, [gwEv, { k: 'ev.pubChanged', p: { from: ctx.pubBefore, to: ctx.pubAfter } }]);
      if (ctx.gwMacChanged) c('router_reboot', 6, [gwEv, { k: 'ev.gwMac' }]);
      if (dur >= 45) c('router_reboot', 6, [gwEv, { k: 'ev.longGw', p: { s: dur } }]);
      c('router_freeze', 6, [gwEv].concat(common));
      if (ctx.errDelta > 0 && !wifi) c('cable_fault', 6, common);
    }

    if (!linkLost && !inc.layers.ip && !inc.layers.gateway && inc.layers.internet > 0) {
      const tr = ctx.trace;
      const trEv = tr && tr.hops && tr.hops.length ? { k: tr.lastOk ? 'ev.traceStop' : 'ev.traceNone', p: { hop: tr.lastOk || '', n: tr.lastOkHop || 0 } } : null;
      const gwOk = ctx.gwPingable !== false ? { k: 'ev.gwOk' } : { k: 'ev.gwNoPing' };
      if (ctx.publicIpChanged) c('isp_resync', 10, [gwOk, { k: 'ev.pubChanged', p: { from: ctx.pubBefore, to: ctx.pubAfter } }, trEv]);
      c('isp', ctx.gwPingable !== false ? 8 : 5, [gwOk, { k: 'ev.netDown', p: { s: dur } }, trEv]);
      if (ctx.gwPingable === false) c('router_freeze', 4, [gwOk]);
    }
  }

  if (inc.kind === 'dns') {
    const servers = ctx.dnsServers || [];
    const viaRouter = servers.length && servers.every(s => s === ctx.gw);
    const evd = { k: 'ev.dnsFail', p: { servers: servers.join(', '), n: inc.metrics.dnsFails || 0 } };
    if (viaRouter) c('router_dns', 8, [evd, { k: 'ev.dnsRouter', p: { gw: ctx.gw } }, { k: 'ev.netOkDns' }]);
    else c('dns_provider', 8, [evd, { k: 'ev.netOkDns' }]);
  }

  if (inc.kind === 'quality') {
    const m = inc.metrics;
    const lossEv = m.maxLoss && (m.kinds || []).includes('loss') ? { k: 'ev.loss', p: { pct: m.maxLoss } } : null;
    const kinds = m.kinds || [];
    const latEv = m.maxMs && (kinds.includes('latency') || kinds.includes('jitter')) ? { k: 'ev.latency', p: { ms: m.maxMs, base: m.baseline || '?' } } : null;
    const gwEv = m.gwLoss || m.gwRise ? { k: 'ev.gwBad', p: { pct: m.gwLoss || 0, ms: m.gwMax || 0 } } : { k: 'ev.gwClean' };
    const utilEv = ctx.util >= 0.6 ? { k: 'ev.util', p: { pct: Math.round(ctx.util * 100), rate: ctx.rateText } } : null;
    const local = (m.gwLoss || 0) >= 2 || (m.gwRise || 0) >= 15;
    if (m.onlyTarget) c('remote_target', 9, [{ k: 'ev.oneTarget', p: { ip: m.onlyTarget } }]);
    if (local) {
      if (wifi) {
        if (ctx.wifiMin != null && ctx.wifiMin < 45) c('wifi_signal', 9, [gwEv, { k: 'ev.wifiWeak', p: { sig: ctx.wifiMin } }, lossEv]);
        c('wifi_interference', 6, [gwEv, lossEv, latEv, ctx.wifiMin != null ? { k: 'ev.wifiSig', p: { sig: ctx.wifiMin } } : null]);
      } else {
        if (ctx.errDelta > 0) c('cable_fault', 9, [gwEv].concat(common));
        if (ctx.halfDuplex) c('duplex', 10, [gwEv, { k: 'ev.half' }]);
      }
      if (utilEv) c('saturation', 8, [utilEv, gwEv, latEv]);
      c('router_busy', 5, [gwEv, lossEv, latEv]);
    } else {
      if (utilEv) c('saturation', 9, [utilEv, gwEv, latEv, lossEv]);
      c('isp_congestion', 6, [gwEv, lossEv, latEv]);
    }
  }

  if (!cands.length) c('unknown', 1, []);
  return pick(cands);
}
