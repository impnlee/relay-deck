import os from 'node:os';

/** Picks the best LAN IPv4 address of this machine. Adapter names differ on Windows and Linux. */
export function detectLanHost(interfaces = os.networkInterfaces()) {
  const candidates = [];
  for (const [name, addresses] of Object.entries(interfaces || {})) {
    for (const address of addresses || []) {
      if (address.family !== 'IPv4' || address.internal) continue;
      let score = 0;
      // Windows adapter names are words such as "Ethernet" and "Wi-Fi".
      if (/^(docker|br-|veth|vethernet|virbr|vmnet|vbox|virtualbox|vmware|hyper-v|wsl|tun|tap|zt|tailscale|isatap|teredo|loopback)/i.test(name)) score += 100;
      if (/^(eth|enp|ens|eno|en0|wlan|wlp|wl|ethernet|wi-?fi|wireless|local area connection)/i.test(name)) score -= 5;
      if (/^192\.168\./.test(address.address)) score += 1;
      else if (/^10\./.test(address.address)) score += 2;
      else if (/^172\.(1[6-9]|2\d|3[01])\./.test(address.address)) score += 3;
      else score += 4;
      candidates.push({ address: address.address, score });
    }
  }
  candidates.sort((a, b) => a.score - b.score);
  return candidates[0]?.address || '127.0.0.1';
}

/**
 * Checks the machine address and updates hostInfo when it changed.
 * followDetected is true when the saved publicHost was the old machine IP.
 */
export function checkNetwork(hostInfo, config, now = Date.now(), interfaces = undefined) {
  const detectedHost = detectLanHost(interfaces);
  hostInfo.lastCheckedAt = now;
  const changed = detectedHost !== hostInfo.detectedHost;
  if (changed) {
    hostInfo.previousDetectedHost = hostInfo.detectedHost;
    hostInfo.detectedHost = detectedHost;
    hostInfo.lastChangedAt = now;
  }
  const savedHost = String(config?.publicHost || '');
  const followDetected = Boolean(changed && savedHost && savedHost === hostInfo.previousDetectedHost);
  return {
    changed,
    detectedHost,
    previousDetectedHost: hostInfo.previousDetectedHost || null,
    lastChangedAt: hostInfo.lastChangedAt || 0,
    lastCheckedAt: hostInfo.lastCheckedAt,
    followDetected,
  };
}
