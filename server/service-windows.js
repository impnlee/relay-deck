// Windows service support. WinSW v2.12.0 wraps "node server\index.js" as a real
// Windows service: it starts at boot, before anyone signs in, and restarts after
// a crash. WinSW stops the server through "node cli.js stop" so the engine and
// the output processes stop cleanly.
// Linux uses systemd (see server/host.js). Other systems have no service here.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const IS_WINDOWS = process.platform === 'win32';
const WRAPPER_DIR = path.join(ROOT, 'bin', 'winsw');
export const SERVICE_ID = 'impnlee-relay-deck';
export const WRAPPER_EXE = path.join(WRAPPER_DIR, 'impnlee-relay-deck-service.exe');
const WRAPPER_XML = path.join(WRAPPER_DIR, 'impnlee-relay-deck-service.xml');
const WINSW_VERSION = 'v2.12.0';
const WINSW_URL = `https://github.com/winsw/winsw/releases/download/${WINSW_VERSION}/WinSW-x64.exe`;
const WINSW_SHA256 = '05b82d46ad331cc16bdc00de5c6332c1ef818df8ceefcd49c726553209b3a0da';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** True when this process was started by the Windows service wrapper. */
export function isWindowsServiceMode() {
  return IS_WINDOWS && process.env.RELAY_SERVICE === '1';
}

/** XML config for WinSW. Paths use the current node.exe so the service finds it under LocalSystem. */
export function renderServiceXml({ nodePath = process.execPath, root = ROOT } = {}) {
  const esc = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const serverScript = path.join(root, 'server', 'index.js');
  const cliScript = path.join(root, 'cli.js');
  const runDir = path.join(root, 'run');
  return `<?xml version="1.0" encoding="UTF-8"?>
<service>
  <id>${SERVICE_ID}</id>
  <name>impnlee Relay Deck</name>
  <description>Low-latency RTMP ingest for DJI Fly with NDI, SRT and browser outputs for vMix.</description>
  <executable>${esc(nodePath)}</executable>
  <startarguments>"${esc(serverScript)}"</startarguments>
  <stopexecutable>${esc(nodePath)}</stopexecutable>
  <stoparguments>"${esc(cliScript)}" stop</stoparguments>
  <workingdirectory>${esc(root)}</workingdirectory>
  <env name="RELAY_SERVICE" value="1"/>
  <startmode>Automatic</startmode>
  <onfailure action="restart" delay="5 sec"/>
  <resetfailure>1 hour</resetfailure>
  <stoptimeout>20 sec</stoptimeout>
  <logpath>${esc(runDir)}</logpath>
  <log mode="roll-by-size">
    <sizeThreshold>10240</sizeThreshold>
    <keepFiles>4</keepFiles>
  </log>
</service>
`;
}

function run(file, args, timeoutMs = 8000) {
  return new Promise((resolve) => {
    execFile(file, args, { timeout: timeoutMs, windowsHide: true, env: { ...process.env, LC_ALL: 'C' } }, (error, stdout, stderr) => {
      resolve({
        code: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
        out: String(stdout || '').trim(),
        err: String(stderr || '').trim(),
      });
    });
  });
}

async function waitFor(check, timeoutMs, intervalMs = 400) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await check()) return true;
    if (Date.now() >= deadline) return false;
    await sleep(intervalMs);
  }
}

/** Reads the service state from the Windows Service Control Manager. */
async function queryService() {
  if (!IS_WINDOWS) return { installed: false, running: false, state: 'unsupported' };
  const result = await run('sc.exe', ['query', SERVICE_ID]);
  if (result.code !== 0) return { installed: false, running: false, state: 'not-installed' };
  const match = /STATE\s*:\s*\d+\s+(\w+)/.exec(result.out);
  const state = match ? match[1].toUpperCase() : 'UNKNOWN';
  return { installed: true, running: state === 'RUNNING' || state === 'START_PENDING', state };
}

export async function getServiceState() {
  if (!IS_WINDOWS) {
    return { supported: false, installed: false, running: false, state: 'unsupported', serviceMode: false, wrapperFound: false };
  }
  const service = await queryService();
  return {
    supported: true,
    installed: service.installed,
    running: service.running,
    state: service.state,
    serviceMode: isWindowsServiceMode(),
    wrapperFound: fs.existsSync(WRAPPER_EXE),
  };
}

async function ensureWrapper(log) {
  if (fs.existsSync(WRAPPER_EXE)) {
    const current = crypto.createHash('sha256').update(fs.readFileSync(WRAPPER_EXE)).digest('hex');
    if (current === WINSW_SHA256) return;
  }
  log(`Downloading WinSW ${WINSW_VERSION} (the Windows service wrapper)...`);
  fs.mkdirSync(WRAPPER_DIR, { recursive: true });
  const response = await fetch(WINSW_URL, { redirect: 'follow', signal: AbortSignal.timeout(180000) });
  if (!response.ok) throw new Error(`Could not download WinSW: the server answered HTTP ${response.status}.`);
  const buffer = Buffer.from(await response.arrayBuffer());
  const hash = crypto.createHash('sha256').update(buffer).digest('hex');
  if (hash !== WINSW_SHA256) throw new Error('WinSW did not match the expected checksum. Try the command again.');
  const tempPath = `${WRAPPER_EXE}.tmp`;
  fs.writeFileSync(tempPath, buffer);
  fs.renameSync(tempPath, WRAPPER_EXE);
}

function runWrapper(args) {
  // The User Account Control prompt can stay open for a while. Wait up to 60 s.
  return spawnSync(WRAPPER_EXE, args, { cwd: ROOT, encoding: 'utf8', timeout: 60000, windowsHide: true });
}

const NOT_INSTALLED = 'The Windows service is not installed. Install it with "node cli.js service install".';
const NEED_ADMIN = 'Could not change the Windows service. Accept the User Account Control prompt, or run the terminal as Administrator.';

export async function installService({ log = () => {} } = {}) {
  if (!IS_WINDOWS) return { ok: false, error: 'The Windows service is available on Windows only.' };
  try {
    await ensureWrapper(log);
  } catch (error) {
    return { ok: false, error: error.message };
  }
  const current = await queryService();
  if (current.installed) {
    // Already installed: update the service so it runs from this folder and with this node.exe.
    log('The Windows service is already installed. Updating it to this folder...');
    if (current.running) {
      runWrapper(['stopwait']);
      await waitFor(async () => !(await queryService()).running, 25000);
    }
    if (fs.existsSync(WRAPPER_EXE)) {
      runWrapper(['uninstall']);
      await waitFor(async () => !(await queryService()).installed, 60000);
    }
    if ((await queryService()).installed) {
      const removed = await run('sc.exe', ['delete', SERVICE_ID]);
      if (removed.code === 0) await waitFor(async () => !(await queryService()).installed, 10000);
    }
    if ((await queryService()).installed) {
      return { ok: false, error: `Could not update the Windows service. ${NEED_ADMIN}` };
    }
  }
  fs.mkdirSync(WRAPPER_DIR, { recursive: true });
  fs.writeFileSync(WRAPPER_XML, renderServiceXml());
  log('Installing the Windows service. Accept the User Account Control prompt if Windows shows one.');
  runWrapper(['install']);
  const installed = await waitFor(async () => (await queryService()).installed, 60000);
  if (!installed) {
    return {
      ok: false,
      error: `Could not install the Windows service. ${NEED_ADMIN} The service file stays in bin\\winsw, so you can run the command again.`,
    };
  }
  log('Starting the Windows service...');
  runWrapper(['start']);
  const running = await waitFor(async () => (await queryService()).running, 25000);
  if (!running) {
    return {
      ok: false,
      error: 'The service is installed but did not start. Open Services (services.msc), select "impnlee Relay Deck" and start it. Then run "node cli.js service status".',
    };
  }
  applyFirewallRules({ log });
  return { ok: true };
}

export async function uninstallService({ log = () => {} } = {}) {
  if (!IS_WINDOWS) return { ok: false, error: 'The Windows service is available on Windows only.' };
  const current = await queryService();
  if (!current.installed) return { ok: false, error: NOT_INSTALLED };
  if (fs.existsSync(WRAPPER_EXE)) {
    if (current.running) {
      log('Stopping the Windows service...');
      runWrapper(['stopwait']);
      await waitFor(async () => !(await queryService()).running, 25000);
    }
    log('Removing the Windows service...');
    runWrapper(['uninstall']);
    await waitFor(async () => !(await queryService()).installed, 60000);
  }
  if ((await queryService()).installed) {
    // Fallback when the wrapper is missing or the command failed.
    const result = await run('sc.exe', ['delete', SERVICE_ID]);
    if (result.code === 0) await waitFor(async () => !(await queryService()).installed, 10000);
  }
  if ((await queryService()).installed) return { ok: false, error: `Could not remove the Windows service. ${NEED_ADMIN}` };
  removeFirewallRules({ log });
  return { ok: true };
}

/** start, stop or restart the installed service. */
export async function serviceControl(action, { log = () => {} } = {}) {
  if (!IS_WINDOWS) return { ok: false, error: 'The Windows service is available on Windows only.' };
  if (!['start', 'stop', 'restart'].includes(action)) return { ok: false, error: `Unknown service action: ${action}.` };
  if (!fs.existsSync(WRAPPER_EXE)) return { ok: false, error: NOT_INSTALLED };
  const current = await queryService();
  if (!current.installed) return { ok: false, error: NOT_INSTALLED };

  if (action === 'start') {
    if (!current.running) {
      log('Starting the Windows service...');
      runWrapper(['start']);
    }
    const running = await waitFor(async () => (await queryService()).running, 25000);
    return running ? { ok: true } : { ok: false, error: `The Windows service did not start. ${NEED_ADMIN}` };
  }
  if (action === 'stop') {
    if (current.running) {
      log('Stopping the Windows service...');
      runWrapper(['stopwait']);
    }
    const stopped = await waitFor(async () => !(await queryService()).running, 25000);
    return stopped ? { ok: true } : { ok: false, error: `The Windows service did not stop. ${NEED_ADMIN}` };
  }
  log('Restarting the Windows service...');
  runWrapper(['restart']);
  await sleep(800);
  const running = await waitFor(async () => (await queryService()).running, 30000);
  return running ? { ok: true } : { ok: false, error: `The Windows service did not restart. ${NEED_ADMIN}` };
}

/** Adds Windows Firewall rules for the server programs and ports. */
function applyFirewallRules({ log = () => {} } = {}) {
  const script = path.join(ROOT, 'scripts', 'firewall.ps1');
  if (!IS_WINDOWS || !fs.existsSync(script)) return;
  log('Opening Windows Firewall for LAN clients. Accept the User Account Control prompt if Windows shows one.');
  try {
    const result = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-NoPause', '-Quiet'], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 120000,
      windowsHide: true,
    });
    if (result.status !== 0) {
      log('Firewall rules were not added. Run "node cli.js firewall" from a terminal and accept the prompt.');
    }
  } catch {
    log('Firewall rules were not added. Run "node cli.js firewall" from a terminal and accept the prompt.');
  }
}

/** Removes the firewall rules that applyFirewallRules() added. */
function removeFirewallRules({ log = () => {} } = {}) {
  const script = path.join(ROOT, 'scripts', 'firewall.ps1');
  if (!IS_WINDOWS || !fs.existsSync(script)) return;
  log('Removing the Windows Firewall rules...');
  try {
    spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Remove', '-NoPause', '-Quiet'], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 120000,
      windowsHide: true,
    });
  } catch {
    // Best effort: the service is already removed.
  }
}

/**
 * Kills MediaMTX or FFmpeg processes left in this folder's bin directory by a
 * previous hard stop. Runs when the Windows service starts, before the engine.
 */
export function cleanupServiceChildren() {
  if (!IS_WINDOWS) return;
  const binDir = path.join(ROOT, 'bin');
  const psBin = `'${binDir.replace(/'/g, "''")}'`;
  const script = [
    `$bin = ${psBin}`,
    "$names = 'mediamtx.exe','ffmpeg.exe','rtmp2ndi.exe','ndistreamer.exe'",
    'Get-CimInstance Win32_Process | Where-Object { $_.Name -in $names -and $_.ExecutablePath -and $_.ExecutablePath.StartsWith($bin, [System.StringComparison]::OrdinalIgnoreCase) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }',
  ].join('; ');
  try {
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], {
      stdio: 'ignore',
      timeout: 15000,
      windowsHide: true,
    });
  } catch {
    // Best effort only. A stale process fails to bind its port and shows in the log.
  }
}
