import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { execFileSync, spawn } from 'node:child_process';
import { BROWSER_PATH, RTSP_LOCAL_PORT } from './mediamtx.js';
import { WindowsNdiSender } from './ndi-windows.js';

const IS_WINDOWS = process.platform === 'win32';
const EXE = IS_WINDOWS ? '.exe' : '';
const localRtmp = (port) => `rtmp://127.0.0.1:${port}`;
const LOCAL_RTSP = `rtsp://127.0.0.1:${RTSP_LOCAL_PORT}/${BROWSER_PATH}`;

function readLines(stream, onLine) {
  if (!stream) return;
  readline.createInterface({ input: stream }).on('line', onLine);
}

/** Best-effort check for a system NDI runtime. The sender process is the final authority. */
export function findNdiRuntime() {
  const dirs = [
    process.env.NDI_RUNTIME_DIR_V6,
    process.env.NDI_RUNTIME_DIR_V5,
    process.env.NDI_RUNTIME_DIR,
    ...(process.env.LD_LIBRARY_PATH || '').split(':'),
    ...(process.env.PATH || '').split(path.delimiter),
    ...(IS_WINDOWS ? ['C:\\Program Files\\NDI', 'C:\\Program Files\\NDI\\NDI 6 Runtime', 'C:\\Program Files\\NDI\\NDI 6 Runtime\\v6'] : []),
    '/usr/local/lib',
    '/usr/lib/x86_64-linux-gnu',
    '/lib/x86_64-linux-gnu',
    '/opt/ndi',
    '/opt/ndi/lib',
    '/opt/ndi/NDI SDK for Linux/lib/x86_64-linux-gnu',
  ].filter(Boolean);

  for (const dir of dirs) {
    try {
      if (fs.readdirSync(dir).some((file) => /^libndi\.so|^Processing\.NDI\.Lib.*\.dll$/i.test(file))) return true;
    } catch {
      // Directory is not readable or does not exist.
    }
  }

  if (IS_WINDOWS) return false;

  try {
    const output = execFileSync('ldconfig', ['-p'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    if (/libndi\.so/.test(output)) return true;
  } catch {
    // ldconfig is not available on this machine.
  }
  return false;
}

export class OutputManager {
  constructor({ binDir, onLog = () => {} }) {
    this.binDir = binDir;
    this.onLog = onLog;

    this.ndiBin = process.env.NDISTREAMER_PATH || path.join(binDir, `ndistreamer${EXE}`);
    this.ffmpegBin = path.resolve(process.env.FFMPEG_PATH || path.join(binDir, `ffmpeg${EXE}`));
    this.ndiBinaryExists = fs.existsSync(this.ndiBin);
    this.ffmpegAvailable = fs.existsSync(this.ffmpegBin);
    // Windows NDI sender: RTMP2NDI from the NDI Starter Pack (see server/ndi-windows.js).
    this.windowsNdi = IS_WINDOWS
      ? new WindowsNdiSender({
          binPath: process.env.RTMP2NDI_PATH || path.join(binDir, 'rtmp2ndi', 'rtmp2ndi.exe'),
          ffmpegBin: this.ffmpegBin,
          ffmpegAvailable: this.ffmpegAvailable,
          onLog,
        })
      : null;

    this.procs = { ndi: null, webrtc: null };
    this.retry = {
      ndi: { notBefore: 0, failures: 0 },
      webrtc: { notBefore: 0, failures: 0 },
    };
    this.errors = { ndi: null, webrtc: null };
    this.lastActivePath = null;
    this._runtimeCache = { value: false, at: 0 };
  }

  runtimeFound() {
    const now = Date.now();
    // The runtime check reads folders or runs ldconfig. Cache it for 30 s and
    // call it only while the NDI output is on.
    if (now - this._runtimeCache.at > 30000) {
      this._runtimeCache = { value: this.ndiBinaryExists && findNdiRuntime(), at: now };
    }
    return this._runtimeCache.value;
  }

  reset(name) {
    if (name === 'ndi' && this.windowsNdi) this.windowsNdi.reset();
    if (name && this.retry[name]) {
      this.retry[name] = { notBefore: 0, failures: 0 };
      this.errors[name] = null;
    } else if (!name) {
      this.reset('ndi');
      this.reset('webrtc');
    }
  }

  _isAlive(proc) {
    return Boolean(proc && !proc.exited && !proc.stopping);
  }

  _spawn(name, key, command, args, rtmpPort) {
    const proc = {
      name,
      key,
      rtmpPort,
      child: null,
      pid: null,
      startedAt: Date.now(),
      stopping: false,
      exited: false,
      spawnError: null,
      errorLine: null,
      lines: [],
      killTimer: null,
    };

    let child;
    try {
      child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], env: process.env, windowsHide: true });
    } catch (error) {
      proc.spawnError = error.message;
      proc.exited = true;
      this._handleFailure(name, proc, null, null);
      return;
    }

    proc.child = child;
    proc.pid = child.pid || null;
    this.procs[name] = proc;

    const onLine = (line) => {
      const clean = line.trim();
      if (!clean) return;
      proc.lines.push(clean);
      if (proc.lines.length > 40) proc.lines.shift();
      if (!proc.errorLine && /error|not found|failed|no such file|denied|cannot|unable|invalid/i.test(clean)) {
        proc.errorLine = clean;
      }
    };
    readLines(child.stdout, onLine);
    readLines(child.stderr, onLine);

    child.once('error', (error) => {
      proc.spawnError = error.message;
    });

    child.once('close', (code, signal) => {
      proc.exited = true;
      clearTimeout(proc.killTimer);
      if (this.procs[name] === proc) this.procs[name] = null;
      if (proc.stopping) return;
      this._handleFailure(name, proc, code, signal);
    });

    this.onLog(`${name === 'ndi' ? 'NDI sender' : 'Browser audio converter'} started (pid ${proc.pid ?? 'n/a'}).`);
  }

  _stop(name) {
    const proc = this.procs[name];
    if (!proc) return;
    this.procs[name] = null;
    proc.stopping = true;
    proc.killTimer = setTimeout(() => {
      if (!proc.exited) {
        try {
          proc.child.kill('SIGKILL');
        } catch {
          // The process already ended.
        }
      }
    }, 2500);
    proc.killTimer.unref?.();
    try {
      proc.child.kill('SIGTERM');
    } catch {
      // The process already ended.
    }
  }

  _handleFailure(name, proc, code, signal) {
    const slot = this.retry[name];
    let message = proc.spawnError || proc.errorLine || null;

    if (!message) {
      const firstUseful = [...proc.lines].reverse().find((line) => !/^\[info/i.test(line));
      if (code !== 0 && code !== null && firstUseful) message = firstUseful;
    }

    if (proc.spawnError) {
      message = `Could not start ${name === 'ndi' ? 'ndistreamer' : 'FFmpeg'}: ${proc.spawnError}`;
    }

    if (!message && (code === 0 || code === null)) {
      // Normal end after the input closed. Try again shortly if a stream is still ready.
      slot.notBefore = Date.now() + 500;
      return;
    }

    message = (message || `Process exited with code ${code ?? signal}.`)
      .replace(/^\[[^\]]+\]\s*(\[[^\]]+\]\s*)?/, '')
      .trim();

    if (name === 'ndi' && /NDI runtime|libndi\.so/i.test(message)) {
      message = 'NDI runtime was not found. Install the NDI SDK on this machine, then retry.';
      slot.notBefore = Number.POSITIVE_INFINITY;
      slot.failures += 1;
    } else {
      slot.failures += 1;
      slot.notBefore = Date.now() + Math.min(15000, 1500 * 2 ** Math.min(slot.failures - 1, 3));
    }

    this.errors[name] = message;
    this.onLog(`${name === 'ndi' ? 'NDI sender' : 'Browser audio converter'}: ${message}`);
  }

  _spawnNdi(activePath, rtmpPort, name, key) {
    if (!this.ndiBinaryExists) {
      this.errors.ndi = 'The ndistreamer binary is missing. Run "npm run setup" again.';
      this.retry.ndi.notBefore = Number.POSITIVE_INFINITY;
      return;
    }
    const args = [
      '-i', `${localRtmp(rtmpPort)}/${activePath}`,
      '-s', name,
      '-t', 'auto',
      '--audio-rate', '48000',
      '--audio-channels', '2',
      '-o', 'analyzeduration=1000000',
      '--stats=10',
    ];
    this._spawn('ndi', key, this.ndiBin, args, rtmpPort);
  }

  _spawnWebrtc(activePath, rtmpPort, key) {
    if (!this.ffmpegAvailable) return;
    // Low-latency audio converter: no input buffer, live RTMP, low-delay Opus
    // and no interleave wait on the local RTSP output. The 3 s probe window
    // spans a keyframe interval: if the probe ends before the first keyframe,
    // FFmpeg cannot read the H.264 parameters and drops the video. Frame-rate
    // probing is off, so FFmpeg starts the output as soon as it has the
    // parameters instead of waiting for the whole window. Opus sends 10 ms
    // frames, which halves the audio packet wait.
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
      '-i', `${localRtmp(rtmpPort)}/${activePath}`,
      '-c:v', 'copy',
      '-c:a', 'libopus',
      '-application', 'lowdelay',
      '-frame_duration', '10',
      '-b:a', '96k',
      '-ar', '48000',
      '-ac', '2',
      '-max_interleave_delta', '0',
      '-flush_packets', '1',
      '-f', 'rtsp',
      '-rtsp_transport', 'tcp',
      LOCAL_RTSP,
    ];
    this._spawn('webrtc', key, this.ffmpegBin, args, rtmpPort);
  }

  /** Starts, stops or restarts child processes so they match the config and active ingest. */
  reconcile(config, activePath) {
    const now = Date.now();

    if (activePath !== this.lastActivePath) {
      this.lastActivePath = activePath;
      if (activePath) {
        this.retry.ndi = { notBefore: 0, failures: 0 };
        this.errors.ndi = null;
        this.retry.webrtc = { notBefore: 0, failures: 0 };
        this.errors.webrtc = null;
      }
    }

    const rtmpPort = config.ports.rtmp;
    const ndiConfig = config.outputs.ndi;
    if (this.windowsNdi) {
      // Windows NDI uses its own worker: rtmp2ndi.exe plus an FFmpeg forward.
      const result = this.windowsNdi.reconcile({ enabled: ndiConfig.enabled, name: ndiConfig.name, activePath: activePath || '', rtmpPort });
      this.errors.ndi = ndiConfig.enabled ? result.error || null : null;
    } else {
      const ndiKey = ndiConfig.enabled && activePath ? `${activePath}\u0000${ndiConfig.name}` : null;
      const currentNdi = this.procs.ndi;
      if (currentNdi && (currentNdi.key !== ndiKey || currentNdi.rtmpPort !== rtmpPort)) {
        this._stop('ndi');
        this.retry.ndi = { notBefore: 0, failures: 0 };
        this.errors.ndi = null;
      }
      if (!ndiKey) {
        this.retry.ndi = { notBefore: 0, failures: 0 };
        this.errors.ndi = null;
      } else if (!this.procs.ndi && now >= this.retry.ndi.notBefore) {
        this._spawnNdi(activePath, rtmpPort, ndiConfig.name, ndiKey);
      }
    }

    const webRtcKey = config.outputs.browser.enabled && activePath ? activePath : null;
    const currentWebrtc = this.procs.webrtc;

    if (currentWebrtc && (currentWebrtc.key !== webRtcKey || currentWebrtc.rtmpPort !== rtmpPort)) {
      this._stop('webrtc');
      this.retry.webrtc = { notBefore: 0, failures: 0 };
      this.errors.webrtc = null;
    }
    if (!webRtcKey) {
      this.retry.webrtc = { notBefore: 0, failures: 0 };
      this.errors.webrtc = null;
    } else if (this.ffmpegAvailable && !this.procs.webrtc && now >= this.retry.webrtc.notBefore) {
      this._spawnWebrtc(activePath, rtmpPort, webRtcKey);
    }
  }

  getStatus(config, { hostname }) {
    const now = Date.now();
    const ndiConfig = config.outputs.ndi;
    const ndiProc = this.procs.ndi;
    const ndiAlive = this._isAlive(ndiProc);
    const webRtcProc = this.procs.webrtc;

    let ndiStatus = 'off';
    if (ndiConfig.enabled) {
      if (ndiAlive) {
        ndiStatus = now - ndiProc.startedAt >= 1500 ? 'sending' : 'starting';
      } else if (this.errors.ndi) {
        ndiStatus = 'error';
      } else {
        ndiStatus = 'idle';
      }
    }

    let error = this.errors.ndi || null;
    if (this.windowsNdi) {
      // The Windows worker carries the NDI runtime inside rtmp2ndi.exe.
      const win = this.windowsNdi.status();
      error = win.error || null;
      let winStatus = 'off';
      if (ndiConfig.enabled) {
        if (win.alive) winStatus = now - win.startedAt >= 1500 ? 'sending' : 'starting';
        else if (win.error || this.lastActivePath) winStatus = 'error';
        else winStatus = 'idle';
      }
      const pathTag = this.lastActivePath ? ` ${this.lastActivePath.replace(/\//g, '_')}` : '';
      return {
        ndi: {
          name: ndiConfig.name,
          status: winStatus,
          error: ndiConfig.enabled ? error : null,
          runtimeFound: win.binaryFound,
          binaryFound: win.binaryFound,
          pid: win.alive ? win.pid : null,
          uptimeSec: win.alive && win.startedAt ? Math.floor((now - win.startedAt) / 1000) : 0,
          appearsAs: `${hostname} (${ndiConfig.name}${pathTag})`,
        },
        companion: {
          alive: this._isAlive(webRtcProc),
          key: this._isAlive(webRtcProc) ? webRtcProc.key : null,
          rtmpPort: this._isAlive(webRtcProc) ? webRtcProc.rtmpPort : null,
          error: this.errors.webrtc || null,
          ffmpegAvailable: this.ffmpegAvailable,
        },
      };
    }
    const runtimeFound = ndiConfig.enabled ? this.runtimeFound() : false;
    if (error === null && ndiConfig.enabled && this.ndiBinaryExists && !runtimeFound && !ndiAlive) {
      error = 'NDI runtime was not found. Install the NDI SDK on this machine, then retry.';
    }

    return {
      ndi: {
        name: ndiConfig.name,
        status: ndiStatus,
        error,
        runtimeFound,
        binaryFound: this.ndiBinaryExists,
        pid: ndiAlive ? ndiProc.pid : null,
        uptimeSec: ndiAlive ? Math.floor((now - ndiProc.startedAt) / 1000) : 0,
        appearsAs: `${hostname} (${ndiConfig.name})`,
      },
      companion: {
        alive: this._isAlive(webRtcProc),
        key: this._isAlive(webRtcProc) ? webRtcProc.key : null,
        rtmpPort: this._isAlive(webRtcProc) ? webRtcProc.rtmpPort : null,
        error: this.errors.webrtc || null,
        ffmpegAvailable: this.ffmpegAvailable,
      },
    };
  }

  stopAll() {
    if (this.windowsNdi) this.windowsNdi.stop();
    this._stop('ndi');
    this._stop('webrtc');
  }
}
