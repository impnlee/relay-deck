// Windows NDI sender: RTMP2NDI from the NDI Starter Pack.
// MediaMTX does not send NDI itself. This worker starts rtmp2ndi.exe once for
// the active path, then forwards the local RTMP path to it with FFmpeg copy.
// RTMP2NDI names the NDI source after the RTMP stream key, so the key is
// "<source name> <path tag>". vMix lists it as "<computer name> (<key>)".
import fs from 'node:fs';
import { spawn } from 'node:child_process';

const NDI_PORT = 19350;

export class WindowsNdiSender {
  constructor({ binPath, ffmpegBin, ffmpegAvailable, onLog = () => {} }) {
    this.binPath = binPath;
    this.ffmpegBin = ffmpegBin;
    this.ffmpegAvailable = ffmpegAvailable;
    this.onLog = onLog;
    this.sender = null;
    this.forward = null;
    this.error = null;
    this.retryAt = 0;
    this.failures = 0;
    this.currentKey = '';
  }

  get binaryExists() {
    return fs.existsSync(this.binPath);
  }

  reset() {
    this.stop();
    this.currentKey = '';
    this.error = null;
    this.failures = 0;
    this.retryAt = 0;
  }

  status() {
    const alive = Boolean(this.sender && !this.sender.stopping && this.sender.child.exitCode === null);
    return {
      alive,
      pid: alive ? this.sender.pid : null,
      startedAt: alive ? this.sender.startedAt : 0,
      error: this.error,
      binaryFound: this.binaryExists,
    };
  }

  _kill(proc, label) {
    if (!proc) return;
    proc.stopping = true;
    if (proc.pid) {
      try {
        const killer = spawn('taskkill.exe', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
        killer.on('error', () => {});
      } catch {
        // taskkill is not available. Fall back to child.kill below.
      }
    }
    try {
      proc.child.kill();
    } catch {
      // The process already ended.
    }
    this.onLog(`${label} stopped.`);
  }

  stop() {
    this._kill(this.forward, 'NDI forward');
    this._kill(this.sender, 'NDI sender');
    this.forward = null;
    this.sender = null;
  }

  _spawn(file, args, label) {
    let child;
    try {
      child = spawn(file, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (error) {
      this.error = `Could not start ${label}: ${error.message}`;
      return null;
    }
    const proc = { child, pid: child.pid || null, startedAt: Date.now(), stopping: false };
    child.stderr?.on('data', (chunk) => {
      const line = String(chunk).trim();
      if (line && /error|failed|denied|cannot|unable|invalid|not found/i.test(line)) {
        this.error = line.slice(0, 240);
        this.onLog(`${label}: ${this.error}`);
      }
    });
    child.once('error', (error) => {
      proc.stopping = true;
      this.error = `Could not start ${label}: ${error.message}`;
      this.onLog(this.error);
    });
    child.once('close', (code) => {
      if (proc.stopping) return;
      this.error = `${label} stopped (exit code ${code ?? 'unknown'}).`;
      this.onLog(this.error);
      this.failures += 1;
      this.retryAt = Date.now() + Math.min(15000, 1500 * 2 ** Math.min(this.failures - 1, 3));
    });
    return proc;
  }

  /**
   * Starts, stops or restarts the sender so it matches the NDI config and the active path.
   */
  reconcile({ enabled, name, activePath, rtmpPort }) {
    const wanted = enabled && activePath ? `${name}\u0000${activePath}\u0000${rtmpPort}` : '';
    if (wanted === this.currentKey) return { error: this.error || null, binaryFound: this.binaryExists };

    this.stop();
    this.currentKey = wanted;
    this.error = null;
    this.failures = 0;
    this.retryAt = 0;
    const result = (binaryFound) => ({
      error: this.error || null,
      binaryFound,
    });
    if (!wanted) return result(this.binaryExists);
    if (!this.binaryExists) {
      this.error = `The NDI sender rtmp2ndi.exe is missing at ${this.binPath}. Run "npm run setup-ndi" once, or set RTMP2NDI_PATH.`;
      return result(false);
    }

    const pathTag = activePath.replace(/\//g, '_');
    const streamKey = `${name} ${pathTag}`;
    this.sender = this._spawn(this.binPath, ['--port', String(NDI_PORT), '--delay', '0'], 'NDI sender (rtmp2ndi)');
    if (!this.sender) return result(true);
    if (this.ffmpegAvailable) {
      const url = `rtmp://127.0.0.1:${NDI_PORT}/live/${streamKey}`;
      const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-fflags', 'nobuffer', '-i', `rtmp://127.0.0.1:${rtmpPort}/${activePath}`, '-c', 'copy', '-f', 'flv', url];
      this.forward = this._spawn(this.ffmpegBin, args, 'NDI forward');
    } else {
      this.error = 'FFmpeg is missing, so impnlee Relay Deck cannot send the stream to the NDI sender.';
    }
    this.onLog(`NDI sender started with source name "${name}" (port ${NDI_PORT}).`);
    return result(true);
  }
}
