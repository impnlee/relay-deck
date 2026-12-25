# impnlee Relay Deck uninstall script for Windows 10/11 x64.
# Run it from scripts\Uninstall-Windows.cmd (double-click) or directly:
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\uninstall-windows.ps1
# It removes:
#   1. The Windows service impnlee-relay-deck (stops it first)
#   2. The Windows Firewall rules (group "impnlee Relay Deck")
#   3. An old Startup folder shortcut from earlier versions
#   4. The WinSW service wrapper files in bin\winsw
# It keeps data\config.json and the downloaded binaries in bin\, so you can
# start impnlee Relay Deck again with "npm start" or install the service again.
# Options:
#   -NoPause       Do not wait for Enter at the end.
#   -KeepFirewall  Keep the Windows Firewall rules.
[CmdletBinding()]
param(
  [switch]$NoPause,
  [switch]$KeepFirewall
)

$ErrorActionPreference = 'Stop'

function Write-Step([string]$Message) {
  Write-Host ("==> " + $Message) -ForegroundColor Cyan
}

function Test-Admin {
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($identity)
  return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

if (-not (Test-Admin)) {
  Write-Step 'Requesting Administrator rights. Accept the Windows prompt.'
  $psArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $PSCommandPath + '"'))
  if ($KeepFirewall) { $psArgs += '-KeepFirewall' }
  if ($NoPause) { $psArgs += '-NoPause' }
  try {
    $child = Start-Process -FilePath 'powershell.exe' -ArgumentList $psArgs -Verb RunAs -Wait -PassThru
    exit $child.ExitCode
  } catch {
    Write-Host 'Administrator rights are needed. Right-click Uninstall-Windows.cmd and choose "Run as administrator".' -ForegroundColor Red
    if (-not $NoPause) { [void](Read-Host 'Press Enter to close this window') }
    exit 1
  }
}

$Root = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path (Join-Path $Root 'server\index.js'))) {
  Write-Host 'uninstall-windows.ps1 must stay in the scripts folder of impnlee Relay Deck.' -ForegroundColor Red
  if (-not $NoPause) { [void](Read-Host 'Press Enter to close this window') }
  exit 1
}
Set-Location -LiteralPath $Root

# --- Windows service ----------------------------------------------------------
$node = $null
$default = Join-Path $env:ProgramFiles 'nodejs\node.exe'
if (Test-Path $default) {
  $node = $default
} else {
  $cmd = Get-Command 'node.exe' -ErrorAction SilentlyContinue
  if ($cmd -and $cmd.Source) { $node = $cmd.Source }
}

Write-Step 'Removing the Windows service impnlee-relay-deck...'
$serviceRemoved = $false
if ($node) {
  & $node 'cli.js' 'service' 'uninstall'
  if ($LASTEXITCODE -eq 0) { $serviceRemoved = $true }
}
if (-not $serviceRemoved) {
  # Fallback when Node.js was removed or the service is half-installed.
  & sc.exe stop 'impnlee-relay-deck' | Out-Null
  Start-Sleep -Seconds 2
  & sc.exe delete 'impnlee-relay-deck' | Out-Null
  if ($LASTEXITCODE -eq 0) { $serviceRemoved = $true }
}
$query = & sc.exe query 'impnlee-relay-deck' 2>$null
if ($LASTEXITCODE -eq 0) {
  Write-Host 'The Windows service is still installed. Stop it in Services (services.msc) and run this script again.' -ForegroundColor Yellow
} else {
  Write-Host '    Windows service removed.' -ForegroundColor Green
}

# Stop a copy that runs without the service (hidden start or a terminal).
try {
  $running = Get-CimInstance Win32_Process | Where-Object {
    $_.Name -match '^node(\.exe)?$' -and $_.CommandLine -and $_.CommandLine -like ('*' + (Join-Path $Root 'server\index.js') + '*')
  }
  foreach ($process in $running) {
    Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue
  }
} catch {
  # Best effort only.
}

# --- Windows Firewall ---------------------------------------------------------
if ($KeepFirewall) {
  Write-Step 'Keeping the Windows Firewall rules (-KeepFirewall).'
} else {
  Write-Step 'Removing the Windows Firewall rules...'
  $fw = Join-Path $PSScriptRoot 'firewall.ps1'
  if (Test-Path -LiteralPath $fw) {
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $fw -Remove -NoPause -Quiet -NoElevate
  }
  Write-Host '    Firewall rules removed.' -ForegroundColor Green
}

# --- Old Startup shortcut and service wrapper files ---------------------------
$shortcut = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup\impnlee Relay Deck.lnk'
if (Test-Path -LiteralPath $shortcut) {
  Remove-Item -LiteralPath $shortcut -Force -ErrorAction SilentlyContinue
  Write-Host '    Old Startup folder shortcut removed.' -ForegroundColor Green
}

$wrapperDir = Join-Path $Root 'bin\winsw'
if (Test-Path -LiteralPath $wrapperDir) {
  Write-Step 'Removing the WinSW service wrapper files...'
  Remove-Item -LiteralPath $wrapperDir -Recurse -Force -ErrorAction SilentlyContinue
  Write-Host '    Service wrapper files removed.' -ForegroundColor Green
}

Write-Host ''
Write-Host 'impnlee Relay Deck uninstall is complete.' -ForegroundColor Green
Write-Host ('  Install folder: ' + $Root)
Write-Host '  Your settings (data\config.json) and binaries (bin\) are kept.'
Write-Host '  Start it by hand with "npm start" or "npm run start-hidden".'
if (-not $NoPause) {
  [void](Read-Host 'Press Enter to close this window')
}
exit 0
