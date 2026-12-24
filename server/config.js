import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

export const DEFAULTS = Object.freeze({
  serverPort: 5555,
  publicHost: '',
  autoUpdate: true,
  ports: {
    rtmp: 1935,
    webrtc: 8889,
    webrtcIceUdp: 8189,
  },
  outputs: {
    browser: { enabled: true },
    srt: { enabled: true, port: 8890, latencyMs: 120 },
    ndi: { enabled: false, name: 'DJI Drone' },
  },
});

const RESERVED_TCP_PORTS = new Map([
  [8554, 'the internal RTSP converter'],
  [9997, 'the internal engine API'],
]);
const RESERVED_UDP_PORTS = new Map([[5353, 'mDNS']]);

export class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ConfigError';
  }
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeHost(value) {
  if (typeof value !== 'string') return '';
  let host = value.trim();
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  if (!host) return '';
  if (net.isIP(host) !== 0) return host;
  const hostname = /^(?=.{1,253}$)([A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)(\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;
  if (hostname.test(host)) return host;
  return null;
}

/** Host to put in URLs and WebRTC candidates. Empty means auto-detect. */
export function effectivePublicHost(config) {
  const fromConfig = normalizeHost(config?.publicHost || '');
  if (fromConfig) return fromConfig;
  const fromEnv = normalizeHost(process.env.PUBLIC_HOST || '');
  return fromEnv || '';
}

function readBoolean(value, fallback, label) {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') throw new ConfigError(`${label} must be true or false.`);
  return value;
}

function readInteger(value, fallback, label, min, max) {
  if (value === undefined) return fallback;
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new ConfigError(`${label} must be a whole number from ${min} to ${max}.`);
  }
  return number;
}

/** Validates and normalizes the user-editable config. Throws ConfigError. */
export function validateConfig(raw, options = {}) {
  if (!isObject(raw)) throw new ConfigError('Config must be a JSON object.');

  const publicHostRaw = raw.publicHost === undefined ? '' : raw.publicHost;
  if (typeof publicHostRaw !== 'string') throw new ConfigError('Public host must be text.');
  if (publicHostRaw.trim().length > 253) throw new ConfigError('Public host is too long.');
  const publicHost = normalizeHost(publicHostRaw);
  if (publicHost === null) {
    throw new ConfigError('Public host must be an IP address or hostname, without http://, a port, or a path.');
  }

  const serverPort = readInteger(raw.serverPort, DEFAULTS.serverPort, 'Server port', 1024, 65535);

  const portsRaw = raw.ports === undefined ? {} : raw.ports;
  if (!isObject(portsRaw)) throw new ConfigError('Ports must be an object.');
  const rtmpPort = readInteger(portsRaw.rtmp, DEFAULTS.ports.rtmp, 'RTMP port', 1024, 65535);
  const webrtcPort = readInteger(portsRaw.webrtc, DEFAULTS.ports.webrtc, 'WebRTC HTTP port', 1024, 65535);
  const webrtcIceUdpPort = readInteger(portsRaw.webrtcIceUdp, DEFAULTS.ports.webrtcIceUdp, 'WebRTC media UDP port', 1024, 65535);

  const outputs = raw.outputs === undefined ? {} : raw.outputs;
  if (!isObject(outputs)) throw new ConfigError('Outputs must be an object.');

  const browser = outputs.browser === undefined ? {} : outputs.browser;
  const srt = outputs.srt === undefined ? {} : outputs.srt;
  const ndi = outputs.ndi === undefined ? {} : outputs.ndi;
  if (!isObject(browser) || !isObject(srt) || !isObject(ndi)) {
    throw new ConfigError('Each output must be an object.');
  }

  const port = readInteger(srt.port, DEFAULTS.outputs.srt.port, 'SRT port', 1024, 65535);
  const latencyMs = readInteger(srt.latencyMs, DEFAULTS.outputs.srt.latencyMs, 'SRT latency', 20, 5000);

  // Callers pass the active dashboard port when PORT overrides the saved value.
  const activeDashboardPort = Number.isInteger(options.dashboardPort) ? options.dashboardPort : serverPort;

  for (const [value, label] of [[rtmpPort, 'RTMP port'], [webrtcPort, 'WebRTC HTTP port'], [serverPort, 'server port']]) {
    if (RESERVED_TCP_PORTS.has(value)) {
      throw new ConfigError(`TCP port ${value} is reserved for ${RESERVED_TCP_PORTS.get(value)}. Pick another ${label}.`);
    }
  }
  if (rtmpPort === webrtcPort) {
    throw new ConfigError(`RTMP port and WebRTC HTTP port cannot both be ${rtmpPort}. Change one of them.`);
  }
  if (rtmpPort === serverPort) {
    throw new ConfigError(`RTMP port and server port cannot both be ${rtmpPort}. Change one of them.`);
  }
  if (webrtcPort === serverPort) {
    throw new ConfigError(`WebRTC HTTP port and server port cannot both be ${webrtcPort}. Change one of them.`);
  }
  if (activeDashboardPort !== serverPort) {
    for (const [value, label] of [[rtmpPort, 'RTMP port'], [webrtcPort, 'WebRTC HTTP port']]) {
      if (value === activeDashboardPort) {
        throw new ConfigError(`TCP port ${value} is used by the dashboard. Pick another ${label}.`);
      }
    }
  }

  for (const [value, label] of [[port, 'SRT port'], [webrtcIceUdpPort, 'WebRTC media UDP port']]) {
    if (RESERVED_UDP_PORTS.has(value)) {
      throw new ConfigError(`UDP port ${value} is reserved for ${RESERVED_UDP_PORTS.get(value)}. Pick another ${label}.`);
    }
  }
  if (port === webrtcIceUdpPort) {
    throw new ConfigError(`SRT port and WebRTC media UDP port cannot both be ${port}. Change one of them.`);
  }

  if (ndi.name !== undefined && typeof ndi.name !== 'string') throw new ConfigError('NDI name must be text.');
  const name = (ndi.name === undefined ? DEFAULTS.outputs.ndi.name : ndi.name).trim();
  if (!name) throw new ConfigError('NDI name is required.');
  if (name.length > 48) throw new ConfigError('NDI name must be 48 characters or fewer.');
  if (/[\u0000-\u001f\u007f]/.test(name)) throw new ConfigError('NDI name must not contain control characters.');

  return {
    serverPort,
    publicHost,
    autoUpdate: readBoolean(raw.autoUpdate, DEFAULTS.autoUpdate, 'Auto update switch'),
    ports: {
      rtmp: rtmpPort,
      webrtc: webrtcPort,
      webrtcIceUdp: webrtcIceUdpPort,
    },
    outputs: {
      browser: {
        enabled: readBoolean(browser.enabled, DEFAULTS.outputs.browser.enabled, 'Browser output switch'),
      },
      srt: {
        enabled: readBoolean(srt.enabled, DEFAULTS.outputs.srt.enabled, 'SRT output switch'),
        port,
        latencyMs,
      },
      ndi: {
        enabled: readBoolean(ndi.enabled, DEFAULTS.outputs.ndi.enabled, 'NDI output switch'),
        name,
      },
    },
  };
}

export function loadConfig(filePath, options = {}) {
  if (!fs.existsSync(filePath)) {
    const config = structuredClone(DEFAULTS);
    saveConfig(filePath, config);
    return config;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return validateConfig(parsed, options);
  } catch (error) {
    console.warn(`[config] Could not use ${filePath}: ${error.message}. Using defaults.`);
    return structuredClone(DEFAULTS);
  }
}

export function saveConfig(filePath, config) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.tmp`;
  fs.writeFileSync(tempPath, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tempPath, filePath);
}
