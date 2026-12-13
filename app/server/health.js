const STD_SPEED = { 1: 10e6, 2: 10e6, 3: 100e6, 4: 100e6, 5: 1e9, 6: 1e9, 7: 10e9 };
const HALF = new Set(['1', '3', '5']);

function parseSpeedText(s) {
  const m = /(\d+(?:[.,]\d+)?)\s*(g|m)/i.exec(s || '');
  if (!m) return 0;
  const v = parseFloat(m[1].replace(',', '.'));
  return m[2].toLowerCase() === 'g' ? v * 1e9 : v * 1e6;
}

export function adapterKind(a) {
  if (!a) return 'other';
  if (/802\.11|wireless|wi-?fi|wlan/i.test((a.physMedia || '') + ' ' + (a.mediaType || '') + ' ' + (a.desc || '') + ' ' + (a.type || ''))) return 'wifi';
  return 'ethernet';
}

export function capability(a) {
  const sd = a && a.adv && a.adv['*SpeedDuplex'];
  let max = 0;
  if (sd) {
    for (const v of sd.valid) if (STD_SPEED[v]) max = Math.max(max, STD_SPEED[v]);
    for (const t of sd.validDisplay) max = Math.max(max, parseSpeedText(t));
  }
  return max;
}

export function speedSetting(a) {
  const sd = a && a.adv && a.adv['*SpeedDuplex'];
  if (!sd) return { auto: true, forced: 0, half: false, display: '' };
  const auto = sd.value === '0';
  return { auto, forced: auto ? 0 : (STD_SPEED[sd.value] || parseSpeedText(sd.display)), half: HALF.has(sd.value), display: sd.display };
}

function enabled(a, kw) {
  const p = a.adv && a.adv[kw];
  if (!p) return null;
  return p.value !== '0' && p.value !== '';
}

export function cableAnalysis(a, live, history) {
  const cap = capability(a);
  const set = speedSetting(a);
  const speed = live && live.up ? live.sp : 0;
  const bestSeen = history && history.maxSpeed || 0;
  const res = { state: 'unknown', speed, capable: cap, bestSeen, bestSeenAt: history && history.maxSpeedAt || 0, duplex: a.fullDuplex ? 'full' : 'half', forced: !set.auto, pairs: [], findings: [], confidence: 'low' };
  const pair = (pins, color, st) => ({ pins, color, st });
  if (!live || !live.up) {
    res.state = 'down';
    res.pairs = [pair('1-2', 'orange', 'unknown'), pair('3-6', 'green', 'unknown'), pair('4-5', 'blue', 'unknown'), pair('7-8', 'brown', 'unknown')];
    res.findings.push({ k: 'cable.noLink' });
    return res;
  }
  const errRate = history && history.errRate || 0;
  if (speed >= 1e9) {
    const st = errRate > 0.0005 ? 'noisy' : 'ok';
    res.pairs = [pair('1-2', 'orange', st), pair('3-6', 'green', st), pair('4-5', 'blue', st), pair('7-8', 'brown', st)];
    res.state = st === 'ok' ? 'ok' : 'degraded';
    res.confidence = 'high';
    res.findings.push({ k: 'cable.allPairs', p: { speed: fmtSpeed(speed) } });
    if (st === 'noisy') res.findings.push({ k: 'cable.noisy', p: { rate: (errRate * 100).toFixed(3) } });
    if (cap > speed && !res.forced) {
      if (bestSeen > speed) res.findings.push({ k: 'cable.belowBest', p: { best: fmtSpeed(bestSeen) } });
      else res.findings.push({ k: 'cable.partnerLimit', p: { cap: fmtSpeed(cap) } });
    }
  } else if (speed >= 100e6) {
    if (res.forced && set.forced && set.forced <= 100e6) {
      res.pairs = [pair('1-2', 'orange', 'ok'), pair('3-6', 'green', 'ok'), pair('4-5', 'blue', 'unused'), pair('7-8', 'brown', 'unused')];
      res.state = 'limited';
      res.confidence = 'high';
      res.findings.push({ k: 'cable.forced100' });
    } else if (cap >= 1e9) {
      res.pairs = [pair('1-2', 'orange', 'ok'), pair('3-6', 'green', 'ok'), pair('4-5', 'blue', 'suspect'), pair('7-8', 'brown', 'suspect')];
      res.state = 'degraded';
      res.confidence = bestSeen >= 1e9 ? 'high' : 'medium';
      res.findings.push({ k: bestSeen >= 1e9 ? 'cable.pairsLostSeen' : 'cable.pairsLost', p: { best: fmtSpeed(bestSeen) } });
    } else {
      res.pairs = [pair('1-2', 'orange', 'ok'), pair('3-6', 'green', 'ok'), pair('4-5', 'blue', 'unused'), pair('7-8', 'brown', 'unused')];
      res.state = 'ok';
      res.confidence = 'high';
      res.findings.push({ k: 'cable.card100' });
    }
  } else {
    res.pairs = [pair('1-2', 'orange', 'suspect'), pair('3-6', 'green', 'suspect'), pair('4-5', 'blue', 'unused'), pair('7-8', 'brown', 'unused')];
    res.state = 'bad';
    res.confidence = 'medium';
    res.findings.push({ k: 'cable.ten' });
  }
  if (!a.fullDuplex) {
    res.state = 'bad';
    res.findings.push({ k: 'cable.half' });
  }
  if (history && history.flaps24 >= 2) res.findings.push({ k: 'cable.flaps', p: { n: history.flaps24 } });
  return res;
}

export function fmtSpeed(bps) {
  if (!bps) return '0';
  if (bps >= 1e9) return (bps / 1e9).toFixed(bps % 1e9 ? 1 : 0) + ' Gbps';
  return Math.round(bps / 1e6) + ' Mbps';
}

function ageYears(dateStr) {
  const t = Date.parse(dateStr);
  if (!t) return 0;
  return (Date.now() - t) / (365.25 * 86400000);
}

export function healthChecks(ctx) {
  const out = [];
  const add = (id, level, k, p, adv) => out.push({ id, level, k, p: p || {}, adv: adv || null });
  const { info, cfg, wifi, liveAdapters, primaryId, counters, flaps, journal, intercepted, gwPingable, dnsStats, history } = ctx;
  const adapters = (info && info.adapters) || [];
  const primaryCfg = cfg && cfg.ifs ? cfg.ifs.find(x => x.id === primaryId) : null;

  if (!primaryCfg) add('primary', 'bad', 'hc.noPrimary');
  else {
    const v4 = primaryCfg.v4.map(x => x.split('/')[0]);
    if (!v4.length) add('ip', 'bad', 'hc.noIp');
    else if (v4.some(x => x.startsWith('169.254.'))) add('ip', 'bad', 'hc.apipa', { ip: v4[0] }, 'adv.dhcp');
    else add('ip', 'ok', primaryCfg.dhcp ? 'hc.ipDhcp' : 'hc.ipStatic', { ip: v4.join(', '), gw: primaryCfg.gw.join(', ') || '-' });
    if (!primaryCfg.dns.length) add('dns', 'bad', 'hc.noDns');
    else if (primaryCfg.dns.length === 1) add('dns', 'info', 'hc.oneDns', { dns: primaryCfg.dns[0] }, 'adv.twoDns');
    else add('dns', 'ok', 'hc.dnsList', { dns: primaryCfg.dns.join(', ') });
  }
  if (dnsStats && dnsStats.fail24 > 5) add('dnsfail', 'warn', 'hc.dnsFails', { n: dnsStats.fail24 }, 'adv.dnsChange');

  for (const a of adapters) {
    const live = (liveAdapters || []).find(x => x.id === a.id);
    const kind = adapterKind(a);
    const isPrimary = a.id === primaryId;
    const tag = { name: a.name, desc: a.desc };
    if (a.pnp && a.pnp.status && !/^OK$/i.test(a.pnp.status) && a.status !== 'Disabled') add('pnp-' + a.id, 'bad', 'hc.pnp', Object.assign({ st: a.pnp.status, code: a.pnp.problem }, tag), 'adv.reinstall');
    if (a.status === 'Disabled') { add('dis-' + a.id, 'info', 'hc.disabled', tag); continue; }
    const age = ageYears(a.driverDate);
    if (age >= 3) add('drv-' + a.id, isPrimary ? 'warn' : 'info', 'hc.driverOld', Object.assign({ date: a.driverDate, ver: a.driverVersion, y: Math.floor(age) }, tag), kind === 'wifi' ? 'adv.driverWifi' : 'adv.driver');
    else add('drv-' + a.id, 'ok', 'hc.driverOk', Object.assign({ date: a.driverDate, ver: a.driverVersion }, tag));
    if (/microsoft/i.test(a.driverProvider || '') && kind === 'wifi') add('drvms-' + a.id, 'info', 'hc.driverGeneric', tag, 'adv.driverWifi');
    if (a.pm && /enabled|true/i.test(a.pm.allowOff)) add('pm-' + a.id, isPrimary ? 'warn' : 'info', 'hc.powerOff', tag, 'adv.powerOff');
    const saving = [];
    for (const kw of ['*EEE', 'AdvancedEEE', 'EnableGreenEthernet', 'GigaLite', 'EnableGigaLite', 'PowerSavingMode', 'ULPMode', 'EnableDynamicPowerGating', '*DeviceSleepOnDisconnect', '*SelectiveSuspend', 'ReduceSpeedOnPowerDown']) {
      if (enabled(a, kw)) saving.push(a.adv[kw].name);
    }
    if (a.adv && a.adv.AutoDisableGigabit && a.adv.AutoDisableGigabit.value !== '0') saving.push(a.adv.AutoDisableGigabit.name);
    if (saving.length && kind === 'ethernet') {
      const f = flaps && flaps[a.id] || 0;
      add('save-' + a.id, f >= 2 && isPrimary ? 'warn' : 'info', f >= 2 ? 'hc.savingFlaps' : 'hc.saving', Object.assign({ list: saving.join(', '), n: f }, tag), 'adv.saving');
    }
    if (kind === 'ethernet') {
      const set = speedSetting(a);
      if (!set.auto) add('forced-' + a.id, 'warn', 'hc.forced', Object.assign({ v: set.display }, tag), 'adv.auto');
      if (live && live.up) {
        const cab = cableAnalysis(a, live, history && history[a.id]);
        const lvl = cab.state === 'ok' ? 'ok' : cab.state === 'limited' ? 'info' : cab.state === 'degraded' ? 'warn' : cab.state === 'bad' ? 'bad' : 'info';
        add('link-' + a.id, lvl, 'hc.link', Object.assign({ speed: fmtSpeed(live.sp), duplex: a.fullDuplex ? 'full' : 'half' }, tag), cab.state === 'ok' ? null : 'adv.cable');
      } else if (isPrimary) add('link-' + a.id, 'bad', 'hc.noLink', tag, 'adv.plug');
    }
    const c = counters && counters[a.id];
    if (c && c.pkts > 10000) {
      const er = c.errs / c.pkts;
      const dr = c.disc / c.pkts;
      if (er > 0.0005) add('err-' + a.id, 'warn', 'hc.errors', Object.assign({ n: c.errs, pct: (er * 100).toFixed(3) }, tag), 'adv.cable');
      else if (c.errs > 0) add('err-' + a.id, 'info', 'hc.errorsFew', Object.assign({ n: c.errs }, tag));
      if (dr > 0.01) add('disc-' + a.id, 'info', 'hc.discards', Object.assign({ n: c.disc, pct: (dr * 100).toFixed(2) }, tag), 'adv.discards');
    }
  }

  const w = wifi && wifi.find(x => x.connected);
  if (w) {
    const sig = w.signal;
    const lvl = sig < 30 ? 'bad' : sig < 55 ? 'warn' : 'ok';
    add('wifisig', lvl, 'hc.wifiSignal', { sig, ssid: w.ssid, rssi: w.rssi != null ? w.rssi + ' dBm' : '' }, lvl === 'ok' ? null : 'adv.wifiSignal');
    const band = /2[.,]4/.test(w.band) || (w.channel && w.channel <= 14);
    if (band) add('wifiband', 'info', 'hc.wifi24', { ch: w.channel }, 'adv.wifi5');
    if (/802\.11[bgn]$/i.test(w.radio)) add('wifiradio', 'info', 'hc.wifiOld', { radio: w.radio });
  }

  const ups = adapters.filter(a => a.status === 'Up');
  if (ups.length > 1 && ups.some(a => adapterKind(a) === 'wifi') && ups.some(a => adapterKind(a) === 'ethernet')) add('dual', 'info', 'hc.dual', {}, 'adv.dual');
  if (info && info.virtual && info.virtual.length) add('vpn', 'info', 'hc.virtual', { list: info.virtual.map(v => v.name).join(', ') });
  if (info && info.routes && info.routes.length > 1) add('routes', 'info', 'hc.routes', { n: info.routes.length });
  if (intercepted && intercepted.length) add('intercept', 'info', 'hc.intercept', { list: intercepted.join(', ') });
  if (gwPingable === false) add('gwping', 'info', 'hc.gwNoPing');

  const now = Date.now();
  const recent = (journal || []).filter(j => now - j.ts < 7 * 86400000);
  const count = tag => recent.filter(j => j.tag === tag).length;
  if (count('driver_reset')) add('resets', 'warn', 'hc.resets', { n: count('driver_reset') }, 'adv.driver');
  if (count('ip_conflict')) add('conflict', 'bad', 'hc.conflict', { n: count('ip_conflict') }, 'adv.conflict');
  if (count('dhcp_fail')) add('dhcp', 'warn', 'hc.dhcpFail', { n: count('dhcp_fail') }, 'adv.dhcp');
  if (count('crash')) add('crash', 'warn', 'hc.crash', { n: count('crash') });

  const order = { bad: 0, warn: 1, info: 2, ok: 3 };
  out.sort((x, y) => order[x.level] - order[y.level]);
  return out;
}
