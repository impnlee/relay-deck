#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const BIN_DIR = path.join(ROOT, 'bin');
const TMP_DIR = path.join(ROOT, '.setup-tmp');
const IS_WINDOWS = process.platform === 'win32';

const ASSETS_LINUX = [
  {
    name: 'MediaMTX v1.23.0',
    binary: 'mediamtx',
    url: 'https://github.com/bluenviron/mediamtx/releases/download/v1.23.0/mediamtx_v1.23.0_linux_amd64.tar.gz',
    sha256: 'cd82c51ba450f2a495a54e3a2780c63cfe06fc2686ef453171b71759f1c30bbc',
    archive: 'mediamtx.tar.gz',
  },
  {
    name: 'ndi-streamer 2.0.1',
    binary: 'ndistreamer',
    url: 'https://github.com/lowlevelmetal/ndi-streamer/releases/download/v2.0.1/ndistreamer-2.0.1-linux-x86_64.tar.gz',
    sha256: 'dbfd0fe2e0bc96248b344b269f0f8265b7d26095174bbe69dd74eda0e4b2fde9',
    archive: 'ndistreamer.tar.gz',
  },
  {
    name: 'FFmpeg 6.0.1 static',
    binary: 'ffmpeg',
    url: 'https://johnvansickle.com/ffmpeg/old-releases/ffmpeg-6.0.1-amd64-static.tar.xz',
    sha256: '28268bf402f1083833ea269331587f60a242848880073be8016501d864bd07a5',
    archive: 'ffmpeg.tar.xz',
  },
];

const ASSETS_WINDOWS = [
  {
    name: 'MediaMTX v1.23.0',
    binary: 'mediamtx',
    url: 'https://github.com/bluenviron/mediamtx/releases/download/v1.23.0/mediamtx_v1.23.0_windows_amd64.zip',
    sha256: '4bd2a2d5347c9644faa1479aacfb6bd7d376870f4b27a60de829ac8d3c5a1534',
    archive: 'mediamtx.zip',
  },
  {
    name: 'FFmpeg 9.1 essentials',
    binary: 'ffmpeg',
    // Versioned URL: the checksum stays valid when Gyan publishes a new build.
    url: 'https://www.gyan.dev/ffmpeg/builds/packages/ffmpeg-9.1-essentials_build.zip',
    sha256: 'b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd',
    archive: 'ffmpeg.zip',
  },
];

function archiveName(binary) {
  return IS_WINDOWS ? `${binary}.exe` : binary;
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function findBinary(directory, name) {
  const wanted = name.toLowerCase();
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      const found = findBinary(fullPath, name);
      if (found) return found;
    } else if (entry.name.toLowerCase() === wanted) {
      return fullPath;
    }
  }
  return null;
}

function download(url, outPath) {
  try {
    execFileSync('curl', ['-fL', '--retry', '3', '--connect-timeout', '20', '-o', outPath, url], {
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    return true;
  } catch {
    // curl is missing on some Windows machines. Use PowerShell.
    if (!IS_WINDOWS) return false;
  }
  try {
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        `$ProgressPreference='SilentlyContinue'; Invoke-WebRequest -Uri '${url}' -OutFile '${outPath}' -UseBasicParsing`,
      ],
      { stdio: ['ignore', 'ignore', 'inherit'], timeout: 300000 },
    );
    return fs.existsSync(outPath);
  } catch {
    return false;
  }
}

function unzip(archivePath, extractDir) {
  try {
    execFileSync('tar', ['-xf', archivePath, '-C', extractDir], { stdio: ['ignore', 'ignore', 'inherit'] });
    return true;
  } catch {
    // Windows tar cannot read some zip files. Use PowerShell Expand-Archive.
    if (!IS_WINDOWS) return false;
  }
  try {
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        `Expand-Archive -LiteralPath '${archivePath}' -DestinationPath '${extractDir}' -Force`,
      ],
      { stdio: ['ignore', 'ignore', 'inherit'], timeout: 300000 },
    );
    return true;
  } catch {
    return false;
  }
}

function fail(message) {
  console.error(`Setup failed: ${message}`);
  process.exit(1);
}

function main() {
  const force = process.argv.includes('--force');
  const isLinux = process.platform === 'linux' && process.arch === 'x64';
  if (!isLinux && !(IS_WINDOWS && process.arch === 'x64')) {
    fail('the automatic setup downloads Windows x86_64 or Linux x86_64 binaries. Install MediaMTX v1.23.0 and FFmpeg with libopus and libx264 manually, then point MEDIAMTX_PATH and FFMPEG_PATH at them.');
  }
  const assets = IS_WINDOWS ? ASSETS_WINDOWS : ASSETS_LINUX;

  fs.mkdirSync(BIN_DIR, { recursive: true });
  fs.rmSync(TMP_DIR, { recursive: true, force: true });
  fs.mkdirSync(TMP_DIR, { recursive: true });

  try {
    for (const asset of assets) {
      const targetPath = path.join(BIN_DIR, archiveName(asset.binary));
      if (!force && fs.existsSync(targetPath) && fs.statSync(targetPath).size > 0) {
        console.log(`  ${asset.name} is already installed: bin/${archiveName(asset.binary)} (add --force to download it again)`);
        continue;
      }
      console.log(`Downloading ${asset.name}...`);
      const archivePath = path.join(TMP_DIR, asset.archive);
      if (!download(asset.url, archivePath)) {
        fail(`could not download ${asset.name} from ${asset.url}`);
      }

      const actualHash = sha256File(archivePath);
      if (actualHash !== asset.sha256) {
        fail(`${asset.name} did not match the expected checksum. The download may be incomplete or the upstream file changed.`);
      }

      const extractDir = path.join(TMP_DIR, asset.binary);
      fs.mkdirSync(extractDir, { recursive: true });
      if (!unzip(archivePath, extractDir)) {
        fail(`could not unpack ${asset.name}.`);
      }

      const binary = findBinary(extractDir, archiveName(asset.binary));
      if (!binary) fail(`${archiveName(asset.binary)} was not found inside the ${asset.name} archive.`);

      fs.copyFileSync(binary, targetPath);
      if (!IS_WINDOWS) fs.chmodSync(targetPath, 0o755);

      const licenseFiles = {
        mediamtx: ['LICENSE'],
        ndistreamer: ['LICENSE', 'README.md'],
        ffmpeg: ['GPLv3.txt', 'README.txt', 'LICENSE'],
      }[asset.binary] || [];
      if (licenseFiles.length > 0) {
        const licensesDir = path.join(BIN_DIR, 'licenses');
        fs.mkdirSync(licensesDir, { recursive: true });
        for (const file of licenseFiles) {
          const found = findBinary(extractDir, file);
          if (found) fs.copyFileSync(found, path.join(licensesDir, `${asset.binary}-${file}`));
        }
      }
      console.log(`  Installed bin/${archiveName(asset.binary)}`);
    }
  } finally {
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
  }

  console.log('');
  if (IS_WINDOWS) {
    console.log('Binaries are ready. For the full one-click Windows setup, double-click scripts\\Install-Windows.cmd.');
    console.log('NDI output on Windows uses RTMP2NDI from the NDI Starter Pack ("npm run setup-ndi"). See README.md.');
  } else {
    console.log('Binaries are ready. Start the server with "npm start".');
    console.log('NDI output also needs the NDI runtime on this machine. See README.md.');
  }
}

main();
