[CmdletBinding()]
param(
  [string]$Repo = 'rjcnd105/maxroll-kr-extensions',
  [string]$BaseDir = (Join-Path $env:LOCALAPPDATA 'maxroll-poe2-kr'),
  [string]$AssetName = 'maxroll-poe2-kr-chrome-mv3.zip',
  [string]$LocalGitDir = '',
  [int]$IntervalHours = 2,
  [switch]$RegisterSchedule,
  [switch]$SkipInitialSync
)

$ErrorActionPreference = 'Stop'

if ($Repo -notmatch '^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$') {
  throw "Invalid Repo format (expected 'owner/repo'): $Repo"
}
if ($AssetName -notmatch '^[A-Za-z0-9._-]+\.zip$') {
  throw "Invalid AssetName format (expected '*.zip'): $AssetName"
}
if ($IntervalHours -lt 1 -or $IntervalHours -gt 24) {
  throw 'IntervalHours must be between 1 and 24.'
}

$taskName = 'MaxrollPoe2KrAutoSync'
$installDir = Join-Path $BaseDir 'extension'
$targetSyncScript = Join-Path $BaseDir 'windows-sync.ps1'

if (-not (Test-Path -LiteralPath $BaseDir)) {
  New-Item -ItemType Directory -Path $BaseDir -Force | Out-Null
}

$sourceSyncScript = if ($PSScriptRoot) { Join-Path $PSScriptRoot 'windows-sync.ps1' } else { '' }
if ($sourceSyncScript -and (Test-Path -LiteralPath $sourceSyncScript)) {
  $srcFull = [System.IO.Path]::GetFullPath($sourceSyncScript)
  $dstFull = [System.IO.Path]::GetFullPath($targetSyncScript)
  if ($srcFull -ne $dstFull) {
    Copy-Item -LiteralPath $sourceSyncScript -Destination $targetSyncScript -Force
  }
} else {
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor 3072
  } catch {}
  $syncUrl = "https://raw.githubusercontent.com/$Repo/main/scripts/windows-sync.ps1"
  Write-Host "Downloading windows-sync.ps1 from $syncUrl..."
  Invoke-WebRequest -Uri $syncUrl -OutFile $targetSyncScript -UseBasicParsing -TimeoutSec 30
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
  '-File', ('"{0}"' -f $targetSyncScript),
  '-Repo', ('"{0}"' -f $Repo),
  '-InstallDir', ('"{0}"' -f $installDir),
  '-AssetName', ('"{0}"' -f $AssetName)
)
if ($LocalGitDir) {
  $argParts += @('-LocalGitDir', ('"{0}"' -f $LocalGitDir))
}
$manualArguments = $argParts -join ' '

# Create a double-clickable on-demand updater (.cmd) with zero background schedule
$launcherPath = Join-Path $BaseDir 'update.cmd'
$launcherContent = "@echo off`r`npowershell.exe $manualArguments`r`npause`r`n"
[System.IO.File]::WriteAllText($launcherPath, $launcherContent, [System.Text.UTF8Encoding]::new($false))

if ($RegisterSchedule) {
  $taskArguments = "-WindowStyle Hidden $manualArguments"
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
  Write-Host "Scheduled task '$taskName' registered (at logon + every $IntervalHours hours)."
} else {
  # Remove any legacy periodic task so updates happen only when explicitly invoked
  if (Get-Command Unregister-ScheduledTask -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue | Out-Null
  }
  Write-Host '주기 실행 예약 작업은 등록하지 않았습니다(수동 실행 시에만 업데이트).'
}

Write-Host ''
Write-Host "Extension folder: $installDir"
Write-Host "수동 업데이트 실행 파일: $launcherPath"
Write-Host ''
Write-Host 'Chrome 설정 3단계:'
Write-Host '  1. Chrome 주소창에 chrome://extensions 입력 후 이동'
Write-Host '  2. 우측 상단 [개발자 모드] 활성화'
Write-Host "  3. [압축해제된 확장 프로그램 로드] 클릭 후 다음 폴더 선택:"
Write-Host "     $installDir"
Write-Host ''
Write-Host '업데이트가 필요할 때 update.cmd 를 실행하거나 아래 명령을 실행한 뒤 Chrome 확장을 새로고침하세요.'
Write-Host "  & `"$targetSyncScript`""
