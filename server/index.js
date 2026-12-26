import { spawn } from 'node:child_process';
import dgram from 'node:dgram';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ConfigError, effectivePublicHost, loadConfig, saveConfig, validateConfig } from './config.js';
import { MediaMtx, STREAM_KEYS } from './mediamtx.js';
import { OutputManager } from './outputs.js';
import { buildState, deriveInput } from './state.js';
import { canReboot, rebootHost } from './host.js';
import { checkNetwork, detectLanHost } from './network.js';
import { applyUpdateFiles, compareVersions, downloadAndStageUpdate, fetchLatestRelease } from './update.js';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const PUBLIC_DIR = path.join(ROOT, 'public');
const BIN_DIR = path.join(ROOT, 'bin');
const RUN_DIR = path.join(ROOT, 'run');
const DATA_DIR = path.join(ROOT, 'data');
const CONFIG_FILE = path.resolve(process.env.CONFIG_FILE || path.join(DATA_DIR, 'config.json'));
const PORT_ENV = process.env.PORT ? Number(process.env.PORT) : null;
const PORT_FROM_ENV = Number.isInteger(PORT_ENV) && PORT_ENV >= 1024 && PORT_ENV <= 65535;
const DASHBOARD_HOST = process.env.HOST || '0.0.0.0';
const ENGINE_BIN = path.resolve(process.env.MEDIAMTX_PATH || path.join(BIN_DIR, process.platform === 'win32' ? 'mediamtx.exe' : 'mediamtx'));
const ENGINE_CONFIG = path.join(RUN_DIR, 'mediamtx.yml');

const APP_VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function isUdpPortFree(port) {
  return new Promise((resolve) => {
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: false });
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      try {
        socket.close();
      } catch {
        // The socket was already closed.
      }
      resolve(value);
    };
    socket.once('error', () => finish(false));
    socket.bind({ address: '0.0.0.0', port, exclusive: true }, () => finish(true));
  });
}

function isTcpPortFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      try {
        server.close();
      } catch {
        // The server was already closed.
      }
      resolve(value);
    };
    server.once('error', () => finish(false));
    server.listen({ host: '0.0.0.0', port, exclusive: true }, () => finish(true));
  });
}

function engineTcpPortsInUse(cfg) {
  const ports = new Set([cfg.ports.rtmp]);
  if (cfg.outputs.browser.enabled) ports.add(cfg.ports.webrtc);
  return ports;
}

function engineUdpPortsInUse(cfg) {
  const ports = new Set();
  if (cfg.outputs.browser.enabled) ports.add(cfg.ports.webrtcIceUdp);
  if (cfg.outputs.srt.enabled) ports.add(cfg.outputs.srt.port);
  return ports;
}

function sendJson(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function readJsonBody(req, limit = 32 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new HttpError(413, 'Request body is too large.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new HttpError(400, 'Request body must be valid JSON.'));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' });
    res.end('Method not allowed');
    return;
  }

  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    res.writeHead(400);
    res.end('Bad request');
    return;
  }

  let relativePath = decoded;
  if (decoded === '/') relativePath = '/index.html';
  else if (decoded === '/watch' || decoded === '/watch/') relativePath = '/watch.html';
  else if (decoded === '/favicon.ico') relativePath = '/favicon.png';
  const filePath = path.resolve(PUBLIC_DIR, `.${relativePath}`);
  if (!filePath.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  if (!stat.isFile()) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  // Fonts, images and icons rarely change. Cache them so repeat loads cost less.
  const cacheControl = ['.woff2', '.webp', '.png', '.svg', '.ico'].includes(ext) ? 'public, max-age=86400' : 'no-cache';
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}

async function main() {
  if (!fs.existsSync(ENGINE_BIN)) {
    console.error('impnlee Relay Deck cannot start: the MediaMTX engine is missing.');
    console.error('Run "npm run setup" first to download MediaMTX, FFmpeg and the NDI sender.');
    process.exit(1);
  }

  const hostInfo = {
    hostname: os.hostname(),
    detectedHost: detectLanHost(),
    previousDetectedHost: null,
    lastCheckedAt: Date.now(),
    lastChangedAt: 0,
  };

  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(RUN_DIR, { recursive: true });

  if (process.env.PORT && !PORT_FROM_ENV) {
    console.warn('[relay] PORT must be a whole number from 1024 to 65535. Using the saved server port.');
  }
  let config = loadConfig(CONFIG_FILE, PORT_FROM_ENV ? { dashboardPort: PORT_ENV } : {});
  const DASHBOARD_PORT = PORT_FROM_ENV ? PORT_ENV : config.serverPort;
  const engine = new MediaMtx({
    binPath: ENGINE_BIN,
    runDir: RUN_DIR,
    configPath: ENGINE_CONFIG,
    config,
    onLog: (message) => console.log(`[engine] ${message}`),
    onActivity: () => noteEngineActivity(),
  });
  const outputs = new OutputManager({
    binDir: BIN_DIR,
    onLog: (message) => console.log(`[relay] ${message}`),
  });

  const tracker = {
    lastPath: null,
    lastBytes: 0,
    lastAt: 0,
    bitrateKbps: 0,
  };

  let lastSnapshot = null;
  let pollPromise = null;
  let lastInputKey = null;
  let inputChangedAt = 0;

  const updateState = {
    status: 'idle',
    currentVersion: APP_VERSION,
    latestVersion: null,
    releaseTag: null,
    releaseName: '',
    releaseUrl: null,
    notes: '',
    publishedAt: null,
    checkedAt: 0,
    error: null,
    autoUpdate: Boolean(config.autoUpdate),
    installing: false,
    auto: false,
    release: null,
  };

  function updateInfo() {
    const { release, ...info } = updateState;
    return { ...info };
  }

  function pollOnce() {
    if (pollPromise) return pollPromise;
    pollPromise = (async () => {
      await engine.refresh();
      const now = Date.now();
      const engineSnapshot = engine.getSnapshot();
      const input = deriveInput(engineSnapshot, tracker, now);
      const activePath = input.live ? input.path : null;
      const inputKey = `${input.live}:${input.path || ''}`;
      if (inputKey !== lastInputKey) {
        lastInputKey = inputKey;
        inputChangedAt = now;
      }

      outputs.reconcile(config, activePath);
      const outputsStatus = outputs.getStatus(config, { hostname: hostInfo.hostname });
      const publicHost = effectivePublicHost(config);

      lastSnapshot = buildState({
        config,
        engine: engineSnapshot,
        outputsStatus,
        input,
        hostInfo,
        dashboardPort: DASHBOARD_PORT,
        portFromEnv: PORT_FROM_ENV,
        publicHost,
        appVersion: APP_VERSION,
        now,
      });
      lastSnapshot.update = updateInfo();
    })().finally(() => {
      pollPromise = null;
    });
    return pollPromise;
  }

  // Waits for an in-flight poll, then polls again so the result is fresh.
  async function pollFresh() {
    while (pollPromise) await pollPromise;
    return pollOnce();
  }

  let pollTimer = null;
  let activityTimer = null;

  // 250 ms while a feed is live or just changed, 1 s when idle. RTMP connect
  // and publish log lines wake the poll at once, so an idle server uses less
  // CPU and outputs still start as soon as a feed arrives.
  function nextPollDelay() {
    const live = Boolean(lastSnapshot?.input?.live);
    if (live || Date.now() - inputChangedAt < 3000) return 250;
    return 1000;
  }

  function schedulePoll(delay = nextPollDelay()) {
    clearTimeout(pollTimer);
    pollTimer = setTimeout(runPollTick, delay);
    pollTimer.unref?.();
  }

  async function runPollTick() {
    try {
      await pollOnce();
    } catch (error) {
      console.error('[relay] Poll failed:', error.message);
    }
    if (!closing) schedulePoll();
  }

  function noteEngineActivity() {
    if (closing || activityTimer) return;
    activityTimer = setTimeout(async () => {
      activityTimer = null;
      try {
        await pollOnce();
      } catch (error) {
        console.error('[relay] Poll failed:', error.message);
      }
      if (!closing) schedulePoll();
    }, 30);
    activityTimer.unref?.();
  }

  function networkInfo() {
    const publicHost = effectivePublicHost(config);
    return {
      hostname: hostInfo.hostname,
      detectedHost: hostInfo.detectedHost,
      previousDetectedHost: hostInfo.previousDetectedHost || null,
      lastCheckedAt: hostInfo.lastCheckedAt,
      lastChangedAt: hostInfo.lastChangedAt || 0,
      publicHost: config.publicHost || '',
      displayHost: publicHost || hostInfo.detectedHost,
      autoFollow: Boolean(config.publicHost && config.publicHost === hostInfo.detectedHost),
    };
  }

  let applyChain = Promise.resolve();
  let networkCheckChain = Promise.resolve();

  // Applies run one at a time so the config file and the engine patch always
  // move in the same order, even when two requests arrive together.
  function applyConfig(rawConfig) {
    const run = applyChain.then(() => applyConfigNow(rawConfig));
    applyChain = run.catch(() => {});
    return run;
  }

  // One network check. A changed address moves the links at once. When the saved
  // public host was the old machine IP, it follows the new IP and is saved.
  function runNetworkCheckNow() {
    const result = checkNetwork(hostInfo, config, Date.now());
    if (!result.changed) return Promise.resolve({ ...networkInfo(), changed: false });
    const from = result.previousDetectedHost;
    const to = result.detectedHost;
    console.log(`[relay] Network address changed: ${from} -> ${to}`);
    const run = applyChain.then(async () => {
      if (result.followDetected && config.publicHost === from) {
        await applyConfigNow({ ...config, publicHost: to });
        console.log(`[relay] Public host now follows the machine address: ${to}`);
      } else {
        // Rewrite the engine config and patch it so WebRTC candidates use the new address.
        await engine.applyConfig(config);
        await engine.waitForConfig(config, 3000);
        await pollFresh();
      }
    });
    applyChain = run.catch(() => {});
    return run.then(() => ({ ...networkInfo(), changed: true, previousDetectedHost: from }));
  }

  function runNetworkCheck() {
    networkCheckChain = networkCheckChain.then(runNetworkCheckNow, runNetworkCheckNow);
    return networkCheckChain;
  }

  let updateCheckPromise = null;
  let updateInstallPromise = null;
  let lastAutoInstallAttempt = 0;

  function updateBusy() {
    return updateState.installing || restarting || closing || stopping || rebooting;
  }

  // Checks the latest GitHub release. allowAuto lets the auto update start when no feed is live.
  async function checkForUpdates({ allowAuto = true } = {}) {
    if (updateCheckPromise) return updateCheckPromise;
    if (updateBusy()) return updateInfo();
    updateState.status = 'checking';
    updateState.error = null;
    updateCheckPromise = (async () => {
      try {
        const release = await fetchLatestRelease();
        updateState.checkedAt = Date.now();
        updateState.latestVersion = release.version;
        updateState.releaseTag = release.tag;
        updateState.releaseName = release.name;
        updateState.releaseUrl = release.pageUrl;
        updateState.notes = release.notes;
        updateState.publishedAt = release.publishedAt;
        updateState.release = release;
        const newer = compareVersions(release.version, APP_VERSION) > 0;
        updateState.status = newer ? 'available' : 'up-to-date';
        console.log(newer
          ? `[relay] Update available: ${release.version} (current ${APP_VERSION}).`
          : `[relay] impnlee Relay Deck ${APP_VERSION} is up to date.`);
        if (newer && allowAuto) maybeAutoInstall();
      } catch (error) {
        updateState.checkedAt = Date.now();
        updateState.status = 'error';
        updateState.error = error.message || 'Could not check for updates.';
        console.error(`[relay] Update check failed: ${updateState.error}`);
      } finally {
        updateCheckPromise = null;
      }
      return updateInfo();
    })();
    return updateCheckPromise;
  }

  // Auto install waits until no feed is live, so an update never cuts a stream.
  function maybeAutoInstall() {
    if (!config.autoUpdate) return;
    if (updateState.status !== 'available' || updateState.installing || updateInstallPromise) return;
    if (updateBusy() || lastSnapshot?.input?.live) return;
    const now = Date.now();
    if (now - lastAutoInstallAttempt < 10000) return;
    lastAutoInstallAttempt = now;
    console.log(`[relay] Auto update: starting version ${updateState.latestVersion}.`);
    startUpdate({ auto: true }).catch((error) => console.error(`[relay] Auto update failed: ${error.message}`));
  }

  function startUpdate({ auto = false, force = false } = {}) {
    if (updateBusy() || updateInstallPromise) {
      return Promise.reject(new HttpError(409, 'impnlee Relay Deck is already installing an update or restarting.'));
    }
    if (lastSnapshot?.input?.live && !force && !auto) {
      return Promise.reject(new HttpError(409, 'A feed is live. Confirm the installation to restart now.'));
    }
    const release = updateState.release;
    if (!release || updateState.status !== 'available') {
      return Promise.reject(new HttpError(409, 'No newer version is known. Check for updates first.'));
    }
    updateState.installing = true;
    updateState.auto = auto;
    updateState.error = null;
    updateState.status = 'downloading';
    console.log(`[relay] Installing impnlee Relay Deck ${release.version}${auto ? ' (automatic)' : ''}...`);
    const run = (async () => {
      let staged = null;
      try {
        staged = await downloadAndStageUpdate(release, { log: (line) => console.log(`[relay] ${line}`) });
        if (closing) throw new Error('impnlee Relay Deck is stopping.');
        updateState.status = 'installing';
        console.log(`[relay] Checksum OK. Applying ${release.version} to ${ROOT}...`);
        applyUpdateFiles(staged.sourceDir, ROOT, { log: (line) => console.log(`[relay] ${line}`) });
        fs.rmSync(staged.tempDir, { recursive: true, force: true });
        staged = null;
        updateState.status = 'restarting';
        console.log(`[relay] Update ${release.version} installed. Restarting...`);
        closing = true;
        // Give the dashboard time to read the restarting state.
        await new Promise((resolve) => setTimeout(resolve, 1200));
        await restartRelay();
      } catch (error) {
        if (staged) {
          try {
            fs.rmSync(staged.tempDir, { recursive: true, force: true });
          } catch {
            // Temp cleanup is best effort.
          }
        }
        updateState.installing = false;
        updateState.status = 'error';
        updateState.error = error.message || 'The update failed.';
        console.error(`[relay] Update failed: ${updateState.error}`);
      }
    })();
    updateInstallPromise = run.finally(() => {
      updateInstallPromise = null;
    });
    return Promise.resolve(updateInfo());
  }

  async function applyConfigNow(rawConfig) {
    const previous = config;
    const raw = { ...rawConfig };
    // Older API callers do not send autoUpdate. Keep the saved value.
    if (raw.autoUpdate === undefined) raw.autoUpdate = previous.autoUpdate;
    const next = validateConfig(raw, { dashboardPort: DASHBOARD_PORT });
    updateState.autoUpdate = next.autoUpdate;
    const previousInput = lastSnapshot?.input || { live: false, readyAt: null };

    // Ports the old engine config already listens on are skipped: the engine
    // holds them now, and the new config can take them over.
    const oldEngineTcp = engineTcpPortsInUse(previous);
    const oldEngineUdp = engineUdpPortsInUse(previous);

    const tcpChecks = [[next.ports.rtmp, `TCP port ${next.ports.rtmp} is already in use. Pick another RTMP port.`]];
    if (next.outputs.browser.enabled) {
      tcpChecks.push([next.ports.webrtc, `TCP port ${next.ports.webrtc} is already in use. Pick another WebRTC HTTP port.`]);
    }
    for (const [port, message] of tcpChecks) {
      if (!oldEngineTcp.has(port) && !(await isTcpPortFree(port))) throw new ConfigError(message);
    }

    // The saved server port is for the next start. Skip the check when it is
    // unchanged or when it is the port this dashboard holds right now.
    const serverPortNeedsRestart = next.serverPort !== previous.serverPort && next.serverPort !== DASHBOARD_PORT;
    if (serverPortNeedsRestart && !(await isTcpPortFree(next.serverPort))) {
      throw new ConfigError(`TCP port ${next.serverPort} is already in use. Pick another server port.`);
    }

    const udpChecks = [];
    if (next.outputs.srt.enabled) {
      udpChecks.push([next.outputs.srt.port, `UDP port ${next.outputs.srt.port} is already in use. Pick another SRT port.`]);
    }
    if (next.outputs.browser.enabled) {
      udpChecks.push([next.ports.webrtcIceUdp, `UDP port ${next.ports.webrtcIceUdp} is already in use. Pick another WebRTC media UDP port.`]);
    }
    for (const [port, message] of udpChecks) {
      if (!oldEngineUdp.has(port) && !(await isUdpPortFree(port))) throw new ConfigError(message);
    }

    const rtmpPortChanged = next.ports.rtmp !== previous.ports.rtmp;
    saveConfig(CONFIG_FILE, next);
    config = next;
    await engine.applyConfig(config);
    outputs.reset();
    await engine.waitForConfig(config, 3000);
    await pollFresh();

    const warnings = [];
    if (serverPortNeedsRestart) {
      warnings.push(
        PORT_FROM_ENV
          ? `Server port saved as ${next.serverPort}. The PORT environment variable keeps the dashboard on ${DASHBOARD_PORT}. Remove PORT and restart impnlee Relay Deck to use it.`
          : `Server port changed to ${next.serverPort}. Restart impnlee Relay Deck to use it.`,
      );
    }
    if (rtmpPortChanged && previousInput.live && (!lastSnapshot?.input.live || lastSnapshot.input.readyAt !== previousInput.readyAt)) {
      warnings.push(`The RTMP port changed to ${config.ports.rtmp}. Update DJI Fly to the new RTMP address and start the stream again.`);
    }
    if (!lastSnapshot?.ingest?.listening) {
      warnings.push(`RTMP ingest is not listening on TCP ${config.ports.rtmp}. Check the engine message.`);
    }
    if (config.outputs.srt.enabled && !lastSnapshot?.outputs.srt.listening) {
      warnings.push('SRT is enabled in the config, but its listener is not active. Check the engine message.');
    }
    if (config.outputs.browser.enabled && !lastSnapshot?.outputs.browser.listening) {
      warnings.push('Browser output is enabled in the config, but WebRTC is not listening. Check the engine message.');
    }
    if (next.autoUpdate) maybeAutoInstall();
    return { ok: true, warnings, state: lastSnapshot };
  }

  let closing = false;
  let restarting = false;
  let stopping = false;
  let rebooting = false;
  let lastRebootInfo = { allowed: false, reason: '' };
  let networkTimer = null;
  let updateCheckTimer = null;
  let updateStartupTimer = null;
  let autoInstallTimer = null;

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const pathname = url.pathname;

      if (pathname === '/api/state' && req.method === 'GET') {
        if (!lastSnapshot) await pollOnce();
        sendJson(res, 200, lastSnapshot);
        return;
      }

      if (pathname === '/api/network' && req.method === 'GET') {
        const result = await runNetworkCheck();
        sendJson(res, 200, { ok: true, ...result, state: lastSnapshot });
        return;
      }

      if (pathname === '/api/update' && req.method === 'GET') {
        if (!lastSnapshot) await pollOnce();
        sendJson(res, 200, { ok: true, ...updateInfo(), state: lastSnapshot });
        return;
      }

      if (pathname === '/api/update/check' && req.method === 'POST') {
        if (closing || restarting) throw new HttpError(409, 'impnlee Relay Deck is restarting.');
        const info = await checkForUpdates();
        if (!lastSnapshot) await pollOnce();
        sendJson(res, 200, { ok: true, ...info, state: lastSnapshot });
        return;
      }

      if (pathname === '/api/update/install' && req.method === 'POST') {
        if (closing || restarting) throw new HttpError(409, 'impnlee Relay Deck is restarting.');
        if (updateBusy() || updateInstallPromise) throw new HttpError(409, 'An update is already in progress.');
        const body = await readJsonBody(req);
        if (updateState.status !== 'available' || !updateState.release) {
          await checkForUpdates({ allowAuto: false });
        }
        if (updateState.status === 'error') throw new HttpError(502, updateState.error || 'Could not check for updates.');
        if (updateState.status !== 'available' || !updateState.release) {
          if (!lastSnapshot) await pollOnce();
          sendJson(res, 200, { ok: true, upToDate: true, ...updateInfo(), state: lastSnapshot });
          return;
        }
        const info = await startUpdate({ auto: false, force: body.force === true });
        sendJson(res, 202, { ok: true, ...info });
        return;
      }

      if (pathname === '/api/update/auto' && req.method === 'POST') {
        if (closing || restarting) throw new HttpError(409, 'impnlee Relay Deck is restarting.');
        const body = await readJsonBody(req);
        if (typeof body.enabled !== 'boolean') throw new HttpError(400, 'Send enabled: true or false.');
        const run = applyChain.then(async () => {
          if (closing || restarting) throw new HttpError(409, 'impnlee Relay Deck is restarting.');
          const next = validateConfig({ ...config, autoUpdate: body.enabled }, { dashboardPort: DASHBOARD_PORT });
          saveConfig(CONFIG_FILE, next);
          config = next;
          updateState.autoUpdate = next.autoUpdate;
          await pollFresh();
          if (next.autoUpdate) maybeAutoInstall();
          return { ok: true, autoUpdate: next.autoUpdate, update: updateInfo(), state: lastSnapshot };
        });
        applyChain = run.catch(() => {});
        sendJson(res, 200, await run);
        return;
      }

      if (pathname === '/api/config' && req.method === 'PUT') {
        if (restarting) throw new HttpError(409, 'impnlee Relay Deck is restarting.');
        const body = await readJsonBody(req);
        const result = await applyConfig(body);
        sendJson(res, 200, result);
        return;
      }

      if (pathname === '/api/restart' && req.method === 'POST') {
        if (restarting) throw new HttpError(409, 'impnlee Relay Deck is already restarting.');
        const run = applyChain.then(async () => {
          if (restarting) throw new HttpError(409, 'impnlee Relay Deck is already restarting.');
          const targetPort = config.serverPort;
          // A same-port restart is allowed: it reloads the server and the outputs.
          if (targetPort !== DASHBOARD_PORT && !(await isTcpPortFree(targetPort))) {
            throw new ConfigError(`TCP port ${targetPort} is already in use. Pick another server port.`);
          }
          restarting = true;
          closing = true;
          return { ok: true, fromPort: DASHBOARD_PORT, toPort: targetPort };
        });
        applyChain = run.catch(() => {});
        const result = await run;
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, 1000);
          res.once('finish', () => {
            clearTimeout(timer);
            resolve();
          });
          sendJson(res, 202, result);
        });
        restartRelay().catch((error) => {
          console.error(`[relay] Restart failed: ${error.message}`);
          process.exit(1);
        });
        return;
      }

      if (pathname === '/api/stop' && req.method === 'POST') {
        if (stopping || restarting) throw new HttpError(409, 'impnlee Relay Deck is already stopping.');
        stopping = true;
        sendJson(res, 200, { ok: true });
        setTimeout(() => shutdown('API stop'), 300).unref();
        return;
      }

      if (pathname === '/api/server' && req.method === 'GET') {
        sendJson(res, 200, { ok: true, reboot: lastRebootInfo });
        return;
      }

      if (pathname === '/api/reboot' && req.method === 'POST') {
        if (rebooting) throw new HttpError(409, 'The server is already rebooting.');
        lastRebootInfo = await canReboot();
        if (!lastRebootInfo.allowed) throw new HttpError(403, lastRebootInfo.reason);
        rebooting = true;
        console.log('[relay] Reboot requested from the dashboard.');
        sendJson(res, 202, { ok: true, rebooting: true });
        // Give the response time to leave before the machine goes down.
        setTimeout(() => {
          rebootHost().then((result) => {
            if (!result.ok) {
              console.error(`[relay] ${result.error || 'Reboot failed.'}`);
              rebooting = false;
            }
          });
        }, 800).unref();
        return;
      }

      if (pathname === '/api/ndi/retry' && req.method === 'POST') {
        outputs.reset('ndi');
        await pollOnce();
        sendJson(res, 200, { ok: true, state: lastSnapshot });
        return;
      }

      if (pathname === '/healthz' && req.method === 'GET') {
        sendJson(res, 200, { ok: Boolean(lastSnapshot?.engine?.running), engineOnline: Boolean(lastSnapshot?.engine?.online) });
        return;
      }

      if (pathname.startsWith('/api/')) {
        sendJson(res, 404, { error: 'Unknown API endpoint.' });
        return;
      }

      serveStatic(req, res, pathname);
    } catch (error) {
      if (error instanceof ConfigError) {
        sendJson(res, 400, { error: error.message });
      } else if (error instanceof HttpError) {
        sendJson(res, error.status, { error: error.message });
      } else {
        console.error('[relay] Request failed:', error);
        if (!res.headersSent) sendJson(res, 500, { error: 'Internal server error.' });
        else res.destroy();
      }
    }
  });

  async function stopCore() {
    clearTimeout(pollTimer);
    pollTimer = null;
    clearTimeout(activityTimer);
    activityTimer = null;
    clearInterval(networkTimer);
    networkTimer = null;
    clearInterval(updateCheckTimer);
    updateCheckTimer = null;
    clearTimeout(updateStartupTimer);
    updateStartupTimer = null;
    clearInterval(autoInstallTimer);
    autoInstallTimer = null;
    outputs.stopAll();
    try {
      server.closeAllConnections?.();
      server.close();
    } catch {
      // The HTTP server was not listening.
    }
    await engine.stop();
  }

  async function rebootInfo() {
    lastRebootInfo = await canReboot();
    return lastRebootInfo;
  }

  async function shutdown(signal) {
    if (closing) return;
    closing = true;
    console.log(`\n[relay] ${signal} received. Stopping...`);
    await stopCore();
    process.exit(0);
  }

  async function restartRelay() {
    console.log(`[relay] Restarting on server port ${config.serverPort}...`);
    await stopCore();

    // Start the replacement process on the saved server port, without a PORT override.
    const env = { ...process.env };
    delete env.PORT;
    let logFd = null;
    try {
      logFd = fs.openSync(path.join(RUN_DIR, 'relay.log'), 'a');
      const child = spawn(process.execPath, [fileURLToPath(import.meta.url)], {
        cwd: ROOT,
        env,
        detached: true,
        stdio: ['ignore', logFd, logFd],
        windowsHide: true,
      });
      await new Promise((resolve, reject) => {
        child.once('spawn', resolve);
        child.once('error', reject);
      });
      child.unref();
    } catch (error) {
      console.error(`[relay] Could not start the new impnlee Relay Deck process: ${error.message}`);
      if (logFd !== null) fs.closeSync(logFd);
      process.exit(1);
    }
    fs.closeSync(logFd);
    process.exit(0);
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('unhandledRejection', (error) => console.error('[relay] Unhandled rejection:', error));
  process.on('uncaughtException', (error) => console.error('[relay] Uncaught exception:', error));

  // Stop if another copy of impnlee Relay Deck already answers on the
  // dashboard port. This prevents two copies from fighting for the ports.
  let alreadyRunning = false;
  try {
    const response = await fetch(`http://127.0.0.1:${DASHBOARD_PORT}/healthz`, { signal: AbortSignal.timeout(1500) });
    alreadyRunning = response.ok;
  } catch {
    alreadyRunning = false;
  }
  if (alreadyRunning) {
    console.error(`[relay] Port ${DASHBOARD_PORT} already has a running impnlee Relay Deck. This copy stops.`);
    process.exit(0);
  }

  await engine.start();
  await pollOnce();
  await rebootInfo();
  setInterval(() => {
    rebootInfo().catch(() => {});
  }, 30000).unref();

  schedulePoll(250);

  // Checks the machine IP every 5 seconds so a network change updates the links by itself.
  networkTimer = setInterval(() => {
    runNetworkCheck().catch((error) => console.error('[relay] Network check failed:', error.message));
  }, 5000).unref();

  // Version check at start and every 6 hours. Auto install runs when no feed is live.
  updateStartupTimer = setTimeout(() => {
    checkForUpdates().catch(() => {});
  }, 15000).unref();
  updateCheckTimer = setInterval(() => {
    checkForUpdates().catch(() => {});
  }, 6 * 60 * 60 * 1000).unref();
  autoInstallTimer = setInterval(() => maybeAutoInstall(), 10000).unref();

  server.on('error', async (error) => {
    console.error(`[relay] HTTP server error: ${error.message}`);
    clearInterval(pollTimer);
    outputs.stopAll();
    await engine.stop();
    process.exit(1);
  });

  server.listen(DASHBOARD_PORT, DASHBOARD_HOST, () => {
    const host = effectivePublicHost(config) || hostInfo.detectedHost;
    console.log(`impnlee Relay Deck ${APP_VERSION} is running.`);
    console.log(`Dashboard: http://${DASHBOARD_HOST === '0.0.0.0' ? '127.0.0.1' : DASHBOARD_HOST}:${DASHBOARD_PORT}`);
    console.log(`DJI Fly RTMP server: rtmp://${host}:${config.ports.rtmp}`);
    console.log(`DJI Fly stream key:   ${STREAM_KEYS.join(' or ')}`);
    if (!lastSnapshot?.engine?.online) {
      console.log(`Engine note: ${lastSnapshot?.engine?.lastError || 'MediaMTX is still starting.'}`);
    }
    if (!outputs.ffmpegAvailable) {
      console.log('[relay] FFmpeg is missing. Browser output will carry video only for AAC audio.');
    }
  });
}

main().catch((error) => {
  console.error('[relay] Failed to start:', error);
  process.exit(1);
});
