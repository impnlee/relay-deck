import os from 'node:os';

// Names of adapters that are virtual, tunnels, VPNs or phone-link adapters.
// A LAN link must not use these when a real Ethernet or Wi-Fi adapter exists.
const VIRTUAL_NAME = /^(docker|br-|veth|vethernet|virbr|vmnet|vbox|virtualbox|vmware|hyper-v|wsl|tun|tap|utun|wg|zt|tailscale|zerotier|wireguard|openvpn|vpn|npcap|loopback|isatap|teredo|6to4|bluetooth|pseudo)/i;
const VIRTUAL_WORD = /\*|wi-?fi direct|virtual|bluetooth|vpn|docker|wsl|hyper-v|tailscale|zerotier|loopback|pseudo/i;
const REAL_NAME = /^(eth|enp|ens|eno|en0|wlan|wlp|wl|ethernet|wi-?fi|wireless|local area connection)/i;

/** Picks the best LAN IPv4 address of this machine. Adapter names differ on Windows and Linux. */
export function detectLanHost(interfaces = os.networkInterfaces()) {
  const candidates = [];
  for (const [name, addresses] of Object.entries(interfaces || {})) {
    for (const address of addresses || []) {
      if (address.family !== 'IPv4' || address.internal) continue;
      let score = 0;
      // A real Ethernet or Wi-Fi adapter is the first choice.
      if (REAL_NAME.test(name)) score -= 5;
      // Virtual, tunnel and phone-link adapters are a last resort. Windows names
      // Wi-Fi Direct adapters "Local Area Connection* 10", with an asterisk.
      if (VIRTUAL_NAME.test(name)) score += 100;
      if (VIRTUAL_WORD.test(name)) score += 100;
      if (/^169\.254\./.test(address.address)) score += 200; // Link-local: no DHCP address.
      if (/^192\.168\./.test(address.address)) score += 1;
      else if (/^10\./.test(address.address)) score += 2;
      else if (/^172\.(1[6-9]|2\d|3[01])\./.test(address.address)) score += 3;
      else score += 20; // Public or other address: less likely the local LAN.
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
