import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { run, logf } from './util.js';

const SAVING_KW = /^\*?(EEE|AdvancedEEE|EnableGreenEthernet|GreenEthernet|GigaLite|EnableGigaLite|PowerSavingMode|ULPMode|EnableDynamicPowerGating|DeviceSleepOnDisconnect|SelectiveSuspend|ReduceSpeedOnPowerDown|AutoDisableGigabit|SipsEnabled|AutoPowerSaveModeEnabled|EnablePowerManagement|PowerDownPll|uAPSDSupport|EnableSavePowerNow|SavePowerNowEnabled)$/i;
const SAVING_NAME = /energy.?eff|green ?ethernet|power ?sav|économie|economie|gigalite|selective suspend|suspension sélective|idle power|sleep on disconnect|veille.*déconnex|power gating|reduce speed|ultra low power/i;
const WAKE = /wake|réveil|wol\b|pme/i;
const OFF = /^(disabled?|off|désactivée?|désactiver|non|no|none|aucun)$/i;
const OFF_LOOSE = /disab|désactiv|\boff\b/i;

function offValue(p) {
  for (let i = 0; i < p.validDisplay.length; i++) if (OFF.test(p.validDisplay[i].trim())) return { value: p.valid[i], display: p.validDisplay[i] };
  for (let i = 0; i < p.validDisplay.length; i++) if (OFF_LOOSE.test(p.validDisplay[i])) return { value: p.valid[i], display: p.validDisplay[i] };
  if (!p.valid.length && p.value !== '0' && /^\d+$/.test(p.value || '')) return { value: '0', display: '0' };
  return null;
}

function pickDisplay(p, re) {
  for (let i = 0; i < p.validDisplay.length; i++) if (re.test(p.validDisplay[i])) return { value: p.valid[i], display: p.validDisplay[i] };
  return null;
}

export function recommend(props, pm, kind, plan) {
  const out = [];
  for (const p of props) {
    const kw = p.kw || '';
    if (WAKE.test(kw) || WAKE.test(p.name || '')) continue;
    let to = null, why = 'rec.saving';
    if (/^\*SpeedDuplex$/i.test(kw)) {
      if (p.value !== '0' && p.valid.includes('0')) { to = { value: '0', display: p.validDisplay[p.valid.indexOf('0')] }; why = 'rec.auto'; }
    } else if (/MIMOPowerSaveMode/i.test(kw)) {
      to = pickDisplay(p, /no smps|pas de smps|disab|désactiv|max/i);
    } else if (SAVING_KW.test(kw) || SAVING_NAME.test(p.name || '')) {
      to = offValue(p);
    }
    if (to && String(to.value) !== String(p.value)) out.push({ kw, name: p.name, from: p.display, value: String(to.value), display: to.display, why });
  }
  if (pm && /enabled|true/i.test(pm.allowOff || '')) out.push({ kw: '#pm', name: '', from: '', value: 'off', display: '', why: 'rec.pm' });
  if (kind === 'wifi' && Array.isArray(plan) && plan.length >= 2 && plan.slice(-2).some(v => v !== 0)) out.push({ kw: '#plan', name: '', from: '', value: '0', display: '', why: 'rec.plan' });
  return out;
}

export function recommendFromInfo(a, kind) {
  const props = Object.entries(a.adv || {}).map(([kw, p]) => ({ kw, name: p.name, value: p.value, display: p.display, valid: p.valid || [], validDisplay: p.validDisplay || [] }));
  return recommend(props, a.pm, kind);
}

function psQuote(s) {
  return "'" + String(s).replace(/'/g, "''") + "'";
}

export async function readCard(name) {
  const script = String.raw`$ErrorActionPreference='SilentlyContinue'
$n = ${psQuote(name)}
$props = @(Get-NetAdapterAdvancedProperty -Name $n | ForEach-Object {
  [ordered]@{ kw = [string]$_.RegistryKeyword; name = [string]$_.DisplayName; value = [string](@($_.RegistryValue)[0]); display = [string]$_.DisplayValue
    valid = @($_.ValidRegistryValues | ForEach-Object { [string]$_ }); validDisplay = @($_.ValidDisplayValues | ForEach-Object { [string]$_ })
    min = $_.NumericParameterMinValue; max = $_.NumericParameterMaxValue; step = $_.NumericParameterStepValue; type = [int]$_.DisplayParameterType }
})
$pm = $null
$p = Get-NetAdapterPowerManagement -Name $n
if ($p) { $pm = [ordered]@{ allowOff = [string]$p.AllowComputerToTurnOffDevice } }
if (-not $pm) {
  $id = [string](Get-NetAdapter -Name $n).PnPDeviceID
  $w = Get-CimInstance -Namespace root\wmi -ClassName MSPower_DeviceEnable | Where-Object { $_.InstanceName -like ($id + '_*') } | Select-Object -First 1
  if ($w) { $pm = [ordered]@{ allowOff = $(if ($w.Enable) { 'Enabled' } else { 'Disabled' }) } }
}
$k = Get-ChildItem 'HKLM:\SYSTEM\CurrentControlSet\Control\Class\{4d36e972-e325-11ce-bfc1-08002be10318}' -ErrorAction SilentlyContinue | Where-Object { (Get-ItemProperty -LiteralPath $_.PSPath -Name NetCfgInstanceId -ErrorAction SilentlyContinue).NetCfgInstanceId -eq [string](Get-NetAdapter -Name $n).InterfaceGuid } | Select-Object -First 1
if ($k) {
  $cap = (Get-ItemProperty -LiteralPath $k.PSPath -Name PnPCapabilities -ErrorAction SilentlyContinue).PnPCapabilities
  if ($null -ne $cap -and ($cap -band 0x10)) { $pm = [ordered]@{ allowOff = 'Disabled' } }
}
$plan = @([regex]::Matches(((powercfg /q SCHEME_CURRENT 19cbb8fa-5279-450e-9fac-8a3d5fedd0c1 12bbebe6-58d6-4636-95bb-3217ef867c1a) -join [char]10), ':\s*0x([0-9a-fA-F]+)\s*$', 'Multiline') | ForEach-Object { [Convert]::ToInt32($_.Groups[1].Value, 16) })
[Console]::OutputEncoding = [Text.Encoding]::UTF8
ConvertTo-Json -Depth 5 -Compress ([ordered]@{ props = $props; pm = $pm; plan = $plan })`;
  const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { timeout: 30000, encoding: 'utf8' });
  try {
    const j = JSON.parse(r.out.trim().split(/\r?\n/).pop());
    j.props = (j.props || []).filter(p => p && p.kw);
    for (const p of j.props) {
      p.valid = (p.valid || []).map(String);
      p.validDisplay = (p.validDisplay || []).map(String);
      if (!p.validDisplay.some(x => x.trim())) { p.valid = []; p.validDisplay = []; }
      p.locked = !p.valid.length && !(p.type === 1 || (p.min != null && p.max != null && p.max > p.min));
    }
    return j;
  } catch (e) {
    logf('card read failed: ' + e.message + ' ' + r.out.slice(0, 300));
    return null;
  }
}

export function validChanges(card, changes) {
  const ok = [];
  for (const c of changes || []) {
    if (!c || typeof c.kw !== 'string') continue;
    if (c.kw === '#pm') { if (card.pm) ok.push({ kw: '#pm', value: c.value === 'on' ? 'on' : 'off' }); continue; }
    const p = card.props.find(x => x.kw === c.kw);
    if (!p || p.locked) continue;
    const v = String(c.value);
    if (p.valid.length) { if (p.valid.includes(v)) ok.push({ kw: p.kw, value: v }); continue; }
    if (/^-?\d+$/.test(v) && (p.min == null || Number(v) >= p.min) && (p.max == null || Number(v) <= p.max)) ok.push({ kw: p.kw, value: v });
  }
  return ok;
}

export async function applyCard(paths, name, changes, wifiPlan) {
  const dir = path.join(paths.data, 'tmp');
  fs.mkdirSync(dir, { recursive: true });
  const id = crypto.randomBytes(6).toString('hex');
  const job = path.join(dir, 'card-' + id + '.json');
  const result = path.join(dir, 'card-' + id + '.out.json');
  fs.writeFileSync(job, JSON.stringify({ name, changes, wifiPlan: !!wifiPlan }));
  const script = path.join(paths.server, 'cardset.ps1');
  const outer = `try { $p = Start-Process -FilePath powershell.exe -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',${psQuote('"' + script + '"')},'-Job',${psQuote('"' + job + '"')},'-Result',${psQuote('"' + result + '"')}); exit $p.ExitCode } catch { exit 1223 }`;
  const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', outer], { timeout: 180000 });
  let out = null;
  try { out = JSON.parse(fs.readFileSync(result, 'utf8').replace(/^﻿/, '')); } catch {}
  for (const f of [job, result]) try { fs.unlinkSync(f); } catch {}
  if (r.code === 1223 && !out) return { ok: false, cancelled: true };
  if (!out) { logf('card apply failed code=' + r.code + ' ' + r.out.slice(0, 300)); return { ok: false, error: 'apply' }; }
  return { ok: out.results.every(x => x.ok), results: out.results };
}
