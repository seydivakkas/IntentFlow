#requires -Version 5.1
# Explicit online provisioning only. Do not execute at application runtime.
[CmdletBinding()]
param(
    [ValidateSet('CPU','CUDA')][string]$Backend = 'CUDA',
    [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$')][string]$Bundle = 'default'
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$Root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$Key = "$($Backend.ToLowerInvariant())-$Bundle"
$F01 = Join-Path $Root "local_data\f01\bundles\$Key"
$F01Python = Join-Path $F01 'runtime\Scripts\python.exe'
$App = Join-Path $Root "local_data\app\$Key"
$Wheels = Join-Path $App 'wheels'
$AppPython = Join-Path $App 'runtime\Scripts\python.exe'
$Helper = Join-Path $Root 'scripts\f01_wheels.py'
$F01Pins = Join-Path $Root 'requirements-f01.lock.txt'
$AppPins = Join-Path $Root 'requirements-app.lock.txt'
$Combined = Join-Path $App 'pins.txt'
$Manifest = Join-Path $App 'wheels.json'
$Lock = Join-Path $App 'install.lock.txt'
$Utf8 = [System.Text.UTF8Encoding]::new($false)

function Run([string]$Exe,[string[]]$Argv) {
    & $Exe @Argv
    if ($LASTEXITCODE -ne 0) { throw "PROVISIONING_COMMAND_FAILED: $($Argv[0])" }
}
function Assert-Local([string]$Path) {
    $full=[IO.Path]::GetFullPath($Path)
    if ([System.IO.DriveInfo]::new([IO.Path]::GetPathRoot($full)).DriveType -ne [IO.DriveType]::Fixed) { throw 'LOCAL_FIXED_DRIVE_REQUIRED' }
    while($full) {
        if ((Test-Path -LiteralPath $full) -and ((Get-Item -LiteralPath $full -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'REPARSE_POINT_FORBIDDEN' }
        $parent=[IO.Path]::GetDirectoryName($full)
        if (-not $parent -or $parent -eq $full) { break }
        $full=$parent
    }
}
try {
    Assert-Local $Root
    Assert-Local $F01
    Assert-Local $App
    if (-not (Test-Path -LiteralPath (Join-Path $F01 'prepared.json') -PathType Leaf)) { throw 'F01_PREPARE_REQUIRED' }
    if (Test-Path -LiteralPath $App) { throw 'APP_BUNDLE_EXISTS: use a fresh F01 bundle label' }
    $env:PIP_CONFIG_FILE='NUL'
    $env:PIP_DISABLE_PIP_VERSION_CHECK='1'
    $env:PIP_NO_INPUT='1'
    Remove-Item Env:PYTHONPATH,Env:PYTHONHOME -ErrorAction SilentlyContinue
    Run $F01Python @('-I',$Helper,'verify',(Join-Path $F01 'wheels'),$F01Pins,(Join-Path $F01 'wheels.json'),(Join-Path $F01 'install.lock.txt'),'--installed')
    [void][IO.Directory]::CreateDirectory($Wheels)
    Get-ChildItem -LiteralPath (Join-Path $F01 'wheels') -Filter '*.whl' -File | ForEach-Object {
        Assert-Local $_.FullName
        Copy-Item -LiteralPath $_.FullName -Destination $Wheels
    }
    [IO.File]::WriteAllText($Combined,([IO.File]::ReadAllText($F01Pins)+"\n"+[IO.File]::ReadAllText($AppPins)).Replace('\n',[Environment]::NewLine),$Utf8)
    # New venv, F01 prepared environment remains unchanged.
    Run $F01Python @('-m','pip','--isolated','--disable-pip-version-check','download','--no-deps','--only-binary=:all:','--no-cache-dir','--index-url','https://pypi.org/simple','--dest',$Wheels,'-r',$AppPins)
    Run $F01Python @('-I',$Helper,'record',$Wheels,$Combined,$Manifest,$Lock)
    Run $F01Python @('-m','venv',(Join-Path $App 'runtime'))
    Run $AppPython @('-m','pip','--isolated','--disable-pip-version-check','install','--no-index','--no-deps','--only-binary=:all:','--require-hashes','--find-links',$Wheels,'-r',$Lock)
    Run $AppPython @('-m','pip','--isolated','--disable-pip-version-check','check')
    Run $AppPython @('-I',$Helper,'verify',$Wheels,$Combined,$Manifest,$Lock,'--installed')
    $marker=[ordered]@{status='prepared_not_accepted';backend=$Backend;bundle=$Bundle;
        wheel_manifest_sha256=(Get-FileHash -LiteralPath $Manifest -Algorithm SHA256).Hash.ToLowerInvariant();
        wheel_lock_sha256=(Get-FileHash -LiteralPath $Lock -Algorithm SHA256).Hash.ToLowerInvariant();
        f01_real_acceptance='pending';app_real_acceptance='pending'}
    [IO.File]::WriteAllText((Join-Path $App 'prepared.json'),($marker|ConvertTo-Json),$Utf8)
    Write-Host "Prepared only: $AppPython"
    exit 0
} catch {
    Write-Error $_.Exception.Message -ErrorAction Continue
    exit 1
}
