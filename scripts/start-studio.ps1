param(
  [int]$Port = 3001,
  [switch]$Build
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

if ($Build -or -not (Test-Path (Join-Path $Root "web\dist\index.html")) -or -not (Test-Path (Join-Path $Root "server\dist\server\src\index.js"))) {
  Write-Host "Building IntentFlow React + Node.js Studio..."
  npm run build
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

$env:INTENTFLOW_PORT = "$Port"
Write-Host "Starting IntentFlow Node.js + React Studio on http://127.0.0.1:$Port ..."
npm --prefix server run start
