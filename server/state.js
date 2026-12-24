import net from 'node:net';
import { latencyReport } from './latency.js';
import { BROWSER_PATH, INGEST_BASE_PATH, STREAM_KEY } from './mediamtx.js';

export function urlHost(host) {
  return net.isIPv6(host) ? `[${host}]` : host;
}

function findPath(paths, name) {
  return (paths || []).find((item) => item.name === name) || null;
}

export function isPathOnline(paths, name) {
  const item = findPath(paths, name);
  return Boolean(item && item.ready && item.online && item.source);
}

function friendlyCodec(codec) {
  const names = {
    H264: 'H.264',
    H265: 'H.265',
    HEVC: 'H.265',
    'MPEG-4 Audio': 'AAC',
    'MPEG-1/2 Audio': 'MP3',
  };
  return names[codec] || codec || 'Unknown';
}

function parseTracks(pathItem) {
  const tracks = pathItem?.tracks2 || [];
  const audioCodecs = new Set(['MPEG-4 Audio', 'Opus', 'G722', 'G711', 'LPCM', 'AC-3', 'MPEG-1/2 Audio', 'FLAC']);
  let video = null;
  let audio = null;

  for (const track of tracks) {
    if (audioCodecs.has(track.codec)) {
      if (!audio) {
        const props = track.codecProps || {};
        audio = {
          codec: friendlyCodec(track.codec),
          rawCodec: track.codec,
          sampleRate: props.sampleRate || null,
          channels: props.channelCount || null,
        };
      }
    } else if (!video) {
      const props = track.codecProps || {};
      video = {
        codec: friendlyCodec(track.codec),
        rawCodec: track.codec,
        width: props.width || null,
        height: props.height || null,
        profile: props.profile || null,
      };
    }
  }

  return { video, audio };
}

export function buildState({ config, engine, outputsStatus, input, hostInfo, dashboardPort, portFromEnv = false, publicHost, appVersion, now = Date.now() }) {
  const host = publicHost || hostInfo.detectedHost;
  const addressHost = urlHost(host);
  const baseHttp = `http://${addressHost}:${dashboardPort}`;
  const paths = engine.paths || [];
  const activePath = input.live ? input.path : `live/${STREAM_KEY}`;
  const rtmpPort = config.ports.rtmp;
  const webrtcPort = config.ports.webrtc;
  const webrtcIceUdpPort = config.ports.webrtcIceUdp;

  const ingestListening = Boolean(
    engine.online
    && engine.global?.rtmp === true
    && engine.global?.rtmpAddress === `:${rtmpPort}`,
  );
  const ingest = {
    host,
    port: rtmpPort,
    listening: ingestListening,
    basePath: INGEST_BASE_PATH,
    streamKey: STREAM_KEY,
    address: `rtmp://${addressHost}:${rtmpPort}/${INGEST_BASE_PATH}`,
    url: `rtmp://${addressHost}:${rtmpPort}/${INGEST_BASE_PATH}/${STREAM_KEY}`,
    directUrl: `rtmp://${addressHost}:${rtmpPort}/${INGEST_BASE_PATH}`,
  };

  const srtConfig = config.outputs.srt;
  const streamId = `read:${activePath}`;
  const srtListening = Boolean(
    config.outputs.srt.enabled
    && engine.online
    && engine.global?.srt === true
    && engine.global?.srtAddress === `:${srtConfig.port}`,
  );
  const srt = {
    enabled: srtConfig.enabled,
    port: srtConfig.port,
    latencyMs: srtConfig.latencyMs,
    listening: srtListening,
    streamId,
    url: `srt://${addressHost}:${srtConfig.port}?streamid=${streamId}`,
    vmix: {
      mode: 'Caller',
      host,
      port: srtConfig.port,
      latencyMs: srtConfig.latencyMs,
      streamId,
    },
  };

  const browserConfig = config.outputs.browser;
  const browserListening = Boolean(
    browserConfig.enabled
    && engine.online
    && engine.global?.webrtc === true
    && engine.global?.webrtcAddress === `:${webrtcPort}`,
  );

  const companion = outputsStatus.companion;
  const companionReady = Boolean(
    input.live
    && browserConfig.enabled
    && companion.alive
    && companion.key === input.path
    && companion.rtmpPort === rtmpPort
    && isPathOnline(paths, BROWSER_PATH),
  );

  let audioMode = 'none';
  let audioLabel = 'No audio in this stream';
  if (companionReady) {
    audioMode = 'opus';
    audioLabel = 'Opus, 48 kHz stereo';
  } else if (input.live && input.audio) {
    if (['Opus', 'G711', 'G722'].includes(input.audio.rawCodec)) {
      audioMode = 'passthrough';
      audioLabel = `${input.audio.codec}, sent directly by WebRTC`;
    } else {
      audioMode = 'video-only';
      audioLabel = 'Video only. Install FFmpeg to convert AAC to Opus.';
    }
  }

  let whepPath = null;
  if (browserConfig.enabled && input.live) {
    whepPath = companionReady ? BROWSER_PATH : input.path;
  }

  const browser = {
    enabled: browserConfig.enabled,
    listening: browserListening,
    port: webrtcPort,
    iceUdpPort: webrtcIceUdpPort,
    watchUrl: `${baseHttp}/watch`,
    whepPath,
    audioMode,
    audioLabel,
    ffmpegAvailable: companion.ffmpegAvailable,
    converterError: companion.alive ? null : companion.error,
  };

  const ndi = {
    enabled: config.outputs.ndi.enabled,
    ...outputsStatus.ndi,
    note: 'NDI shows the machine name before the source name.',
  };

  // Latency safeguard: warn about settings and states that add delay.
  const latencyWarnings = latencyReport({ config, input, browser });

  return {
    now,
    latency: {
      warnings: latencyWarnings,
      srtLatencyMs: srtConfig.latencyMs,
      recommendationMs: 120,
    },
    app: {
      version: appVersion,
      dashboardPort,
      serverPort: config.serverPort,
      portFromEnv,
      displayHost: host,
      detectedHost: hostInfo.detectedHost,
      publicHost: config.publicHost || '',
      hostname: hostInfo.hostname,
      platform: process.platform,
    },
    network: {
      detectedHost: hostInfo.detectedHost,
      previousDetectedHost: hostInfo.previousDetectedHost || null,
      lastCheckedAt: hostInfo.lastCheckedAt || now,
      lastChangedAt: hostInfo.lastChangedAt || 0,
      followsDetected: Boolean(config.publicHost && config.publicHost === hostInfo.detectedHost),
    },
    engine: {
      running: engine.running,
      online: engine.online,
      version: engine.version || null,
      lastError: engine.lastError || null,
      uptimeSec: engine.processStartedAt ? Math.max(0, Math.floor((now - new Date(engine.processStartedAt).getTime()) / 1000)) : 0,
    },
    input,
    ingest,
    outputs: { srt, browser, ndi },
    config,
  };
}

/**
 * Derives live input info and a smoothed bitrate from MediaMTX path state.
 * tracker is owned by the caller and keeps the previous sample.
 */
export function deriveInput(engine, tracker, now = Date.now()) {
  const paths = engine.paths || [];
  const candidates = [`live/${STREAM_KEY}`, INGEST_BASE_PATH];
  let pathItem = null;
  let pathName = null;
  for (const name of candidates) {
    if (isPathOnline(paths, name)) {
      pathItem = findPath(paths, name);
      pathName = name;
      break;
    }
  }

  if (!pathItem) {
    tracker.lastPath = null;
    tracker.lastBytes = 0;
    tracker.lastAt = 0;
    tracker.bitrateKbps = 0;
    return {
      live: false,
      path: null,
      readyAt: null,
      uptimeSec: 0,
      bitrateKbps: 0,
      bytesReceived: 0,
      video: null,
      audio: null,
    };
  }

  const bytesReceived = Number(pathItem.bytesReceived || 0);
  let bitrate = 0;

  if (tracker.lastPath === pathName && tracker.lastAt > 0 && now > tracker.lastAt && bytesReceived >= tracker.lastBytes) {
    const elapsed = (now - tracker.lastAt) / 1000;
    const sample = ((bytesReceived - tracker.lastBytes) * 8) / elapsed / 1000;
    if (tracker.bitrateKbps > 0 && elapsed < 5) {
      bitrate = tracker.bitrateKbps * 0.65 + sample * 0.35;
    } else {
      bitrate = sample;
    }
  } else if (tracker.lastPath === pathName && bytesReceived < tracker.lastBytes) {
    bitrate = 0;
  }

  tracker.lastPath = pathName;
  tracker.lastBytes = bytesReceived;
  tracker.lastAt = now;
  tracker.bitrateKbps = Number.isFinite(bitrate) ? Math.max(0, Math.round(bitrate)) : 0;

  const readyMs = pathItem.readyTime ? new Date(pathItem.readyTime).getTime() : now;
  const tracks = parseTracks(pathItem);

  return {
    live: true,
    path: pathName,
    readyAt: pathItem.readyTime || null,
    uptimeSec: Math.max(0, Math.floor((now - readyMs) / 1000)),
    bitrateKbps: tracker.bitrateKbps,
    bytesReceived,
    video: tracks.video,
    audio: tracks.audio,
  };
}

