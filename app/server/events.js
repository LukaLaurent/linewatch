const DRIVER_DOWN = /disconnect|d.connect|link (is )?down|lien.*(rompu|perdu|coup|d.connect)|cable.*unplug|c.ble.*d.branch|media disconnect/i;
const DRIVER_UP = /established|.tabli|link (is )?up|connected at|connect. .|liaison.*active/i;
const DRIVER_RESET = /reset|r.initialis|restart|red.marr|hang|not responding|ne r.pond/i;
const DOWNSHIFT = /downshift|reduced|r.duit|smart ?speed|lower speed|vitesse inf/i;

export function classifyEvent(ev, services) {
  const p = ev.prov || '';
  const id = ev.id;
  const m = ev.msg || '';
  if (services.includes(p) || /^(e1[a-z]|e2f|Netwtw|rt[0-9a-z]+|Realtek|bcm|athw|Qcamain|mrvl|igc|ixgbe|b57|k57)/i.test(p)) {
    if (DOWNSHIFT.test(m)) return 'downshift';
    if (id === 27 || DRIVER_DOWN.test(m)) return 'link_down';
    if (id === 32 || id === 33 || DRIVER_UP.test(m)) return 'link_up';
    if (DRIVER_RESET.test(m)) return 'driver_reset';
    return ev.lvl && ev.lvl <= 3 ? 'driver_error' : 'driver';
  }
  if (p === 'Microsoft-Windows-NDIS') {
    if (id === 10400 || id === 10402 || DRIVER_RESET.test(m)) return 'driver_reset';
    if (id === 10401) return 'driver_reset_done';
    return 'driver_error';
  }
  if (p === 'Microsoft-Windows-Kernel-Power') {
    if (id === 42 || id === 506) return 'sleep';
    if (id === 107 || id === 507) return 'resume';
    if (id === 41) return 'crash';
    if (id === 109) return 'shutdown';
  }
  if (p === 'Microsoft-Windows-Power-Troubleshooter') return 'resume';
  if (p === 'Microsoft-Windows-Kernel-General') return id === 12 ? 'boot' : 'shutdown';
  if (p === 'Tcpip' || p === 'Microsoft-Windows-Tcpip') {
    if (id === 4199 || id === 4198) return 'ip_conflict';
    if (id === 4231) return 'port_exhaust';
    return 'tcp';
  }
  if (p === 'Microsoft-Windows-Dhcp-Client' || p === 'Microsoft-Windows-DHCPv6-Client') {
    if (/conflict|conflit|in use|utilis/i.test(m)) return 'ip_conflict';
    return 'dhcp_fail';
  }
  if (p === 'Microsoft-Windows-DNS-Client') return 'dns_timeout';
  if (p === 'Microsoft-Windows-WLAN-AutoConfig') {
    if (id === 8001) return 'wifi_conn';
    if (id === 8003) return 'wifi_disc';
    if (id === 8002) return 'wifi_fail';
    if (id >= 12011 && id <= 12013) return 'wifi_auth';
    if (id >= 11004 && id <= 11010) return 'wifi_fail';
    return 'wifi';
  }
  if (p === 'Microsoft-Windows-NetworkProfile') return id === 10000 ? 'net_connected' : 'net_disconnected';
  return 'other';
}

export const EVENT_LEVEL = {
  link_down: 'bad', driver_reset: 'bad', crash: 'bad', ip_conflict: 'bad', dhcp_fail: 'warn', dns_timeout: 'warn', downshift: 'warn',
  wifi_disc: 'warn', wifi_fail: 'warn', wifi_auth: 'warn', driver_error: 'warn', port_exhaust: 'warn', net_disconnected: 'warn',
  link_up: 'ok', wifi_conn: 'ok', net_connected: 'ok', driver_reset_done: 'info', sleep: 'info', resume: 'info', boot: 'info', shutdown: 'info',
  driver: 'info', tcp: 'info', wifi: 'info', other: 'info'
};

export function wifiReason(msg) {
  const m = /(?:Reason|Raison)\s*:\s*([^.]+(?:\.[^A-Z])?[^.]*)/i.exec(msg || '');
  return m ? m[1].trim().slice(0, 160) : '';
}
