[CmdletBinding()]
param(
  [string]$Repo = 'rjcnd105/maxroll-kr-extensions',
  [string]$InstallDir = (Join-Path (Join-Path $env:LOCALAPPDATA 'maxroll-poe2-kr') 'extension'),
  [string]$AssetName = 'maxroll-poe2-kr-chrome-mv3.zip',
  [string]$LocalGitDir = '',
  [switch]$Force
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

if ($Repo -notmatch '^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$') {
  throw "Invalid Repo format (expected 'owner/repo'): $Repo"
}
if ($AssetName -notmatch '^[A-Za-z0-9._-]+\.zip$') {
  throw "Invalid AssetName format (expected '*.zip'): $AssetName"
}

# Ensure TLS 1.2 on Windows PowerShell 5.1 (3072 = SecurityProtocolType::Tls12)
try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor 3072
} catch {
  # Ignore on platforms where ServicePointManager protocol selection is managed by the OS
}

$baseDir = Split-Path -Parent $InstallDir
if (-not $baseDir) {
  throw "Invalid InstallDir: $InstallDir"
}

$statePath = Join-Path $baseDir '.sync-state.json'
$manifestPath = Join-Path $InstallDir 'manifest.json'

function Read-SyncState {
  param([string]$Path)
  if (-not (Test-Path -LiteralPath $Path)) {
    return $null
  }
  try {
    return (Get-Content -LiteralPath $Path -Raw -Encoding UTF8 | ConvertFrom-Json)
  } catch {
    return $null
  }
}

function Write-SyncStateAtomic {
  param(
    [string]$Path,
    [hashtable]$State
  )
  $tmpPath = "$Path.tmp"
  $json = $State | ConvertTo-Json -Depth 4
  [System.IO.File]::WriteAllText($tmpPath, $json, [System.Text.UTF8Encoding]::new($false))
  Move-Item -LiteralPath $tmpPath -Destination $Path -Force
}

function Remove-StaleArtifacts {
  param([string]$ParentDir)
  if (-not (Test-Path -LiteralPath $ParentDir)) {
    return
  }
  Get-ChildItem -LiteralPath $ParentDir -Force -ErrorAction SilentlyContinue | Where-Object {
    $_.Name -like '.staging-*' -or $_.Name -like '.backup-*' -or $_.Name -like '*.zip.tmp'
  } | ForEach-Object {
    Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction SilentlyContinue
  }
}

function Swap-DirectoryAtomic {
  param(
    [string]$StagedDir,
    [string]$TargetDir,
    [string]$ParentDir
  )
  $stagedManifest = Join-Path $StagedDir 'manifest.json'
  if (-not (Test-Path -LiteralPath $stagedManifest)) {
    throw "Staged extension is missing manifest.json: $StagedDir"
  }

  $backupDir = Join-Path $ParentDir (".backup-$PID")
  if (Test-Path -LiteralPath $backupDir) {
    Remove-Item -LiteralPath $backupDir -Recurse -Force
  }

  $hadExisting = Test-Path -LiteralPath $TargetDir
  try {
    if ($hadExisting) {
      Move-Item -LiteralPath $TargetDir -Destination $backupDir -Force
    }
    Move-Item -LiteralPath $StagedDir -Destination $TargetDir -Force
  } catch {
    if ($hadExisting -and (Test-Path -LiteralPath $backupDir) -and -not (Test-Path -LiteralPath $TargetDir)) {
      Move-Item -LiteralPath $backupDir -Destination $TargetDir -Force -ErrorAction SilentlyContinue
    }
    throw
  }

  if (Test-Path -LiteralPath $backupDir) {
    Remove-Item -LiteralPath $backupDir -Recurse -Force -ErrorAction SilentlyContinue
  }
}

if (-not (Test-Path -LiteralPath $baseDir)) {
  New-Item -ItemType Directory -Path $baseDir -Force | Out-Null
}

$currentState = Read-SyncState -Path $statePath
$hasInstalledManifest = Test-Path -LiteralPath $manifestPath

if ($LocalGitDir) {
  if (-not (Test-Path -LiteralPath $LocalGitDir)) {
    throw "LocalGitDir does not exist: $LocalGitDir"
  }
  if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    throw 'git is required when using -LocalGitDir.'
  }
  if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
    throw 'pnpm is required when using -LocalGitDir.'
  }

  & git -C $LocalGitDir pull --ff-only | Out-Null
  if ($LASTEXITCODE -ne 0) {
    throw "git pull failed in $LocalGitDir (exit $LASTEXITCODE)"
  }

  $headSha = (& git -C $LocalGitDir rev-parse HEAD).Trim()
  if ($LASTEXITCODE -ne 0 -or -not $headSha) {
    throw "git rev-parse HEAD failed in $LocalGitDir"
  }

  if (
    -not $Force -and
    $hasInstalledManifest -and
    $null -ne $currentState -and
    $currentState.mode -eq 'local-git' -and
    $currentState.gitCommit -eq $headSha
  ) {
    Write-Output "Up to date (git $headSha)."
    exit 0
  }

  Push-Location $LocalGitDir
  try {
    & pnpm build
    if ($LASTEXITCODE -ne 0) {
      throw "pnpm build failed (exit $LASTEXITCODE)"
    }
  } finally {
    Pop-Location
  }

  $builtDir = Join-Path (Join-Path $LocalGitDir '.output') 'chrome-mv3'
  if (-not (Test-Path -LiteralPath (Join-Path $builtDir 'manifest.json'))) {
    throw "Built extension not found at $builtDir"
  }

  Remove-StaleArtifacts -ParentDir $baseDir
  $stagingDir = Join-Path $baseDir (".staging-$PID")
  Copy-Item -LiteralPath $builtDir -Destination $stagingDir -Recurse -Force

  try {
    Swap-DirectoryAtomic -StagedDir $stagingDir -TargetDir $InstallDir -ParentDir $baseDir
    Write-SyncStateAtomic -Path $statePath -State @{
      mode       = 'local-git'
      localGit   = $LocalGitDir
      gitCommit  = $headSha
      syncedAt   = (Get-Date).ToUniversalTime().ToString('o')
    }
    Write-Output "Updated extension from local git ($headSha) into $InstallDir"
  } finally {
    if (Test-Path -LiteralPath $stagingDir) {
      Remove-Item -LiteralPath $stagingDir -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
  exit 0
}

# Default mode: Pure PowerShell GitHub Releases sync (no Git or Node.js required)
$releaseApiUrl = "https://api.github.com/repos/$Repo/releases/tags/latest"
$headers = @{
  'User-Agent' = 'maxroll-poe2-kr-windows-sync/1.0'
  'Accept'     = 'application/vnd.github+json'
}

$release = Invoke-RestMethod -Uri $releaseApiUrl -Headers $headers -TimeoutSec 15
if ($null -eq $release -or $null -eq $release.assets) {
  throw "No assets found on GitHub Release: $releaseApiUrl"
}

$asset = $release.assets | Where-Object { $_.name -eq $AssetName } | Select-Object -First 1
if ($null -eq $asset) {
  $asset = $release.assets | Where-Object { $_.name -like '*-chrome*.zip' } | Select-Object -First 1
}
if ($null -eq $asset) {
  throw "Asset '$AssetName' not found in release '$($release.tag_name)' of $Repo"
}

$remoteAssetId = [string]$asset.id
$remoteUpdatedAt = [string]$asset.updated_at

if (
  -not $Force -and
  $hasInstalledManifest -and
  $null -ne $currentState -and
  $currentState.mode -eq 'github-release' -and
  $currentState.repo -eq $Repo -and
  [string]$currentState.assetId -eq $remoteAssetId -and
  [string]$currentState.updatedAt -eq $remoteUpdatedAt
) {
  Write-Output "Up to date ($($asset.name), updated $remoteUpdatedAt)."
  exit 0
}

Remove-StaleArtifacts -ParentDir $baseDir

$zipTmpPath = Join-Path $baseDir "$AssetName.tmp"
$stagingDir = Join-Path $baseDir (".staging-$PID")
New-Item -ItemType Directory -Path $stagingDir -Force | Out-Null

$expectedDownloadPrefix = "https://github.com/$Repo/releases/download/"
if (-not ([string]$asset.browser_download_url).StartsWith($expectedDownloadPrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
  throw "Unexpected download URL host/path: $($asset.browser_download_url)"
}

try {
  Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $zipTmpPath -Headers $headers -UseBasicParsing -TimeoutSec 60
  Expand-Archive -LiteralPath $zipTmpPath -DestinationPath $stagingDir -Force

  $effectiveStagedDir = $stagingDir
  if (-not (Test-Path -LiteralPath (Join-Path $effectiveStagedDir 'manifest.json'))) {
    $childDirs = @(Get-ChildItem -LiteralPath $stagingDir -Directory)
    if ($childDirs.Count -eq 1 -and (Test-Path -LiteralPath (Join-Path $childDirs[0].FullName 'manifest.json'))) {
      $effectiveStagedDir = $childDirs[0].FullName
    } else {
      throw "Archive '$($asset.name)' does not contain manifest.json at root."
    }
  }

  Swap-DirectoryAtomic -StagedDir $effectiveStagedDir -TargetDir $InstallDir -ParentDir $baseDir

  Write-SyncStateAtomic -Path $statePath -State @{
    mode      = 'github-release'
    repo      = $Repo
    assetName = [string]$asset.name
    assetId   = $remoteAssetId
    updatedAt = $remoteUpdatedAt
    syncedAt  = (Get-Date).ToUniversalTime().ToString('o')
  }

  Write-Output "Updated extension ($($asset.name), updated $remoteUpdatedAt) into $InstallDir"
  if (-not $hasInstalledManifest) {
    Write-Output ''
    Write-Output 'Chrome 최초 등록 3단계:'
    Write-Output '  1. chrome://extensions 이동'
    Write-Output '  2. 우측 상단 [개발자 모드] 활성화'
    Write-Output "  3. [압축해제된 확장 프로그램 로드] -> $InstallDir 선택"
  } else {
    Write-Output 'Chrome을 재시작하거나 chrome://extensions 에서 새로고침(↻)을 누르면 즉시 반영됩니다.'
  }
} finally {
  if (Test-Path -LiteralPath $zipTmpPath) {
    Remove-Item -LiteralPath $zipTmpPath -Force -ErrorAction SilentlyContinue
  }
  if (Test-Path -LiteralPath $stagingDir) {
    Remove-Item -LiteralPath $stagingDir -Recurse -Force -ErrorAction SilentlyContinue
  }
}
