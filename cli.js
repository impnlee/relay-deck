#!/usr/bin/env node
// impnlee Relay Deck command line. Usage: node cli.js <command> [args]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './server/config.js';
import { canReboot, getAutostartState, installHint, rebootHost, setAutostart } from './server/host.js';

const ROOT = path.resolve(fileURLToPath(new URL('.', import.meta.url)));
const CONFIG_FILE = path.resolve(process.env.CONFIG_FILE || path.join(ROOT, 'data', 'config.json'));

const HELP = `impnlee Relay Deck command line

Usage: node cli.js <command> [options]

Commands:
  status              Show the dashboard address and server state.
  restart             Restart impnlee Relay Deck on the saved server port.
  stop                Stop impnlee Relay Deck.
  latency             Check the settings that add delay to the streams.
  autostart           Show if impnlee Relay Deck starts again after a restart.
  autostart on|off    Turn autostart on or off.
  reboot              Reboot the computer. Asks first.
  help                Show this help.

Options:
  --json              Print machine-readable JSON (status, autostart, reboot).
  --yes               Do not ask before reboot.
`;

function configPort() {
  const config = loadConfig(CONFIG_FILE, process.env.PORT ? { dashboardPort: Number(process.env.PORT) } : {});
  const envPort = Number(process.env.PORT);
  return Number.isInteger(envPort) && envPort >= 1024 && envPort <= 65535 ? envPort : config.serverPort;
}

async function api(method, pathname, port) {
  const host = process.env.HOST && process.env.HOST !== '0.0.0.0' ? process.env.HOST : '127.0.0.1';
  const url = `http://${host}:${port}${pathname}`;
  const response = await fetch(url, { method, signal: AbortSignal.timeout(6000) });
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

function printAutostart(state) {
  if (!state.supported) {
    console.log(`Autostart: not available. ${state.reason}`);
    return;
  }
  const label = state.enabled ? 'on' : 'off';
  const where = state.platform === 'windows' ? 'Startup folder shortcut' : `systemd unit ${'relay-deck.service'}`;
  console.log(`Autostart: ${label} (${where})`);
  if (state.hint) console.log(state.hint);
  if (state.needsSetup && state.platform !== 'windows') {
    console.log(`Setup needed: ${installHint()}`);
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
  const info = {
    root: ROOT,
    host: os.hostname(),
    dashboard: `http://${os.hostname()}:${port}`,
    online,
    engineOnline: Boolean(health?.engineOnline),
    autostart: autostart.enabled,
    autostartSupported: autostart.supported,
    autostartSetupNeeded: autostart.needsSetup,
    rebootAllowed: reboot.allowed,
  };
  if (asJson) {
    console.log(JSON.stringify(info, null, 2));
    return 0;
  }
  console.log(`impnlee Relay Deck in ${ROOT}`);
  console.log(`Dashboard: http://${os.hostname()}:${port} (${online ? 'running' : 'not reachable'})`);
  printAutostart(autostart);
  if (!reboot.allowed) console.log(`Reboot: ${reboot.reason}`);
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
  const ready = await waitForHealth(targetPort, 30000);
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
  const when = state.platform === 'windows' ? 'starts when you sign in to Windows' : 'starts when the server boots';
  console.log(`Autostart is ${arg}. impnlee Relay Deck ${arg === 'on' ? when : `does not ${when}`}.`);
  return 0;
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
    console.error('Autostart is off. A reboot would leave impnlee Relay Deck off. Run "node cli.js autostart on" first.');
    return 1;
  }
  const question =
    autostart.platform === 'windows'
      ? 'Reboot the computer now? Autostart is on, so impnlee Relay Deck starts again after you sign in to Windows. [y/N] '
      : 'Reboot the server now? Autostart is on, so impnlee Relay Deck starts again by itself. [y/N] ';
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
  if (asJson) console.log(JSON.stringify({ ok: true, rebooting: true }));
  else console.log(autostart.platform === 'windows' ? 'Reboot started. Sign in to Windows again to start impnlee Relay Deck.' : 'Reboot started. The dashboard goes offline now.');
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
  if (command === 'latency') return cmdLatency(asJson);
  if (command === 'restart') return cmdRestart(asJson);
  if (command === 'stop') return cmdStop(asJson);
  if (command === 'autostart') return cmdAutostart(args[1], asJson);
  if (command === 'reboot') return cmdReboot(args, asJson);
  console.error(`Unknown command: ${command}\n`);
  console.error(HELP);
  return 1;
}

main().then((code) => process.exit(code)).catch((error) => {
  console.error(error.message);
  process.exit(1);
});
