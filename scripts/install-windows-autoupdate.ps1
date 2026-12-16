[CmdletBinding()]
param(
  [string]$Repo = 'rjcnd105/maxroll-kr-extensions',
  [string]$BaseDir = (Join-Path $env:LOCALAPPDATA 'maxroll-poe2-kr'),
  [string]$AssetName = 'maxroll-poe2-kr-chrome-mv3.zip',
  [string]$LocalGitDir = '',
  [int]$IntervalHours = 2,
  [switch]$SkipInitialSync
)

$ErrorActionPreference = 'Stop'

if ($IntervalHours -lt 1 -or $IntervalHours -gt 24) {
  throw 'IntervalHours must be between 1 and 24.'
}

$taskName = 'MaxrollPoe2KrAutoSync'
$installDir = Join-Path $BaseDir 'extension'
$sourceSyncScript = Join-Path $PSScriptRoot 'windows-sync.ps1'
$targetSyncScript = Join-Path $BaseDir 'windows-sync.ps1'

if (-not (Test-Path -LiteralPath $sourceSyncScript)) {
  throw "Could not find windows-sync.ps1 next to installer: $sourceSyncScript"
}

if (-not (Test-Path -LiteralPath $BaseDir)) {
  New-Item -ItemType Directory -Path $BaseDir -Force | Out-Null
}

$srcFull = [System.IO.Path]::GetFullPath($sourceSyncScript)
$dstFull = [System.IO.Path]::GetFullPath($targetSyncScript)
if ($srcFull -ne $dstFull) {
  Copy-Item -LiteralPath $sourceSyncScript -Destination $targetSyncScript -Force
}

if (-not $SkipInitialSync) {
  Write-Host "Running initial extension sync into $installDir..."
  $syncParams = @{
    Repo       = $Repo
    InstallDir = $installDir
    AssetName  = $AssetName
  }
  if ($LocalGitDir) {
    $syncParams['LocalGitDir'] = $LocalGitDir
  }

  try {
    & $targetSyncScript @syncParams
  } catch {
    Write-Warning "Initial sync failed: $($_.Exception.Message)"
    Write-Warning "Verify -Repo '$Repo' (or -LocalGitDir) and rerun this script."
  }
}

$argParts = @(
  '-NoProfile',
  '-NonInteractive',
  '-ExecutionPolicy', 'Bypass',
  '-WindowStyle', 'Hidden',
  '-File', ('"{0}"' -f $targetSyncScript),
  '-Repo', ('"{0}"' -f $Repo),
  '-InstallDir', ('"{0}"' -f $installDir),
  '-AssetName', ('"{0}"' -f $AssetName)
)
if ($LocalGitDir) {
  $argParts += @('-LocalGitDir', ('"{0}"' -f $LocalGitDir))
}
$taskArguments = $argParts -join ' '

if (Get-Command Register-ScheduledTask -ErrorAction SilentlyContinue) {
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $taskArguments
  $logonTrigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
  $repeatTrigger = New-ScheduledTaskTrigger `
    -Once `
    -At (Get-Date).AddMinutes(5) `
    -RepetitionInterval (New-TimeSpan -Hours $IntervalHours)

  $settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -StartWhenAvailable `
    -MultipleInstances IgnoreNew `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 5)

  $principal = New-ScheduledTaskPrincipal `
    -UserId $env:USERNAME `
    -LogonType Interactive `
    -RunLevel Limited

  Register-ScheduledTask `
    -TaskName $taskName `
    -Action $action `
    -Trigger @($logonTrigger, $repeatTrigger) `
    -Settings $settings `
    -Principal $principal `
    -Description "Syncs Maxroll PoE2 KR Chrome extension every $IntervalHours hours and at logon." `
    -Force | Out-Null
} else {
  $cmdLine = "powershell.exe $taskArguments"
  & schtasks.exe /Create /TN $taskName /TR $cmdLine /SC HOURLY /MO $IntervalHours /F | Out-Null
  if ($LASTEXITCODE -ne 0) {
    throw "schtasks.exe failed with exit code $LASTEXITCODE"
  }
}

Write-Host ''
Write-Host "Scheduled task '$taskName' registered (at logon + every $IntervalHours hours)."
Write-Host "Extension folder: $installDir"
Write-Host ''
Write-Host 'Chrome 설정 3단계:'
Write-Host '  1. Chrome 주소창에 chrome://extensions 입력 후 이동'
Write-Host '  2. 우측 상단 [개발자 모드] 활성화'
Write-Host "  3. [압축해제된 확장 프로그램 로드] 클릭 후 다음 폴더 선택:"
Write-Host "     $installDir"
Write-Host ''
Write-Host '이후 업데이트는 자동 동기화되며, Chrome 재시작 또는 확장 프로그램 새로고침 버튼으로 즉시 반영됩니다.'
