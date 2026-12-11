param(
  [string]$OldVersion = '1.8.3',
  [string]$NewVersion = '1.8.4',
  [string]$Owner = 'CehennemGibiyim',
  [string]$Repo = 'Personel26'
)
# Yayinlanmis surumlerle uctan uca guncelleme testi:
#   1) GitHub surumunden eski kurulum dosyasi indirilir ve sessizce kurulur.
#   2) Panel acilir, deneme verisi yazilir.
#   3) Panel kendi kendine yayinlanmis yeni surumu indirir ve kurar.
#   4) Surum numarasi ve verilerin korundugu dogrulanir.
$ErrorActionPreference = 'Stop'
$ReportDir = Join-Path (Get-Location) '.artifacts\windows-tests'
New-Item -ItemType Directory -Force -Path $ReportDir | Out-Null
$Checks = New-Object System.Collections.Generic.List[object]
$TempRoot = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { $env:TEMP }
$Target = Join-Path $TempRoot 'Personel26 published update'
$PreviousPath = $env:PATH
$Window = $null
function Assert-Check([string]$Name, [bool]$Condition, [string]$Detail = '') {
  $Checks.Add(@{ name = $Name; passed = $Condition; time = (Get-Date).ToUniversalTime().ToString('o') })
  if (-not $Condition) { throw "TEST BASARISIZ: $Name $Detail" }
  Write-Host "PASS: $Name" -ForegroundColor Green
}
function Api([string]$Path, [string]$Method = 'GET', $Body = $null) {
  $args = @{ Uri = "http://127.0.0.1:3210$Path"; Method = $Method; TimeoutSec = 60 }
  if ($null -ne $Body) {
    $args.ContentType = 'application/json; charset=utf-8'
    $args.Body = [Text.Encoding]::UTF8.GetBytes(($Body | ConvertTo-Json -Depth 20))
  }
  try { return Invoke-RestMethod @args } catch {
    $detail = $_.ErrorDetails.Message
    if (-not $detail) { $detail = $_.Exception.Message }
    throw "API $Method $Path basarisiz: $detail"
  }
}
function Wait-AppHealth([int]$Seconds = 180) {
  $deadline = (Get-Date).AddSeconds($Seconds)
  while ((Get-Date) -lt $deadline) {
    try { if ((Api '/api/health').ok) { return $true } } catch {}
    Start-Sleep -Seconds 2
  }
  return $false
}
function Update-State {
  $file = Join-Path $Target 'data\update-status.json'
  if (-not (Test-Path $file)) { return $null }
  try { return (Get-Content $file -Raw | ConvertFrom-Json) } catch { return $null }
}
function Collect-Logs {
  foreach ($log in @('app.log', 'app-error.log', 'postgres.log', 'electron.log', 'launcher.log', 'update-status.json', 'update-check.json', 'updates\update.log', 'updates\pending.json')) {
    $source = Join-Path $Target "data\$log"
    if (Test-Path $source) {
      $name = ($log -replace '[\\/]', '-')
      Copy-Item $source (Join-Path $ReportDir $name) -Force
    }
  }
}
try {
  $installer = Join-Path $TempRoot "Personel26-Kurulum-$OldVersion.exe"
  $downloadUrl = "https://github.com/$Owner/$Repo/releases/download/v$OldVersion/Personel26-Kurulum.exe"
  Write-Host "Indiriliyor: $downloadUrl"
  Invoke-WebRequest $downloadUrl -OutFile $installer -UseBasicParsing
  Assert-Check 'Yayinlanmis eski kurulum dosyasi indirildi' ((Test-Path $installer) -and ((Get-Item $installer).Length -gt 100MB))
  if (Test-Path $Target) { Remove-Item $Target -Recurse -Force }
  $install = Start-Process $installer -ArgumentList @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/SP-', "/DIR=`"$Target`"", "/LOG=`"$ReportDir\install-$OldVersion.log`"") -Wait -PassThru
  Assert-Check 'Eski surum sessizce kuruldu' ($install.ExitCode -eq 0 -and (Test-Path (Join-Path $Target 'app\server.js')))
  # Runner imajinda sistem Node/PostgreSQL vardir; test yalnizca paketlenmis
  # dosyalari kullansin diye erisim kapatilir.
  Get-Service -Name '*postgres*' -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'Running' } | Stop-Service -Force -ErrorAction SilentlyContinue
  $env:PATH = "$env:SystemRoot\System32;$env:SystemRoot;$env:SystemRoot\System32\WindowsPowerShell\v1.0"
  $env:P26_NO_BROWSER = '1'
  $env:P26_NONINTERACTIVE = '1'
  Remove-Item Env:\P26_UPDATE_FEED -ErrorAction SilentlyContinue
  $launcher = Join-Path $Target 'Personel26.exe'
  $startOnly = Start-Process $launcher -ArgumentList @('--start-only') -PassThru -WindowStyle Hidden
  if (-not $startOnly.WaitForExit(300000)) { throw 'Eski surum sunucusu zaman asimina ugradi.' }
  Assert-Check 'Eski surum baslatildi' ($startOnly.ExitCode -eq 0 -and (Wait-AppHealth 180))
  $installed = Api '/api/update'
  Assert-Check "Kurulu surum $OldVersion" ($installed.currentVersion -eq $OldVersion) "currentVersion=$($installed.currentVersion)"
  Assert-Check 'Otomatik guncelleme destekli' ($installed.autoUpdate.supported -eq $true) "neden=$($installed.autoUpdate.reason)"
  # Deneme verisi: ayar kaydi, servis ve personel.
  $settings = (Api '/api/settings').settings
  $settings.institution = 'YAYIN TESTI KURUM KAYDI'
  Api '/api/settings' 'PUT' $settings | Out-Null
  $departmentName = 'YAYIN TESTI SERVIS ' + (Get-Date -Format 'HHmmss')
  $department = Api '/api/departments' 'POST' @{ name = $departmentName }
  Assert-Check 'Deneme servisi eklendi' ($department.department.name -eq $departmentName)
  $person = Api '/api/personnel' 'POST' @{ name = 'YAYIN TESTI PERSONEL'; tcNo = '11111111110'; personnelType = 'ISCI'; staffGroup = 'DESTEK'; departmentIds = @($department.department.id) }
  $personId = $person.personnel.id
  $before = (Api '/api/personnel').personnel.Count
  Assert-Check 'Deneme personeli eklendi' ($before -ge 1)
  Assert-Check 'Deneme verisi ayarlarda gorunuyor' ((Api '/api/settings').settings.institution -eq 'YAYIN TESTI KURUM KAYDI')
  # Panel penceresi: guncelleme kullaniciya sorulmadan baslar.
  $Window = Start-Process $launcher -PassThru
  $deadline = (Get-Date).AddMinutes(15)
  $done = $null
  while ((Get-Date) -lt $deadline) {
    Start-Sleep -Seconds 5
    $state = Update-State
    if ($null -ne $state) {
      if ($state.state -eq 'error') { throw "Otomatik guncelleme hatasi: $($state.message)" }
      if ($state.state -eq 'done') { $done = $state; break }
    }
  }
  if ($null -eq $done) {
    $info = try { Api '/api/update' } catch { $null }
    $state = Update-State
    $fileState = if ($state) { "$($state.state) ($($state.message))" } else { 'yok' }
    $detail = if ($info) { "currentVersion=$($info.currentVersion); lastCheck=$($info.lastCheck.latestVersion); durum=$fileState; destek=$($info.autoUpdate.supported); neden=$($info.autoUpdate.reason)" } else { "API okunamadi; durum dosyasi=$fileState" }
    throw "TEST BASARISIZ: Panel yeni surumu kendi kendine kurdu ($detail)"
  }
  Assert-Check 'Panel yeni surumu kendi kendine kurdu' ($done.from -eq $OldVersion -and $done.to -eq $NewVersion) "from=$($done.from) to=$($done.to)"
  Assert-Check 'Guncelleme sonrasi uygulama saglikli' (Wait-AppHealth 240)
  $after = Api '/api/update'
  Assert-Check "Kurulu surum $NewVersion oldu" ($after.currentVersion -eq $NewVersion) "currentVersion=$($after.currentVersion)"
  Assert-Check 'Personel verisi korundu' ((Api '/api/personnel').personnel.Count -eq $before)
  Assert-Check 'Kurum ayarlari korundu' ((Api '/api/settings').settings.institution -eq 'YAYIN TESTI KURUM KAYDI')
  $departments = (Api '/api/bootstrap').departments
  Assert-Check 'Servis kaydi korundu' (@($departments | Where-Object { $_.name -eq $departmentName }).Count -eq 1)
  Assert-Check 'Personel kaydi korundu' (@((Api '/api/personnel').personnel | Where-Object { $_.id -eq $personId }).Count -eq 1)
} catch {
  $failure = $_ | Out-String
  $launcherLog = Join-Path $Target 'data\launcher.log'
  if (Test-Path $launcherLog) { $failure += "`r`n--- launcher.log ---`r`n" + (Get-Content $launcherLog -Raw) }
  $updateLog = Join-Path $Target 'data\updates\update.log'
  if (Test-Path $updateLog) { $failure += "`r`n--- updates\update.log ---`r`n" + (Get-Content $updateLog -Raw) }
  $state = Update-State
  if ($null -ne $state) { $failure += "`r`n--- update-status.json ---`r`n" + ($state | ConvertTo-Json -Depth 10) }
  $failure | Set-Content (Join-Path $ReportDir 'failure.txt') -Encoding UTF8
  Write-Host $failure
  throw
} finally {
  if ($Window) { Stop-Process -Id $Window.Id -Force -ErrorAction SilentlyContinue }
  try {
    $manager = Join-Path $Target 'Personel26-Yonet.ps1'
    if (Test-Path $manager) { & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $manager -Action Stop -NoBrowser | Out-Null }
  } catch {}
  $env:PATH = $PreviousPath
  Collect-Logs
  $Checks | ConvertTo-Json -Depth 6 | Set-Content (Join-Path $ReportDir 'report.json') -Encoding UTF8
}
