#!/usr/bin/env node
// impnlee Relay Deck command line. Usage: node cli.js <command> [args]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './server/config.js';
import { canReboot, getAutostartState, isSystemdHost, rebootHost, setAutostart } from './server/host.js';

const ROOT = path.resolve(fileURLToPath(new URL('.', import.meta.url)));
const CONFIG_FILE = path.resolve(process.env.CONFIG_FILE || path.join(ROOT, 'data', 'config.json'));

const HELP = `impnlee Relay Deck command line

Usage: node cli.js <command> [options]

Commands:
  status              Show the dashboard address and server state.
  restart             Restart impnlee Relay Deck on the saved server port.
  stop                Stop impnlee Relay Deck.
  latency             Check the settings that add delay to the streams.
  autostart           Show if impnlee Relay Deck starts at boot.
  autostart on|off    Turn autostart at boot on or off.
  reboot              Reboot the server (asks for a password if needed).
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
  console.log(`Autostart: ${label} (systemd unit ${'relay-deck.service'})`);
  if (state.needsSetup) {
    console.log('Setup needed: run "bash scripts/install-autostart.sh" once on the server.');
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
  console.log(`Autostart is ${arg}. impnlee Relay Deck will ${arg === 'on' ? '' : 'not '}start when the server boots.`);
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
  if (!isSystemdHost()) {
    console.error('This machine does not use systemd, so the reboot command is not available.');
    return 1;
  }
  const autostart = await getAutostartState();
  if (!autostart.enabled) {
    console.error('Autostart is off. A reboot would leave impnlee Relay Deck off. Run "node cli.js autostart on" first.');
    return 1;
  }
  const confirmed = args.includes('--yes') || (await ask('Reboot the server now? Autostart is on, so impnlee Relay Deck starts again by itself. [y/N] '));
  if (!confirmed) {
    if (!args.includes('--yes')) console.error('Reboot cancelled. Add --yes to skip the question.');
    return 1;
  }
  const result = await rebootHost();
  if (!result.ok) {
    console.error(result.error || 'Reboot failed. Run "sudo systemctl reboot", or add the sudo rule with scripts/install-autostart.sh.');
    return 1;
  }
  if (asJson) console.log(JSON.stringify({ ok: true, rebooting: true }));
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
