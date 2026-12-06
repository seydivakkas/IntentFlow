#requires -Version 5.1
<#
.SYNOPSIS
Explicit online provisioning OR offline real-model smoke; never marks F01 accepted.
.DESCRIPTION
Run from a local fixed drive, in x64 Native Tools PowerShell for VS 2022.
No administrator changes, no automatic network changes, no API or model fallback.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('Prepare','Accept')][string]$Action,
    [ValidateSet('CUDA','CPU')][string]$Backend = 'CUDA',
    [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$')][string]$Bundle = 'default',
    [ValidateRange(1,20)][int]$Runs = 5
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$Root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$Mode = $Backend.ToLowerInvariant()
$Key = "$Mode-$Bundle"
$Utf8 = [System.Text.UTF8Encoding]::new($false)
$ModelSha = '00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4'
$ModelBytes = [long]2740937888
$Revision = 'e87f176479d0855a907a41277aca2f8ee7a09523'
$Artifact = "https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/resolve/$Revision/Qwen3.5-4B-Q4_K_M.gguf"
$SourceSha = '0570c9736b5e2a239b651da18687238eeba7fc2369dcdfd8cbb009dc1321e23f'
$RuntimeVersion = '0.3.38'
$SourceName = "llama_cpp_python-$RuntimeVersion.tar.gz"
$Requirements = Join-Path $Root 'requirements-f01.lock.txt'
$Helper = Join-Path $Root 'scripts\f01_wheels.py'
$Model = Join-Path $Root 'models\Qwen3.5-4B-Q4_K_M.gguf'
$Base = Join-Path $Root 'local_data\f01'
$BundleDir = Join-Path $Base "bundles\$Key"
$WheelDir = Join-Path $BundleDir 'wheels'
$WheelManifest = Join-Path $BundleDir 'wheels.json'
$InstallLock = Join-Path $BundleDir 'install.lock.txt'
$Ready = Join-Path $BundleDir 'prepared.json'
$Python = Join-Path $BundleDir 'runtime\Scripts\python.exe'
$Config = Join-Path $Root "config.f01-$Key.local.json"
$RunId = [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ') + '-' + [Guid]::NewGuid().ToString('N').Substring(0,8)
$ReportDir = Join-Path $Base "reports\$Key-$RunId"
$script:Report = [ordered]@{
    schema_version = 1; action = $Action; backend = $Mode; bundle = $Bundle
    started_utc = [DateTime]::UtcNow.ToString('o'); status = 'failed'
    f01_real_acceptance = 'pending_owner_review'; f02_blocked = $true
    commands = @(); checks = [ordered]@{}; error = $null
}

function Assert-LocalPath([string]$Path) {
    $full = [IO.Path]::GetFullPath($Path)
    $drive = [System.IO.DriveInfo]::new([IO.Path]::GetPathRoot($full))
    if ($drive.DriveType -ne [IO.DriveType]::Fixed -or $full.StartsWith('\\')) {
        throw 'LOCAL_FIXED_DRIVE_REQUIRED'
    }
    $cursor = $full
    while ($cursor) {
        if (Test-Path -LiteralPath $cursor) {
            $item = Get-Item -LiteralPath $cursor -Force
            if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
                throw 'REPARSE_POINT_NOT_ALLOWED'
            }
        }
        $parent = [IO.Path]::GetDirectoryName($cursor)
        if (-not $parent -or $parent -eq $cursor) { break }
        $cursor = $parent
    }
}

function New-LocalDirectory([string]$Path) {
    Assert-LocalPath $Path
    [void][IO.Directory]::CreateDirectory($Path)
}

function Write-Json([string]$Path, $Value) {
    Assert-LocalPath $Path
    [IO.File]::WriteAllText($Path, ($Value | ConvertTo-Json -Depth 30), $Utf8)
}

function Read-Json([string]$Path) {
    Assert-LocalPath $Path
    Get-Content -LiteralPath $Path -Raw -Encoding UTF8 | ConvertFrom-Json
}

function Hash([string]$Path) {
    Assert-LocalPath $Path
    (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Resolve-Exe([string]$Name) {
    $cmd = Get-Command $Name -CommandType Application -ErrorAction Stop | Select-Object -First 1
    Assert-LocalPath $cmd.Source
    $cmd.Source
}

function Invoke-Logged([string]$Label, [string]$Exe, [string[]]$Argv) {
    Assert-LocalPath $Exe
    # Start-Process joins arguments into a Windows command line. All arguments here
    # are generated locally; disallow ambiguous quote/trailing-backslash cases.
    $quoted = @()
    foreach ($arg in $Argv) {
        if ($arg.Contains('"') -or $arg.EndsWith('\')) { throw 'UNSUPPORTED_NATIVE_ARGUMENT' }
        $quoted += ('"' + $arg + '"')
    }
    $stdout = Join-Path $ReportDir "$Label.stdout.log"
    $stderr = Join-Path $ReportDir "$Label.stderr.log"
    Write-Host "[$Action/$Mode] $Label"
    $p = Start-Process -FilePath $Exe -ArgumentList ($quoted -join ' ') -WorkingDirectory $Root -NoNewWindow -Wait -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
    $script:Report.commands += [ordered]@{ name = $Label; exit_code = $p.ExitCode; stdout = "$Label.stdout.log"; stderr = "$Label.stderr.log" }
    return [int]$p.ExitCode
}

function Run-Checked([string]$Label, [string]$Exe, [string[]]$Argv) {
    if ((Invoke-Logged $Label $Exe $Argv) -ne 0) { throw "COMMAND_FAILED: $Label (see local logs)" }
}

function Assert-Model {
    Assert-LocalPath $Model
    if (-not (Test-Path -LiteralPath $Model -PathType Leaf)) { throw 'MODEL_FILE_MISSING' }
    if ((Get-Item -LiteralPath $Model).Length -ne $ModelBytes) { throw 'MODEL_SIZE_MISMATCH' }
    if ((Hash $Model) -ne $ModelSha) { throw 'MODEL_CHECKSUM_MISMATCH' }
    $script:Report.checks.model = [ordered]@{ sha256 = $ModelSha; size_bytes = $ModelBytes; verified = $true }
}

function Assert-Offline([string]$Checkpoint) {
    # Snapshot check, not a sandbox or packet capture. Conservatively reject
    # ALL Up adapters (including hidden/virtual ones); do not disable any.
    $adapters = @(Get-NetAdapter -IncludeHidden -ErrorAction Stop)
    if ($adapters.Count -eq 0) { throw 'NETWORK_ADAPTER_EVIDENCE_UNAVAILABLE' }
    $up = @($adapters | Where-Object { $_.Status -eq 'Up' })
    $script:Report.checks[$Checkpoint] = [ordered]@{ observed_utc = [DateTime]::UtcNow.ToString('o'); adapter_count = $adapters.Count; up_count = $up.Count; up_names = @($up | ForEach-Object { $_.Name }) }
    if ($up.Count -ne 0) { throw "OFFLINE_REQUIRED: $Checkpoint. Disconnect/disable active adapters yourself." }
}

function Assert-PinnedInputs {
    $manifest = Read-Json (Join-Path $Root 'model-manifest.json')
    $example = Read-Json (Join-Path $Root 'config.example.json')
    if ($manifest.model -ne 'Qwen/Qwen3.5-4B' -or $manifest.license -ne 'Apache-2.0' -or $manifest.revision -ne $Revision -or $manifest.artifact -ne $Artifact -or $manifest.sha256 -ne $ModelSha -or [long]$manifest.size_bytes -ne $ModelBytes -or $example.MODEL_CHECKSUM -ne $ModelSha -or $example.MODEL_VERSION -ne "unsloth/$Revision" -or $example.MODEL_PATH -ne 'models/Qwen3.5-4B-Q4_K_M.gguf') { throw 'PINNED_MODEL_METADATA_MISMATCH' }
    if (-not (Select-String -LiteralPath $Requirements -Pattern "^llama-cpp-python==$([regex]::Escape($RuntimeVersion))$" -Quiet)) { throw 'RUNTIME_PIN_MISMATCH' }
    $script:Report.checks.requirements_sha256 = Hash $Requirements
    $script:Report.checks.model_manifest_sha256 = Hash (Join-Path $Root 'model-manifest.json')
}

function Prepare-Bundle {
    if (Test-Path -LiteralPath $BundleDir) { throw 'BUNDLE_EXISTS: use a new -Bundle label; no files will be deleted' }
    if (Test-Path -LiteralPath $Config) { throw 'GENERATED_CONFIG_ALREADY_EXISTS: choose a new -Bundle' }
    $launcher = Resolve-Exe 'py.exe'
    [void](Resolve-Exe 'cl.exe')
    [void](Resolve-Exe 'cmake.exe')
    Run-Checked 'python-version' $launcher @('-3.11','-c',"import sys, struct; assert sys.version_info[:2] == (3, 11) and struct.calcsize('P') == 8; print(sys.version)")
    Run-Checked 'cmake-version' (Resolve-Exe 'cmake.exe') @('--version')
    if ($Mode -eq 'cuda') {
        Run-Checked 'nvcc-version' (Resolve-Exe 'nvcc.exe') @('--version')
        Run-Checked 'gpu-info' (Resolve-Exe 'nvidia-smi.exe') @('--query-gpu=name,driver_version,memory.total','--format=csv')
    }
    New-LocalDirectory $BundleDir
    New-LocalDirectory $WheelDir
    New-LocalDirectory (Split-Path -Parent $Model)
    if (-not (Test-Path -LiteralPath $Model)) {
        $tempModel = "$Model.$RunId.partial"
        Assert-LocalPath $tempModel
        Invoke-WebRequest -Uri $Artifact -OutFile $tempModel -UseBasicParsing -ErrorAction Stop
        if ((Get-Item -LiteralPath $tempModel).Length -ne $ModelBytes -or (Hash $tempModel) -ne $ModelSha) { throw 'DOWNLOADED_MODEL_INTEGRITY_FAILED' }
        # Do not overwrite an existing model even if another preparation raced us.
        [IO.File]::Move($tempModel, $Model)
    }
    Assert-Model

    # Download source as bytes, verify the published digest BEFORE any build code runs.
    $release = Invoke-RestMethod -Uri "https://pypi.org/pypi/llama-cpp-python/$RuntimeVersion/json" -ErrorAction Stop
    $candidates = @($release.urls | Where-Object { $_.filename -eq $SourceName -and $_.packagetype -eq 'sdist' -and $_.digests.sha256 -eq $SourceSha })
    if ($candidates.Count -ne 1) { throw 'RUNTIME_SOURCE_METADATA_MISMATCH' }
    $uri = [Uri]$candidates[0].url
    if ($uri.Scheme -ne 'https' -or $uri.Host -ne 'files.pythonhosted.org') { throw 'RUNTIME_SOURCE_HOST_MISMATCH' }
    $source = Join-Path $BundleDir $SourceName
    Assert-LocalPath $source
    Invoke-WebRequest -Uri $uri -OutFile $source -UseBasicParsing -ErrorAction Stop
    if ((Hash $source) -ne $SourceSha) { throw 'RUNTIME_SOURCE_CHECKSUM_MISMATCH' }
    $script:Report.checks.runtime_source_sha256 = $SourceSha

    $buildVenv = Join-Path $BundleDir 'build'
    Run-Checked 'create-build-venv' $launcher @('-3.11','-m','venv',$buildVenv)
    $buildPython = Join-Path $buildVenv 'Scripts\python.exe'
    $others = Join-Path $BundleDir 'other-pins.txt'
    $lines = @(Get-Content -LiteralPath $Requirements | Where-Object { $_.Trim() -and -not $_.Trim().StartsWith('#') -and $_ -notmatch '^llama-cpp-python==' })
    [IO.File]::WriteAllLines($others, [string[]]$lines, $Utf8)
    $env:CMAKE_ARGS = if ($Mode -eq 'cuda') { '-DGGML_CUDA=ON' } else { '-DGGML_CUDA=OFF' }
    Run-Checked 'build-runtime-wheel' $buildPython @('-m','pip','--isolated','--disable-pip-version-check','wheel','--no-cache-dir','--no-deps','--index-url','https://pypi.org/simple','--wheel-dir',$WheelDir,$source)
    Run-Checked 'download-pinned-wheels' $buildPython @('-m','pip','--isolated','--disable-pip-version-check','download','--no-cache-dir','--no-deps','--only-binary=:all:','--index-url','https://pypi.org/simple','--dest',$WheelDir,'-r',$others)
    Run-Checked 'record-wheel-hashes' $buildPython @('-I',$Helper,'record',$WheelDir,$Requirements,$WheelManifest,$InstallLock)

    $runtimeVenv = Join-Path $BundleDir 'runtime'
    Run-Checked 'create-runtime-venv' $launcher @('-3.11','-m','venv',$runtimeVenv)
    Run-Checked 'install-local-wheels' $Python @('-m','pip','--isolated','--disable-pip-version-check','install','--no-index','--no-deps','--only-binary=:all:','--require-hashes','--find-links',$WheelDir,'-r',$InstallLock)
    Run-Checked 'pip-check' $Python @('-m','pip','--isolated','--disable-pip-version-check','check')
    Run-Checked 'verify-installed-versions' $Python @('-I',$Helper,'verify',$WheelDir,$Requirements,$WheelManifest,$InstallLock,'--installed')
    $example = Read-Json (Join-Path $Root 'config.example.json')
    $example.N_GPU_LAYERS = if ($Mode -eq 'cuda') { -1 } else { 0 }
    Write-Json $Config $example
    $marker = [ordered]@{
        schema_version = 1; backend = $Mode; runtime_version = $RuntimeVersion
        model_sha256 = $ModelSha; source_sha256 = $SourceSha
        requirements_sha256 = Hash $Requirements; wheel_manifest_sha256 = Hash $WheelManifest
        wheel_lock_sha256 = Hash $InstallLock; config_sha256 = Hash $Config
        build_dependency_lock = 'not_fully_pinned'; prepared_utc = [DateTime]::UtcNow.ToString('o')
    }
    Write-Json $Ready $marker
    $script:Report.checks.prepared = $marker
    $script:Report.status = 'prepared_not_accepted'
}

function Accept-Bundle {
    Assert-Offline 'network_before'
    $marker = Read-Json $Ready
    if ($marker.schema_version -ne 1 -or $marker.backend -ne $Mode -or $marker.runtime_version -ne $RuntimeVersion -or $marker.model_sha256 -ne $ModelSha -or $marker.source_sha256 -ne $SourceSha -or $marker.requirements_sha256 -ne (Hash $Requirements) -or $marker.wheel_manifest_sha256 -ne (Hash $WheelManifest) -or $marker.wheel_lock_sha256 -ne (Hash $InstallLock) -or $marker.config_sha256 -ne (Hash $Config)) { throw 'PREPARED_BUNDLE_MISMATCH' }
    if ((Hash (Join-Path $BundleDir $SourceName)) -ne $SourceSha) { throw 'RUNTIME_SOURCE_CHECKSUM_MISMATCH' }
    $script:Report.checks.prepared = $marker
    Assert-LocalPath $Python
    Assert-LocalPath $WheelDir
    Assert-Model
    $cfg = Read-Json $Config
    $expectedLayers = if ($Mode -eq 'cuda') { -1 } else { 0 }
    if ($cfg.N_GPU_LAYERS -ne $expectedLayers) { throw 'BACKEND_CONFIG_MISMATCH' }
    Run-Checked 'verify-installed-versions' $Python @('-I',$Helper,'verify',$WheelDir,$Requirements,$WheelManifest,$InstallLock,'--installed')
    if ($Mode -eq 'cuda') {
        Run-Checked 'gpu-info' (Resolve-Exe 'nvidia-smi.exe') @('--query-gpu=name,driver_version,memory.total','--format=csv')
    }
    $gpuExpected = if ($Mode -eq 'cuda') { 'True' } else { 'False' }
    Run-Checked 'runtime-import-offline' $Python @('-c',"from llm.offline import install_guard; install_guard(); from llama_cpp import llama_supports_gpu_offload; print(llama_supports_gpu_offload()); assert bool(llama_supports_gpu_offload()) == $gpuExpected")
    Run-Checked 'unit-tests' $Python @('-m','unittest','discover','-s','tests','-v')
    Assert-Offline 'network_before_smoke'
    $code = Invoke-Logged 'real-smoke' $Python @('-m','llm.smoke','--config',$Config,'--runs',"$Runs")
    $script:Report.checks.smoke_exit_code = $code
    $stdout = Join-Path $ReportDir 'real-smoke.stdout.log'
    if ((Get-Item -LiteralPath $stdout).Length -gt 0) {
        $script:Report.checks.smoke = Read-Json $stdout
    }
    Assert-Offline 'network_after_smoke'
    if ($code -ne 0 -or -not $script:Report.checks.Contains('smoke') -or $script:Report.checks.smoke.automated_checks_passed -ne $true -or $script:Report.checks.smoke.model_loaded -ne $true) { throw 'REAL_SMOKE_FAILED' }
    $script:Report.checks.native_network_observation = 'pending_external_packet_capture'
    $script:Report.checks.turkish_answer_review = 'pending_owner_review'
    $script:Report.checks.cuda_offload_review = if ($Mode -eq 'cuda') { 'pending_owner_review' } else { 'not_requested' }
    $script:Report.checks.build_dependency_and_license_review = 'pending_owner_review'
    $script:Report.status = 'automated_checks_passed_manual_acceptance_pending'
}

# A child process inherits a sanitized environment. Do not mutate adapter state.
$env:PYTHONUTF8 = '1'
$env:PYTHONIOENCODING = 'utf-8'
$env:PYTHONNOUSERSITE = '1'
$env:HF_HUB_OFFLINE = '1'
$env:TRANSFORMERS_OFFLINE = '1'
$env:HF_HUB_DISABLE_TELEMETRY = '1'
$env:DO_NOT_TRACK = '1'
$env:PIP_CONFIG_FILE = 'NUL'
$env:PIP_DISABLE_PIP_VERSION_CHECK = '1'
$env:PIP_NO_INPUT = '1'
Remove-Item Env:PYTHONPATH,Env:PYTHONHOME -ErrorAction SilentlyContinue
$exitCode = 1
try {
    if ($env:OS -ne 'Windows_NT') { throw 'WINDOWS_REQUIRED' }
    Assert-LocalPath $Root
    New-LocalDirectory $ReportDir
    Assert-PinnedInputs
    if ($Action -eq 'Prepare') {
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
        Prepare-Bundle
    } else { Accept-Bundle }
    $exitCode = 0
} catch {
    $script:Report.error = $_.Exception.Message
    Write-Host "FAILED: $($script:Report.error)" -ForegroundColor Red
} finally {
    # A failure before local directory creation cannot safely produce a report.
    if (Test-Path -LiteralPath $ReportDir -PathType Container) {
        $script:Report.finished_utc = [DateTime]::UtcNow.ToString('o')
        $script:Report.exit_code = $exitCode
        Write-Json (Join-Path $ReportDir 'report.json') $script:Report
        Write-Host "Local evidence: $ReportDir"
    }
}
exit $exitCode
