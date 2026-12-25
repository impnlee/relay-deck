# impnlee Relay Deck firewall helper for Windows 10/11.
# Adds inbound allow rules for the server programs and ports so DJI Fly and
# vMix can reach the server on a local network. Rules use all network profiles
# (Domain, Private and Public), because Windows often marks a Wi-Fi hotspot or
# a network without internet as "Public".
# Usage:
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\firewall.ps1
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\firewall.ps1 -Remove
# Options:
#   -Remove        Remove the rules only.
#   -NoPause       Do not wait for Enter.
#   -Quiet         Print less output.
#   -NoElevate     Do not ask for Administrator rights again (for a parent script that is already elevated).
[CmdletBinding()]
param(
  [switch]$Remove,
  [switch]$NoPause,
  [switch]$Quiet,
  [switch]$NoElevate
)

$ErrorActionPreference = 'Stop'
$Group = 'impnlee Relay Deck'

function Test-Admin {
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($identity)
  return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

if (-not (Test-Admin)) {
  if ($NoElevate) {
    Write-Host 'Administrator rights are needed to change Windows Firewall.' -ForegroundColor Red
    exit 1
  }
  $psArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $PSCommandPath + '"'))
  if ($Remove) { $psArgs += '-Remove' }
  if ($NoPause) { $psArgs += '-NoPause' }
  if ($Quiet) { $psArgs += '-Quiet' }
  try {
    $child = Start-Process -FilePath 'powershell.exe' -ArgumentList $psArgs -Verb RunAs -Wait -PassThru
    exit $child.ExitCode
  } catch {
    Write-Host 'Administrator rights are needed. Right-click and choose "Run as administrator".' -ForegroundColor Red
    exit 1
  }
}

$Root = Split-Path -Parent $PSScriptRoot
$say = {
  param([string]$Text)
  if (-not $Quiet) { Write-Host $Text }
}

try {
  $old = Get-NetFirewallRule -Group $Group -ErrorAction SilentlyContinue
  if ($old) {
    $old | Remove-NetFirewallRule -ErrorAction SilentlyContinue
  }
  if ($Remove) {
    & $say 'Firewall rules removed.'
    if (-not $NoPause) { [void](Read-Host 'Press Enter to close this window') }
    exit 0
  }

  # Read the saved ports so the port rules match the current configuration.
  $cfg = @{ serverPort = 5555; rtmp = 1935; webrtc = 8889; webrtcIceUdp = 8189; srt = 8890 }
  $configPath = Join-Path $Root 'data\config.json'
  if (Test-Path -LiteralPath $configPath) {
    try {
      $json = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
      if ($json.serverPort) { $cfg.serverPort = [int]$json.serverPort }
      if ($json.ports.rtmp) { $cfg.rtmp = [int]$json.ports.rtmp }
      if ($json.ports.webrtc) { $cfg.webrtc = [int]$json.ports.webrtc }
      if ($json.ports.webrtcIceUdp) { $cfg.webrtcIceUdp = [int]$json.ports.webrtcIceUdp }
      if ($json.outputs.srt.port) { $cfg.srt = [int]$json.outputs.srt.port }
    } catch {
      # Use the default ports.
    }
  }

  $programs = @(
    (Join-Path $Root 'bin\mediamtx.exe'),
    (Join-Path $Root 'bin\ffmpeg.exe'),
    (Join-Path $Root 'bin\rtmp2ndi\rtmp2ndi.exe')
  )
  # node.exe serves the dashboard and the /watch page.
  $nodeCmd = Get-Command 'node.exe' -ErrorAction SilentlyContinue
  if ($nodeCmd -and $nodeCmd.Source) { $programs += $nodeCmd.Source }

  $added = 0
  foreach ($program in $programs) {
    if (Test-Path -LiteralPath $program) {
      $name = 'impnlee Relay Deck (' + (Split-Path $program -Leaf) + ')'
      # Profile Any: a hotspot or a network without internet is often marked Public.
      New-NetFirewallRule -DisplayName $name -Group $Group -Direction Inbound -Action Allow -Program $program -Profile Any -Enabled True | Out-Null
      $added += 1
    }
  }

  # Port rules also cover a program that was installed or moved later.
  $portRules = @(
    @{ Name = ('impnlee Relay Deck (RTMP TCP ' + $cfg.rtmp + ')'); Protocol = 'TCP'; Port = $cfg.rtmp },
    @{ Name = ('impnlee Relay Deck (Dashboard TCP ' + $cfg.serverPort + ')'); Protocol = 'TCP'; Port = $cfg.serverPort },
    @{ Name = ('impnlee Relay Deck (WebRTC TCP ' + $cfg.webrtc + ')'); Protocol = 'TCP'; Port = $cfg.webrtc },
    @{ Name = ('impnlee Relay Deck (WebRTC UDP ' + $cfg.webrtcIceUdp + ')'); Protocol = 'UDP'; Port = $cfg.webrtcIceUdp },
    @{ Name = ('impnlee Relay Deck (SRT UDP ' + $cfg.srt + ')'); Protocol = 'UDP'; Port = $cfg.srt }
  )
  foreach ($rule in $portRules) {
    New-NetFirewallRule -DisplayName $rule.Name -Group $Group -Direction Inbound -Action Allow -Protocol $rule.Protocol -LocalPort $rule.Port -Profile Any -Enabled True | Out-Null
    $added += 1
  }

  & $say ("Firewall rules added: $added. DJI Fly can now connect on TCP " + $cfg.rtmp + '.')
  if (-not $NoPause -and -not $Quiet) { [void](Read-Host 'Press Enter to close this window') }
  exit 0
} catch {
  Write-Host ('Could not change the firewall rules: ' + $_.Exception.Message) -ForegroundColor Red
  if (-not $NoPause) { [void](Read-Host 'Press Enter to close this window') }
  exit 1
}
