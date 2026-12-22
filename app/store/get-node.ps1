$nodeVersion = 'v26.15.1'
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
