// Latency safeguard: checks the settings that add delay to the streams.
// The engine already runs without HLS, recording or transcoding, so the main
// delay sources are SRT latency, a buffering browser preview, and the audio
// converter. This module reports warnings and a low-latency hint.

export const LOW_LATENCY_SRT_MS = 120;
export const LOW_LATENCY_SRT_MAX_MS = 300;

/**
 * Returns delay warnings for the config and the live stream state.
 * Each warning is a short text for the dashboard and the CLI.
 */
export function latencyReport({ config, input = null, browser = null }) {
  const warnings = [];
  const srt = config.outputs.srt;
  const ndi = config.outputs.ndi;
  const browserCfg = config.outputs.browser;
  const latencyMs = srt.latencyMs;

  if (srt.enabled && latencyMs > LOW_LATENCY_SRT_MS) {
    warnings.push({
      code: 'srt-latency',
      text: `SRT latency is ${latencyMs} ms. Every SRT output waits at least this long. Set ${LOW_LATENCY_SRT_MS} ms on a clean LAN for the lowest delay.`,
    });
  }
  if (srt.enabled && latencyMs > LOW_LATENCY_SRT_MAX_MS) {
    warnings.push({
      code: 'srt-latency-high',
      text: `SRT latency ${latencyMs} ms adds more than a third of a second of delay. Lower it if the network is stable.`,
    });
  }

  // Browser playback: the WebRTC player keeps a zero jitter buffer, so the
  // preview is the lowest-latency route. Warn when the page cannot use it.
  if (browserCfg.enabled && browser) {
    if (input && input.live && !browser.listening) {
      warnings.push({
        code: 'webrtc-offline',
        text: 'The feed is live, but WebRTC is not listening. Browser and preview delay rises until port ' + browser.port + ' is open and the engine restarts it.',
      });
    }
    if (input && input.live && browser.listening && browser.audioMode === 'video-only') {
      warnings.push({
        code: 'audio-converter',
        text: 'FFmpeg audio conversion is not running. Browser audio is off, and the lowest-latency audio path is NDI or SRT.',
      });
    }
  }

  if (ndi.enabled && !input?.live) {
    // No warning: NDI starts with the feed.
  }

  return warnings;
}

/** One short line for the dashboard and the CLI. */
export function latencySummary(report) {
  if (!report || report.length === 0) return 'Low-latency settings are active.';
  return report[0].text;
}
