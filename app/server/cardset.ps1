param([string]$Job, [string]$Result)
$ErrorActionPreference = 'Stop'
$j = Get-Content -Raw -LiteralPath $Job | ConvertFrom-Json
$results = @()
$changed = $false
foreach ($c in @($j.changes)) {
  try {
    if ($c.kw -eq '#pm') {
      $v = if ($c.value -eq 'on') { 'Enabled' } else { 'Disabled' }
      try { Set-NetAdapterPowerManagement -Name $j.name -AllowComputerToTurnOffDevice $v -NoRestart -ErrorAction Stop }
      catch {
        $id = [string](Get-NetAdapter -Name $j.name).PnPDeviceID
        $w = Get-CimInstance -Namespace root\wmi -ClassName MSPower_DeviceEnable | Where-Object { $_.InstanceName -like ($id + '_*') } | Select-Object -First 1
        if (-not $w) { throw }
        Set-CimInstance -InputObject $w -Property @{ Enable = ($c.value -eq 'on') }
      }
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
