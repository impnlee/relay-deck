# impnlee Relay Deck

Low-latency RTMP ingest for DJI Fly with three output routes into vMix:

- **NDI** for the lowest latency on a local network.
- **SRT** for stable transport over Wi-Fi or the internet.
- **Browser** for a page you can load in the vMix Web Browser input.

impnlee Relay Deck is a small Node.js server and dashboard. It wraps [MediaMTX](https://mediamtx.org/) for media routing, uses FFmpeg to convert the browser audio to Opus, and uses [ndi-streamer](https://github.com/lowlevelmetal/ndi-streamer) to send NDI.

## Requirements

- Windows 10 or 11 x86_64, or Linux x86_64 (Ubuntu 22.04 or newer is a good fit).
- Node.js 20 or newer. The one-click Windows setup installs Node.js 22 LTS for you when it is missing.
- `curl` and `tar` for the setup script. On Windows it falls back to PowerShell when `curl` is missing.
- For NDI on Linux only: the **NDI runtime**. It is licensed separately by Vizrt NDI AB. On Windows the NDI sender carries its own runtime.

The setup script downloads pinned versions of MediaMTX v1.23.0 and FFmpeg. It checks each SHA-256 checksum and installs them in `bin/`:

- Windows: `bin/mediamtx.exe` and `bin/ffmpeg.exe` (Gyan.dev FFmpeg essentials, about 120 MB).
- Linux: `bin/mediamtx`, `bin/ffmpeg` (FFmpeg 6.0.1 static) and `bin/ndistreamer` (ndi-streamer 2.0.1, about 170 MB).

On Windows, `npm run setup-ndi` adds `bin/rtmp2ndi/rtmp2ndi.exe`, the NDI sender. See [NDI output](#ndi-output). `node cli.js service install` adds the Windows service; it downloads WinSW v2.12.0 (about 18 MB) to `bin/winsw/` on first use. See [Autostart, restart and reboot](#autostart-restart-and-reboot).

Re-running `npm run setup` or `npm run setup-ndi` skips binaries that are already in `bin/`. Add `--force` (`npm run setup -- --force`) to download them again.

## One-click Windows install

The release file `impnlee-relay-deck-windows-setup.cmd` installs everything:

1. Download `impnlee-relay-deck-windows-setup.cmd` from the [latest release](https://github.com/impnlee/relay-deck/releases/latest).
2. Double-click the file. Accept the User Account Control prompt. You do not need to unzip anything or install Node.js first.

The script downloads the latest release and unpacks it to `C:\Program Files\impnlee Relay Deck`. Then it:

1. Installs Node.js 22.24.0 LTS (from nodejs.org, checksum checked, silent) if Node.js 20 or newer is not found.
2. Downloads MediaMTX v1.23.0, FFmpeg 9.1 and the RTMP2NDI NDI sender. It checks each SHA-256 checksum.
3. Adds Windows Firewall rules for `node.exe`, `mediamtx.exe`, `ffmpeg.exe` and `rtmp2ndi.exe` on private and domain networks.
4. Installs and starts the Windows service `impnlee-relay-deck`, so impnlee Relay Deck starts at boot, before sign-in, and restarts after a crash.
5. Waits for the dashboard and opens `http://localhost:5555` in the browser. If the dashboard does not answer, the installer shows the Windows service state and the last log lines.

To install from the zip instead: unzip `impnlee-relay-deck-<tag>.zip` anywhere and double-click `scripts\Install-Windows.cmd`. It installs in that folder in place.

Run the installer again to repair or update. It stops the service, updates the files, reinstalls the service and keeps `data\config.json`.

Options for `scripts\install-windows.ps1` (Command Prompt or PowerShell): `-SkipService` (files only), `-NoBrowser`, `-NoPause` (`-NoPause` is for scripts; it stops the script from waiting for Enter), `-Force` (download the binaries again).

## Quick start

On Windows (Command Prompt or PowerShell):

```bat
npm run setup
npm start
```

Or start with no console window: `npm run start-hidden`, or double-click `scripts\start-relay.cmd`.

On Linux:

```bash
npm run setup
npm start
```

Open `http://localhost:5555` on the server, or `http://<server-ip>:5555` from another machine.

The dashboard shows the exact RTMP address and stream key to enter in DJI Fly. The default settings are:

- RTMP ingest on TCP port 1935.
- WebRTC on TCP port 8889 and UDP port 8189.
- Browser output on.
- SRT output on, UDP port 8890, 120 ms latency.
- NDI output off.

## Releases

Each GitHub release includes these files:

- `impnlee-relay-deck-windows-setup.cmd`: the one-click Windows setup. Double-click it. See [One-click Windows install](#one-click-windows-install).
- `impnlee-relay-deck-windows.zip`: the full project zip that the one-click setup downloads. Same files as the tag zip.
- `impnlee-relay-deck-<tag>.zip`: the full project, including the installers.
- `impnlee-relay-deck-<tag>.zip.sha256`: the checksum of the zip file.
- `impnlee-relay-deck-install.sh`: the installer script for Linux.

The release workflow (`.github/workflows/release.yml`) builds these files when a release is published.

To install from the zip:

```bash
unzip impnlee-relay-deck-v1.0.0.zip
cd impnlee-relay-deck-v1.0.0
bash scripts/install.sh
npm start
```

The Linux installer checks Node.js 20 or newer, runs `npm run setup` to download the binaries, and prints the start command. It is for Linux. On Windows, unzip the file and double-click `scripts\Install-Windows.cmd` (see [One-click Windows install](#one-click-windows-install)). For a manual start, run `npm run setup`, then `npm run setup-ndi` for NDI and `npm start` (or `npm run start-hidden`). You can give the Linux installer a target directory: `bash scripts/install.sh /opt/relay-deck`.

## Connect DJI Fly

1. Connect the drone controller and the impnlee Relay Deck server to the same network. A phone hotspot works. Avoid guest Wi-Fi networks that block devices from reaching each other.
2. In DJI Fly, open `GO FLY` → `...` → `Transmission` → `Live Streaming Platforms` → `RTMP`.
3. Enter the RTMP address shown in the dashboard. The default is `rtmp://<server-ip>:1935/live`.
4. Enter the stream key. The default is `drone`.
5. Start the livestream.

The feed appears in the dashboard monitor after a moment. DJI Fly sends 720p or 1080p H.264 with AAC audio. impnlee Relay Deck accepts both of these forms:

- With a stream key: `rtmp://<server-ip>:1935/live/drone` (address `rtmp://<server-ip>:1935/live`, key `drone`).
- Without a stream key: `rtmp://<server-ip>:1935/live` (leave the stream key field blank).

The dashboard follows whichever path becomes live. The SRT stream ID and NDI input follow the active path. If you change the RTMP port, use the new RTMP address shown in the dashboard.

If the controller and vMix must reach the server through another address, open **Addressing** in the dashboard and set **Public host override**. You can also set the `PUBLIC_HOST` environment variable.

impnlee Relay Deck checks the machine IP address every 2 seconds. When the network changes (a Wi-Fi switch, a new DHCP address, or a cable change), the dashboard updates the RTMP, SRT, watch and vMix links without a restart. If **Public host override** is set to the old machine IP, it moves to the new IP and is saved. A hostname or another fixed IP stays the same. Click **Check IP now** in **Addressing** or run `node cli.js ip` to check at once.

## Use the outputs in vMix

Use the **Output rack** in the dashboard. Turn outputs on or off, change their settings, and click **Apply changes**. Changes to outputs, WebRTC ports, SRT, and the public host keep the active RTMP ingest connected. A change to the RTMP port moves the DJI Fly address and closes the current DJI Fly connection. See [Configuration](#configuration).

### NDI output

1. Install the NDI runtime on the impnlee Relay Deck server (see [NDI runtime](#ndi-runtime)).
2. Turn on **NDI**, set the source name, and click **Apply changes**.
3. In vMix, choose **Add Input → NDI / OMT** and select the source.

NDI shows the machine name before the source name. For a source named `DJI Drone` on a machine named `relay`, vMix lists `relay (DJI Drone)`.

The sender starts when the NDI output is on and the feed is live. It stops when the feed ends or the output is turned off. If the runtime is missing, the card shows the error and a **Retry NDI** button.

### SRT output

1. Turn on **SRT** and click **Apply changes**.
2. In vMix, choose **Add Input → Stream / SRT → SRT Caller**.
3. Enter the fields shown in the SRT card:

| vMix field | Default value |
| --- | --- |
| Stream type | `Caller` |
| Hostname | Server address shown in the card |
| Port | `8890` |
| Latency (ms) | `120` |
| Stream ID | `read:live/drone` |

If the feed uses the keyless path, the Stream ID is `read:live`. The dashboard updates the Stream ID and SRT URL automatically.

`Latency (ms)` is the buffer SRT can use to recover lost packets. 120 ms works on a clean LAN. Raise it for Wi-Fi or the internet. impnlee Relay Deck applies the same value as the SRT minimum latency, so keep the vMix value equal to or higher than the dashboard value.

The generic SRT URL in the card works with tools such as FFmpeg. It does not include a latency value, so the server minimum applies.

### Browser output

1. Turn on **Browser** and click **Apply changes**.
2. In vMix, choose **Add Input → Web Browser**.
3. Paste the **Watch URL**, for example `http://<server-ip>:5555/watch`.

The `/watch` page uses the dashboard port. Its player also connects to the configured WebRTC ports: TCP 8889 and UDP 8189 by default. Open both ports in the server firewall. The Browser card shows the current ports.

The `/watch` page shows only the video. It has no controls or status card in the video area while the feed is live, so vMix does not capture interface elements. It reconnects by itself after a short interruption.

The page uses WebRTC, which keeps the player jitter buffer at zero. Actual delay depends on the network and the frame rate.

DJI Fly sends AAC audio. Browsers do not take AAC in WebRTC, so impnlee Relay Deck uses FFmpeg to copy the H.264 video and convert the audio to Opus on a second internal path. This path is ready about two seconds after the feed. If FFmpeg is missing, the browser output still works with video only.

Some browsers block autoplay with sound. If vMix shows the video but no sound, turn on browser interaction in vMix and click the preview once, or use NDI or SRT for audio.

## Ports

Change the RTMP, WebRTC and SRT ports and the server port in the dashboard. The server port serves the dashboard and the `/watch` page. A server port change needs an impnlee Relay Deck restart. Use the **Restart impnlee Relay Deck** button in the dashboard notice to do it, or restart impnlee Relay Deck yourself. The `PORT` environment variable still works and overrides the saved server port for that start.

| Setting | Default | Protocol | Use | Reachable from LAN? |
| --- | --- | --- | --- | --- |
| `serverPort` | `5555` | TCP | Dashboard and `/watch` page | Yes |
| `ports.rtmp` | `1935` | TCP | RTMP ingest from DJI Fly | Yes |
| `ports.webrtc` | `8889` | TCP | WebRTC handshake (WHEP) | Yes, for browser output |
| `ports.webrtcIceUdp` | `8189` | UDP | WebRTC media | Yes, for browser output |
| `outputs.srt.port` | `8890` | UDP | SRT output | Yes, for SRT output |
| fixed | `8554` | TCP | Internal FFmpeg audio converter | No, localhost only |
| fixed | `9997` | TCP | Internal MediaMTX control API | No, localhost only |

Open the ports you use in the server firewall. Audio converter traffic stays on localhost.

## NDI output on Windows

On Windows, NDI uses **RTMP2NDI** (NDI Starter Pack) as the sender. It is a small RTMP server that sends the stream as NDI.

1. Run `npm run setup-ndi` once in the install folder, or use the one-click Windows setup, which does this for you. It downloads RTMP2NDI v0.2, checks the SHA-256 checksum, and unpacks `bin/rtmp2ndi/rtmp2ndi.exe` with its DLLs. It includes the NDI runtime, so no NDI SDK is needed.
2. Turn on **NDI** in the dashboard, set the source name, and click **Apply changes**.
3. In vMix, choose **Add Input → NDI / OMT**.

impnlee Relay Deck starts `rtmp2ndi.exe` on local port 19350 when the feed is live, then forwards the feed to it with FFmpeg copy. RTMP2NDI names the NDI source after its stream key, so vMix lists it as `<computer name> (<source name> <path>)`, for example `relay (DJI Drone live_drone)`. The sender stops when the feed ends or NDI is turned off. Use **Retry NDI** if the sender stops. Set `RTMP2NDI_PATH` to use a different `rtmp2ndi.exe`. Allow `rtmp2ndi.exe` and `mediamtx.exe` through Windows Defender Firewall on private networks so vMix can find the source.

## NDI runtime on Linux

NDI output on Linux needs the NDI runtime (`libndi.so`) on the server. The runtime comes with the NDI SDK or NDI Tools. It is not included in this project.

Download the NDI SDK for Linux from <https://ndi.video/for-developers/ndi-sdk/download/>. Then do one of these:

- Copy `lib/x86_64-linux-gnu/libndi.so*` from the SDK to `/usr/local/lib` and run `sudo ldconfig`.
- Point impnlee Relay Deck at the library directory:

  ```bash
  NDI_RUNTIME_DIR_V6="/path/to/NDI SDK for Linux/lib/x86_64-linux-gnu" npm start
  ```

Check that the library can be found:

```bash
ldconfig -p | grep -i libndi
```

NDI discovery uses mDNS. On Linux, run `avahi-daemon` so other machines can find the source. Allow mDNS (UDP 5353) and the NDI TCP ports through the firewall. If discovery is unreliable across subnets, use an NDI Discovery Server.

If impnlee Relay Deck cannot find the runtime, the NDI card shows **NDI runtime was not found**. Install the runtime, then click **Retry NDI**.

## Dark mode

The dashboard has a dark theme. Click the **Dark** / **Light** button in the top bar to change it. The browser saves the choice. On the first visit, the dashboard follows the operating system theme. The `/watch` page is always dark.

## Latency check

impnlee Relay Deck is built for low delay: no HLS, no recording, no video transcoding. RTMP, WebRTC and NDI pass the H.264 video through. To keep it low, a latency check runs in the server state and warns in the SRT card when a setting adds delay:

- SRT latency above 120 ms. 120 ms suits a clean LAN; every SRT output waits at least this long. Above 300 ms the notice adds a second warning.
- WebRTC not listening while a feed is live. Browser preview and WebRTC output wait on port `ports.webrtc`.
- FFmpeg audio conversion not running while a feed is live. Then browser audio is off, and NDI or SRT is the low-latency audio path.

The WebRTC player keeps a zero jitter buffer. For the lowest delay, use NDI or WebRTC on the local network, and keep SRT latency at 120 ms.

What impnlee Relay Deck does for low delay:

- MediaMTX runs without HLS, recording, transcoding or a read buffer. It passes RTMP packets to the outputs as they arrive. WebRTC uses UDP only on the local network.
- The server reconciles outputs every 250 ms, so the NDI sender and the browser audio converter start close to the moment the feed goes live.
- FFmpeg (the browser audio converter and the Windows NDI forward) runs with `-fflags nobuffer`, a 0.5 s probe (`-analyzeduration 500000 -probesize 500000`), live RTMP (`-rtmp_buffer 0 -rtmp_live live`), no interleave wait (`-max_interleave_delta 0`) and TCP no-delay (`-tcp_nodelay 1`) on the local Windows NDI forward. Video is copied, never re-encoded. Opus uses its low-delay mode (`-application lowdelay`).
- On Windows, RTMP2NDI runs with `--delay 0` (its default).
- The browser player uses a zero jitter buffer.

Check it from the terminal:

```bash
node cli.js latency
node cli.js latency --json
```

## Autostart, restart and reboot

The dashboard **Server** card and the CLI can control the machine. Autostart and reboot work on Windows, and on Linux with systemd. The Linux-only systemd installer was removed.

### Windows service (starts at boot, before sign-in)

Windows can run impnlee Relay Deck as a real Windows service. It uses [WinSW](https://github.com/winsw/winsw) v2.12.0 as the service wrapper. The wrapper is downloaded on first use to `bin/winsw/impnlee-relay-deck-service.exe` and its checksum is checked.

```bat
node cli.js service install
node cli.js service status
node cli.js service restart
node cli.js service stop
node cli.js service start
node cli.js service uninstall
```

- **Install**: run `node cli.js service install` in a terminal, or `npm run service -- install`, or use the one-click Windows setup. Windows shows a User Account Control prompt; accept it. The installer writes `bin/winsw/impnlee-relay-deck-service.xml`, installs the service `impnlee-relay-deck` (display name **impnlee Relay Deck**), starts it, and removes the Startup folder shortcut so a second copy does not start at sign-in. If the service is already installed, the command stops it, removes it and installs it again from the current folder, so settings and node.exe path are updated.
- **Runs as**: `LocalSystem` (the Windows default). It starts at boot before anyone signs in. The service sets `RELAY_SERVICE=1` for the server.
- **Restart after a crash**: WinSW restarts the service 5 seconds after a non-zero exit.
- **Stop cleanly**: on a service stop, WinSW runs `node cli.js stop`, so MediaMTX, FFmpeg and rtmp2ndi stop cleanly. If a hard stop leaves a process behind, the next service start removes leftover `mediamtx.exe`, `ffmpeg.exe` and `rtmp2ndi.exe` from this folder's `bin/` before it starts the engine.
- **Service logs**: WinSW writes `run/impnlee-relay-deck-service.*.log` (stdout and stderr), rolled at 10 MB with 4 old files.
- **Controls**: the dashboard **Server** card shows the service state. The **Restart impnlee Relay Deck** button restarts the service when the server runs as the service; it uses WinSW's `restart!` command. From a terminal, use `node cli.js service restart` (or `sc start impnlee-relay-deck` / `sc stop impnlee-relay-deck` from an elevated prompt).
- **Reboot**: `POST /api/reboot` and `node cli.js reboot` run `shutdown /r /t 5`. With the service installed, autostart counts as on, so the reboot button is available and impnlee Relay Deck starts again at boot without sign-in.
- **Firewall**: allow `mediamtx.exe`, `ffmpeg.exe` and `rtmp2ndi.exe` (and `node.exe` for the dashboard) through Windows Defender Firewall on private networks. The one-click Windows setup adds these rules for you (group **impnlee Relay Deck**).
- **Dashboard address**: use the LAN IP or `http://localhost:<serverPort>` (default 5555). The service uses `data/config.json`, not `PORT` or other shell variables.

### Windows Startup folder shortcut (no service installed)

When no Windows service is installed, autostart uses a shortcut in your Startup folder:

- **Turn on autostart**: the dashboard switch, or `node cli.js autostart on`, writes a shortcut named `impnlee Relay Deck` to `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup`. It also adds a Start Menu shortcut with the same name. Both run `wscript.exe //B //Nologo scripts\start-hidden.vbs`, which starts `node server\index.js` with no console window.
- **Turn off autostart**: the switch, or `node cli.js autostart off`, deletes the Startup shortcut. The Start Menu shortcut stays so you can start the server by hand.
- **After a reboot or sign-in**: Windows starts impnlee Relay Deck when you sign in to your account. It does not start at the Windows lock screen, before sign-in. The Startup folder runs after sign-in only. Install the Windows service to start at boot without sign-in.
- **With the service installed**: the autostart switch is locked on and the Startup shortcut is not used. Run `node cli.js service uninstall` to go back to the Startup shortcut.
- **Reboot computer**: `POST /api/reboot` and `node cli.js reboot` run `shutdown /r /t 5`. The button stays hidden until autostart is on, and the confirm text says a reboot without autostart leaves impnlee Relay Deck off until you start it by hand. After a reboot, sign in to Windows so the Startup shortcut starts impnlee Relay Deck again.

### Linux with systemd

Autostart and reboot use the systemd unit `relay-deck.service` and the narrow sudo rules in `/etc/sudoers.d/relay-deck`. The old installer `scripts/install-autostart.sh` was removed in v1.4.0. Linux autostart and reboot work only when that unit and sudo rule already exist. On a Linux server without them, the dashboard shows that autostart is not available.

### Updates

- **Check**: impnlee Relay Deck reads the latest release from GitHub (`https://api.github.com/repos/impnlee/relay-deck/releases/latest`) when it starts and every 6 hours. The **Check for updates** button in the **Server** card checks at once.
- **Auto update**: on by default (`"autoUpdate": true` in `data/config.json`). When a newer version exists and no feed is live, impnlee Relay Deck downloads, checks and installs it, then restarts. If a feed is live, it waits until the feed stops. Turn it off with the **Install updates automatically** switch or set `"autoUpdate": false`.
- **Manual install**: click **Install version X** in the **Server** card, or run `node cli.js update`. A live feed stops when the server restarts. The dashboard asks first.
- **Checksum**: every update zip is checked against the release `.zip.sha256` file before any file changes. A missing or wrong checksum stops the update and shows an error.
- **What stays**: `data/config.json`, `bin/`, `run/`, `.git/` and `node_modules/` are not replaced. The update copies the tracked project files over the install folder, removes old project files that the new version no longer has, and restarts impnlee Relay Deck. The file list is kept in `.relay-deck-files.json` in the install folder. On Linux, the update keeps the executable bit on scripts such as `scripts/install.sh`. The Windows service restart uses the same WinSW path as the restart button.
- **Offline install**: `node cli.js update` works without a running server. It installs the files and prints that a restart is needed.

### Dashboard

- **Start impnlee Relay Deck at start**: turns autostart on or off. On Windows without the service it adds or removes the Startup folder shortcut. With the Windows service installed, the switch is locked on and the line under it says the service starts the server at boot. On Linux it runs `systemctl enable` / `disable relay-deck.service`.
- **Windows service** line (Windows only): shows if the service is installed, running and if this server runs as the service. When it is not installed, it shows the install command `node cli.js service install`.
- **Restart impnlee Relay Deck**: stops the engine and outputs, then starts the server again on the saved server port. It works with or without a port change. As a Windows service, it restarts through WinSW (`restart!`). Without the service, it starts a new detached `node server\index.js` and writes to `run/relay.log`. The page waits, then reloads.
- **Reboot server**: the button stays hidden until autostart is on. When autostart is on, a reboot brings impnlee Relay Deck back by itself on Linux, at boot with the Windows service, and when you sign in with the Startup shortcut. The button asks for confirmation, then reboots the machine. The stream stops and the dashboard goes offline until the machine is back. Without autostart, a reboot would leave impnlee Relay Deck off. The confirm text says so. The server API (`POST /api/reboot`) also refuses the request when autostart is off and answers HTTP 409.
- **Software update**: the **Server** card shows the current version and the last check time. It checks GitHub for a new release when impnlee Relay Deck starts and every 6 hours. **Check for updates** checks at once. When a newer version exists, **Install version X** downloads the release zip, checks its SHA-256 checksum, copies the new files over the install folder, removes files that the old version had and the new version dropped, keeps `data/config.json`, `bin/` and `run/`, keeps the executable bit on Linux scripts, and restarts impnlee Relay Deck. The page reloads when the new version answers. **Install updates automatically** (default on) starts the install by itself when no feed is live, so an update never cuts a live stream. If a feed is live, the automatic install waits until the feed stops. In a terminal, use `node cli.js update` or `node cli.js update --check`.

### CLI

Run `node cli.js <command>` in the install folder (or `npm run cli -- <command>`):

| Command | What it does |
| --- | --- |
| `node cli.js status` | Shows the dashboard address, if the server answers, the autostart state and the Windows service state. |
| `node cli.js restart` | Restarts impnlee Relay Deck on the saved server port, then waits until it answers. It works with or without a port change. In the Windows service, it restarts the service. |
| `node cli.js ip` | Shows the machine LAN IP and the host that the links use. It checks the running server; without a running server it checks this machine only. Add `--json` for machine-readable output. |
| `node cli.js update` | Checks GitHub for a newer release, checks its checksum, installs it and restarts impnlee Relay Deck. When the server is not running, it installs the files only. Add `--check` to check without installing, and `--json` for machine-readable output. |
| `node cli.js stop` | Stops impnlee Relay Deck and the engine cleanly. |
| `node cli.js autostart` | Shows the autostart state. |
| `node cli.js autostart on` | Turns autostart on (Startup shortcut, or systemd on Linux). |
| `node cli.js autostart off` | Turns autostart off. |
| `node cli.js service` | Shows the Windows service state. Same as `node cli.js service status`. |
| `node cli.js service install` | Downloads WinSW if needed, installs the Windows service `impnlee-relay-deck`, starts it and removes the Startup shortcut. Needs the User Account Control prompt. |
| `node cli.js service uninstall` | Stops and removes the Windows service. |
| `node cli.js service start\|stop\|restart` | Controls the Windows service. |
| `node cli.js reboot` | Asks, then reboots the server. Add `--yes` to skip the question. It refuses when autostart is off, because the relay would stay off after the reboot. |

Add `--json` after `status`, `ip`, `update`, `restart`, `stop`, `autostart`, `service` or `reboot` for machine-readable output. The CLI reads the server port from `data/config.json` (or `PORT`). `npm run service -- install` is the same as `node cli.js service install`.

## Configuration

impnlee Relay Deck stores its settings in `data/config.json`:

```json
{
  "serverPort": 5555,
  "publicHost": "",
  "autoUpdate": true,
  "ports": { "rtmp": 1935, "webrtc": 8889, "webrtcIceUdp": 8189 },
  "outputs": {
    "browser": { "enabled": true },
    "srt": { "enabled": true, "port": 8890, "latencyMs": 120 },
    "ndi": { "enabled": false, "name": "DJI Drone" }
  }
}
```

| Field | Rule |
| --- | --- |
| `serverPort` | Whole number from 1024 to 65535. Must differ from `ports.rtmp` and `ports.webrtc`. Not 8554 or 9997. Takes effect after an impnlee Relay Deck restart. |
| `publicHost` | Empty for auto-detect, or an IPv4 address, IPv6 address or hostname. No scheme, port or path. A value that matches the machine IP follows the machine IP when the network address changes. |
| `autoUpdate` | `true` or `false`. Default `true`. When on, a new release installs and restarts the server while no feed is live. |
| `ports.rtmp` | Whole number from 1024 to 65535. Must differ from `ports.webrtc` and `serverPort`. Not 8554 or 9997. |
| `ports.webrtc` | Whole number from 1024 to 65535. Must differ from `ports.rtmp` and `serverPort`. Not 8554 or 9997. |
| `ports.webrtcIceUdp` | Whole number from 1024 to 65535. Must differ from the SRT port. Not 5353. |
| `outputs.browser.enabled` | `true` or `false`. |
| `outputs.srt.enabled` | `true` or `false`. |
| `outputs.srt.port` | Whole number from 1024 to 65535. Must differ from `ports.webrtcIceUdp`. Not 5353. |
| `outputs.srt.latencyMs` | Whole number from 20 to 5000. |
| `outputs.ndi.enabled` | `true` or `false`. |
| `outputs.ndi.name` | 1 to 48 characters. |

impnlee Relay Deck checks each change before it saves it. A new port must be free on the server. A port that is already used by another program fails with an error in the dashboard.

Applied changes use hot reload. impnlee Relay Deck writes the config file and sends the same values to MediaMTX through its control API, so listeners move without a full restart.

- Changing WebRTC ports, SRT settings, browser output, NDI settings, or the public host keeps the active RTMP ingest connected. Open browser viewers reconnect after WebRTC restarts.
- Changing the RTMP port moves the RTMP listener without restarting impnlee Relay Deck or MediaMTX. MediaMTX closes the current RTMP connection when its listen port changes. If a feed was live, the dashboard shows a warning with the new DJI Fly address. Update DJI Fly and start the stream again.
- Changing the server port saves the new value but does not move the running dashboard. After you apply the change, the restart notice shows a **Restart impnlee Relay Deck** button. The same button is always in the **Server** card; it also restarts the server on the same port. The button stops impnlee Relay Deck cleanly, starts it again on the saved server port, and opens the dashboard on that port. Without the Windows service, the restart writes its log to `run/relay.log`. If `PORT` is set, the restart drops it and uses the saved server port. You can also restart impnlee Relay Deck yourself. Until the restart, the current port keeps working.
- Changing the NDI name restarts the NDI sender.

Old config files without a `ports` object still load. Missing port values use their defaults.

The generated MediaMTX configuration is `run/mediamtx.yml`. impnlee Relay Deck overwrites this file. Change `data/config.json` or use the dashboard instead.

### Environment variables

| Variable | Default | Use |
| --- | --- | --- |
| `PORT` | unset | Optional dashboard port. Whole number from 1024 to 65535. Overrides `serverPort` for this start. Must differ from `ports.rtmp` and `ports.webrtc`. If the value is not valid, impnlee Relay Deck prints a warning and uses `serverPort`. A restart from the dashboard starts impnlee Relay Deck without `PORT`. |
| `HOST` | `0.0.0.0` | Dashboard bind address. |
| `PUBLIC_HOST` | empty | Host used in links when `publicHost` is empty. |
| `CONFIG_FILE` | `data/config.json` | Alternate config path. |
| `MEDIAMTX_PATH` | `bin/mediamtx` (`bin/mediamtx.exe` on Windows) | Alternate MediaMTX binary. |
| `FFMPEG_PATH` | `bin/ffmpeg` (`bin/ffmpeg.exe` on Windows) | Alternate FFmpeg binary. |
| `NDISTREAMER_PATH` | `bin/ndistreamer` | Alternate ndi-streamer binary (Linux). |
| `RTMP2NDI_PATH` | `bin/rtmp2ndi/rtmp2ndi.exe` | Alternate RTMP2NDI binary (Windows). |
| `NDI_RUNTIME_DIR_V6` | unset | Directory with the NDI runtime library. |

## Test without a drone

After `npm run setup`, send a 720p30 H.264 + AAC test feed that looks like the DJI stream:

```bash
npm run test-signal -- 60
npm run test-signal -- 60 live
```

The first command publishes to `/live/drone`. The second publishes to `/live` without a stream key. The dashboard, SRT output and browser output work with this feed. NDI still needs the NDI runtime.

If you changed the RTMP port, tell the test script which port to use:

```bash
RELAY_RTMP_PORT=1936 npm run test-signal -- 60
```

## How it works

```text
DJI Fly ──RTMP──▶ MediaMTX (RTMP port, default 1935) ──▶ /live/drone or /live
                        │
                        ├── SRT output ──▶ vMix (SRT Caller)
                        │
                        ├── ffmpeg copy video + AAC→Opus ──▶ /live_webrtc ──▶ WebRTC ──▶ vMix Web Browser
                        │
                        └── ndi-streamer ──▶ NDI ──▶ vMix (NDI / OMT)
```

- `server/index.js` runs the HTTP server, API and process coordination.
- `server/host.js` handles autostart and reboot on Windows (Windows service or Startup folder shortcut) and on Linux with systemd. `server/service-windows.js` installs and controls the Windows service through WinSW. `server/ndi-windows.js` runs RTMP2NDI and the FFmpeg forward for NDI on Windows. `cli.js` is the command line.
- `server/mediamtx.js` writes the MediaMTX config, starts the engine, and reads its state through the local control API.
- `server/outputs.js` manages the NDI sender and the FFmpeg audio converter.
- `server/state.js` builds the dashboard state from the engine, active ingest path and output processes.
- `public/` contains the dashboard, the `/watch` page and the WHEP player.
- `scripts/setup.js` downloads and verifies the binaries.
- `scripts/test-signal.js` sends the test feed on Windows and Linux.
- `scripts/setup.js` downloads the binaries for the current system. `scripts/setup-ndi.js` adds the Windows NDI sender.

The server polls the engine every 250 ms and reconciles the outputs on each poll. The dashboard polls the state once per second.

## Troubleshooting

**The dashboard loads, but the preview says it is reconnecting.**
The browser needs the configured WebRTC media UDP port (default 8189) to reach the server, and the configured WebRTC TCP port (default 8889) for the handshake. Open both in the firewall. If the server is behind NAT, set the public host and forward the WebRTC UDP port. A VPN or guest Wi-Fi network can also block the connection.

**DJI Fly will not connect.**
Check that the RTMP address uses the server's reachable IP address and the current RTMP port. The default port is 1935. The dashboard shows the current address. The controller and server must be on the same network. If the auto-detected host is wrong, set **Public host override**.

**The feed stopped after I changed the RTMP port.**
This is expected. MediaMTX closes the current RTMP connection when the listen port changes. Update DJI Fly with the new RTMP address from the dashboard, then start the stream again. Changes to SRT, WebRTC and NDI settings do not stop the RTMP feed.

**The Restart impnlee Relay Deck button did not reopen the dashboard.**
Read the message on the page. A new server port must be free when you click the button; if it is busy, impnlee Relay Deck refuses the restart and keeps running on the current port. If impnlee Relay Deck did stop but the page did not reopen, open the saved address manually and check `run/relay.log` (or `run/impnlee-relay-deck-service.*.log` when it runs as the Windows service) for the error.

**The Windows service does not start, or the dashboard does not answer after `service install`.**
Run `node cli.js service status`. If it says installed, stopped, start it from Services (`services.msc`) or with `node cli.js service start`. Read `run/impnlee-relay-deck-service.err.log` for the server error. Check that `bin/mediamtx.exe` and `bin/ffmpeg.exe` exist (run `npm run setup`, or run the Windows installer again). If the service was installed from a folder that moved later, run the Windows installer again, or `node cli.js service install`: it updates the service to the current folder. Check that another copy is not already using the ports: with the Startup shortcut still on, the extra copy cannot bind the ports and exits.

**Windows: child windows appear when the server starts hidden.**
The server starts `mediamtx.exe` and `ffmpeg.exe` hidden. If a console window still shows, update to this version; older versions did not hide child processes on Windows.

**A port change is rejected.**
Read the message in the dashboard. Invalid server port values and port collisions show under the server port field and in a toast. Ports must be 1024 to 65535. TCP ports must not collide with each other or the server port. UDP ports must not collide with each other. Ports 8554, 9997 and 5353 are reserved. A new port must also be free on the server.

**SRT is on, but the status says "Not listening".**
The UDP port is already in use, collides with the WebRTC media UDP port, or is reserved. Pick another port and apply again. The engine error at the bottom of the dashboard gives the MediaMTX message.

**The browser output has no audio.**
Run `npm run setup` so `bin/ffmpeg` exists, or set `FFMPEG_PATH`. Check **Audio in browser** in the Browser card: it should say `Opus, 48 kHz stereo` when the feed is live. If vMix shows video but no sound, enable browser interaction and click the preview once.

**NDI sender stopped.**
On Windows, run `npm run setup-ndi` so `bin/rtmp2ndi/rtmp2ndi.exe` exists, then click **Retry NDI**. On Linux, install the NDI runtime on the server, or set `NDI_RUNTIME_DIR_V6`, then click **Retry NDI**. Confirm the binary is present with `bin/ndistreamer --version`.

**The test signal says FFmpeg was not found.**
Run `npm run setup`.

## Limits

- One RTMP feed per server.
- No recording, authentication or multi-tenant access. Run it on a trusted LAN only.
- Tested with H.264 video and AAC audio, which is the DJI Fly RTMP format.
- Browser playback needs H.264 without B-frames for reliable WebRTC support. DJI Fly's baseline stream meets this.
- On Linux, NDI sending needs the NDI runtime, which is not downloaded by the setup script. On Windows, the NDI sender includes its own runtime.

## Third-party software

See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
