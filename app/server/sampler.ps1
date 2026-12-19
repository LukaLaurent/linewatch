param([string]$Targets = '8.8.8.8', [int]$Interval = 1000, [int]$Timeout = 1000, [int]$Backfill = 7, [int]$ParentPid = 0)

$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
$utf8 = New-Object System.Text.UTF8Encoding $false
$stdout = New-Object System.IO.StreamWriter ([Console]::OpenStandardOutput()), $utf8
$stdout.AutoFlush = $true

function Send-Line($obj) {
  try { $stdout.WriteLine(($obj | ConvertTo-Json -Compress -Depth 6)) } catch { exit 0 }
}

function Get-UnixMs { [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }

$publicTargets = @($Targets -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
$state = @{ gw = ''; primary = ''; cfgSig = ''; wifiSig = ''; lastInfo = [DateTime]::MinValue; lastCfg = [DateTime]::MinValue; lastWifi = [DateTime]::MinValue; lastEvents = [DateTime]::MinValue; eventsFrom = (Get-Date).AddDays(-$Backfill); services = @('rt640x64') }

$knownLogs = @()
foreach ($l in @('Microsoft-Windows-WLAN-AutoConfig/Operational', 'Microsoft-Windows-NetworkProfile/Operational', 'Microsoft-Windows-NDIS/Operational')) {
  $info = Get-WinEvent -ListLog $l -ErrorAction SilentlyContinue
  if ($info -and $info.IsEnabled) { $knownLogs += $l }
}

function Test-Physical($nic) {
  $t = [string]$nic.NetworkInterfaceType
  if ($t -ne 'Ethernet' -and $t -ne 'Wireless80211' -and $t -ne 'GigabitEthernet' -and $t -ne 'FastEthernetT') { return $false }
  $d = $nic.Description
  if ($d -match 'Virtual|VirtualBox|VMware|Hyper-V|Tunnel|TAP-|Wintun|WireGuard|Tailscale|ZeroTier|Loopback|Bluetooth|vEthernet|Npcap|WAN Miniport|Teredo|Kernel Debug') { return $false }
  return $true
}

function Get-Nics {
  [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces() | Where-Object { Test-Physical $_ }
}

function Read-Config {
  $list = @()
  $nics = @([System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces())
  foreach ($n in $nics) {
    if ([string]$n.NetworkInterfaceType -eq 'Loopback') { continue }
    $p = $n.GetIPProperties()
    $v4 = @($p.UnicastAddresses | Where-Object { $_.Address.AddressFamily -eq 'InterNetwork' } | ForEach-Object { $_.Address.ToString() + '/' + $_.PrefixLength })
    $v6 = @($p.UnicastAddresses | Where-Object { $_.Address.AddressFamily -eq 'InterNetworkV6' -and -not $_.Address.IsIPv6LinkLocal } | ForEach-Object { $_.Address.ToString() })
    $gws = @($p.GatewayAddresses | Where-Object { $_.Address.AddressFamily -eq 'InterNetwork' -and $_.Address.ToString() -ne '0.0.0.0' } | ForEach-Object { $_.Address.ToString() })
    $dns = @($p.DnsAddresses | Where-Object { $_.AddressFamily -eq 'InterNetwork' } | ForEach-Object { $_.ToString() })
    $dhcpSrv = @($p.DhcpServerAddresses | ForEach-Object { $_.ToString() })
    $dhcp = $false
    try { $dhcp = $p.GetIPv4Properties().IsDhcpEnabled } catch {}
    $list += [ordered]@{
      id = $n.Id; name = $n.Name; desc = $n.Description; type = [string]$n.NetworkInterfaceType; up = ([string]$n.OperationalStatus -eq 'Up')
      physical = (Test-Physical $n); mac = $n.GetPhysicalAddress().ToString(); v4 = $v4; v6 = $v6; gw = $gws; dns = $dns; dhcp = $dhcp; dhcpServer = $dhcpSrv; suffix = $p.DnsSuffix
    }
  }
  $withGw = @($list | Where-Object { $_.up -and $_.gw.Count -gt 0 })
  $primary = $null
  if ($withGw.Count -eq 1) { $primary = $withGw[0] }
  elseif ($withGw.Count -gt 1) {
    $route = Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | Sort-Object { $_.RouteMetric + $_.InterfaceMetric } | Select-Object -First 1
    if ($route) {
      $alias = $route.InterfaceAlias
      $primary = $withGw | Where-Object { $_.name -eq $alias } | Select-Object -First 1
    }
    if (-not $primary) { $primary = ($withGw | Where-Object { $_.physical } | Select-Object -First 1) }
    if (-not $primary) { $primary = $withGw[0] }
  }
  $state.primary = if ($primary) { $primary.id } else { '' }
  $state.gw = if ($primary) { $primary.gw[0] } else { '' }
  $sig = ($list | ConvertTo-Json -Compress -Depth 4) + $state.primary
  if ($sig -ne $state.cfgSig) {
    $state.cfgSig = $sig
    Send-Line ([ordered]@{ k = 'cfg'; ts = (Get-UnixMs); primary = $state.primary; ifs = $list })
  }
}

function Read-Info {
  $out = @()
  $ads = @(Get-NetAdapter -Physical -ErrorAction SilentlyContinue)
  $services = @()
  foreach ($a in $ads) {
    $adv = @{}
    $props = Get-NetAdapterAdvancedProperty -Name $a.Name -ErrorAction SilentlyContinue
    foreach ($pr in $props) {
      $kw = $pr.RegistryKeyword
      if ($kw -match '^\*?(SpeedDuplex|EEE|AdvancedEEE|EnableGreenEthernet|GigaLite|PowerSavingMode|AutoDisableGigabit|FlowControl|JumboPacket|InterruptModeration|EnablePME|ULPMode|SipsEnabled|EnableGigaLite|WaitAutoNegComplete|LogLinkStateEvent|ReduceSpeedOnPowerDown|RoamingPreferredBandType|RoamAggressiveness|MIMOPowerSaveMode|PreferredBand|ThroughputBoosterEnabled|uAPSDSupport|EnableDynamicPowerGating|DeviceSleepOnDisconnect|SelectiveSuspend)$') {
        $adv[$kw] = [ordered]@{ value = [string]$pr.RegistryValue; display = [string]$pr.DisplayValue; name = $pr.DisplayName; valid = @($pr.ValidRegistryValues | ForEach-Object { [string]$_ }); validDisplay = @($pr.ValidDisplayValues | ForEach-Object { [string]$_ }) }
      }
    }
    $pm = $null
    try {
      $p = Get-NetAdapterPowerManagement -Name $a.Name -ErrorAction Stop
      $pm = [ordered]@{ allowOff = [string]$p.AllowComputerToTurnOffDevice; selective = [string]$p.SelectiveSuspend; sleepOnDisconnect = [string]$p.DeviceSleepOnDisconnect }
    } catch {
      $w = Get-CimInstance -Namespace root\wmi -ClassName MSPower_DeviceEnable -ErrorAction SilentlyContinue | Where-Object { $_.InstanceName -like ([string]$a.PnPDeviceID + '_*') } | Select-Object -First 1
      if ($w) { $pm = [ordered]@{ allowOff = $(if ($w.Enable) { 'Enabled' } else { 'Disabled' }); selective = ''; sleepOnDisconnect = '' } }
    }
    $k = Get-ChildItem 'HKLM:\SYSTEM\CurrentControlSet\Control\Class\{4d36e972-e325-11ce-bfc1-08002be10318}' -ErrorAction SilentlyContinue | Where-Object { (Get-ItemProperty -LiteralPath $_.PSPath -Name NetCfgInstanceId -ErrorAction SilentlyContinue).NetCfgInstanceId -eq [string]$a.InterfaceGuid } | Select-Object -First 1
    if ($k) {
      $cap = (Get-ItemProperty -LiteralPath $k.PSPath -Name PnPCapabilities -ErrorAction SilentlyContinue).PnPCapabilities
      if ($null -ne $cap -and ($cap -band 0x10)) { $pm = [ordered]@{ allowOff = 'Disabled'; selective = ''; sleepOnDisconnect = '' } }
    }
    $svc = ''
    $wmi = Get-CimInstance Win32_NetworkAdapter -Filter ("GUID='" + $a.InterfaceGuid + "'") -ErrorAction SilentlyContinue
    if ($wmi) { $svc = [string]$wmi.ServiceName; if ($svc) { $services += $svc } }
    $pnp = $null
    $dev = Get-PnpDevice -InstanceId $a.PnPDeviceID -ErrorAction SilentlyContinue
    if ($dev) { $pnp = [ordered]@{ status = [string]$dev.Status; problem = [string]$dev.Problem } }
    $out += [ordered]@{
      id = $a.InterfaceGuid; name = $a.Name; desc = $a.InterfaceDescription; status = [string]$a.Status; media = [string]$a.MediaConnectionState
      linkSpeed = [string]$a.LinkSpeed; speedBps = [double]$a.ReceiveLinkSpeed; txBps = [double]$a.TransmitLinkSpeed; fullDuplex = [bool]$a.FullDuplex
      physMedia = [string]$a.PhysicalMediaType; mediaType = [string]$a.MediaType; driverVersion = $a.DriverVersion; driverDate = $a.DriverDate; driverProvider = $a.DriverProvider
      driverFile = $a.DriverFileName; driverDesc = $a.DriverDescription; mac = $a.MacAddress; ifIndex = $a.ifIndex; mtu = [int]$a.MtuSize; service = $svc; adv = $adv; pm = $pm; pnp = $pnp
      vendor = $a.ComponentID
    }
  }
  if ($services.Count) { $state.services = $services }
  $neighbor = $null
  if ($state.gw) {
    $nb = Get-NetNeighbor -IPAddress $state.gw -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($nb) { $neighbor = [ordered]@{ ip = $state.gw; mac = [string]$nb.LinkLayerAddress; state = [string]$nb.State } }
  }
  $routes = @(Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | ForEach-Object { [ordered]@{ alias = $_.InterfaceAlias; gw = $_.NextHop; metric = ($_.RouteMetric + $_.InterfaceMetric) } })
  $virtual = @(Get-NetAdapter -ErrorAction SilentlyContinue | Where-Object { -not $_.HardwareInterface -and $_.Status -eq 'Up' } | ForEach-Object { [ordered]@{ name = $_.Name; desc = $_.InterfaceDescription } })
  Send-Line ([ordered]@{ k = 'info'; ts = (Get-UnixMs); adapters = $out; gateway = $neighbor; routes = $routes; virtual = $virtual })
}

function Read-Wifi {
  $raw = netsh wlan show interfaces 2>$null
  if (-not $raw) { return }
  $blocks = @()
  $cur = $null
  foreach ($line in $raw) {
    if ($line -match '^\s*([^:]+?)\s*:\s(.*)$') {
      $key = $Matches[1].Trim(); $val = $Matches[2].Trim()
      if ($key -match '^(Name|Nom)$') { if ($cur) { $blocks += $cur }; $cur = [ordered]@{} }
      if ($cur -and -not $cur.Contains($key)) { $cur[$key] = $val }
    }
  }
  if ($cur) { $blocks += $cur }
  $list = @()
  foreach ($b in $blocks) {
    $o = [ordered]@{ name = ''; desc = ''; state = ''; ssid = ''; bssid = ''; signal = -1; rssi = $null; channel = $null; band = ''; radio = ''; auth = ''; rx = $null; tx = $null; connected = $false }
    foreach ($k in $b.Keys) {
      $v = $b[$k]
      if ($k -match '^(Name|Nom)$') { $o.name = $v }
      elseif ($k -match '^Description$') { $o.desc = $v }
      elseif ($k -match '^(State|.tat)$') { $o.state = $v; $o.connected = ($v -match '^(connected|connect.)$') }
      elseif ($k -match '^SSID$') { $o.ssid = $v }
      elseif ($k -match '^(AP )?BSSID$') { $o.bssid = $v }
      elseif ($k -match '^Signal$') { $o.signal = [int]($v -replace '[^\d]', '') }
      elseif ($k -match '^Rssi$') { $o.rssi = [int]($v -replace '[^\d-]', '') }
      elseif ($k -match '^(Channel|Canal|Kanal)$') { $o.channel = [int]($v -replace '[^\d]', '') }
      elseif ($k -match '^(Band|Bande)$') { $o.band = $v }
      elseif ($k -match '^(Radio type|Type de radio|Funktyp)$') { $o.radio = $v }
      elseif ($k -match '^(Authentication|Authentification)$') { $o.auth = $v }
      elseif ($k -match '(Receive rate|r.ception)') { $o.rx = [double](($v -replace ',', '.') -replace '[^\d.]', '') }
      elseif ($k -match '(Transmit rate|transmission)') { $o.tx = [double](($v -replace ',', '.') -replace '[^\d.]', '') }
    }
    if ($o.bssid -and -not $o.connected) { $o.connected = $true }
    $list += $o
  }
  Send-Line ([ordered]@{ k = 'wifi'; ts = (Get-UnixMs); list = $list })
}

function Read-Events {
  $from = $state.eventsFrom.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ')
  $now = Get-Date
  $prov = @('Tcpip', 'Microsoft-Windows-Tcpip', 'Microsoft-Windows-Dhcp-Client', 'Microsoft-Windows-DHCPv6-Client', 'Microsoft-Windows-DNS-Client', 'Microsoft-Windows-NDIS', 'Microsoft-Windows-Kernel-Power', 'Microsoft-Windows-Power-Troubleshooter', 'Microsoft-Windows-Kernel-General', 'Microsoft-Windows-WLAN-AutoConfig', 'NetBT', 'Microsoft-Windows-Iphlpsvc', 'Microsoft-Windows-NlaSvc') + $state.services
  $provXml = ($prov | Select-Object -Unique | ForEach-Object { "@Name='$_'" }) -join ' or '
  $t = "TimeCreated[@SystemTime&gt;='$from']"
  $q = "<QueryList><Query Id='0' Path='System'><Select Path='System'>*[System[Provider[$provXml] and $t]]</Select></Query>"
  $i = 1
  foreach ($l in $knownLogs) {
    $q += "<Query Id='$i' Path='$l'><Select Path='$l'>*[System[$t]]</Select></Query>"
    $i++
  }
  $q += '</QueryList>'
  $evs = @(Get-WinEvent -FilterXml $q -MaxEvents 4000 -ErrorAction SilentlyContinue)
  $list = @()
  $allow = @{ 'Microsoft-Windows-Kernel-General' = @(12, 13); 'Microsoft-Windows-Kernel-Power' = @(41, 42, 107, 109, 506, 507); 'Microsoft-Windows-NetworkProfile' = @(10000, 10001); 'Tcpip' = @(4199, 4198, 4227, 4231); 'Microsoft-Windows-Tcpip' = @(4199, 4198, 4227, 4231); 'Microsoft-Windows-WLAN-AutoConfig' = @(8001, 8002, 8003, 11004, 11005, 11006, 11010, 12011, 12012, 12013); 'Microsoft-Windows-DNS-Client' = @(1014) }
  foreach ($e in $evs) {
    if ($allow.ContainsKey($e.ProviderName) -and -not ($allow[$e.ProviderName] -contains $e.Id)) { continue }
    if ($e.ProviderName -match 'Dhcp' -and $e.Level -gt 3) { continue }
    $msg = ''
    try { $msg = [string]$e.Message } catch {}
    if (-not $msg) { try { $msg = ($e.Properties | ForEach-Object { [string]$_.Value }) -join ' | ' } catch {} }
    $msg = ($msg -replace '\s+', ' ').Trim()
    if ($msg.Length -gt 1500) { $msg = $msg.Substring(0, 1500) + "..." }
    $props = @()
    try { $props = @($e.Properties | Select-Object -First 8 | ForEach-Object { [string]$_.Value }) } catch {}
    $list += [ordered]@{ log = $e.LogName; rid = $e.RecordId; id = $e.Id; prov = $e.ProviderName; lvl = [int]$e.Level; ts = ([DateTimeOffset]$e.TimeCreated).ToUnixTimeMilliseconds(); msg = $msg; props = $props }
  }
  $state.eventsFrom = $now.AddSeconds(-5)
  Send-Line ([ordered]@{ k = 'events'; ts = (Get-UnixMs); list = $list })
}

$pingers = @{}
$buffer = [byte[]](1..32)
$opts = New-Object System.Net.NetworkInformation.PingOptions 64, $true

Read-Config
Read-Info
$state.lastInfo = Get-Date
Send-Line ([ordered]@{ k = 'ready'; ts = (Get-UnixMs); targets = $publicTargets; logs = $knownLogs; pid = $PID })

while ($true) {
  $start = Get-Date
  if ($ParentPid -gt 0 -and -not (Get-Process -Id $ParentPid -ErrorAction SilentlyContinue)) { exit 0 }
  $list = @()
  if ($state.gw) { $list += $state.gw }
  $list += $publicTargets
  $tasks = @()
  foreach ($ip in $list) {
    if (-not $pingers.ContainsKey($ip)) { $pingers[$ip] = New-Object System.Net.NetworkInformation.Ping }
    try { $tasks += $pingers[$ip].SendPingAsync($ip, $Timeout, $buffer, $opts) } catch { $pingers[$ip] = New-Object System.Net.NetworkInformation.Ping; $tasks += $null }
  }

  $ads = @()
  foreach ($n in (Get-Nics)) {
    $s = $null
    try { $s = $n.GetIPStatistics() } catch {}
    $sp = 0
    try { $sp = $n.Speed } catch {}
    $ads += [ordered]@{
      id = $n.Id; up = ([string]$n.OperationalStatus -eq 'Up'); st = [string]$n.OperationalStatus; sp = $sp
      rx = if ($s) { $s.BytesReceived } else { 0 }; tx = if ($s) { $s.BytesSent } else { 0 }
      re = if ($s) { $s.IncomingPacketsWithErrors } else { 0 }; rd = if ($s) { $s.IncomingPacketsDiscarded } else { 0 }
      te = if ($s) { $s.OutgoingPacketsWithErrors } else { 0 }; td = if ($s) { $s.OutgoingPacketsDiscarded } else { 0 }
      ru = if ($s) { $s.UnicastPacketsReceived + $s.NonUnicastPacketsReceived } else { 0 }; tu = if ($s) { $s.UnicastPacketsSent + $s.NonUnicastPacketsSent } else { 0 }
    }
  }

  $now = Get-Date
  if (($now - $state.lastCfg).TotalSeconds -ge 3) { $state.lastCfg = $now; Read-Config }
  if (($now - $state.lastWifi).TotalSeconds -ge 3) {
    $state.lastWifi = $now
    $hasWifi = @(Get-Nics | Where-Object { [string]$_.NetworkInterfaceType -eq 'Wireless80211' }).Count -gt 0
    if ($hasWifi) { Read-Wifi }
  }

  $res = @()
  for ($i = 0; $i -lt $list.Count; $i++) {
    $tk = $tasks[$i]
    $ms = -1; $code = 'x'; $ttl = 0
    if ($tk) {
      try {
        if ($tk.Wait($Timeout + 400)) {
          $r = $tk.Result
          if ([string]$r.Status -eq 'Success') { $ms = [int]$r.RoundtripTime; $code = 'ok'; if ($r.Options) { $ttl = [int]$r.Options.Ttl } }
          elseif ([string]$r.Status -eq 'TimedOut') { $code = 't' }
          elseif ([string]$r.Status -match 'Unreachable') { $code = 'u' }
          elseif ([string]$r.Status -match 'TtlExpired|TimeExceeded') { $code = 'ttl' }
          else { $code = [string]$r.Status }
        } else { $code = 't'; $pingers[$list[$i]] = New-Object System.Net.NetworkInformation.Ping }
      } catch { $code = 'e'; $pingers[$list[$i]] = New-Object System.Net.NetworkInformation.Ping }
    }
    $res += [ordered]@{ ip = $list[$i]; ms = $ms; c = $code; ttl = $ttl }
  }

  Send-Line ([ordered]@{ k = 'tick'; ts = (Get-UnixMs); gw = $state.gw; primary = $state.primary; p = $res; a = $ads })

  $now = Get-Date
  if (($now - $state.lastInfo).TotalSeconds -ge 120) { $state.lastInfo = $now; Read-Info }
  if (($now - $state.lastEvents).TotalSeconds -ge 15) { $state.lastEvents = $now; Read-Events }

  $spent = ((Get-Date) - $start).TotalMilliseconds
  $wait = [int]($Interval - $spent)
  if ($wait -gt 10) { Start-Sleep -Milliseconds $wait }
}
