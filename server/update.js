import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { extractZip } from './zip.js';

export const UPDATE_REPO = 'impnlee/relay-deck';
const DEFAULT_FEED = `https://api.github.com/repos/${UPDATE_REPO}/releases/latest`;
const MAX_DOWNLOAD_BYTES = 64 * 1024 * 1024;

// Top-level folders in the install folder that an update must never replace.
const KEEP_TOP_LEVEL = new Set(['bin', 'data', 'node_modules', 'run', '.git']);
// Lists the files that the installed version came with. The next update uses it to remove old files.
const MANIFEST_NAME = '.relay-deck-files.json';
// Fallback for installs from before the manifest: files the project owns.
const APP_DIRS = ['server', 'public', 'scripts', '.github'];
const LEGACY_ROOT_FILES = ['.gitignore', 'README.md', 'THIRD_PARTY_NOTICES.md', 'cli.js', 'package.json'];

function toManifestPath(relative) {
  return relative.split(path.sep).join('/');
}

function isSafeRelative(relative) {
  if (typeof relative !== 'string' || !relative) return false;
  const parts = relative.replace(/\\/g, '/').split('/');
  if (parts.some((part) => part === '..' || part === '')) return false;
  return !/^[A-Za-z]:/.test(relative) && !relative.startsWith('/');
}

function isProtectedPath(relative) {
  const parts = relative.split('/');
  if (parts[0] === MANIFEST_NAME) return true;
  if (KEEP_TOP_LEVEL.has(parts[0])) return true;
  return parts.length === 1 && parts[0].endsWith('.log');
}

function readManifest(root) {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(root, MANIFEST_NAME), 'utf8'));
    if (parsed && Array.isArray(parsed.files)) return parsed.files.filter(isSafeRelative);
  } catch {
    // No manifest, or it is damaged. Use the fallback list.
  }
  return null;
}

function listLegacyFiles(root) {
  const files = [];
  const walk = (relativeDir) => {
    const dir = path.join(root, relativeDir);
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const relative = relativeDir ? `${relativeDir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(relative);
      else if (entry.isFile()) files.push(relative);
    }
  };
  for (const dir of APP_DIRS) walk(dir);
  for (const name of LEGACY_ROOT_FILES) {
    if (fs.existsSync(path.join(root, name))) files.push(name);
  }
  return files;
}

/** Release feed URL. RELAY_UPDATE_FEED is for tests only. */
export function updateFeedUrl() {
  return process.env.RELAY_UPDATE_FEED || DEFAULT_FEED;
}

export function parseVersion(value) {
  const text = String(value || '').trim().replace(/^v/i, '').split(/[-+]/)[0];
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (!match) return null;
  return match.slice(1).map(Number);
}

/** Returns 1 when a is newer, -1 when b is newer, 0 when equal or unknown. */
export function compareVersions(a, b) {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) return 0;
  for (let i = 0; i < 3; i++) {
    if (left[i] !== right[i]) return left[i] > right[i] ? 1 : -1;
  }
  return 0;
}

export function sha256Hex(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

async function fetchBuffer(url, timeoutMs, accept = '*/*') {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'impnlee-relay-deck', Accept: accept },
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`The update server answered HTTP ${response.status}.`);
  const size = Number(response.headers.get('content-length') || 0);
  if (size > MAX_DOWNLOAD_BYTES) throw new Error('The update file is too large.');
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > MAX_DOWNLOAD_BYTES) throw new Error('The update file is too large.');
  return buffer;
}

/** Reads the latest GitHub release and picks the zip and checksum files. */
export async function fetchLatestRelease({ timeoutMs = 12000 } = {}) {
  const buffer = await fetchBuffer(updateFeedUrl(), timeoutMs, 'application/vnd.github+json');
  let release;
  try {
    release = JSON.parse(buffer.toString('utf8'));
  } catch {
    throw new Error('The update feed did not return valid JSON.');
  }
  const tag = String(release.tag_name || '').trim();
  const version = tag.replace(/^v/i, '');
  if (!parseVersion(version)) throw new Error('The latest release has no usable version tag.');
  const assets = Array.isArray(release.assets) ? release.assets : [];
  const findAsset = (name) => assets.find((asset) => asset.name === name) || null;
  const zip = findAsset(`impnlee-relay-deck-${tag}.zip`) || findAsset('impnlee-relay-deck-windows.zip');
  if (!zip || !zip.browser_download_url) throw new Error('The latest release has no zip file.');
  const sha = findAsset(`impnlee-relay-deck-${tag}.zip.sha256`) || findAsset(`${zip.name}.sha256`);
  if (!sha || !sha.browser_download_url) {
    throw new Error('The latest release has no checksum file. Install it by hand.');
  }
  return {
    tag,
    version,
    name: release.name || tag,
    notes: String(release.body || ''),
    pageUrl: release.html_url || `https://github.com/${UPDATE_REPO}/releases/tag/${tag}`,
    publishedAt: release.published_at || null,
    zipUrl: zip.browser_download_url,
    zipName: zip.name,
    sha256Url: sha.browser_download_url,
  };
}

function findProjectRoot(extractDir) {
  const hasProject = (dir) => fs.existsSync(path.join(dir, 'package.json')) && fs.existsSync(path.join(dir, 'server', 'index.js'));
  if (hasProject(extractDir)) return extractDir;
  const entries = fs.readdirSync(extractDir, { withFileTypes: true }).filter((entry) => entry.name !== '__MACOSX');
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const candidate = path.join(extractDir, entry.name);
    if (hasProject(candidate)) return candidate;
  }
  return null;
}

/**
 * Downloads the release zip, checks its SHA-256 checksum against the release
 * checksum file, and unpacks it in a temp folder. The caller must delete tempDir.
 */
export async function downloadAndStageUpdate(release, { timeoutMs = 180000, log = () => {} } = {}) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-deck-update-'));
  try {
    log(`Downloading ${release.zipName || 'the update zip'}...`);
    const zip = await fetchBuffer(release.zipUrl, timeoutMs);
    const shaText = (await fetchBuffer(release.sha256Url, Math.min(timeoutMs, 30000))).toString('utf8');
    const expected = (shaText.trim().split(/\s+/)[0] || '').toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(expected)) throw new Error('The checksum file is not valid.');
    const actual = sha256Hex(zip);
    if (actual !== expected) {
      throw new Error('The update file checksum does not match. The update was not installed.');
    }
    const extractDir = path.join(tempDir, 'files');
    extractZip(zip, extractDir);
    const sourceDir = findProjectRoot(extractDir);
    if (!sourceDir) throw new Error('The update zip does not contain impnlee Relay Deck.');
    return { tempDir, sourceDir, zipBytes: zip.length, sha256: actual };
  } catch (error) {
    fs.rmSync(tempDir, { recursive: true, force: true });
    throw error;
  }
}

/**
 * Copies new files over the install folder and removes files that the old
 * version had but the new version no longer has. data/, bin/, run/,
 * node_modules/ and .git/ are never touched, so settings and downloaded
 * binaries stay. On Linux, the executable bit of scripts stays on files that
 * have it in the new zip or had it before.
 */
export function applyUpdateFiles(sourceDir, targetDir, { log = () => {} } = {}) {
  const root = path.resolve(targetDir);
  const previousFiles = readManifest(root) || listLegacyFiles(root);
  const newFiles = new Set();
  let copied = 0;

  const walk = (relativeDir) => {
    const sourcePath = path.join(sourceDir, relativeDir);
    for (const entry of fs.readdirSync(sourcePath, { withFileTypes: true })) {
      const relative = relativeDir ? path.join(relativeDir, entry.name) : entry.name;
      if (!relativeDir && (KEEP_TOP_LEVEL.has(entry.name) || entry.name === MANIFEST_NAME || entry.name.endsWith('.log'))) continue;
      const from = path.join(sourceDir, relative);
      const to = path.join(root, relative);
      if (entry.isDirectory()) {
        fs.mkdirSync(to, { recursive: true });
        walk(relative);
      } else if (entry.isFile()) {
        newFiles.add(toManifestPath(relative));
        fs.mkdirSync(path.dirname(to), { recursive: true });
        const tempPath = `${to}.update-tmp`;
        fs.copyFileSync(from, tempPath);
        if (process.platform !== 'win32') {
          // Keep the zip mode. A zip without Unix modes must not clear the old executable bit.
          const sourceMode = fs.statSync(from).mode & 0o777;
          let targetMode = sourceMode;
          if (!(sourceMode & 0o111)) {
            try {
              const oldMode = fs.statSync(to).mode & 0o777;
              if (oldMode & 0o111) targetMode = oldMode;
            } catch {
              // A new file with no old mode.
            }
          }
          fs.chmodSync(tempPath, targetMode);
        }
        try {
          fs.renameSync(tempPath, to);
        } catch {
          // A Windows tool can hold a file open. Fall back to a direct copy.
          fs.copyFileSync(tempPath, to);
          fs.rmSync(tempPath, { force: true });
        }
        copied += 1;
      }
    }
  };

  walk('');
  log(`Copied ${copied} files.`);

  // Remove files of the old version that are not in the new one.
  let removed = 0;
  for (const relative of previousFiles) {
    if (typeof relative !== 'string' || newFiles.has(relative) || !isSafeRelative(relative) || isProtectedPath(relative)) continue;
    const target = path.resolve(root, relative);
    if (target === root || !target.startsWith(root + path.sep)) continue;
    let stat;
    try {
      stat = fs.lstatSync(target);
    } catch {
      continue;
    }
    if (!stat.isFile() && !stat.isSymbolicLink()) continue;
    try {
      fs.unlinkSync(target);
      removed += 1;
    } catch {
      continue;
    }
    // Remove folders that are now empty, but never the install folder itself.
    let dir = path.dirname(target);
    while (dir !== root && dir.startsWith(root + path.sep)) {
      try {
        fs.rmdirSync(dir);
      } catch {
        break;
      }
      dir = path.dirname(dir);
    }
  }
  if (removed > 0) log(`Removed ${removed} old files.`);

  // Save the file list for the next update. Do this last, after a good copy.
  try {
    const manifest = { version: 1, files: [...newFiles].sort() };
    fs.writeFileSync(path.join(root, MANIFEST_NAME), `${JSON.stringify(manifest, null, 2)}\n`);
  } catch (error) {
    log(`Could not save the file list: ${error.message}`);
  }
  return copied;
}
