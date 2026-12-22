param([int]$Port, [string]$Token, [int]$ParentPid = 0, [string]$Assets = '', [string]$DataHome = '')

$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$serverDir = Split-Path -Parent $MyInvocation.MyCommand.Path

function New-StatusIcon([string]$color) {
  $bmp = New-Object System.Drawing.Bitmap 32, 32
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'
  $g.Clear([System.Drawing.Color]::Transparent)
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $r = 8
  $path.AddArc(0, 0, $r * 2, $r * 2, 180, 90); $path.AddArc(31 - $r * 2, 0, $r * 2, $r * 2, 270, 90)
  $path.AddArc(31 - $r * 2, 31 - $r * 2, $r * 2, $r * 2, 0, 90); $path.AddArc(0, 31 - $r * 2, $r * 2, $r * 2, 90, 90); $path.CloseFigure()
  $g.FillPath((New-Object System.Drawing.SolidBrush ([System.Drawing.ColorTranslator]::FromHtml('#20252B'))), $path)
  $pen = New-Object System.Drawing.Pen ([System.Drawing.ColorTranslator]::FromHtml('#F28C28')), 3
  $pen.StartCap = 'Round'; $pen.EndCap = 'Round'; $pen.LineJoin = 'Round'
  $pts = [System.Drawing.PointF[]]@((New-Object System.Drawing.PointF 5, 17), (New-Object System.Drawing.PointF 10, 17), (New-Object System.Drawing.PointF 13, 9), (New-Object System.Drawing.PointF 18, 24), (New-Object System.Drawing.PointF 21, 15), (New-Object System.Drawing.PointF 26, 15))
  $g.DrawLines($pen, $pts)
  $g.FillEllipse((New-Object System.Drawing.SolidBrush ([System.Drawing.ColorTranslator]::FromHtml('#20252B'))), 18, 18, 14, 14)
  $g.FillEllipse((New-Object System.Drawing.SolidBrush ([System.Drawing.ColorTranslator]::FromHtml($color))), 20, 20, 10, 10)
  $g.Dispose()
  [System.Drawing.Icon]::FromHandle($bmp.GetHicon())
}

$icons = @{ ok = (New-StatusIcon '#3E9B6A'); degraded = (New-StatusIcon '#E0A526'); down = (New-StatusIcon '#D64545'); starting = (New-StatusIcon '#9AA0A6') }

$texts = @{
  en = @{ open = 'Open Linewatch'; quit = 'Quit Linewatch'; ok = 'Connection OK'; degraded = 'Connection unstable'; down = 'Connection lost'; starting = 'Starting'; back = 'Connection back'; after = 'Down for {0}'; qual = 'Unstable connection for {0}'; link = 'cable or Wi-Fi link'; ip = 'no IP address'; gateway = 'router not answering'; internet = 'internet unreachable'; dns = 'name lookups failing' }
  fr = @{ open = 'Ouvrir Linewatch'; quit = 'Quitter Linewatch'; ok = 'Connexion OK'; degraded = 'Connexion instable'; down = 'Connexion perdue'; starting = 'D' + [char]0xE9 + 'marrage'; back = 'Connexion revenue'; after = 'Coupure de {0}'; qual = 'Connexion instable pendant {0}'; link = 'c' + [char]0xE2 + 'ble ou lien Wi-Fi'; ip = 'pas d''adresse IP'; gateway = 'la box ne r' + [char]0xE9 + 'pond pas'; internet = 'internet injoignable'; dns = 'r' + [char]0xE9 + 'solution de noms en panne' }
}

$tray = New-Object System.Windows.Forms.NotifyIcon
$tray.Icon = $icons.starting
$tray.Text = 'Linewatch'
$tray.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip
$openItem = $menu.Items.Add('Open Linewatch')
$quitItem = $menu.Items.Add('Quit Linewatch')
$tray.ContextMenuStrip = $menu

function Open-Window {
  try { [void](Call-Api '/api/window' 'POST'); return } catch {}
  $argList = @((Join-Path $serverDir "main.js"))
  if ($DataHome) { $argList += @("--home", $DataHome) }
  $node = Join-Path (Split-Path -Parent $serverDir) 'node\node.exe'
  if (-not (Test-Path -LiteralPath $node)) { $node = 'node' }
  Start-Process -FilePath $node -ArgumentList ($argList | ForEach-Object { '"' + $_ + '"' }) -WindowStyle Hidden
}

function Call-Api([string]$path, [string]$method = 'GET') {
  $req = [System.Net.HttpWebRequest]::Create("http://127.0.0.1:$Port$path")
  $req.Method = $method
  $req.Timeout = 2500
  $req.Headers.Add('X-Token', $Token)
  $req.Headers.Add('X-LW', '1')
  if ($method -eq 'POST') { $req.ContentLength = 0 }
  $res = $req.GetResponse()
  $sr = New-Object System.IO.StreamReader $res.GetResponseStream()
  $body = $sr.ReadToEnd()
  $res.Close()
  $body | ConvertFrom-Json
}

$openItem.add_Click({ Open-Window })
$tray.add_MouseDoubleClick({ Open-Window })
$quitItem.add_Click({
  try { Call-Api '/api/quit' 'POST' | Out-Null } catch {}
  $tray.Visible = $false
  [System.Windows.Forms.Application]::Exit()
})

$script:lastId = $null
$script:lastState = ''
$script:fails = 0

function Format-Dur([int]$s) {
  if ($s -lt 60) { return "$s s" }
  if ($s -lt 3600) { return ('{0} min {1:00} s' -f [Math]::Floor($s / 60), ($s % 60)) }
  return ('{0} h {1:00} min' -f [Math]::Floor($s / 3600), [Math]::Floor(($s % 3600) / 60))
}

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 3000
$timer.add_Tick({
  if ($ParentPid -gt 0 -and -not (Get-Process -Id $ParentPid -ErrorAction SilentlyContinue)) {
    $tray.Visible = $false
    [System.Windows.Forms.Application]::Exit()
    return
  }
  try {
    $s = Call-Api '/api/tray'
    $script:fails = 0
  } catch {
    $script:fails++
    if ($script:fails -gt 20) { $tray.Visible = $false; [System.Windows.Forms.Application]::Exit() }
    return
  }
  $t = $texts[$s.lang]
  if (-not $t) { $t = $texts.en }
  $openItem.Text = $t.open
  $quitItem.Text = $t.quit
  $state = [string]$s.state
  if (-not $icons.ContainsKey($state)) { $state = 'starting' }
  $tray.Icon = $icons[$state]
  $line = $t[$state]
  if ($state -eq 'ok' -and $s.ms -ne $null) { $line += ' - ' + [Math]::Round([double]$s.ms) + ' ms' }
  if ($state -eq 'down' -and $s.layer) { $line += ' (' + $t[[string]$s.layer] + ')' }
  $tip = 'Linewatch: ' + $line
  if ($tip.Length -gt 63) { $tip = $tip.Substring(0, 63) }
  $tray.Text = $tip
  if ($s.notify -and $state -eq 'down' -and $script:lastState -ne 'down' -and $script:lastState -ne '') {
    $tray.ShowBalloonTip(4000, 'Linewatch', $line, 'Warning')
  }
  if ($s.last -and $script:lastId -ne $null -and $s.last.id -ne $script:lastId -and $s.notify -and -not $s.last.excluded) {
    if ($s.last.kind -eq 'outage') { $msg = ($t.after -f (Format-Dur ([int]$s.last.dur))) } else { $msg = ($t.qual -f (Format-Dur ([int]$s.last.dur))) }
    $tray.ShowBalloonTip(5000, ('Linewatch: ' + $t.back), $msg, 'Info')
  }
  if ($s.last) { $script:lastId = $s.last.id } elseif ($script:lastId -eq $null) { $script:lastId = '' }
  $script:lastState = $state
})
$timer.Start()

[System.Windows.Forms.Application]::Run()
$tray.Dispose()
