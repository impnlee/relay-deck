#!/usr/bin/env node
// impnlee Relay Deck command line. Usage: node cli.js <command> [args]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { effectivePublicHost, loadConfig } from './server/config.js';
import { canReboot, clearWindowsStartupShortcut, getAutostartState, installHint, rebootHost, setAutostart } from './server/host.js';
import { detectLanHost } from './server/network.js';
import { getServiceState, installService, serviceControl, uninstallService } from './server/service-windows.js';
import { applyUpdateFiles, compareVersions, downloadAndStageUpdate, fetchLatestRelease } from './server/update.js';

const ROOT = path.resolve(fileURLToPath(new URL('.', import.meta.url)));
const CONFIG_FILE = path.resolve(process.env.CONFIG_FILE || path.join(ROOT, 'data', 'config.json'));
const APP_VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;

const HELP = `impnlee Relay Deck command line

Usage: node cli.js <command> [options]

Commands:
  status              Show the dashboard address and server state.
  ip                  Check the LAN IP address and show the host that the links use.
  update              Check GitHub for a new version and install it.
  update --check      Check GitHub for a new version only.
  restart             Restart impnlee Relay Deck (keeps the saved server port).
  stop                Stop impnlee Relay Deck.
  latency             Check the settings that add delay to the streams.
  autostart           Show if impnlee Relay Deck starts again after a restart.
  autostart on|off    Turn the Startup folder shortcut on or off (Windows).
  service             Show the Windows service state.
  service install     Install the Windows service. It starts at boot, before sign-in.
  service uninstall   Remove the Windows service.
  service start|stop|restart   Control the Windows service.
  reboot              Reboot the computer. Asks first.
  help                Show this help.

Options:
  --json              Print machine-readable JSON (status, ip, update, autostart, service, reboot).
  --yes               Do not ask before reboot.
`;

function configPort() {
  const config = loadConfig(CONFIG_FILE, process.env.PORT ? { dashboardPort: Number(process.env.PORT) } : {});
  const envPort = Number(process.env.PORT);
  return Number.isInteger(envPort) && envPort >= 1024 && envPort <= 65535 ? envPort : config.serverPort;
}

async function api(method, pathname, port, sendBody, timeoutMs = 6000) {
  const host = process.env.HOST && process.env.HOST !== '0.0.0.0' ? process.env.HOST : '127.0.0.1';
  const url = `http://${host}:${port}${pathname}`;
  const options = { method, signal: AbortSignal.timeout(timeoutMs) };
  if (sendBody !== undefined) {
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(sendBody);
  }
  const response = await fetch(url, options);
  const body = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, body };
}

async function waitForHealth(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const result = await api('GET', '/healthz', port);
      if (result.ok) return true;
    } catch {
      // The server is restarting.
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  return false;
}

function autostartPlace(state) {
  if (state.platform !== 'windows') return `systemd unit relay-deck.service`;
  return state.managedBy === 'service' ? 'Windows service, starts at boot' : 'Startup folder shortcut, starts at sign-in';
}

function printAutostart(state) {
  if (!state.supported) {
    console.log(`Autostart: not available. ${state.reason}`);
    return;
  }
  console.log(`Autostart: ${state.enabled ? 'on' : 'off'} (${autostartPlace(state)})`);
  if (state.hint) console.log(state.hint);
  if (state.needsSetup && state.platform !== 'windows') {
    console.log(`Setup needed: ${installHint()}`);
  }
}

function printService(state) {
  if (!state.supported) {
    console.log('Windows service: not available on this system.');
    return;
  }
  const label = state.installed ? (state.running ? 'installed and running' : 'installed, stopped') : 'not installed';
  console.log(`Windows service impnlee-relay-deck: ${label}.`);
  if (state.serviceMode) console.log('This process runs as the Windows service.');
  if (!state.installed) {
    console.log('Install it with "node cli.js service install". It starts at boot, before sign-in.');
  }
}

async function cmdLatency(asJson) {
  const port = configPort();
  let state;
  try {
    const result = await api('GET', '/api/state', port);
    if (!result.ok) {
      console.error(result.body.error || `Could not read state (HTTP ${result.status}).`);
      return 1;
    }
    state = result.body;
  } catch {
    console.error(`Cannot reach impnlee Relay Deck on port ${port}. Is it running?`);
    return 1;
  }
  const latency = state.latency || { warnings: [] };
  if (asJson) {
    console.log(JSON.stringify(latency, null, 2));
    return 0;
  }
  if (latency.warnings.length === 0) {
    console.log('Low-latency settings are active. No delay warnings.');
    return 0;
  }
  for (const item of latency.warnings) console.log(`- ${item.text}`);
  return 0;
}

async function cmdStatus(asJson) {
  const port = configPort();
  let online = false;
  let health = null;
  try {
    const result = await api('GET', '/healthz', port);
    online = result.ok;
    health = result.body;
  } catch {
    // Not reachable.
  }
  const autostart = await getAutostartState();
  const reboot = await canReboot();
  const service = await getServiceState();
  const info = {
    root: ROOT,
    host: os.hostname(),
    port,
    dashboard: `http://${os.hostname()}:${port}`,
    online,
    engineOnline: Boolean(health?.engineOnline),
    autostart: autostart.enabled,
    autostartSupported: autostart.supported,
    autostartSetupNeeded: autostart.needsSetup,
    autostartManagedBy: autostart.managedBy || null,
    serviceInstalled: service.installed,
    serviceRunning: service.running,
    serviceMode: service.serviceMode,
    rebootAllowed: reboot.allowed,
  };
  if (asJson) {
    console.log(JSON.stringify(info, null, 2));
    return 0;
  }
  console.log(`impnlee Relay Deck in ${ROOT}`);
  console.log(`Dashboard: http://${os.hostname()}:${port} (${online ? 'running' : 'not reachable'})`);
  printAutostart(autostart);
  if (service.supported) printService(service);
  if (!reboot.allowed) console.log(`Reboot: ${reboot.reason}`);
  return 0;
}

async function cmdIp(asJson) {
  const port = configPort();
  let network = null;
  try {
    const result = await api('GET', '/api/network', port);
    if (result.ok) network = result.body;
  } catch {
    // The server is not running. Check the address here.
  }
  if (!network) {
    const config = loadConfig(CONFIG_FILE, {});
    const detectedHost = detectLanHost();
    const publicHost = effectivePublicHost(config);
    network = {
      ok: true,
      changed: false,
      detectedHost,
      previousDetectedHost: null,
      publicHost: config.publicHost || '',
      displayHost: publicHost || detectedHost,
      lastCheckedAt: Date.now(),
      lastChangedAt: 0,
      autoFollow: Boolean(config.publicHost && config.publicHost === detectedHost),
      checkedLocally: true,
    };
  }
  if (asJson) {
    console.log(JSON.stringify(network, null, 2));
    return 0;
  }
  console.log(`Machine IP: ${network.detectedHost}`);
  if (network.publicHost) {
    const follows = network.publicHost === network.detectedHost ? ' (follows the machine IP)' : '';
    console.log(`Public host: ${network.publicHost}${follows}`);
  }
  console.log(`Links use: ${network.displayHost}`);
  if (network.changed) console.log(`The address changed from ${network.previousDetectedHost} to ${network.detectedHost}.`);
  if (network.checkedLocally) console.log('The server is not reachable, so this check ran on this machine only.');
  console.log('The server checks the machine IP every 2 seconds and updates the links when it changes.');
  return 0;
}

function printUpdateResult(info) {
  if (info.status === 'error') {
    console.error(`Update check failed: ${info.error || 'Unknown error.'}`);
    return;
  }
  console.log(`Current version: ${info.currentVersion}`);
  console.log(`Latest version: ${info.latestVersion || 'unknown'}`);
  if (info.status === 'available') console.log(`New version ${info.latestVersion} is available: ${info.releaseUrl}`);
  else console.log('impnlee Relay Deck is up to date.');
  console.log(`Automatic updates: ${info.autoUpdate ? 'on' : 'off'}`);
}

async function cmdUpdate(args, asJson) {
  const checkOnly = args.includes('--check');
  const port = configPort();
  let running = false;
  let currentVersion = APP_VERSION;
  try {
    const result = await api('GET', '/api/update', port);
    if (result.ok) {
      running = true;
      currentVersion = result.body.currentVersion || APP_VERSION;
    }
  } catch {
    // The server is not running. Use the offline path below.
  }

  if (running) {
    if (checkOnly) {
      const result = await api('POST', '/api/update/check', port, undefined, 30000);
      if (!result.ok) {
        console.error(result.body.error || `Update check failed (HTTP ${result.status}).`);
        return 1;
      }
      const info = result.body;
      if (asJson) console.log(JSON.stringify(info, null, 2));
      else printUpdateResult(info);
      return info.status === 'error' ? 1 : 0;
    }
    let result;
    try {
      result = await api('POST', '/api/update/install', port, { force: true }, 30000);
    } catch {
      console.error(`Cannot reach impnlee Relay Deck on port ${port}. Is it running?`);
      return 1;
    }
    if (!result.ok) {
      console.error(result.body.error || `Update failed (HTTP ${result.status}).`);
      return 1;
    }
    if (result.body.upToDate) {
      if (asJson) console.log(JSON.stringify({ ok: true, upToDate: true, currentVersion: result.body.currentVersion }));
      else console.log(`impnlee Relay Deck ${result.body.currentVersion} is up to date.`);
      return 0;
    }
    const targetVersion = result.body.latestVersion;
    if (!asJson) console.log(`Installing impnlee Relay Deck ${targetVersion}. Waiting for the restart...`);
    const deadline = Date.now() + 120000;
    await new Promise((resolve) => setTimeout(resolve, 2500));
    while (Date.now() < deadline) {
      try {
        const state = await api('GET', '/api/state', port, undefined, 4000);
        const version = state.body?.app?.version;
        if (state.ok && version && version !== currentVersion) {
          if (asJson) console.log(JSON.stringify({ ok: true, fromVersion: currentVersion, toVersion: version }));
          else console.log(`impnlee Relay Deck is running on version ${version}.`);
          return 0;
        }
      } catch {
        // The server is restarting.
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    console.error('The update was requested, but the server did not answer with a new version yet. Check run/relay.log.');
    return 1;
  }

  let release;
  try {
    release = await fetchLatestRelease();
  } catch (error) {
    console.error(`Update check failed: ${error.message}`);
    return 1;
  }
  const newer = compareVersions(release.version, APP_VERSION) > 0;
  const info = {
    status: newer ? 'available' : 'up-to-date',
    currentVersion: APP_VERSION,
    latestVersion: release.version,
    releaseUrl: release.pageUrl,
  };
  if (checkOnly || !newer) {
    if (asJson) console.log(JSON.stringify(info, null, 2));
    else printUpdateResult(info);
    return 0;
  }
  let staged;
  try {
    if (!asJson) console.log(`Downloading impnlee Relay Deck ${release.version}...`);
    staged = await downloadAndStageUpdate(release, { log: (line) => { if (!asJson) console.log(line); } });
  } catch (error) {
    console.error(`Update failed: ${error.message}`);
    return 1;
  }
  try {
    if (!asJson) console.log(`Checksum OK. Applying ${release.version} to ${ROOT}...`);
    applyUpdateFiles(staged.sourceDir, ROOT, { log: (line) => { if (!asJson) console.log(line); } });
  } catch (error) {
    console.error(`Update failed: ${error.message}`);
    return 1;
  } finally {
    fs.rmSync(staged.tempDir, { recursive: true, force: true });
  }
  if (asJson) console.log(JSON.stringify({ ok: true, installed: release.version, fromVersion: APP_VERSION, restarted: false }));
  else console.log(`impnlee Relay Deck ${release.version} is installed. Start or restart it to use the new version.`);
  return 0;
}

async function cmdRestart(asJson) {
  const currentPort = configPort();
  let result;
  try {
    result = await api('POST', '/api/restart', currentPort);
  } catch {
    console.error(`Cannot reach impnlee Relay Deck on port ${currentPort}. Is it running?`);
    return 1;
  }
  if (!result.ok) {
    console.error(result.body.error || `Restart failed (HTTP ${result.status}).`);
    return 1;
  }
  const targetPort = result.body.toPort || currentPort;
  const ready = await waitForHealth(targetPort, 40000);
  if (asJson) {
    console.log(JSON.stringify({ ok: ready, port: targetPort, fromPort: result.body.fromPort || currentPort }));
    return ready ? 0 : 1;
  }
  if (ready) {
    console.log(`impnlee Relay Deck is running on port ${targetPort}.`);
    return 0;
  }
  console.log(`impnlee Relay Deck did not answer on port ${targetPort} after the restart. Check run/relay.log.`);
  return 1;
}

async function cmdStop(asJson) {
  const port = configPort();
  let result;
  try {
    result = await api('POST', '/api/stop', port);
  } catch {
    console.error(`Cannot reach impnlee Relay Deck on port ${port}. Is it running?`);
    return 1;
  }
  if (!result.ok) {
    console.error(result.body.error || `Stop failed (HTTP ${result.status}).`);
    return 1;
  }
  if (asJson) console.log(JSON.stringify({ ok: true }));
  else console.log('impnlee Relay Deck stopped.');
  return 0;
}

async function cmdAutostart(arg, asJson) {
  if (arg !== 'on' && arg !== 'off') {
    const state = await getAutostartState();
    if (asJson) console.log(JSON.stringify(state, null, 2));
    else printAutostart(state);
    return 0;
  }
  const result = await setAutostart({ enabled: arg === 'on' });
  const state = await getAutostartState();
  if (asJson) {
    console.log(JSON.stringify({ ok: result.ok, error: result.error || null, autostart: state.enabled }, null, 2));
    return result.ok ? 0 : 1;
  }
  if (!result.ok) {
    console.error(result.error);
    return 1;
  }
  if (state.platform === 'windows') {
    console.log(arg === 'on' ? 'Autostart is on. impnlee Relay Deck starts when you sign in to Windows.' : 'Autostart is off. impnlee Relay Deck does not start when you sign in to Windows.');
  } else {
    console.log(arg === 'on' ? 'Autostart is on. impnlee Relay Deck starts when the server boots.' : 'Autostart is off. impnlee Relay Deck does not start when the server boots.');
  }
  return 0;
}

async function cmdService(args, asJson) {
  const action = args[1] || 'status';
  if (process.platform !== 'win32') {
    const message = 'The Windows service is available on Windows only.';
    if (asJson) console.log(JSON.stringify({ ok: false, error: message }));
    else console.error(message);
    return 1;
  }
  const log = asJson ? () => {} : (line) => console.log(line);
  const finish = (result, successMessage) => {
    if (!result.ok) {
      if (asJson) console.log(JSON.stringify({ ok: false, error: result.error }));
      else console.error(result.error);
      return 1;
    }
    if (asJson) {
      console.log(JSON.stringify({ ok: true }));
    } else if (successMessage) {
      console.log(successMessage);
    }
    return 0;
  };

  if (action === 'status') {
    const state = await getServiceState();
    if (asJson) console.log(JSON.stringify(state, null, 2));
    else printService(state);
    return 0;
  }
  if (action === 'install') {
    const result = await installService({ log });
    if (!result.ok) return finish(result);
    const removedShortcut = await clearWindowsStartupShortcut();
    const message = [
      'The Windows service is installed and running.',
      'It starts at boot, before sign-in, and restarts after a crash.',
      `Dashboard: http://localhost:${configPort()}`,
    ];
    if (removedShortcut) message.push('The Startup folder shortcut was removed so a second copy does not start at sign-in.');
    return finish(result, message.join('\n'));
  }
  if (action === 'uninstall') {
    const result = await uninstallService({ log });
    return finish(result, 'The Windows service is removed. Start impnlee Relay Deck with "npm run start-hidden" or turn on the Startup shortcut.');
  }
  if (action === 'start' || action === 'stop' || action === 'restart') {
    const result = await serviceControl(action, { log });
    return finish(result, `The Windows service is ${action === 'stop' ? 'stopped' : action === 'start' ? 'running' : 'restarted'}.`);
  }
  console.error(`Unknown service action: ${action}. Use status, install, uninstall, start, stop or restart.`);
  return 1;
}

async function ask(question) {
  if (!process.stdin.isTTY) return false;
  process.stdout.write(question);
  return new Promise((resolve) => {
    process.stdin.once('data', (data) => resolve(/^y(es)?$/i.test(String(data).trim())));
  });
}

async function cmdReboot(args, asJson) {
  const check = await canReboot();
  if (!check.allowed) {
    console.error(check.reason);
    return 1;
  }
  const autostart = await getAutostartState();
  if (!autostart.enabled) {
    console.error('Autostart is off. A reboot would leave impnlee Relay Deck off. Run "node cli.js autostart on" or "node cli.js service install" first.');
    return 1;
  }
  const serviceManaged = autostart.managedBy === 'service';
  let question;
  if (serviceManaged) {
    question = 'Reboot the computer now? Autostart is on through the Windows service, so impnlee Relay Deck starts again at boot. [y/N] ';
  } else if (autostart.platform === 'windows') {
    question = 'Reboot the computer now? Autostart is on, so impnlee Relay Deck starts again after you sign in to Windows. [y/N] ';
  } else {
    question = 'Reboot the server now? Autostart is on, so impnlee Relay Deck starts again by itself. [y/N] ';
  }
  const confirmed = args.includes('--yes') || (await ask(question));
  if (!confirmed) {
    if (!args.includes('--yes')) console.error('Reboot cancelled. Add --yes to skip the question.');
    return 1;
  }
  const result = await rebootHost();
  if (!result.ok) {
    console.error(result.error || 'Reboot failed. On Windows, run "shutdown /r /t 5" from a terminal.');
    return 1;
  }
  if (asJson) {
    console.log(JSON.stringify({ ok: true, rebooting: true }));
    return 0;
  }
  if (serviceManaged) console.log('Reboot started. impnlee Relay Deck starts again at boot.');
  else if (autostart.platform === 'windows') console.log('Reboot started. Sign in to Windows again to start impnlee Relay Deck.');
  else console.log('Reboot started. The dashboard goes offline now.');
  return 0;
}

async function main() {
  const args = process.argv.slice(2);
  const command = args[0];
  const asJson = args.includes('--json');

  if (!command || command === 'help' || command === '--help' || command === '-h') {
    console.log(HELP);
    return 0;
  }
  if (command === 'status') return cmdStatus(asJson);
  if (command === 'ip') return cmdIp(asJson);
  if (command === 'update') return cmdUpdate(args, asJson);

  if (command === 'latency') return cmdLatency(asJson);
  if (command === 'restart') return cmdRestart(asJson);
  if (command === 'stop') return cmdStop(asJson);
  if (command === 'autostart') return cmdAutostart(args[1], asJson);
  if (command === 'service') return cmdService(args, asJson);
  if (command === 'reboot') return cmdReboot(args, asJson);
  console.error(`Unknown command: ${command}\n`);
  console.error(HELP);
  return 1;
}

main().then((code) => process.exit(code)).catch((error) => {
  console.error(error.message);
  process.exit(1);
});
