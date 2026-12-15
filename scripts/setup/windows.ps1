# Sets up Windows 10 or 11 (x64) to develop BVE-9100, from a clone of this repo:
#   - Git, Node, MSYS2 and ffmpeg from winget
#   - gcc, cmake, ninja, python and unzip in MSYS2 UCRT64, as the Windows CI job uses, and lhasa built from source
#   - the machine files in work\ (tools/unpack_ref.sh)
#   - the emulator and bve-decklink in build\ (npm run build:desktop)
#   - the desktop app's packages (npm ci in desktop\)
# Run it again at any time. It skips what is already done.
#
#   npm.cmd run setup
#   or, with no Node yet: powershell -ExecutionPolicy Bypass -File scripts\setup\windows.ps1

$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
Set-Location $Root

$NodeMin = 22
$Msys = 'C:\msys64'
# No MSYS2 package has lha, which tools/absfile.py uses. Lhasa builds for Windows from its release.
$LhasaUrl = 'https://github.com/fragglet/lhasa/releases/download/v0.4.0/lhasa-0.4.0.tar.gz'
$LhasaSha = 'a7fc883c304c508562fb93fa307a4c342b0c886fcc265f28b92dc0c39220c5b3'

function Step([string]$Text) { Write-Host ''; Write-Host "==> $Text" -ForegroundColor Cyan }
function Check([string]$What) { if ($LASTEXITCODE -ne 0) { throw "$What failed (exit code $LASTEXITCODE)" } }
function Have([string]$Command) { [bool](Get-Command $Command -ErrorAction SilentlyContinue) }
function Refresh-Path {
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
}
function Node-Ok {
  if (-not (Have 'node')) { return $false }
  return ([int](& node -p "process.versions.node.split('.')[0]")) -ge $NodeMin
}
function Winget-Install([string]$Id) {
  winget install --exact --id $Id --silent --accept-source-agreements --accept-package-agreements
  # -1978335189: already installed, and no newer version
  if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne -1978335189) { throw "winget install $Id failed (exit code $LASTEXITCODE)" }
  Refresh-Path
}
# Runs a command in an MSYS2 UCRT64 login shell, in this folder, with the Windows PATH after its own.
# Keep double quotes out of the command: Windows PowerShell 5.1 drops them on the way to bash.
function Msys([string]$Command, [switch]$MayFail) {
  $env:MSYSTEM = 'UCRT64'
  $env:CHERE_INVOKING = '1'
  $env:MSYS2_PATH_TYPE = 'inherit'
  & "$Msys\usr\bin\bash.exe" -lc $Command
  if (-not $MayFail) { Check $Command }
}

Step 'winget'
if (-not (Have 'winget')) { throw 'winget is missing. Install App Installer from the Microsoft Store, then run this script again.' }

Step 'Git'
if (-not (Have 'git')) { Winget-Install 'Git.Git' }
git --version

Step "Node $NodeMin or newer"
if (-not (Node-Ok)) { Winget-Install 'OpenJS.NodeJS.LTS' }
if (-not (Node-Ok)) { throw "Node $NodeMin or newer is still missing. Open a new PowerShell window and run this script again." }
Write-Host "node $(node --version)"

Step 'ffmpeg (the dev app finds ffmpeg and ffprobe on PATH)'
if (-not (Have 'ffmpeg') -or -not (Have 'ffprobe')) { Winget-Install 'Gyan.FFmpeg' }

Step 'MSYS2'
if (-not (Test-Path "$Msys\usr\bin\bash.exe")) { Winget-Install 'MSYS2.MSYS2' }
# An update of MSYS2's core ends the shell, so the second pass finishes the rest
Msys 'pacman -Syuu --noconfirm' -MayFail
Msys 'pacman -Syuu --noconfirm' -MayFail
Msys 'pacman -S --needed --noconfirm make diffutils unzip tar mingw-w64-ucrt-x86_64-gcc mingw-w64-ucrt-x86_64-cmake mingw-w64-ucrt-x86_64-ninja mingw-w64-ucrt-x86_64-python mingw-w64-ucrt-x86_64-nasm mingw-w64-ucrt-x86_64-pkgconf mingw-w64-ucrt-x86_64-zlib'

Step 'lhasa (lha)'
Msys "command -v lha >/dev/null || { d=`$(mktemp -d) && curl -fsSL -o `$d/lhasa.tgz $LhasaUrl && echo '$LhasaSha  '`$d/lhasa.tgz | sha256sum -c - && tar xzf `$d/lhasa.tgz -C `$d && cd `$d/lhasa-0.4.0 && ./configure --prefix=/ucrt64 && make -j4 && make install && rm -rf `$d; }"
Msys 'command -v lha'

Step 'Line endings'
# The shell scripts fail with CRLF. A clone made with core.autocrlf=true has them.
if ((git ls-files --eol -- tools/unpack_ref.sh) -match 'w/crlf') {
  if (git status --porcelain) {
    throw 'This clone has CRLF line endings and uncommitted changes. Commit or stash them, then run this script again.'
  }
  git config core.autocrlf false
  git rm -r -q --cached .
  Check 'git rm --cached'
  git reset -q --hard
  Check 'git reset'
  Write-Host 'Checked out the files again with LF line endings.'
} else {
  Write-Host 'LF line endings: good'
}

Step 'Machine files (work\)'
if ((Test-Path 'work\sys1.img') -and (Test-Path 'work\sys2.img') -and (Test-Path 'work\raw\rms.abs')) {
  Write-Host 'work\ is ready'
} else {
  Msys './tools/unpack_ref.sh'
}

Step 'Emulator (build\)'
Msys 'npm run build:desktop'

Step 'Desktop app packages (desktop\node_modules)'
Push-Location desktop
try {
  npm.cmd ci
  Check 'npm ci'
} finally {
  Pop-Location
}

Write-Host @'

==> Done. Start the app from the source, in PowerShell:

  cd desktop
  npm.cmd run dev

The DeckLink output needs Blackmagic Desktop Video. Check that bve-decklink sees the card:

  $env:BVE_DECKLINK_LIST = '1'; .\build\bve-decklink.exe; Remove-Item Env:BVE_DECKLINK_LIST
'@
