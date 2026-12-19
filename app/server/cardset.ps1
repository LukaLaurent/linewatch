param([string]$Job, [string]$Result)
$ErrorActionPreference = 'Stop'
$j = Get-Content -Raw -LiteralPath $Job | ConvertFrom-Json
$results = @()
$changed = $false
foreach ($c in @($j.changes)) {
  try {
    if ($c.kw -eq '#pm') {
      $on = $c.value -eq 'on'
      $v = if ($on) { 'Enabled' } else { 'Disabled' }
      $ad = Get-NetAdapter -Name $j.name
      try { Set-NetAdapterPowerManagement -Name $j.name -AllowComputerToTurnOffDevice $v -NoRestart -ErrorAction Stop } catch {}
      try {
        $id = [string]$ad.PnPDeviceID
        $w = Get-CimInstance -Namespace root\wmi -ClassName MSPower_DeviceEnable -ErrorAction Stop | Where-Object { $_.InstanceName -like ($id + '_*') } | Select-Object -First 1
        if ($w) { Set-CimInstance -InputObject $w -Property @{ Enable = $on } -ErrorAction Stop }
      } catch {}
      $guid = [string]$ad.InterfaceGuid
      $k = Get-ChildItem 'HKLM:\SYSTEM\CurrentControlSet\Control\Class\{4d36e972-e325-11ce-bfc1-08002be10318}' -ErrorAction SilentlyContinue | Where-Object { (Get-ItemProperty -LiteralPath $_.PSPath -Name NetCfgInstanceId -ErrorAction SilentlyContinue).NetCfgInstanceId -eq $guid } | Select-Object -First 1
      if (-not $k) { throw 'Card not found in the registry' }
      $cap = (Get-ItemProperty -LiteralPath $k.PSPath -Name PnPCapabilities -ErrorAction SilentlyContinue).PnPCapabilities
      if ($null -eq $cap) { $cap = 0 }
      $new = if ($on) { [int]$cap -band (-bnot 0x18) } else { [int]$cap -bor 0x18 }
      Set-ItemProperty -LiteralPath $k.PSPath -Name PnPCapabilities -Value $new -Type DWord -ErrorAction Stop
      $got = ((Get-ItemProperty -LiteralPath $k.PSPath -Name PnPCapabilities).PnPCapabilities -band 0x10) -ne 0
      if ($got -eq $on) { throw 'The setting did not change' }
    } elseif ($c.kw -eq '#plan') {
      continue
    } else {
      Set-NetAdapterAdvancedProperty -Name $j.name -RegistryKeyword $c.kw -RegistryValue $c.value -NoRestart
    }
    $changed = $true
    $results += [ordered]@{ kw = $c.kw; ok = $true }
  } catch {
    $results += [ordered]@{ kw = $c.kw; ok = $false; error = $_.Exception.Message }
  }
}
if ($j.wifiPlan) {
  try {
    & powercfg /setacvalueindex SCHEME_CURRENT 19cbb8fa-5279-450e-9fac-8a3d5fedd0c1 12bbebe6-58d6-4636-95bb-3217ef867c1a 0 | Out-Null
    & powercfg /setdcvalueindex SCHEME_CURRENT 19cbb8fa-5279-450e-9fac-8a3d5fedd0c1 12bbebe6-58d6-4636-95bb-3217ef867c1a 0 | Out-Null
    & powercfg /setactive SCHEME_CURRENT | Out-Null
    $results += [ordered]@{ kw = '#plan'; ok = $true }
  } catch {
    $results += [ordered]@{ kw = '#plan'; ok = $false; error = $_.Exception.Message }
  }
}
if ($changed) {
  try { Restart-NetAdapter -Name $j.name -Confirm:$false } catch { $results += [ordered]@{ kw = '#restart'; ok = $false; error = $_.Exception.Message } }
}
[IO.File]::WriteAllText($Result, (ConvertTo-Json -Depth 4 -Compress ([ordered]@{ results = @($results) })), (New-Object Text.UTF8Encoding($false)))
exit 0
