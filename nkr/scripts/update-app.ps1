# NKR WorkGroup: rebuilds the Windows installer from this folder, installs it and restarts the app.
# Started by "Mettre a jour NKR.cmd" at the root of the project.
# -Force skips the question asked when an AI is still working.
param([switch]$Force)
$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location $repo

function Step($text) { Write-Host "`n==> $text" -ForegroundColor Cyan }

# The update closes the app, which would cut an answer short: the person decides.
function Confirm-NothingRuns {
  if ($Force) { return }
  while ($true) {
    $running = node --no-warnings nkr\scripts\active-runs.mjs
    if ($LASTEXITCODE -eq 0 -and "$running" -eq "0") { return }
    if ($LASTEXITCODE -eq 0) { Write-Host "`nUne IA travaille encore dans NKR. La mise a jour va fermer l'application." -ForegroundColor Yellow }
    else { Write-Host "`nImpossible de savoir si une IA travaille dans NKR. La mise a jour va fermer l'application." -ForegroundColor Yellow }
    $answer = Read-Host "Attends la fin puis appuie sur Entree, ou tape O pour continuer quand meme, N pour annuler"
    if ($answer -match '^\s*o') { $script:Force = $true; return }
    if ($answer -match '^\s*n') { Write-Host "Mise a jour annulee. Rien n'a change."; exit 0 }
  }
}

# vp (Vite+) brings the Node version and pnpm the project needs.
$vpRoot = Join-Path $env:LOCALAPPDATA "vite-plus"
$candidates = @()
# The versioned binary first: the shim in vite-plus\bin goes through a junction that can fail.
foreach ($dir in (Get-ChildItem (Join-Path $vpRoot "data") -Directory -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -match '^\d+\.\d+\.\d+$' } |
    Sort-Object { [version]$_.Name } -Descending)) {
  $candidates += Join-Path $dir.FullName "bin\vp.exe"
}
$candidates += Join-Path $vpRoot "bin\vp.exe"
$fromPath = Get-Command vp -ErrorAction SilentlyContinue
if ($fromPath) { $candidates += $fromPath.Source }
$vp = $candidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (-not $vp) { throw "Vite+ (vp) est introuvable. Installe-le : irm https://vite.plus/ps1 | iex" }

Confirm-NothingRuns

Step "Preparation du Conseil"
node nkr\scripts\embed-workflows.mjs
if ($LASTEXITCODE -ne 0) { throw "La preparation du Conseil a echoue." }

Step "Construction de l'installeur (environ 5 minutes)"
Remove-Item "release\NKR-WorkGroup-*-x64.exe*" -Force -ErrorAction SilentlyContinue
$env:NKR_DESKTOP_SKIP_RESOURCE_MONITOR = "true"
# The installer records this folder's path: a shared one keeps the Windows user name out of it.
$personalTemp = $env:TEMP
$env:TEMP = $env:TMP = Join-Path $env:PUBLIC "nkr-build"
New-Item -ItemType Directory -Force $env:TEMP | Out-Null
& $vp run dist:desktop:win:x64
$env:TEMP = $env:TMP = $personalTemp
if ($LASTEXITCODE -ne 0) { throw "La construction a echoue : lis les messages ci-dessus." }
$installer = Get-ChildItem "release\NKR-WorkGroup-*-x64.exe" | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $installer) { throw "Installeur introuvable dans le dossier release." }

# Asked again: a conversation may have started during the build.
Confirm-NothingRuns
Step "Fermeture de NKR WorkGroup"
$exe = Join-Path $env:LOCALAPPDATA "Programs\nkr-workgroup\NKR WorkGroup (Beta).exe"
# Builds before 2026-12-08 installed into "t3code": close that copy too.
$legacyDir = Join-Path $env:LOCALAPPDATA "Programs\t3code"
$legacyExe = Join-Path $legacyDir "NKR WorkGroup (Beta).exe"
Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -eq $exe -or $_.ExecutablePath -eq $legacyExe } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 3

# Removes the old "t3code" install once, so the app lives only in "nkr-workgroup".
# Conversations and settings are in %USERPROFILE%\.t3 and are kept.
$legacyUninstaller = Join-Path $legacyDir "Uninstall NKR WorkGroup (Beta).exe"
if (Test-Path $legacyUninstaller) {
  Step "Suppression de l'ancien dossier t3code"
  Start-Process -FilePath $legacyUninstaller -ArgumentList "/S" -Wait
  Start-Sleep -Seconds 3
}

Step "Installation"
$install = Start-Process -FilePath $installer.FullName -ArgumentList "/S" -PassThru -Wait
if ($install.ExitCode -ne 0) { throw "L'installation a echoue (code $($install.ExitCode))." }

Step "Relancement"
$shortcut = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\NKR WorkGroup (Beta).lnk"
if (Test-Path $shortcut) { Start-Process $shortcut } else { Start-Process $exe }

Write-Host "`nNKR WorkGroup est a jour." -ForegroundColor Green
