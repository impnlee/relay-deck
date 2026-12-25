# impnlee Relay Deck one-click installer for Windows 10/11 x64.
# Run it from scripts\Install-Windows.cmd (double-click) or directly:
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install-windows.ps1
# It installs everything impnlee Relay Deck needs:
#   1. Node.js 22 LTS, if Node.js 20 or newer is not found (Microsoft Installer, silent)
#   2. MediaMTX v1.23.0, FFmpeg 9.1 and the RTMP2NDI NDI sender (checksum checked)
#   3. Windows Firewall rules for private and domain networks
#   4. The Windows service impnlee-relay-deck, started at boot before sign-in
# Then it opens the dashboard in the browser.
# Options:
#   -NoPause       Do not wait for Enter at the end.
#   -SkipService   Install the files only; do not install the Windows service.
#   -NoBrowser     Do not open the dashboard in the browser.
#   -Force         Download the binaries again, even if they are already present.
[CmdletBinding()]
param(
  [switch]$NoPause,
  [switch]$SkipService,
  [switch]$NoBrowser,
  [switch]$Force
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$NODE_VERSION = '22.24.0'
$NODE_URL = "https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-x64.msi"
$NODE_SHA256 = 'ae552acceba3ea52df6bfd8be366d25acda0e50f18eebedb3e391dd374bafae7'
$NODE_MIN_MAJOR = 20

function Write-Step([string]$Message) {
  Write-Host ("==> " + $Message) -ForegroundColor Cyan
}

function Write-Ok([string]$Message) {
  Write-Host ("    " + $Message) -ForegroundColor Green
}

function Wait-ToClose {
  if (-not $NoPause) {
    Write-Host ''
    [void](Read-Host 'Press Enter to close this window')
  }
}

function Fail([string]$Message) {
  Write-Host ''
  Write-Host ("Install failed: " + $Message) -ForegroundColor Red
  Wait-ToClose
  exit 1
}

function Test-Admin {
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($identity)
  return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

# --- Administrator rights -----------------------------------------------------
# The Windows service and the firewall rules need Administrator rights.
if (-not (Test-Admin)) {
  Write-Step 'Requesting Administrator rights. Accept the Windows prompt.'
  $psArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $PSCommandPath + '"'))
  if ($SkipService) { $psArgs += '-SkipService' }
  if ($NoBrowser) { $psArgs += '-NoBrowser' }
  if ($Force) { $psArgs += '-Force' }
  try {
    $child = Start-Process -FilePath 'powershell.exe' -ArgumentList $psArgs -Verb RunAs -Wait -PassThru
    exit $child.ExitCode
  } catch {
    Fail 'Administrator rights are needed. Right-click Install-Windows.cmd and choose "Run as administrator".'
  }
}

$Root = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path (Join-Path $Root 'server\index.js'))) {
  Fail 'install-windows.ps1 must stay in the scripts folder of impnlee Relay Deck.'
}
Set-Location -LiteralPath $Root
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

# --- Node.js ------------------------------------------------------------------
function Find-Node {
  $default = Join-Path $env:ProgramFiles 'nodejs\node.exe'
  if (Test-Path $default) { return $default }
  $cmd = Get-Command 'node.exe' -ErrorAction SilentlyContinue
  if ($cmd -and $cmd.Source) { return $cmd.Source }
  return $null
}

function Get-NodeMajor([string]$Exe) {
  try {
    $version = & $Exe -v 2>$null
    if ($version -match '^v(\d+)') { return [int]$Matches[1] }
  } catch {
    # Not a working node.exe.
  }
  return 0
}

function Get-File([string]$Url, [string]$OutPath) {
  if (Test-Path $OutPath) { Remove-Item -LiteralPath $OutPath -Force -ErrorAction SilentlyContinue }
  try {
    $client = New-Object System.Net.WebClient
    $client.DownloadFile($Url, $OutPath)
    return $true
  } catch {
    return $false
  }
}

$node = Find-Node
if (-not $node -or (Get-NodeMajor $node) -lt $NODE_MIN_MAJOR) {
  Write-Step "Installing Node.js $NODE_VERSION LTS (needed to run impnlee Relay Deck)..."
  $msi = Join-Path $env:TEMP "node-v$NODE_VERSION-x64.msi"
  if (-not (Get-File $NODE_URL $msi)) {
    Fail "Could not download Node.js from $NODE_URL. Check the internet connection and run the installer again."
  }
  $hash = (Get-FileHash -LiteralPath $msi -Algorithm SHA256).Hash.ToLower()
  if ($hash -ne $NODE_SHA256) {
    Remove-Item -LiteralPath $msi -Force -ErrorAction SilentlyContinue
    Fail 'The Node.js download did not match the expected checksum. Run the installer again.'
  }
  $msiProcess = Start-Process -FilePath 'msiexec.exe' -ArgumentList @('/i', ('"' + $msi + '"'), '/qn', '/norestart') -Wait -PassThru
  Remove-Item -LiteralPath $msi -Force -ErrorAction SilentlyContinue
  if ($msiProcess.ExitCode -ne 0 -and $msiProcess.ExitCode -ne 3010) {
    Fail "The Node.js installer failed (code $($msiProcess.ExitCode)). Install Node.js 20 or newer from https://nodejs.org and run the installer again."
  }
  # Make the new node.exe visible in this window.
  $machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
  $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
  $env:Path = $machinePath + ';' + $userPath
  $node = Find-Node
  if (-not $node -or (Get-NodeMajor $node) -lt $NODE_MIN_MAJOR) {
    Fail 'Node.js was installed but was not found. Restart Windows, or open a new terminal, and run the installer again.'
  }
  Write-Ok ("Node.js " + (& $node -v) + " installed: " + $node)
}

# --- Binaries ---------------------------------------------------------------
Write-Step 'Installing MediaMTX, FFmpeg and the NDI sender (first run downloads about 190 MB)...'
$setupArgs = @('scripts/setup.js')
if ($Force) { $setupArgs += '--force' }
& $node @setupArgs
if ($LASTEXITCODE -ne 0) {
  Fail 'The binary setup failed. Check the internet connection and run the installer again.'
}

$ndiArgs = @('scripts/setup-ndi.js')
if ($Force) { $ndiArgs += '--force' }
& $node @ndiArgs
if ($LASTEXITCODE -ne 0) {
  Fail 'The NDI sender setup failed. Check the internet connection and run the installer again.'
}

# --- Windows Firewall ---------------------------------------------------------
Write-Step 'Opening Windows Firewall for private and domain networks...'
try {
  Get-NetFirewallRule -Group 'impnlee Relay Deck' -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue
  $programs = @(
    (Join-Path $Root 'bin\mediamtx.exe'),
    (Join-Path $Root 'bin\ffmpeg.exe'),
    (Join-Path $Root 'bin\rtmp2ndi\rtmp2ndi.exe'),
    $node
  )
  $added = 0
  foreach ($program in $programs) {
    if (Test-Path -LiteralPath $program) {
      $name = 'impnlee Relay Deck (' + (Split-Path $program -Leaf) + ')'
      New-NetFirewallRule -DisplayName $name -Group 'impnlee Relay Deck' -Direction Inbound -Action Allow -Program $program -Profile Domain,Private -Enabled True | Out-Null
      $added += 1
    }
  }
  Write-Ok "Firewall rules added for $added programs."
} catch {
  Write-Host ("    Could not add firewall rules: " + $_.Exception.Message) -ForegroundColor Yellow
  Write-Host '    Allow node.exe, mediamtx.exe and rtmp2ndi.exe through Windows Defender Firewall on private networks.'
}

# --- Windows service ----------------------------------------------------------
if ($SkipService) {
  Write-Step 'Skipping the Windows service (-SkipService).'
  Write-Host '    Start impnlee Relay Deck with "npm run start-hidden" or install the service later with "node cli.js service install".'
} else {
  Write-Step 'Installing the Windows service impnlee-relay-deck...'
  & $node 'cli.js' 'service' 'install'
  if ($LASTEXITCODE -ne 0) {
    Fail 'The Windows service could not be installed. Check the message above, then run "node cli.js service install".'
  }
}

# --- Dashboard ----------------------------------------------------------------
$port = 5555
try {
  $statusJson = & $node 'cli.js' 'status' '--json' | Out-String
  $status = $statusJson | ConvertFrom-Json
  if ($status.port) { $port = [int]$status.port }
} catch {
  # Use the default port.
}
$url = "http://localhost:$port/"

$online = $true
if (-not $SkipService) {
  Write-Step 'Waiting for the dashboard...'
  $online = $false
  for ($i = 0; $i -lt 30; $i++) {
    try {
      $response = Invoke-WebRequest -Uri ($url + 'healthz') -UseBasicParsing -TimeoutSec 3
      if ($response.StatusCode -eq 200) { $online = $true; break }
    } catch {
      # The service is still starting.
    }
    Start-Sleep -Milliseconds 700
  }
  if (-not $online) {
    Write-Host '    The dashboard did not answer.' -ForegroundColor Yellow
    try {
      $serviceText = & $node 'cli.js' 'service' 'status' | Out-String
      Write-Host '    Windows service state:' -ForegroundColor Yellow
      foreach ($line in ($serviceText -split "`n")) {
        if ($line.Trim()) { Write-Host ("      " + $line.TrimEnd()) }
      }
    } catch {
      # The state comes from the logs below.
    }
    $logs = @('run\relay.log', 'run\impnlee-relay-deck-service.err.log', 'run\impnlee-relay-deck-service.out.log')
    foreach ($name in $logs) {
      $logPath = Join-Path $Root $name
      if (Test-Path -LiteralPath $logPath) {
        Write-Host ("    Last lines of " + $name + ":") -ForegroundColor Yellow
        Get-Content -LiteralPath $logPath -Tail 12 | ForEach-Object { Write-Host ("      " + $_) }
      }
    }
  }
}

Write-Host ''
if (-not $online) {
  Write-Host 'impnlee Relay Deck is installed, but the dashboard did not start.' -ForegroundColor Yellow
  Write-Host ("  Install folder: " + $Root)
  Write-Host '  Read the log lines above, fix the error, then run this installer again.'
  Wait-ToClose
  exit 1
}
Write-Host 'impnlee Relay Deck is ready.' -ForegroundColor Green
Write-Host ("  Dashboard:     " + $url)
Write-Host ("  Install folder: " + $Root)
if (-not $SkipService) {
  Write-Host '  Start at boot: on (Windows service impnlee-relay-deck, before sign-in)'
  Write-Host '  Check state:   node cli.js status'
}
if (-not $NoBrowser) {
  try { Start-Process $url } catch { }
}
Wait-ToClose
exit 0
