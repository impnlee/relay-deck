import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';

// Host controls: systemd autostart unit and system reboot.
// The dashboard runs as a normal user, so root commands use "sudo -n" with
// the narrow rules from scripts/install-autostart.sh.

export const SERVICE_NAME = 'relay-deck.service';
const SYSTEMCTL = '/usr/bin/systemctl';
const SUDO = '/usr/bin/sudo';
const SUDOERS_FILE = '/etc/sudoers.d/relay-deck';
const SERVICE_FILE = `/etc/systemd/system/${SERVICE_NAME}`;
const INSTALL_HINT = 'Run "bash scripts/install-autostart.sh" once on the server to set up autostart.';

function run(file, args, timeoutMs = 15000) {
  return new Promise((resolve) => {
    execFile(file, args, { timeout: timeoutMs, env: { ...process.env, LC_ALL: 'C' } }, (error, stdout, stderr) => {
      resolve({
        code: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
        out: String(stdout || '').trim(),
        err: String(stderr || '').trim(),
      });
    });
  });
}

export function isSystemdHost() {
  return process.platform === 'linux' && fs.existsSync('/run/systemd/system');
}

export function isRoot() {
  return typeof process.getuid === 'function' && process.getuid() === 0;
}

function noSystemdMessage() {
  return 'This machine does not use systemd, so autostart is not available.';
}

function hasSudoRule() {
  return fs.existsSync(SUDOERS_FILE);
}

async function rootSystemctl(args) {
  return isRoot() ? run(SYSTEMCTL, args) : run(SUDO, ['-n', SYSTEMCTL, ...args]);
}

export async function getAutostartState() {
  const state = {
    supported: false,
    installed: false,
    enabled: false,
    canEnable: false,
    needsSetup: false,
    reason: '',
    hint: '',
  };
  if (!isSystemdHost()) {
    state.reason = noSystemdMessage();
    return state;
  }
  state.supported = true;
  state.installed = fs.existsSync(SERVICE_FILE);
  state.canEnable = isRoot() || hasSudoRule();
  state.needsSetup = !state.canEnable;
  if (state.installed) {
    const result = await run(SYSTEMCTL, ['is-enabled', SERVICE_NAME]);
    state.enabled = result.code === 0;
  }
  return state;
}

/** Checks if the current user can run "systemctl reboot" without a password. */
export async function canReboot() {
  if (!isSystemdHost()) return { allowed: false, reason: noSystemdMessage() };
  if (isRoot()) return { allowed: true, reason: '' };
  if (!hasSudoRule()) {
    return {
      allowed: false,
      reason: `Reboot is not set up on this machine. ${INSTALL_HINT}`,
    };
  }
  const result = await run(SUDO, ['-n', '-l', SYSTEMCTL, 'reboot']);
  if (result.code === 0) return { allowed: true, reason: '' };
  return { allowed: false, reason: `This user cannot reboot the server. ${INSTALL_HINT}` };
}

export async function setAutostart({ enabled }) {
  const state = await getAutostartState();
  if (!state.supported) return { ok: false, error: noSystemdMessage() };
  if (!state.canEnable) {
    return { ok: false, error: `Autostart is not set up on this machine. ${INSTALL_HINT}` };
  }
  if (enabled && !state.installed) {
    return { ok: false, error: `The ${SERVICE_NAME} file is missing. ${INSTALL_HINT}` };
  }
  const result = await rootSystemctl([enabled ? 'enable' : 'disable', SERVICE_NAME]);
  if (result.code !== 0) {
    const detail = result.err || result.out || 'systemctl failed.';
    return { ok: false, error: `Could not ${enabled ? 'enable' : 'disable'} autostart: ${detail}` };
  }
  return { ok: true };
}

/** Starts a system reboot in the background. The caller checks canReboot() first. */
export async function rebootHost() {
  try {
    const child = spawn(SUDO, ['-n', SYSTEMCTL, 'reboot'], { detached: true, stdio: 'ignore' });
    child.on('error', () => {});
    child.unref();
    return { ok: true };
  } catch {
    return { ok: false, error: 'Could not start the reboot command.' };
  }
}
