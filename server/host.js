import { spawn } from 'node:child_process';
import { execFile } from 'node:child_process';
import fs from 'node:fs';

// Host control: reboot. Autostart (Startup folder shortcut and systemd enable)
// was removed. On Windows, the Windows service starts the server at boot.

const SYSTEMCTL = '/usr/bin/systemctl';
const SUDO = '/usr/bin/sudo';
const SUDOERS_FILE = '/etc/sudoers.d/relay-deck';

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

function isRoot() {
  return typeof process.getuid === 'function' && process.getuid() === 0;
}

/** Checks if the current user can reboot the machine. */
export async function canReboot() {
  if (process.platform === 'win32') return { allowed: true, reason: '' };
  if (process.platform === 'darwin') return { allowed: false, reason: 'Reboot is not available on macOS. Restart the computer yourself.' };
  if (!fs.existsSync('/run/systemd/system')) {
    return { allowed: false, reason: 'Reboot is not available on this system. Restart the computer yourself.' };
  }
  if (isRoot()) return { allowed: true, reason: '' };
  if (!fs.existsSync(SUDOERS_FILE)) {
    return { allowed: false, reason: 'Reboot is not allowed for this user. Restart the computer yourself.' };
  }
  const result = await run(SUDO, ['-n', '-l', SYSTEMCTL, 'reboot']);
  if (result.code === 0) return { allowed: true, reason: '' };
  return { allowed: false, reason: 'This user cannot reboot the server. Restart the computer yourself.' };
}

/** Starts a system reboot in the background. The caller checks canReboot() first. */
export async function rebootHost() {
  if (process.platform === 'win32') {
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
  if (process.platform === 'darwin') return { ok: false, error: 'Reboot is not available on macOS.' };
  try {
    const child = spawn(SUDO, ['-n', SYSTEMCTL, 'reboot'], { detached: true, stdio: 'ignore' });
    child.on('error', () => {});
    child.unref();
    return { ok: true };
  } catch {
    return { ok: false, error: 'Could not start the reboot command.' };
  }
}
