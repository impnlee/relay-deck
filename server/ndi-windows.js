// Windows NDI sender: RTMP2NDI from the NDI Starter Pack.
// MediaMTX does not send NDI itself. This worker starts rtmp2ndi.exe once for
// the active path, then forwards the local RTMP path to it with FFmpeg copy.
// RTMP2NDI names the NDI source after the RTMP stream key, so the key is
// "<source name> <path tag>". vMix lists it as "<computer name> (<key>)".
import fs from 'node:fs';
import { spawn } from 'node:child_process';

const NDI_PORT = 19350;
const RETRY_MAX_MS = 5000;

export class WindowsNdiSender {
  constructor({ binPath, ffmpegBin, ffmpegAvailable, onLog = () => {} }) {
    this.binPath = binPath;
    this.ffmpegBin = ffmpegBin;
    this.ffmpegAvailable = ffmpegAvailable;
    this.onLog = onLog;
    this.sender = null;
    this.forward = null;
    this.error = null;
    this.failures = 0;
    this.retryAt = 0;
    this.currentKey = '';
    this.want = { name: '', activePath: '', rtmpPort: 0 };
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

  _alive(proc) {
    return Boolean(proc && !proc.stopping && proc.child && proc.child.exitCode === null && proc.child.signalCode === null);
  }

  status() {
    const alive = this._alive(this.sender);
    return {
      alive,
      pid: alive ? this.sender.pid : null,
      startedAt: alive ? this.sender.startedAt : 0,
      error: this.error,
      binaryFound: this.binaryExists,
    };
  }

  _kill(proc, quiet = true) {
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
    if (!quiet) this.onLog('NDI sender stopped.');
  }

  stop() {
    this._kill(this.forward);
    this._kill(this.sender);
    this.forward = null;
    this.sender = null;
  }

  _spawn(file, args, label) {
    let child;
    try {
      child = spawn(file, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (error) {
      this.error = `Could not start ${label}: ${error.message}`;
      this.onLog(this.error);
      return null;
    }
    const proc = { child, pid: child.pid || null, startedAt: Date.now(), stopping: false, lastError: null };
    const onText = (chunk) => {
      const text = String(chunk).trim();
      if (!text) return;
      if (/error|failed|denied|cannot|unable|invalid|not found|refused/i.test(text)) {
        proc.lastError = text.slice(0, 240);
        this.onLog(`${label}: ${proc.lastError}`);
      }
    };
    child.stdout?.on('data', onText);
    child.stderr?.on('data', onText);
    child.once('error', (error) => {
      proc.stopping = true;
      proc.lastError = `${label} could not start: ${error.message}`;
      this.onLog(proc.lastError);
    });
    child.once('close', (code) => {
      if (proc.stopping) return;
      if (this.sender === proc) this.sender = null;
      if (this.forward === proc) this.forward = null;
      const detail = proc.lastError || `${label} stopped (exit code ${code ?? 'unknown'}).`;
      this.onLog(detail);
      this.failures += 1;
      const delay = Math.min(RETRY_MAX_MS, 1000 * 2 ** Math.min(this.failures - 1, 2));
      this.retryAt = Date.now() + delay;
      // A forward that fails once can be rtmp2ndi still opening its port. Show
      // the error after a second failure, or at once when the sender itself stops.
      if (this.failures >= 2 || !this._alive(this.sender)) this.error = detail;
    });
    return proc;
  }

  _startSender() {
    // Low-latency RTMP server: NDI delay 0 ms (the default). The FFmpeg copy
    // below keeps the original video and audio timestamps.
    this.sender = this._spawn(this.binPath, ['--port', String(NDI_PORT), '--delay', '0'], 'NDI sender (rtmp2ndi)');
  }

  _startForward() {
    if (!this.ffmpegAvailable) {
      this.error = 'FFmpeg is missing, so impnlee Relay Deck cannot send the stream to the NDI sender.';
      return;
    }
    const { name, activePath, rtmpPort } = this.want;
    const pathTag = activePath.replace(/\//g, '_');
    const streamKey = `${name} ${pathTag}`;
    const input = `rtmp://127.0.0.1:${rtmpPort}/${activePath}`;
    const output = `rtmp://127.0.0.1:${NDI_PORT}/live/${streamKey}`;
    // Low-latency copy: no input buffer, live RTMP, no interleave wait and no
    // Nagle delay. The 3 s probe window spans a keyframe interval, so FFmpeg
    // keeps the video even when the first keyframe is late. Frame-rate probing
    // is off, so the forward starts as soon as it has the codec parameters.
    const args = [
      '-hide_banner',
      '-loglevel', 'error',
      '-nostdin',
      '-fflags', 'nobuffer',
      '-analyzeduration', '3000000',
      '-probesize', '3000000',
      '-fpsprobesize', '0',
      '-rtmp_buffer', '0',
      '-rtmp_live', 'live',
      '-i', input,
      '-c', 'copy',
      '-f', 'flv',
      '-flvflags', 'no_duration_filesize',
      '-max_interleave_delta', '0',
      '-flush_packets', '1',
      '-tcp_nodelay', '1',
      output,
    ];
    this.forward = this._spawn(this.ffmpegBin, args, 'NDI forward');
  }

  /**
   * Starts, stops or restarts the sender so it matches the NDI config and the active path.
   * Called again from the server poll loop, so a dead forward or sender restarts by itself.
   */
  reconcile({ enabled, name, activePath, rtmpPort }) {
    const wanted = enabled && activePath ? `${name}\u0000${activePath}\u0000${rtmpPort}` : '';
    this.want = { name, activePath: activePath || '', rtmpPort };
    if (wanted !== this.currentKey) {
      this.stop();
      this.currentKey = wanted;
      this.error = null;
      this.failures = 0;
      this.retryAt = 0;
    }

    const result = () => ({ error: this.error || null, binaryFound: this.binaryExists });
    if (!wanted) return result();
    if (!this.binaryExists) {
      this.error = `The NDI sender rtmp2ndi.exe is missing at ${this.binPath}. Run "npm run setup-ndi" once, or set RTMP2NDI_PATH.`;
      return result();
    }
    if (Date.now() < this.retryAt) return result();

    const senderAlive = this._alive(this.sender);
    const forwardAlive = this._alive(this.forward);
    if (senderAlive && forwardAlive) {
      this.error = null;
      this.failures = 0;
      return result();
    }
    if (senderAlive && !this.ffmpegAvailable) return result();

    if (!senderAlive) {
      this._kill(this.forward);
      this.forward = null;
      this.error = null;
      this._startSender();
      if (!this.sender) return result();
      this._startForward();
      this.onLog(`NDI sender started with source name "${name}" (port ${NDI_PORT}).`);
    } else if (!forwardAlive) {
      // rtmp2ndi is up. The previous forward stopped, for example because the
      // port was not open yet. Try again.
      this.forward = null;
      this._startForward();
    }
    return result();
  }
}
