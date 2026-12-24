import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Host controls: start at logon and reboot.
// Linux uses a systemd unit and the narrow sudo rules from scripts/install-autostart.sh.
// Windows uses the Startup folder and the hidden launcher scripts/start-hidden.vbs.
// Other systems have no autostart or reboot control.

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const IS_WINDOWS = process.platform === 'win32';
const IS_MAC = process.platform === 'darwin';

export const SERVICE_NAME = 'relay-deck.service';
const SYSTEMCTL = '/usr/bin/systemctl';
const SUDO = '/usr/bin/sudo';
const SUDOERS_FILE = '/etc/sudoers.d/relay-deck';
const SERVICE_FILE = `/etc/systemd/system/${SERVICE_NAME}`;
const INSTALL_HINT = 'Run "bash scripts/install-autostart.sh" once on the server to set up autostart.';
const WINDOWS_SCRIPT = path.join(ROOT, 'scripts', 'start-hidden.vbs');

function run(file, args, timeoutMs = 15000, options = {}) {
  return new Promise((resolve) => {
    execFile(file, args, { timeout: timeoutMs, env: { ...process.env, LC_ALL: 'C' }, ...options }, (error, stdout, stderr) => {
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

function unsupportedMessage() {
  return 'Autostart and reboot are available on Windows and on Linux with systemd only.';
}

function hasSudoRule() {
  return fs.existsSync(SUDOERS_FILE);
}

async function rootSystemctl(args) {
  return isRoot() ? run(SYSTEMCTL, args) : run(SUDO, ['-n', SYSTEMCTL, ...args]);
}

// --- Windows: Startup folder shortcut -------------------------------------------------

function windowsStartupDir() {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  return path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
}

function windowsShortcutPath() {
  return path.join(windowsStartupDir(), 'impnlee Relay Deck.lnk');
}

function windowsStartMenuDir() {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  return path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs');
}

function windowsStartMenuLink() {
  return path.join(windowsStartMenuDir(), 'impnlee Relay Deck.lnk');
}

/** Creates or deletes the shortcut in the current user's Startup folder. */
async function setWindowsShortcut(enabled) {
  const link = windowsShortcutPath();
  if (!enabled) {
    try {
      if (fs.existsSync(link)) fs.rmSync(link, { force: true });
      // The Start Menu shortcut stays: it starts the server by hand, not at sign-in.
      return { ok: true };
    } catch (error) {
      return { ok: false, error: `Could not turn off autostart: ${error.message}` };
    }
  }
  if (!fs.existsSync(WINDOWS_SCRIPT)) {
    return { ok: false, error: `The launcher ${WINDOWS_SCRIPT} is missing. Run "npm run setup" again.` };
  }
  try {
    fs.mkdirSync(windowsStartupDir(), { recursive: true });
  } catch (error) {
    return { ok: false, error: `Could not open the Startup folder: ${error.message}` };
  }
  const wscript = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'wscript.exe');
  const target = fs.existsSync(wscript) ? wscript : 'wscript.exe';
  const args = ['//B', '//Nologo', WINDOWS_SCRIPT];
  const makeLink = (shortcut, style) => [
    '$ws = New-Object -ComObject WScript.Shell',
    `$s = $ws.CreateShortcut(${JSON.stringify(shortcut)})`,
    `$s.TargetPath = ${JSON.stringify(target)}`,
    `$s.Arguments = ${JSON.stringify(args.join(' '))}`,
    `$s.WorkingDirectory = ${JSON.stringify(ROOT)}`,
    "$s.Description = 'impnlee Relay Deck'",
    `$s.WindowStyle = ${style}`,
    '$s.Save()',
  ].join('; ');
  // One shortcut in the Startup folder starts it at sign-in. A second in the
  // Start Menu app list lets the user start the background server by hand.
  const ps = [makeLink(link, 7), makeLink(windowsStartMenuLink(), 7)].join('; ');
  try {
    fs.mkdirSync(windowsStartMenuDir(), { recursive: true });
  } catch {
    // The Start Menu shortcut is a convenience only.
  }
  const result = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps], 20000);
  if (result.code !== 0 || !fs.existsSync(link)) {
    return { ok: false, error: `Could not create the Startup shortcut: ${result.err || result.out || 'PowerShell failed.'}` };
  }
  return { ok: true };
}

function windowsState() {
  const installed = fs.existsSync(WINDOWS_SCRIPT);
  const enabled = fs.existsSync(windowsShortcutPath());
  return {
    supported: true,
    platform: 'windows',
    installed,
    enabled,
    canEnable: installed,
    needsSetup: !installed,
    reason: '',
    hint: 'Autostart uses a shortcut in the Startup folder. It starts impnlee Relay Deck when this user signs in to Windows, not at the Windows lock screen. If you reboot from the dashboard, sign in again so it starts.',
  };
}

// --- Public API -----------------------------------------------------------------------

export async function getAutostartState() {
  if (IS_WINDOWS) return windowsState();
  const state = {
    supported: false,
    platform: 'other',
    installed: false,
    enabled: false,
    canEnable: false,
    needsSetup: false,
    reason: '',
    hint: '',
  };
  if (IS_MAC) {
    state.reason = 'Autostart and reboot are not available on macOS. Start impnlee Relay Deck with "npm start".';
    return state;
  }
  if (!isSystemdHost()) {
    state.reason = noSystemdMessage();
    return state;
  }
  state.platform = 'systemd';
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

/** Checks if the current user can reboot the machine. */
export async function canReboot() {
  if (IS_WINDOWS) return { allowed: true, reason: '' };
  if (IS_MAC) return { allowed: false, reason: 'Reboot is not available on macOS. Restart the computer yourself.' };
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
  if (IS_WINDOWS) return setWindowsShortcut(enabled);
  const state = await getAutostartState();
  if (!state.supported) return { ok: false, error: IS_MAC ? state.reason : noSystemdMessage() };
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
  if (IS_WINDOWS) {
    try {
      const child = spawn('shutdown.exe', ['/r', '/t', '5', '/c', 'impnlee Relay Deck'], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
      child.on('error', () => {});
      child.unref();
      return { ok: true };
    } catch {
      return { ok: false, error: 'Could not start the reboot command.' };
    }
  }
  if (IS_MAC) return { ok: false, error: 'Reboot is not available on macOS.' };
  try {
    const child = spawn(SUDO, ['-n', SYSTEMCTL, 'reboot'], { detached: true, stdio: 'ignore' });
    child.on('error', () => {});
    child.unref();
    return { ok: true };
  } catch {
    return { ok: false, error: 'Could not start the reboot command.' };
  }
}

export function installHint() {
  if (IS_WINDOWS) return '';
  return INSTALL_HINT;
}
