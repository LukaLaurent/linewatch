param([switch]$Sign)
$ErrorActionPreference = 'Stop'
$store = Split-Path -Parent $MyInvocation.MyCommand.Path
$app = Split-Path -Parent $store
$root = Split-Path -Parent $app
$tools = Join-Path $root 'data\tools'
$out = Join-Path $root 'data\store'
$stage = Join-Path $out 'stage'
$sdkVersion = '10.0.28000.3231'
$nodeVersion = 'v26.15.1'
New-Item -ItemType Directory -Force $tools, $out | Out-Null

$sdk = Join-Path $tools "sdk-$sdkVersion"
if (-not (Test-Path $sdk)) {
    $pkg = Join-Path $tools 'sdk.zip'
    Invoke-WebRequest "https://api.nuget.org/v3-flatcontainer/microsoft.windows.sdk.buildtools/$sdkVersion/microsoft.windows.sdk.buildtools.$sdkVersion.nupkg" -OutFile $pkg -UseBasicParsing
    Expand-Archive $pkg $sdk -Force
    Remove-Item $pkg
}
$makeappx = Get-ChildItem $sdk -Recurse -Filter makeappx.exe | Where-Object { $_.FullName -match '\\x64\\' } | Select-Object -First 1
$makepri = Get-ChildItem $sdk -Recurse -Filter makepri.exe | Where-Object { $_.FullName -match '\\x64\\' } | Select-Object -First 1
$signtool = Get-ChildItem $sdk -Recurse -Filter signtool.exe | Where-Object { $_.FullName -match '\\x64\\' } | Select-Object -First 1

$nodeDir = Join-Path $tools "node-$nodeVersion-win-x64"
if (-not (Test-Path (Join-Path $nodeDir 'node.exe'))) {
    $zip = Join-Path $tools "node-$nodeVersion-win-x64.zip"
    Invoke-WebRequest "https://nodejs.org/dist/$nodeVersion/node-$nodeVersion-win-x64.zip" -OutFile $zip -UseBasicParsing
    $sums = (Invoke-WebRequest "https://nodejs.org/dist/$nodeVersion/SHASUMS256.txt" -UseBasicParsing).Content
    $want = ($sums -split "`n" | Where-Object { $_ -match "node-$nodeVersion-win-x64\.zip$" }) -replace '\s.*$', ''
    if (-not $want -or (Get-FileHash $zip -Algorithm SHA256).Hash -ne $want.Trim().ToUpper()) { Remove-Item $zip; throw 'Node.js download does not match its checksum' }
    Expand-Archive $zip $tools -Force
    Remove-Item $zip
}
if ((Get-AuthenticodeSignature (Join-Path $nodeDir 'node.exe')).Status -ne 'Valid') { throw 'node.exe is not signed' }

$utilText = [IO.File]::ReadAllText((Join-Path $app 'server\util.js'))
if ($utilText -notmatch "APP_VERSION = '(\d+)\.(\d+)\.(\d+)'") { throw 'No version' }
$version = "$($Matches[1]).$($Matches[2]).$($Matches[3]).0"

if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Force $stage, (Join-Path $stage 'app\node') | Out-Null
$fw = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$wm = Join-Path $env:WINDIR 'System32\WinMetadata'
$winText = [IO.File]::ReadAllText((Join-Path $app 'server\window.ps1'))
$winStart = $winText.IndexOf("@'") + 2
$winSrc = Join-Path $out 'window.cs'
[IO.File]::WriteAllText($winSrc, $winText.Substring($winStart, $winText.IndexOf("'@") - $winStart))
$wv = Join-Path $app 'lib\webview2'
$refs = 'System.dll', 'System.Core.dll', 'System.Windows.Forms.dll', 'System.Drawing.dll',
        (Join-Path $wv 'Microsoft.Web.WebView2.Core.dll'), (Join-Path $wv 'Microsoft.Web.WebView2.WinForms.dll'),
        (Join-Path $fw 'System.Runtime.dll'), (Join-Path $fw 'System.Runtime.WindowsRuntime.dll'),
        (Join-Path $wm 'Windows.ApplicationModel.winmd'), (Join-Path $wm 'Windows.Foundation.winmd')
$exe = Join-Path $stage 'Linewatch.exe'
& (Join-Path $fw 'csc.exe') /nologo /target:winexe /platform:x64 /optimize+ /langversion:5 /warn:4 "/out:$exe" "/win32icon:$(Join-Path $root 'assets\icon.ico')" ($refs | ForEach-Object { "/reference:$_" }) (Join-Path $store 'Launcher.cs') $winSrc
if ($LASTEXITCODE -ne 0) { throw 'Compilation failed' }

foreach ($d in 'server', 'web', 'lib') { Copy-Item (Join-Path $app $d) (Join-Path $stage "app\$d") -Recurse }
Copy-Item (Join-Path $root 'assets') (Join-Path $stage 'assets') -Recurse
Copy-Item (Join-Path $nodeDir 'node.exe') (Join-Path $stage 'app\node\node.exe')
Copy-Item (Join-Path $nodeDir 'LICENSE') (Join-Path $stage 'app\node\LICENSE')

Add-Type -AssemblyName System.Drawing
$orange = [Drawing.Color]::FromArgb(242, 140, 40)
$charcoal = [Drawing.Color]::FromArgb(32, 37, 43)
function Draw-Icon($g, [double]$x, [double]$y, [double]$size, [bool]$plate) {
    $k = $size / 512
    if ($plate) {
        $r = 112 * $k * 2
        $gp = New-Object Drawing.Drawing2D.GraphicsPath
        $gp.AddArc($x, $y, $r, $r, 180, 90); $gp.AddArc($x + $size - $r, $y, $r, $r, 270, 90)
        $gp.AddArc($x + $size - $r, $y + $size - $r, $r, $r, 0, 90); $gp.AddArc($x, $y + $size - $r, $r, $r, 90, 90)
        $gp.CloseFigure()
        $g.FillPath((New-Object Drawing.SolidBrush $charcoal), $gp)
    }
    $pen = New-Object Drawing.Pen $orange, ([float](40 * $k))
    $pen.StartCap = 'Round'; $pen.EndCap = 'Round'; $pen.LineJoin = 'Round'
    $pts = @(@(92, 276), @(184, 276), @(224, 168), @(292, 364), @(332, 248), @(420, 248)) | ForEach-Object { New-Object Drawing.PointF ([float]($x + $_[0] * $k)), ([float]($y + $_[1] * $k)) }
    $g.DrawLines($pen, [Drawing.PointF[]]$pts)
    $c = 34 * $k
    $g.FillEllipse((New-Object Drawing.SolidBrush $orange), [float]($x + 420 * $k - $c), [float]($y + 248 * $k - $c), [float](2 * $c), [float](2 * $c))
}
function Save-Image([string]$file, [int]$w, [int]$h, [double]$scale, [bool]$plate, $bg) {
    $b = New-Object Drawing.Bitmap $w, $h
    $g = [Drawing.Graphics]::FromImage($b)
    $g.SmoothingMode = 'AntiAlias'; $g.PixelOffsetMode = 'HighQuality'
    if ($bg) { $g.Clear($bg) }
    $s = [Math]::Min($w, $h) * $scale
    Draw-Icon $g (($w - $s) / 2) (($h - $s) / 2) $s $plate
    $b.Save($file, [Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $b.Dispose()
}
$img = Join-Path $stage 'Images'
New-Item -ItemType Directory -Force $img | Out-Null
Save-Image (Join-Path $img 'StoreLogo.png') 50 50 1 $true $null
Save-Image (Join-Path $img 'Square44x44Logo.png') 44 44 1 $true $null
foreach ($n in 16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 256) {
    foreach ($suffix in '', '_altform-unplated', '_altform-lightunplated') {
        Save-Image (Join-Path $img "Square44x44Logo.targetsize-$n$suffix.png") $n $n 1 $true $null
    }
}
Save-Image (Join-Path $img 'SmallTile.png') 71 71 0.7 $true $null
Save-Image (Join-Path $img 'Square150x150Logo.png') 150 150 0.62 $true $null
Save-Image (Join-Path $img 'LargeTile.png') 310 310 0.62 $true $null
Save-Image (Join-Path $img 'Wide310x150Logo.png') 310 150 0.62 $true $null
Save-Image (Join-Path $img 'SplashScreen.png') 620 300 0.6 $false $null
$listing = Join-Path $out 'listing'
New-Item -ItemType Directory -Force $listing | Out-Null
Save-Image (Join-Path $listing 'store-logo-300.png') 300 300 1 $true $null

$id = Get-Content (Join-Path $store 'identity.json') -Raw | ConvertFrom-Json
$manifest = [IO.File]::ReadAllText((Join-Path $store 'AppxManifest.template.xml'))
$manifest = $manifest.Replace('{Name}', $id.name).Replace('{Publisher}', [Security.SecurityElement]::Escape($id.publisher)).Replace('{PublisherDisplayName}', [Security.SecurityElement]::Escape($id.publisherDisplayName)).Replace('{Version}', $version)
[IO.File]::WriteAllText((Join-Path $stage 'AppxManifest.xml'), $manifest, (New-Object Text.UTF8Encoding($false)))

$msix = Join-Path $out "Linewatch-$version.msix"
if (Test-Path $msix) { Remove-Item $msix }
$priConfig = Join-Path $out 'priconfig.xml'
& $makepri.FullName createconfig /cf $priConfig /dq en-US_fr-FR /pv 10.0.0 /o | Out-Null
& $makepri.FullName new /pr $stage /cf $priConfig /mn (Join-Path $stage 'AppxManifest.xml') /of (Join-Path $stage 'resources.pri') /o | Out-Null
if (-not (Test-Path (Join-Path $stage 'resources.pri'))) { throw 'makepri failed' }
& $makeappx.FullName pack /o /h SHA256 /d $stage /p $msix | Select-Object -Last 1
if ($LASTEXITCODE -ne 0) { throw 'Packaging failed' }

if ($Sign) {
    $cert = Get-ChildItem Cert:\CurrentUser\My | Where-Object { $_.Subject -eq $id.publisher } | Select-Object -First 1
    if (-not $cert) {
        $cert = New-SelfSignedCertificate -Type Custom -Subject $id.publisher -KeyUsage DigitalSignature -FriendlyName 'Linewatch local test' -CertStoreLocation Cert:\CurrentUser\My -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}')
    }
    & $signtool.FullName sign /fd SHA256 /sha1 $cert.Thumbprint $msix | Select-Object -Last 1
    Export-Certificate -Cert $cert -FilePath (Join-Path $out 'Linewatch-test.cer') | Out-Null
}

Write-Host "Built: $msix ($([math]::Round((Get-Item $msix).Length / 1MB, 1)) MB)" -ForegroundColor Green
