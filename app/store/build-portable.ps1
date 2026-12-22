$ErrorActionPreference = 'Stop'
$store = Split-Path -Parent $MyInvocation.MyCommand.Path
$app = Split-Path -Parent $store
$root = Split-Path -Parent $app
$tools = Join-Path $root 'data\tools'
$out = Join-Path $root 'data\portable'
$stage = Join-Path $out 'Linewatch'
New-Item -ItemType Directory -Force $tools, $out | Out-Null
. (Join-Path $store 'get-node.ps1')

if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
$files = & git -C $root ls-files -- Linewatch.cmd app assets ':!app/store'
if ($LASTEXITCODE -ne 0 -or -not $files) { throw 'No files to package' }
foreach ($f in $files) {
    $to = Join-Path $stage $f
    New-Item -ItemType Directory -Force (Split-Path -Parent $to) | Out-Null
    Copy-Item -LiteralPath (Join-Path $root $f) $to
}
$node = Join-Path $stage 'app\node'
New-Item -ItemType Directory -Force $node | Out-Null
Copy-Item (Join-Path $nodeDir 'node.exe'), (Join-Path $nodeDir 'LICENSE') $node

$zip = Join-Path $out 'Linewatch-windows-x64.zip'
if (Test-Path $zip) { Remove-Item $zip }
& (Join-Path $env:WINDIR 'System32\tar.exe') -a -c -f $zip -C $out Linewatch
if ($LASTEXITCODE -ne 0) { throw 'Packaging failed' }
Write-Host "Built: $zip ($([math]::Round((Get-Item $zip).Length / 1MB, 1)) MB)" -ForegroundColor Green
