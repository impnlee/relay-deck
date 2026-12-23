/**
 * Minimal WHEP player for MediaMTX. Keeps a low jitter buffer and retries
 * automatically while the stream or engine is reconnecting.
 */
export function buildWhepUrl(streamPath, port = 8889) {
  const hostname = window.location.hostname.replace(/^\[|\]$/g, '');
  const host = hostname.includes(':') ? `[${hostname}]` : hostname;
  const encodedPath = streamPath.split('/').map(encodeURIComponent).join('/');
  return `${window.location.protocol}//${host}:${port}/${encodedPath}/whep`;
}

function waitForIceGathering(pc, timeoutMs = 1200) {
  return new Promise((resolve) => {
    if (pc.iceGatheringState === 'complete') {
      resolve();
      return;
    }
    const finish = () => {
      clearTimeout(timer);
      pc.removeEventListener('icegatheringstatechange', onChange);
      resolve();
    };
    const onChange = () => {
      if (pc.iceGatheringState === 'complete') finish();
    };
    const timer = setTimeout(finish, timeoutMs);
    pc.addEventListener('icegatheringstatechange', onChange);
  });
}

export class WhepPlayer {
  constructor(video, { muted = false, onStatus = () => {} } = {}) {
    this.video = video;
    this.muted = muted;
    this.onStatus = onStatus;
    this.video.muted = muted;
    this.video.autoplay = true;
    this.video.playsInline = true;

    this.sourceUrl = null;
    this.session = 0;
    this.pc = null;
    this.resourceUrl = null;
    this.retryTimer = null;
    this.status = 'idle';
    this.hasPlayed = false;
    this.attempt = 0;

    this.video.addEventListener('playing', () => {
      if (!this.sourceUrl) return;
      this.hasPlayed = true;
      this._setStatus('playing');
    });
    this.video.addEventListener('click', () => {
      if (this.video.paused) this.video.play().catch(() => {});
    });
  }

  _setStatus(status) {
    if (this.status === status) return;
    this.status = status;
    this.onStatus(status);
  }

  setMuted(muted) {
    this.muted = muted;
    this.video.muted = muted;
    if (!muted) this.video.play().catch(() => {});
  }

  setSource(url) {
    if (url === this.sourceUrl) return;
    this.sourceUrl = url || null;
    this.session += 1;
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this._closePeer();

    if (!this.sourceUrl) {
      this.attempt = 0;
      this.hasPlayed = false;
      this._setStatus('idle');
      return;
    }

    this.attempt = 0;
    this.hasPlayed = false;
    this._connect(this.session);
  }

  stop() {
    this.setSource(null);
  }

  _closePeer() {
    if (this.pc) {
      const pc = this.pc;
      this.pc = null;
      pc.ontrack = null;
      pc.onconnectionstatechange = null;
      try {
        pc.close();
      } catch {
        // The peer connection was already closed.
      }
    }
    if (this.resourceUrl) {
      const resource = this.resourceUrl;
      this.resourceUrl = null;
      fetch(resource, { method: 'DELETE', keepalive: true }).catch(() => {});
    }
    if (this.video.srcObject) this.video.srcObject = null;
  }

  _scheduleRetry(session, delayMs) {
    if (session !== this.session || !this.sourceUrl) return;
    clearTimeout(this.retryTimer);
    this._setStatus(this.hasPlayed ? 'reconnecting' : 'connecting');
    this.retryTimer = setTimeout(() => {
      if (session === this.session && this.sourceUrl) this._connect(session);
    }, delayMs);
  }

  _playVideo() {
    const playPromise = this.video.play();
    if (!playPromise || !playPromise.catch) return;
    playPromise.catch((error) => {
      if (error?.name !== 'NotAllowedError') return;
      // Autoplay with sound was blocked. Start muted, then unmute on the first click or key.
      this.video.muted = true;
      this.video.play().catch(() => {});
      const unlock = () => {
        document.removeEventListener('pointerdown', unlock);
        document.removeEventListener('keydown', unlock);
        this.video.muted = this.muted;
        this.video.play().catch(() => {});
      };
      document.addEventListener('pointerdown', unlock);
      document.addEventListener('keydown', unlock);
    });
  }

  async _connect(session) {
    if (session !== this.session || !this.sourceUrl) return;
    this._closePeer();
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.attempt += 1;

    if (!this.hasPlayed) this._setStatus('connecting');

    let pc;
    try {
      pc = new RTCPeerConnection({ iceServers: [] });
      this.pc = pc;
      pc.addTransceiver('video', { direction: 'recvonly' });
      pc.addTransceiver('audio', { direction: 'recvonly' });

      pc.ontrack = (event) => {
        if (session !== this.session) return;
        const stream = event.streams[0] || new MediaStream([event.track]);
        if (this.video.srcObject !== stream) this.video.srcObject = stream;
        this._playVideo();
      };

      pc.onconnectionstatechange = () => {
        if (session !== this.session || this.pc !== pc) return;
        if (pc.connectionState === 'failed') {
          this._scheduleRetry(session, 700);
        } else if (pc.connectionState === 'disconnected') {
          setTimeout(() => {
            if (session === this.session && this.pc === pc && pc.connectionState === 'disconnected') {
              this._scheduleRetry(session, 300);
            }
          }, 1500);
        }
      };

      const offer = await pc.createOffer();
      if (session !== this.session) return;
      await pc.setLocalDescription(offer);
      await waitForIceGathering(pc, 1200);
      if (session !== this.session || this.pc !== pc) return;

      const response = await fetch(this.sourceUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/sdp', Accept: 'application/sdp' },
        body: pc.localDescription.sdp,
      });
      if (session !== this.session || this.pc !== pc) return;

      if (!response.ok) {
        const message = await response.text().catch(() => '');
        throw new Error(`WHEP answered ${response.status}${message ? `: ${message.slice(0, 120)}` : ''}`);
      }

      const location = response.headers.get('Location');
      if (location) {
        try {
          this.resourceUrl = new URL(location, this.sourceUrl).toString();
        } catch {
          this.resourceUrl = location;
        }
      }

      const answerSdp = await response.text();
      if (session !== this.session || this.pc !== pc) return;
      await pc.setRemoteDescription({ type: 'answer', sdp: answerSdp });

      for (const receiver of pc.getReceivers()) {
        try {
          if ('jitterBufferTarget' in receiver) receiver.jitterBufferTarget = 0;
          if ('playoutDelayHint' in receiver) receiver.playoutDelayHint = 0;
        } catch {
          // The browser does not allow changing this buffer.
        }
      }
    } catch (error) {
      if (session !== this.session) return;
      const delayMs = Math.min(3000, 600 * 2 ** Math.min(this.attempt - 1, 3));
      this._scheduleRetry(session, delayMs);
    }
  }
}
