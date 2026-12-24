import { WhepPlayer, buildWhepUrl } from '/player.js';

const DEFAULT_CONFIG = {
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
};

const $ = (id) => document.getElementById(id);

const els = {
  engineChip: $('engine-chip'),
  engineLabel: $('engine-label'),
  clockUtc: $('clock-utc'),
  monitorTitle: $('monitor-title'),
  monitorState: $('monitor-state'),
  monitorStateLabel: $('monitor-state-label'),
  previewVideo: $('preview-video'),
  screen: $('screen'),
  screenIdle: $('screen-idle'),
  idleTitle: $('idle-title'),
  idleText: $('idle-text'),
  screenLive: $('screen-live'),
  screenFormat: $('screen-format'),
  screenControls: $('screen-controls'),
  muteBtn: $('mute-btn'),
  iconVolumeOff: $('icon-volume-off'),
  iconVolumeOn: $('icon-volume-on'),
  fullscreenBtn: $('fullscreen-btn'),
  statBitrate: $('stat-bitrate'),
  statVideo: $('stat-video'),
  statAudio: $('stat-audio'),
  statUptime: $('stat-uptime'),
  rtmpAddress: $('rtmp-address'),
  rtmpKey: $('rtmp-key'),
  rtmpUrl: $('rtmp-url'),
  rtmpDirect: $('rtmp-direct'),
  rtmpPortChip: $('ingest-port-chip'),
  dirtyNote: $('dirty-note'),
  discardBtn: $('discard-btn'),
  applyBtn: $('apply-btn'),
  form: $('output-form'),
  ndiEnabled: $('ndi-enabled'),
  ndiStatus: $('ndi-status'),
  ndiStatusLabel: $('ndi-status-label'),
  ndiStatusDetail: $('ndi-status-detail'),
  ndiName: $('ndi-name'),
  ndiAppears: $('ndi-appears'),
  ndiRuntimeNote: $('ndi-runtime-note'),
  ndiError: $('ndi-error'),
  ndiErrorText: $('ndi-error-text'),
  ndiRetry: $('ndi-retry'),
  ndiErrorLink: $('ndi-error-link'),
  srtEnabled: $('srt-enabled'),
  srtStatus: $('srt-status'),
  srtStatusLabel: $('srt-status-label'),
  srtStatusDetail: $('srt-status-detail'),
  srtPort: $('srt-port'),
  srtLatency: $('srt-latency'),
  latencyNotice: $('latency-notice'),
  latencyNoticeText: $('latency-notice-text'),
  srtUrl: $('srt-url'),
  srtVmixHost: $('srt-vmix-host'),
  srtVmixPort: $('srt-vmix-port'),
  srtVmixLatency: $('srt-vmix-latency'),
  srtVmixStreamid: $('srt-vmix-streamid'),
  browserEnabled: $('browser-enabled'),
  browserStatus: $('browser-status'),
  browserStatusLabel: $('browser-status-label'),
  browserStatusDetail: $('browser-status-detail'),
  browserUrl: $('browser-url'),
  browserOpen: $('browser-open'),
  browserAudio: $('browser-audio'),
  browserVmixPort: $('browser-vmix-port'),
  browserVmixIce: $('browser-vmix-ice'),
  browserNotice: $('browser-notice'),
  browserNoticeText: $('browser-notice-text'),
  rtmpPort: $('rtmp-port'),
  webrtcPort: $('webrtc-port'),
  webrtcIcePort: $('webrtc-ice-port'),
  serverPort: $('server-port'),
  serverPortError: $('server-port-error'),
  serverPortNotice: $('server-port-notice'),
  serverPortNoticeText: $('server-port-notice-text'),
  restartServerBtn: $('restart-server-btn'),
  restartAppBtn: $('restart-app-btn'),
  updateAuto: $('update-auto-enabled'),
  updateStatus: $('update-status'),
  updateCheckBtn: $('update-check-btn'),
  updateInstallBtn: $('update-install-btn'),
  updateLink: $('update-link'),
  serviceStatus: $('service-status'),
  autostartSwitch: $('autostart-enabled'),
  autostartStatus: $('autostart-status'),
  serverNote: $('server-note'),
  rebootBtn: $('reboot-btn'),
  rebootNotice: $('reboot-notice'),
  rebootNoticeText: $('reboot-notice-text'),
  ndiRuntimeText: $('ndi-runtime-text'),
  ndiRuntimeLink: $('ndi-runtime-link'),
  publicHost: $('public-host'),
  addressSummary: $('address-summary'),
  detectedHost: $('detected-host'),
  checkIpBtn: $('check-ip-btn'),
  networkStatus: $('network-status'),
  addressDashPort: $('address-dash-port'),
  addressRtmpPort: $('address-rtmp-port'),
  addressSrtPort: $('address-srt-port'),
  addressWebrtcPort: $('address-webrtc-port'),
  addressIcePort: $('address-ice-port'),
  engineError: $('engine-error'),
  themeBtn: $('theme-btn'),
  themeLabel: $('theme-label'),
  iconMoon: $('icon-moon'),
  iconSun: $('icon-sun'),
  toast: $('toast'),
};

let savedConfig = null;
let savedSignature = '';
let lastState = null;
let dirty = false;
let applying = false;
let restartingServer = false;
let autostartBusy = false;
let rebootBusy = false;
let serverPortServerError = '';
let connectionLost = false;
let previewStatus = 'idle';
let pollInFlight = false;
let pollCount = 0;
let toastTimer = null;
let lastDetectedHost = null;
let suppressHostToast = false;
let updateBusy = false;
let loadedVersion = null;

const preview = new WhepPlayer(els.previewVideo, {
  muted: true,
  onStatus: (status) => {
    previewStatus = status;
    if (lastState) updateScreen(lastState);
  },
});

function pad2(number) {
  return String(number).padStart(2, '0');
}

function formatClock() {
  const now = new Date();
  els.clockUtc.textContent = `${pad2(now.getUTCHours())}:${pad2(now.getUTCMinutes())}:${pad2(now.getUTCSeconds())}`;
}

function formatUptime(totalSeconds) {
  const total = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`;
}

function formatBitrate(kbps) {
  if (!kbps || kbps <= 0) return '—';
  if (kbps >= 1000) return `${(kbps / 1000).toFixed(1)} Mbps`;
  return `${Math.round(kbps)} kbps`;
}

function formatVideo(video) {
  if (!video) return '—';
  if (video.width && video.height) return `${video.codec} · ${video.width}×${video.height}`;
  return video.codec || '—';
}

function formatAudio(audio) {
  if (!audio) return '—';
  const parts = [audio.codec];
  if (audio.sampleRate) {
    const khz = audio.sampleRate / 1000;
    parts.push(`${Number.isInteger(khz) ? khz : khz.toFixed(1)} kHz`);
  }
  if (audio.channels === 1) parts.push('mono');
  else if (audio.channels === 2) parts.push('stereo');
  else if (audio.channels > 2) parts.push(`${audio.channels} ch`);
  return parts.join(' · ');
}

function bracketHost(host) {
  const value = String(host || '').trim();
  if (!value) return 'localhost';
  if (value.includes(':') && !value.startsWith('[')) return `[${value}]`;
  return value;
}

function readDraft() {
  return {
    serverPort: Number(els.serverPort.value),
    publicHost: els.publicHost.value.trim(),
    autoUpdate: savedConfig ? savedConfig.autoUpdate !== false : true,
    ports: {
      rtmp: Number(els.rtmpPort.value),
      webrtc: Number(els.webrtcPort.value),
      webrtcIceUdp: Number(els.webrtcIcePort.value),
    },
    outputs: {
      browser: { enabled: els.browserEnabled.checked },
      srt: {
        enabled: els.srtEnabled.checked,
        port: Number(els.srtPort.value),
        latencyMs: Number(els.srtLatency.value),
      },
      ndi: {
        enabled: els.ndiEnabled.checked,
        name: els.ndiName.value.trim(),
      },
    },
  };
}

function validateServerPortDraft(draft, rawValue) {
  const port = draft.serverPort;
  if (rawValue === '' || !Number.isInteger(port) || port < 1024 || port > 65535) {
    return 'Server port must be a whole number from 1024 to 65535.';
  }
  if (port === 8554) return 'TCP port 8554 is reserved for the internal RTSP converter. Pick another server port.';
  if (port === 9997) return 'TCP port 9997 is reserved for the internal engine API. Pick another server port.';
  if (port === draft.ports.rtmp) return `RTMP port and server port cannot both be ${port}. Change one of them.`;
  if (port === draft.ports.webrtc) return `WebRTC HTTP port and server port cannot both be ${port}. Change one of them.`;
  return '';
}

function fillForm(config) {
  serverPortServerError = '';
  els.serverPort.value = String(config.serverPort);
  els.publicHost.value = config.publicHost || '';
  els.rtmpPort.value = String(config.ports.rtmp);
  els.webrtcPort.value = String(config.ports.webrtc);
  els.webrtcIcePort.value = String(config.ports.webrtcIceUdp);
  els.browserEnabled.checked = config.outputs.browser.enabled;
  els.srtEnabled.checked = config.outputs.srt.enabled;
  els.srtPort.value = String(config.outputs.srt.port);
  els.srtLatency.value = String(config.outputs.srt.latencyMs);
  els.ndiEnabled.checked = config.outputs.ndi.enabled;
  els.ndiName.value = config.outputs.ndi.name;
}

function updateControls() {
  els.applyBtn.disabled = !dirty || applying;
  els.applyBtn.textContent = applying ? 'Applying…' : 'Apply changes';
  els.dirtyNote.hidden = !dirty || applying;
  els.discardBtn.hidden = !dirty || applying;
  els.discardBtn.disabled = applying;
}

function refreshDirty() {
  if (!savedConfig) {
    dirty = false;
  } else {
    dirty = JSON.stringify(readDraft()) !== JSON.stringify(savedConfig);
  }
  updateControls();
}

function showToast(message, kind = 'info', duration = 3800) {
  clearTimeout(toastTimer);
  els.toast.textContent = message;
  els.toast.dataset.kind = kind;
  els.toast.hidden = false;
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, duration);
}

function setStatus(element, labelElement, detailElement, { state, label, detail = '' }) {
  element.dataset.state = state;
  labelElement.textContent = label;
  detailElement.textContent = detail;
}

function updateScreen(state) {
  const input = state.input;
  const browser = state.outputs.browser;

  let title = 'Waiting for the drone';
  let text = 'Start a custom RTMP livestream in DJI Fly. The preview appears here a moment after the feed goes live.';
  let mode = 'waiting';
  let show = true;

  if (!input.live) {
    // Defaults above describe the waiting state.
  } else if (!browser.enabled) {
    title = 'Browser output is off';
    text = 'Turn on Browser in the output rack and apply to preview the feed here. NDI and SRT do not need this preview.';
    mode = 'off';
  } else if (!browser.listening) {
    title = 'WebRTC is starting';
    text = 'Browser output is enabled, but its listener is not active. Check the engine message at the bottom of the page.';
    mode = 'pending';
  } else if (previewStatus === 'playing') {
    show = false;
  } else if (previewStatus === 'idle' || previewStatus === 'connecting') {
    title = 'Connecting preview';
    text = 'Opening a low-latency WebRTC preview.';
    mode = 'pending';
  } else if (previewStatus === 'reconnecting') {
    title = 'Reconnecting preview';
    text = `Trying the WebRTC preview again. If it does not recover, check that UDP port ${browser.iceUdpPort} reaches this server.`;
    mode = 'pending';
  } else {
    title = 'Preview unavailable';
    text = `The feed is live, but the browser preview could not connect. Check UDP port ${browser.iceUdpPort} or open the watch page directly.`;
    mode = 'error';
  }

  els.screenIdle.hidden = !show;
  if (show) {
    els.screenIdle.dataset.mode = mode;
    els.idleTitle.textContent = title;
    els.idleText.textContent = text;
  }
}

function updatePreviewSource(state) {
  const browser = state.outputs.browser;
  let source = null;
  if (browser.enabled && browser.listening && state.input.live && browser.whepPath) {
    source = buildWhepUrl(browser.whepPath, browser.port);
  }
  preview.setSource(source);
}

function render(state) {
  const draft = readDraft();
  const input = state.input;
  const engine = state.engine;
  const srt = state.outputs.srt;
  const browser = state.outputs.browser;
  const ndi = state.outputs.ndi;

  const savedHost = state.config.publicHost || '';
  let host;
  if (draft.publicHost) host = draft.publicHost;
  else if (savedHost) host = state.app.detectedHost;
  else host = state.app.displayHost;
  const addressHost = bracketHost(host);

  const dashboardPort = state.app.dashboardPort;
  const serverPortRaw = els.serverPort.value.trim();
  const draftServerPort = Number(serverPortRaw);
  const serverPortFieldError = validateServerPortDraft(draft, serverPortRaw) || serverPortServerError;
  const srtPortRaw = els.srtPort.value.trim();
  const latencyRaw = els.srtLatency.value.trim();
  const rtmpPort = els.rtmpPort.value.trim() || String(state.ingest.port);
  const webrtcPort = els.webrtcPort.value.trim() || String(browser.port);
  const icePort = els.webrtcIcePort.value.trim() || String(browser.iceUdpPort);

  // Engine state and footer.
  els.engineChip.dataset.state = engine.online ? 'online' : engine.running ? 'pending' : 'offline';
  els.engineLabel.textContent = engine.online ? 'Engine online' : engine.running ? 'Engine starting' : 'Engine offline';
  els.engineChip.title = engine.lastError || (engine.version ? `MediaMTX ${engine.version}` : '');
  if (connectionLost) {
    els.engineError.hidden = false;
    els.engineError.textContent = 'Cannot reach the impnlee Relay Deck server. Is it still running?';
  } else if (engine.lastError) {
    els.engineError.hidden = false;
    els.engineError.textContent = `MediaMTX: ${engine.lastError}`;
  } else {
    els.engineError.hidden = true;
    els.engineError.textContent = '';
  }

  // Monitor.
  els.monitorTitle.textContent = input.live ? 'Live from the drone' : 'Waiting for a feed';
  els.monitorState.dataset.state = input.live ? 'on' : 'off';
  els.monitorStateLabel.textContent = input.live ? 'Feed online' : 'Standby';
  els.screenLive.hidden = !input.live;
  els.screenControls.hidden = !input.live;
  els.screenFormat.hidden = !input.live;
  els.screenFormat.textContent = input.live ? formatVideo(input.video) : '';

  els.statBitrate.textContent = input.live ? formatBitrate(input.bitrateKbps) : '—';
  els.statVideo.textContent = input.live ? formatVideo(input.video) : '—';
  els.statAudio.textContent = input.live ? formatAudio(input.audio) : '—';
  els.statUptime.textContent = input.live ? formatUptime(input.uptimeSec) : '—';

  const isMuted = preview.muted;
  els.iconVolumeOff.hidden = !isMuted;
  els.iconVolumeOn.hidden = isMuted;
  els.muteBtn.setAttribute('aria-label', isMuted ? 'Unmute preview' : 'Mute preview');
  els.muteBtn.title = isMuted ? 'Unmute preview' : 'Mute preview';

  updateScreen(state);

  // Ingest links.
  els.rtmpPortChip.textContent = `RTMP · TCP ${rtmpPort}`;
  els.rtmpAddress.textContent = `rtmp://${addressHost}:${rtmpPort}/${state.ingest.basePath}`;
  els.rtmpKey.textContent = state.ingest.streamKey;
  els.rtmpUrl.textContent = `rtmp://${addressHost}:${rtmpPort}/${state.ingest.basePath}/${state.ingest.streamKey}`;
  els.rtmpDirect.textContent = `rtmp://${addressHost}:${rtmpPort}/${state.ingest.basePath}`;

  // Output preview values use the draft until changes are applied.
  els.ndiAppears.textContent = `${state.app.hostname} (${draft.outputs.ndi.name || 'DJI Drone'})`;

  const srtPortPreview = srtPortRaw || '…';
  els.srtUrl.textContent = `srt://${addressHost}:${srtPortPreview}?streamid=${srt.streamId}`;
  els.srtVmixHost.textContent = host;
  els.srtVmixPort.textContent = srtPortPreview;
  els.srtVmixLatency.textContent = latencyRaw || '…';

  // Latency safeguard: show the warnings from the server.
  const latency = state.latency || { warnings: [] };
  const latencyText = latency.warnings.map((item) => item.text).join(' ');
  els.latencyNotice.hidden = !latencyText;
  els.latencyNoticeText.textContent = latencyText;
  els.srtVmixStreamid.textContent = srt.streamId;

  els.browserUrl.textContent = `http://${addressHost}:${dashboardPort}/watch`;
  els.browserOpen.href = `http://${addressHost}:${dashboardPort}/watch`;
  els.browserVmixPort.textContent = webrtcPort;
  els.browserVmixIce.textContent = icePort;
  els.browserAudio.textContent = !input.live
    ? 'Appears when the feed is live'
    : !browser.enabled
      ? 'Browser output is off'
      : browser.audioLabel;

  // NDI status.
  let ndiView;
  if (!ndi.enabled) {
    ndiView = { state: 'off', label: 'Off', detail: 'Enable the switch, then apply.' };
  } else if (ndi.status === 'sending') {
    ndiView = {
      state: 'on',
      label: 'Sending to the network',
      detail: ndi.uptimeSec > 0 ? `running ${formatUptime(ndi.uptimeSec)}` : '',
    };
  } else if (ndi.status === 'starting') {
    ndiView = { state: 'pending', label: 'Starting NDI sender', detail: '' };
  } else if (ndi.status === 'error' || ndi.error) {
    ndiView = { state: 'error', label: 'Sender stopped', detail: 'See the message below.' };
  } else if (input.live) {
    ndiView = { state: 'pending', label: 'Starting shortly', detail: '' };
  } else {
    ndiView = { state: 'pending', label: 'Waiting for the feed', detail: 'Starts automatically' };
  }
  setStatus(els.ndiStatus, els.ndiStatusLabel, els.ndiStatusDetail, ndiView);

  const ndiErrorText = ndi.enabled ? ndi.error : null;
  els.ndiError.hidden = !ndiErrorText;
  els.ndiErrorText.textContent = ndiErrorText || '';
  els.ndiErrorLink.hidden = !/NDI runtime/i.test(ndiErrorText || '');
  const windowsNdi = state.app?.platform === 'win32';
  if (els.ndiRuntimeText && els.ndiRuntimeLink) {
    els.ndiRuntimeText.textContent = windowsNdi
      ? 'The Windows NDI sender rtmp2ndi.exe is missing. Run "npm run setup-ndi" once in the install folder, or set RTMP2NDI_PATH.'
      : 'Install the NDI SDK on this machine to send NDI. The sender starts when the feed is live and the runtime is found.';
    els.ndiRuntimeLink.hidden = windowsNdi;
  }
  els.ndiRuntimeNote.hidden = !(ndi.enabled && !ndi.runtimeFound && !ndiErrorText);

  // SRT status.
  let srtView;
  if (!srt.enabled) {
    srtView = { state: 'off', label: 'Off', detail: 'Enable the switch, then apply.' };
  } else if (srt.listening) {
    srtView = {
      state: 'on',
      label: `Listening on UDP ${srt.port}`,
      detail: input.live ? '' : 'Waiting for the feed',
    };
  } else if (!engine.online) {
    srtView = { state: 'pending', label: 'Engine offline', detail: 'The SRT listener is not available.' };
  } else {
    srtView = {
      state: 'error',
      label: `Not listening on UDP ${srt.port}`,
      detail: 'Check the engine message.',
    };
  }
  setStatus(els.srtStatus, els.srtStatusLabel, els.srtStatusDetail, srtView);

  // Browser status.
  let browserView;
  if (!browser.enabled) {
    browserView = { state: 'off', label: 'Off', detail: 'Enable the switch, then apply.' };
  } else if (browser.listening) {
    browserView = {
      state: 'on',
      label: `Listening on :${browser.port}`,
      detail: input.live ? '' : 'Waiting for the feed',
    };
  } else if (!engine.online) {
    browserView = { state: 'pending', label: 'Engine offline', detail: 'WebRTC is not available.' };
  } else {
    browserView = {
      state: 'error',
      label: `Not listening on :${browser.port}`,
      detail: 'Check the engine message.',
    };
  }
  setStatus(els.browserStatus, els.browserStatusLabel, els.browserStatusDetail, browserView);

  let browserNotice = '';
  if (draft.outputs.browser.enabled) {
    if (!browser.ffmpegAvailable) {
      browserNotice = 'FFmpeg was not found. Browser output shows video only for DJI\'s AAC audio. Run "npm run setup" to enable Opus audio.';
    } else if (input.live && browser.enabled && browser.converterError) {
      browserNotice = `The Opus audio converter stopped (${browser.converterError}). Browser output is video only until it recovers.`;
    }
  }
  els.browserNotice.hidden = !browserNotice;
  els.browserNoticeText.textContent = browserNotice;

  // Server port restart notice. The restart button is only for a saved pending port.
  const validDraftPort = serverPortRaw !== '' && Number.isInteger(draftServerPort) && draftServerPort >= 1024 && draftServerPort <= 65535;
  const targetServerPort = validDraftPort ? draftServerPort : state.app.serverPort;
  const savedPortPending = state.app.serverPort !== dashboardPort;
  const draftMatchesSavedPort = validDraftPort && draftServerPort === state.app.serverPort;
  let serverPortNotice = '';
  let showRestartButton = false;
  if (restartingServer) {
    serverPortNotice = `Restarting impnlee Relay Deck. Waiting for port ${state.app.serverPort}...`;
  } else if (!serverPortFieldError && targetServerPort !== dashboardPort) {
    showRestartButton = savedPortPending && draftMatchesSavedPort;
    if (state.app.portFromEnv) {
      serverPortNotice = showRestartButton
        ? `The PORT environment variable sets the active port ${dashboardPort}. Restart impnlee Relay Deck to use the saved server port ${state.app.serverPort} and drop the PORT override.`
        : `The PORT environment variable sets the active port ${dashboardPort}. Apply the change, then restart impnlee Relay Deck to use server port ${targetServerPort}.`;
    } else if (showRestartButton) {
      serverPortNotice = `Server port ${state.app.serverPort} is saved. Restart impnlee Relay Deck to use it. Then open http://${addressHost}:${state.app.serverPort}. This page stays on port ${dashboardPort} until then.`;
    } else {
      serverPortNotice = `Server port ${targetServerPort} takes effect after you apply it and restart impnlee Relay Deck. Then open http://${addressHost}:${targetServerPort}. This page stays on port ${dashboardPort} until then.`;
    }
  }
  els.serverPortNotice.hidden = !serverPortNotice;
  els.serverPortNoticeText.textContent = serverPortNotice;
  els.serverPortError.textContent = serverPortFieldError;
  els.serverPortError.hidden = !serverPortFieldError;
  if (serverPortFieldError) els.serverPort.setAttribute('aria-invalid', 'true');
  else els.serverPort.removeAttribute('aria-invalid');
  els.restartServerBtn.hidden = !(showRestartButton && !restartingServer);
  els.restartServerBtn.disabled = restartingServer;
  els.restartServerBtn.textContent = restartingServer ? 'Restarting…' : 'Restart impnlee Relay Deck';
  if (els.restartAppBtn) {
    els.restartAppBtn.disabled = restartingServer || rebootBusy;
    els.restartAppBtn.textContent = restartingServer ? 'Restarting…' : 'Restart impnlee Relay Deck';
  }

  // Server controls: autostart at boot, Windows service and reboot.
  const autostart = state.autostart || null;
  const managedByService = Boolean(autostart && autostart.managedBy === 'service');
  els.autostartSwitch.checked = Boolean(autostart && autostart.enabled);
  els.autostartSwitch.disabled = autostartBusy || rebootBusy || !autostart || managedByService || (!autostart.supported && !autostart.enabled);
  if (managedByService) {
    els.autostartStatus.textContent = autostart.enabled
      ? 'Started by the Windows service at boot.'
      : 'The Windows service is installed but stopped.';
  } else if (!autostart || !autostart.supported || autostart.needsSetup) {
    els.autostartStatus.textContent = '';
  } else if (autostartBusy) {
    els.autostartStatus.textContent = 'Changing autostart…';
  } else {
    if (autostart.platform === 'windows') {
      els.autostartStatus.textContent = autostart.enabled
        ? 'impnlee Relay Deck starts when you sign in to Windows.'
        : 'impnlee Relay Deck does not start when you sign in to Windows.';
    } else {
      els.autostartStatus.textContent = autostart.enabled
        ? 'impnlee Relay Deck starts when the server boots.'
        : 'impnlee Relay Deck does not start when the server boots.';
    }
  }
  let serverNote;
  if (rebootBusy) {
    serverNote = 'Rebooting the server now. This page loses the connection until the server is back.';
  } else if (autostart && !autostart.supported) {
    serverNote = autostart.reason;
  } else if (autostart && autostart.needsSetup) {
    serverNote =
      autostart.platform === 'windows'
        ? 'Autostart is not set up yet. The launcher script scripts/start-hidden.vbs is missing. Run "npm run setup" again.'
        : 'Autostart is not set up on this server yet. It needs the systemd unit /etc/systemd/system/relay-deck.service and the sudo rule /etc/sudoers.d/relay-deck on the server.';
  } else if (autostart && autostart.hint && (autostartBusy || autostart.enabled || state.config.serverPort === dashboardPort)) {
    serverNote = autostart.hint;
  } else if (autostart && state.config.serverPort !== dashboardPort) {
    serverNote = savedPortPending
      ? 'The saved server port is not active yet. Use the Restart impnlee Relay Deck button above, or run "node cli.js restart".'
      : 'The new server port takes effect after you apply it and restart impnlee Relay Deck, or run "node cli.js restart".';
  } else {
    serverNote = 'The dashboard is on the saved server port. To change it, set a new port above and apply.';
  }
  els.serverNote.textContent = serverNote;
  const service = state.service || null;
  let serviceText = '';
  if (service && service.supported) {
    if (service.serviceMode) serviceText = 'Running as the Windows service. It starts at boot, before sign-in.';
    else if (service.installed && service.running) serviceText = 'The Windows service is installed and running.';
    else if (service.installed) serviceText = 'The Windows service is installed and stopped. Start it with "node cli.js service start".';
    else serviceText = 'Windows service: not installed. To start at boot without sign-in, run "node cli.js service install".';
  }
  if (els.serviceStatus) {
    els.serviceStatus.hidden = !serviceText;
    els.serviceStatus.textContent = serviceText;
  }
  const rebootInfo = state.reboot || null;
  const rebootAvailable = Boolean(rebootInfo && rebootInfo.allowed);
  const autostartOn = Boolean(autostart && autostart.enabled);
  // The reboot button stays hidden unless autostart is on, so a reboot always brings the relay back.
  els.rebootNotice.hidden = !rebootAvailable || !autostartOn;
  if (els.rebootNoticeText) {
    if (autostartOn && managedByService) {
      els.rebootNoticeText.textContent = 'The stream stops and the dashboard goes offline until the computer is back. Autostart is on through the Windows service, so impnlee Relay Deck starts again at boot.';
    } else if (autostartOn && autostart && autostart.platform === 'windows') {
      els.rebootNoticeText.textContent = 'The stream stops and the dashboard goes offline until the computer is back. Autostart is on, so impnlee Relay Deck starts again after you sign in to Windows.';
    } else {
      els.rebootNoticeText.textContent = 'The stream stops and the dashboard goes offline until the server is back. Autostart is on, so impnlee Relay Deck starts again by itself.';
    }
  }
  els.rebootBtn.disabled = rebootBusy || autostartBusy || restartingServer;
  els.rebootBtn.textContent = rebootBusy ? 'Rebooting…' : 'Reboot server';
  if (rebootInfo && !rebootInfo.allowed && (!autostart || autostart.supported) && rebootInfo.reason && rebootInfo.reason !== serverNote) {
    els.serverNote.textContent = [serverNote, rebootInfo.reason].join(' ');
  }

  // Software update.
  const update = state.update || {};
  if (els.updateAuto) {
    els.updateAuto.checked = state.config.autoUpdate !== false;
    const updateLocked = updateBusy || update.installing || restartingServer || rebootBusy;
    els.updateAuto.disabled = updateLocked;
    const status = update.status || 'idle';
    if (status === 'checking') {
      els.updateStatus.textContent = 'Checking GitHub for a new version…';
    } else if (status === 'available') {
      els.updateStatus.textContent = `Version ${update.latestVersion} is available. You have ${update.currentVersion}.`;
    } else if (status === 'up-to-date') {
      els.updateStatus.textContent = `Version ${update.currentVersion} is the latest.`;
    } else if (status === 'downloading') {
      els.updateStatus.textContent = `Downloading version ${update.latestVersion}…`;
    } else if (status === 'installing') {
      els.updateStatus.textContent = `Installing version ${update.latestVersion}…`;
    } else if (status === 'restarting') {
      els.updateStatus.textContent = `Restarting on version ${update.latestVersion}…`;
    } else if (status === 'error') {
      els.updateStatus.textContent = `Update problem: ${update.error || 'Unknown error.'}`;
    } else {
      els.updateStatus.textContent = `Version ${update.currentVersion || state.app.version}.`;
    }
    if (update.checkedAt && !['checking', 'downloading', 'installing', 'restarting'].includes(status)) {
      const checkedAt = new Date(update.checkedAt);
      els.updateStatus.textContent += ` Last checked ${checkedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`;
    }
    const showInstall = status === 'available' && !update.installing;
    els.updateInstallBtn.hidden = !showInstall;
    els.updateInstallBtn.disabled = updateLocked || update.installing;
    els.updateInstallBtn.textContent = `Install version ${update.latestVersion || ''}`.trim();
    els.updateCheckBtn.disabled = updateLocked || status === 'checking';
    els.updateCheckBtn.textContent = status === 'checking' ? 'Checking…' : 'Check for updates';
    if (els.updateLink) {
      const hasLink = Boolean(update.releaseUrl) && (status === 'available' || status === 'downloading' || status === 'installing');
      els.updateLink.hidden = !hasLink;
      if (hasLink) els.updateLink.href = update.releaseUrl;
    }
  }

  // Addressing.
  els.addressSummary.textContent = host;
  els.detectedHost.textContent = state.app.detectedHost;
  if (els.networkStatus) {
    const network = state.network || {};
    const checkedAt = new Date(network.lastCheckedAt || state.now || Date.now());
    let text = `Checked ${checkedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
    if (network.followsDetected) text += ' · public host follows the machine IP';
    if (network.lastChangedAt) {
      const changedAt = new Date(network.lastChangedAt);
      text += ` · last change ${changedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    }
    els.networkStatus.textContent = text;
  }
  els.addressDashPort.textContent = String(dashboardPort);
  els.addressRtmpPort.textContent = rtmpPort;
  els.addressSrtPort.textContent = srtPortPreview;
  els.addressWebrtcPort.textContent = webrtcPort;
  els.addressIcePort.textContent = icePort;
}

async function refreshServerControls() {
  try {
    const response = await fetch('/api/autostart', { cache: 'no-store' });
    if (!response.ok) return;
    const payload = await response.json();
    if (!lastState) return;
    const changed = JSON.stringify([payload.autostart, payload.reboot, payload.service]) !== JSON.stringify([lastState.autostart, lastState.reboot, lastState.service]);
    lastState = { ...lastState, autostart: payload.autostart, reboot: payload.reboot, service: payload.service };
    if (changed) render(lastState);
  } catch {
    // The next poll reports the connection loss.
  }
}

function applyState(state) {
  const version = state.app?.version || '';
  if (loadedVersion === null) loadedVersion = version;
  else if (version && version !== loadedVersion) {
    // The server was updated and restarted. Reload to use the new dashboard files.
    window.location.reload();
    return;
  }
  const signature = JSON.stringify(state.config);
  const savedChanged = signature !== savedSignature;

  const detected = state.app?.detectedHost || '';
  if (!suppressHostToast && lastDetectedHost !== null && detected && detected !== lastDetectedHost) {
    const follows = Boolean(state.config?.publicHost && state.config.publicHost === detected);
    showToast(
      `Network address changed. Links now use ${state.app.displayHost}.${follows ? ' The public host moved with it.' : ''}`,
      'info',
      7000,
    );
  }
  if (detected) lastDetectedHost = detected;

  lastState = state;
  savedConfig = state.config;
  savedSignature = signature;

  if (!dirty && savedChanged) fillForm(savedConfig);
  refreshDirty();
  updatePreviewSource(state);
  render(state);
}

async function pollState() {
  if (pollInFlight) return;
  pollInFlight = true;
  try {
    const response = await fetch('/api/state', { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const state = await response.json();
    connectionLost = false;
    applyState(state);
    if (pollCount++ % 3 === 0) await refreshServerControls();
  } catch {
    if (!connectionLost) {
      connectionLost = true;
      els.engineChip.dataset.state = 'offline';
      els.engineLabel.textContent = 'Dashboard offline';
      els.engineError.hidden = false;
      els.engineError.textContent = 'Cannot reach the impnlee Relay Deck server. Is it still running?';
    }
  } finally {
    pollInFlight = false;
  }
}

async function checkIp() {
  if (!els.checkIpBtn || els.checkIpBtn.disabled) return;
  els.checkIpBtn.disabled = true;
  try {
    const response = await fetch('/api/network', { cache: 'no-store' });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      showToast(payload.error || 'Could not check the network address.', 'error');
      return;
    }
    if (payload.state) {
      suppressHostToast = true;
      try {
        applyState(payload.state);
      } finally {
        suppressHostToast = false;
      }
    }
    const changed = Boolean(payload.changed);
    if (changed) showToast(`Network address changed. Links now use ${payload.displayHost}.`, 'success', 6000);
    else showToast(`Network address is ${payload.displayHost}.`, 'info');
  } catch {
    showToast('Cannot reach the impnlee Relay Deck server. Check that it is running.', 'error');
  } finally {
    els.checkIpBtn.disabled = false;
  }
}

function updateFromPayload(payload) {
  const { ok, state, ...info } = payload;
  return info;
}

async function checkUpdates() {
  if (updateBusy) return;
  updateBusy = true;
  if (lastState) render(lastState);
  try {
    const response = await fetch('/api/update/check', { method: 'POST' });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      showToast(payload.error || 'Could not check for updates.', 'error', 6000);
      return;
    }
    if (payload.state) applyState({ ...payload.state, update: updateFromPayload(payload) });
    if (payload.status === 'available') showToast(`Version ${payload.latestVersion} is available.`, 'info', 6000);
    else if (payload.status === 'up-to-date') showToast(`Version ${payload.currentVersion} is the latest.`, 'success');
    else if (payload.status === 'error') showToast(`Update check failed: ${payload.error || 'Unknown error.'}`, 'error', 7000);
  } catch {
    showToast('Cannot reach the impnlee Relay Deck server. Check that it is running.', 'error');
  } finally {
    updateBusy = false;
    if (lastState) render(lastState);
  }
}

async function installUpdate() {
  if (updateBusy || !lastState) return;
  const update = lastState.update || {};
  const live = Boolean(lastState.input?.live);
  const message = live
    ? `Install version ${update.latestVersion} now? The live stream stops. impnlee Relay Deck installs the update and restarts. The feed must start again.`
    : `Install version ${update.latestVersion} now? impnlee Relay Deck installs the update and restarts. This page reloads when the new version is ready.`;
  if (!window.confirm(message)) return;
  updateBusy = true;
  render(lastState);
  try {
    const response = await fetch('/api/update/install', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ force: true }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      showToast(payload.error || 'Could not start the update.', 'error', 7000);
      return;
    }
    if (payload.state) applyState({ ...payload.state, update: updateFromPayload(payload) });
    if (payload.upToDate) {
      showToast(`Version ${payload.currentVersion} is the latest.`, 'success');
      return;
    }
    showToast('Installing the update. This page reloads when the new version is ready.', 'info', 8000);
  } catch {
    showToast('Cannot reach the impnlee Relay Deck server. Check that it is running.', 'error');
  } finally {
    updateBusy = false;
    if (lastState) render(lastState);
  }
}

async function toggleAutoUpdate() {
  if (updateBusy || !lastState) return;
  const enabled = els.updateAuto.checked;
  updateBusy = true;
  render(lastState);
  try {
    const response = await fetch('/api/update/auto', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      showToast(payload.error || 'Could not change the update setting.', 'error', 6000);
      return;
    }
    if (payload.state) applyState({ ...payload.state, update: payload.update || payload.state.update });
    showToast(enabled ? 'Automatic updates turned on.' : 'Automatic updates turned off.', 'success');
  } catch {
    showToast('Cannot reach the impnlee Relay Deck server. Check that it is running.', 'error');
  } finally {
    updateBusy = false;
    if (lastState) render(lastState);
  }
}

async function applyChanges() {
  if (!dirty || applying) return;
  refreshDirty();
  if (!dirty) return;

  const draft = readDraft();
  if (!draft.outputs.ndi.name) {
    showToast('Enter a name for the NDI source.', 'error');
    els.ndiName.focus();
    return;
  }

  serverPortServerError = '';
  applying = true;
  updateControls();
  try {
    const response = await fetch('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(draft),
    });
    const payload = await response.json().catch(() => ({ error: `The server answered HTTP ${response.status}.` }));
    if (!response.ok) {
      const message = payload.error || 'Could not save the output settings.';
      if (/server port/i.test(message)) serverPortServerError = message;
      showToast(message, 'error', 5200);
      return;
    }

    applying = false;
    dirty = false;
    savedConfig = payload.state.config;
    savedSignature = JSON.stringify(savedConfig);
    fillForm(savedConfig);
    applyState(payload.state);

    if (Array.isArray(payload.warnings) && payload.warnings.length > 0) {
      showToast(payload.warnings[0], 'warning', 6500);
    } else {
      showToast('Settings updated.', 'success');
    }
  } catch {
    showToast('Cannot reach the impnlee Relay Deck server. Check that it is running.', 'error', 5200);
  } finally {
    applying = false;
    updateControls();
    if (lastState) render(lastState);
  }
}

function discardChanges() {
  if (!savedConfig || applying) return;
  fillForm(savedConfig);
  dirty = false;
  updateControls();
  if (lastState) render(lastState);
}

async function waitForServer(origin, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      await fetch(`${origin}/healthz?t=${Date.now()}`, {
        mode: 'no-cors',
        cache: 'no-store',
        signal: AbortSignal.timeout(1500),
      });
      return true;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }
  return false;
}

async function restartServer() {
  if (restartingServer || !lastState) return;
  const targetPort = lastState.app.serverPort;
  restartingServer = true;
  render(lastState);

  let payload;
  try {
    const response = await fetch('/api/restart', { method: 'POST' });
    payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      restartingServer = false;
      render(lastState);
      showToast(payload.error || 'Could not restart impnlee Relay Deck.', 'error', 5200);
      return;
    }
  } catch {
    // The connection can close after the server accepts the restart.
    payload = { ok: true, toPort: targetPort };
  }

  // Give the old process time to close its port, so the health check cannot reach it.
  await new Promise((resolve) => setTimeout(resolve, 800));
  const target = new URL(window.location.href);
  target.port = String(payload.toPort || targetPort);
  target.pathname = '/';
  target.search = '';
  target.hash = '';
  const ready = await waitForServer(target.origin, 45000);
  if (ready) {
    window.location.replace(target.toString());
  } else {
    restartingServer = false;
    if (lastState) render(lastState);
    els.serverPortNoticeText.textContent = `impnlee Relay Deck did not answer on port ${target.port}. Open ${target.origin} manually, or check run/relay.log.`;
    showToast(`Could not reach the dashboard on port ${target.port}.`, 'error', 8000);
  }
}

async function toggleAutostart() {
  if (autostartBusy || !lastState) return;
  const enabled = els.autostartSwitch.checked;
  autostartBusy = true;
  render(lastState);
  try {
    const response = await fetch('/api/autostart', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      showToast(payload.error || 'Could not change autostart.', 'error', 6000);
      return;
    }
    lastState = { ...lastState, autostart: payload.autostart, reboot: payload.reboot || lastState.reboot };
    showToast(enabled ? 'Autostart turned on.' : 'Autostart turned off.', 'success');
  } catch {
    showToast('Cannot reach the impnlee Relay Deck server. Check that it is running.', 'error');
  } finally {
    autostartBusy = false;
    if (lastState) render(lastState);
  }
}

async function rebootServer() {
  if (rebootBusy) return;
  const autostartOn = Boolean(lastState?.autostart?.enabled);
  const isWindows = lastState?.autostart?.platform === 'windows';
  const serviceManaged = lastState?.autostart?.managedBy === 'service';
  let message;
  if (autostartOn && serviceManaged) {
    message = 'Reboot the computer now? The stream stops and the dashboard goes offline until the computer is back. Autostart is on through the Windows service, so impnlee Relay Deck starts again at boot.';
  } else if (autostartOn && isWindows) {
    message = 'Reboot the computer now? The stream stops and the dashboard goes offline until the computer is back. Autostart is on, so impnlee Relay Deck starts again after you sign in to Windows.';
  } else if (autostartOn) {
    message = 'Reboot the server now? The stream stops and the dashboard goes offline until the server is back. Autostart is on, so impnlee Relay Deck starts again by itself.';
  } else if (isWindows) {
    message = 'Reboot the computer now? The stream stops and the dashboard goes offline until the computer is back. Autostart is off: a reboot without autostart leaves impnlee Relay Deck off until you start it by hand.';
  } else {
    message = 'Reboot the server now? The stream stops and the dashboard goes offline until the server is back. Autostart is off: a reboot without autostart leaves impnlee Relay Deck off until you start it by hand.';
  }
  const ok = window.confirm(message);
  if (!ok) return;
  rebootBusy = true;
  if (lastState) render(lastState);
  try {
    const response = await fetch('/api/reboot', { method: 'POST' });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      rebootBusy = false;
      if (lastState) render(lastState);
      showToast(payload.error || 'Could not reboot the server.', 'error', 6000);
      return;
    }
    showToast('Reboot started. This page reconnects when the server is back.', 'info', 10000);
  } catch {
    // The connection can close while the server goes down.
    showToast('Reboot started. This page reconnects when the server is back.', 'info', 10000);
  }
}

async function retryNdi() {
  els.ndiRetry.disabled = true;
  try {
    const response = await fetch('/api/ndi/retry', { method: 'POST' });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      showToast(payload.error || 'Could not retry the NDI sender.', 'error');
      return;
    }
    applyState(payload.state);
    showToast('NDI retry requested.', 'info');
  } catch {
    showToast('Cannot reach the impnlee Relay Deck server. Check that it is running.', 'error');
  } finally {
    els.ndiRetry.disabled = false;
  }
}

async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to the selection method below.
  }

  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.top = '-1000px';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  area.setSelectionRange(0, text.length);
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  document.body.removeChild(area);
  return ok;
}

async function handleCopy(button) {
  const target = document.getElementById(button.dataset.copyTarget);
  const text = target?.textContent?.trim() || '';
  if (!text) return;

  const ok = await copyText(text);
  if (!ok) {
    showToast('Could not copy automatically. Select the text and copy it manually.', 'error');
    return;
  }

  if (!button.dataset.originalLabel) button.dataset.originalLabel = button.getAttribute('aria-label') || 'Copy';
  button.classList.add('copied');
  button.setAttribute('aria-label', 'Copied');
  clearTimeout(button._copyTimer);
  button._copyTimer = setTimeout(() => {
    button.classList.remove('copied');
    button.setAttribute('aria-label', button.dataset.originalLabel);
  }, 1600);
}

function updateFullscreenLabel() {
  const active = document.fullscreenElement === els.screen;
  const label = active ? 'Exit fullscreen' : 'Enter fullscreen';
  els.fullscreenBtn.setAttribute('aria-label', label);
  els.fullscreenBtn.title = label;
}

function isDarkTheme() {
  return document.documentElement.dataset.theme === 'dark';
}

function applyThemeIcon() {
  const dark = isDarkTheme();
  els.iconMoon.hidden = dark;
  els.iconSun.hidden = !dark;
  els.themeLabel.textContent = dark ? 'Light' : 'Dark';
  const label = dark ? 'Switch to light theme' : 'Switch to dark theme';
  els.themeBtn.setAttribute('aria-label', label);
  els.themeBtn.title = label;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0C1418' : '#E8E3D5');
}

function toggleTheme() {
  const dark = !isDarkTheme();
  if (dark) document.documentElement.dataset.theme = 'dark';
  else document.documentElement.dataset.theme = 'light';
  try {
    localStorage.setItem('relay-theme', dark ? 'dark' : 'light');
  } catch {
    // The browser does not allow local storage.
  }
  applyThemeIcon();
}

function bindEvents() {
  const onFormChange = () => {
    if (applying) return;
    serverPortServerError = '';
    refreshDirty();
    if (lastState) render(lastState);
  };
  els.form.addEventListener('input', onFormChange);
  els.form.addEventListener('change', onFormChange);
  els.form.addEventListener('submit', (event) => {
    event.preventDefault();
    applyChanges();
  });

  els.applyBtn.addEventListener('click', applyChanges);
  els.discardBtn.addEventListener('click', discardChanges);
  els.ndiRetry.addEventListener('click', retryNdi);
  els.checkIpBtn?.addEventListener('click', checkIp);
  els.updateCheckBtn?.addEventListener('click', checkUpdates);
  els.updateInstallBtn?.addEventListener('click', installUpdate);
  els.updateAuto?.addEventListener('change', toggleAutoUpdate);
  els.restartServerBtn.addEventListener('click', restartServer);
  if (els.restartAppBtn) els.restartAppBtn.addEventListener('click', restartServer);
  els.autostartSwitch.addEventListener('change', toggleAutostart);
  els.rebootBtn.addEventListener('click', rebootServer);
  els.themeBtn.addEventListener('click', toggleTheme);

  document.addEventListener('click', (event) => {
    const button = event.target.closest('[data-copy-target]');
    if (button) handleCopy(button);
  });

  els.muteBtn.addEventListener('click', () => {
    preview.setMuted(!preview.muted);
    if (lastState) render(lastState);
  });

  els.fullscreenBtn.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement === els.screen) {
        await document.exitFullscreen();
      } else if (els.screen.requestFullscreen) {
        await els.screen.requestFullscreen();
      } else {
        showToast('Fullscreen is not available in this browser.', 'warning');
      }
    } catch {
      showToast('Fullscreen was blocked by the browser.', 'warning');
    }
    updateFullscreenLabel();
  });
  document.addEventListener('fullscreenchange', updateFullscreenLabel);
}

async function init() {
  fillForm(DEFAULT_CONFIG);
  applyThemeIcon();
  bindEvents();
  updateControls();
  formatClock();
  setInterval(formatClock, 1000);
  await pollState();
  setInterval(pollState, 1000);
}

init();
