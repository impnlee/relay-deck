import { WhepPlayer, buildWhepUrl } from '/player.js';

const video = document.getElementById('watch-video');
const message = document.getElementById('watch-message');
const title = document.getElementById('watch-title');
const text = document.getElementById('watch-text');

const startMuted = new URLSearchParams(window.location.search).get('muted') === '1';
let previewStatus = 'idle';
let lastState = null;
let hasPlayed = false;
let pollInFlight = false;
let pollTimer = null;

const player = new WhepPlayer(video, {
  muted: startMuted,
  onStatus: (status) => {
    previewStatus = status;
    if (status === 'playing') hasPlayed = true;
    updateMessage();
  },
});

function setMessage(heading, body) {
  title.textContent = heading;
  text.textContent = body;
  message.hidden = false;
}

function updateMessage() {
  if (!lastState) {
    setMessage('Connecting to impnlee Relay Deck', 'Waiting for the server to answer.');
    return;
  }

  const input = lastState.input;
  const browser = lastState.outputs.browser;

  if (!browser.enabled) {
    setMessage('Browser output is off', 'Enable Browser output in impnlee Relay Deck, then apply the change.');
    return;
  }

  if (!input.live) {
    setMessage('Waiting for the drone', 'Start the RTMP livestream in DJI Fly. This page shows the feed automatically.');
    return;
  }

  if (!browser.listening) {
    setMessage('WebRTC is starting', 'Browser output is enabled, but its listener is not active yet.');
    return;
  }

  if (previewStatus === 'playing') {
    message.hidden = true;
    return;
  }

  if (hasPlayed && (previewStatus === 'reconnecting' || previewStatus === 'connecting')) {
    // Keep the video on screen while the player reconnects or switches to the Opus path.
    // vMix should not capture a status card in the middle of a live feed.
    message.hidden = true;
    return;
  }

  if (previewStatus === 'reconnecting') {
    setMessage('Reconnecting to the feed', `Trying the WebRTC preview again. Check UDP port ${browser.iceUdpPort} if this does not recover.`);
  } else {
    setMessage('Connecting to the feed', 'Opening a low-latency WebRTC preview.');
  }
}

function updateSource(state) {
  const browser = state.outputs.browser;
  let source = null;
  if (browser.enabled && browser.listening && state.input.live && browser.whepPath) {
    source = buildWhepUrl(browser.whepPath, browser.port);
  }
  player.setSource(source);
}

// Poll less often while the feed plays. WebRTC reconnects on its own, and the
// state poll only watches for live/offline changes. This keeps vMix light.
function schedulePoll() {
  clearTimeout(pollTimer);
  pollTimer = setTimeout(poll, previewStatus === 'playing' ? 5000 : 1000);
}

async function poll() {
  if (pollInFlight) {
    schedulePoll();
    return;
  }
  pollInFlight = true;
  try {
    const response = await fetch('/api/state', { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const state = await response.json();
    const newFeed = Boolean(state.input.live) && (!lastState || !lastState.input.live || lastState.input.path !== state.input.path);
    if (!state.input.live || newFeed) hasPlayed = false;
    lastState = state;
    updateSource(state);
    updateMessage();
  } catch {
    if (lastState) {
      updateMessage();
    } else {
      setMessage('Connecting to impnlee Relay Deck', 'Waiting for the server to answer.');
    }
  } finally {
    pollInFlight = false;
    schedulePoll();
  }
}

// If Chromium blocks autoplay with sound, the player starts muted and unmutes on this gesture.
document.addEventListener('pointerdown', () => {
  if (!startMuted && video.muted && previewStatus !== 'idle') player.setMuted(false);
});

updateMessage();
poll();
