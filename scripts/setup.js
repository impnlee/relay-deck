#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const BIN_DIR = path.join(ROOT, 'bin');
const TMP_DIR = path.join(ROOT, '.setup-tmp');

const ASSETS = [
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

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function findBinary(directory, name) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      const found = findBinary(fullPath, name);
      if (found) return found;
    } else if (entry.name === name) {
      return fullPath;
    }
  }
  return null;
}

function fail(message) {
  console.error(`Setup failed: ${message}`);
  process.exit(1);
}

function main() {
  if (process.platform !== 'linux' || process.arch !== 'x64') {
    fail('the automatic setup downloads Linux x86_64 binaries. Install MediaMTX v1.23.0, FFmpeg with libopus, and ndistreamer 2.0.1 manually, then point MEDIAMTX_PATH, FFMPEG_PATH and NDISTREAMER_PATH at them.');
  }
  for (const tool of ['curl', 'tar', 'xz']) {
    try {
      execFileSync(tool, ['--version'], { stdio: 'ignore' });
    } catch {
      fail(`"${tool}" is required to download and unpack the binaries.`);
    }
  }

  fs.mkdirSync(BIN_DIR, { recursive: true });
  fs.rmSync(TMP_DIR, { recursive: true, force: true });
  fs.mkdirSync(TMP_DIR, { recursive: true });

  try {
    for (const asset of ASSETS) {
      console.log(`Downloading ${asset.name}...`);
      const archivePath = path.join(TMP_DIR, asset.archive);
      try {
        execFileSync('curl', ['-fL', '--retry', '3', '--connect-timeout', '20', '-o', archivePath, asset.url], {
          stdio: ['ignore', 'ignore', 'inherit'],
        });
      } catch {
        fail(`could not download ${asset.name} from ${asset.url}`);
      }

      const actualHash = sha256File(archivePath);
      if (actualHash !== asset.sha256) {
        fail(`${asset.name} did not match the expected checksum. The download may be incomplete or the upstream file changed.`);
      }

      const extractDir = path.join(TMP_DIR, asset.binary);
      fs.mkdirSync(extractDir, { recursive: true });
      try {
        execFileSync('tar', ['-xf', archivePath, '-C', extractDir], { stdio: ['ignore', 'ignore', 'inherit'] });
      } catch {
        fail(`could not unpack ${asset.name}.`);
      }

      const binary = findBinary(extractDir, asset.binary);
      if (!binary) fail(`${asset.binary} was not found inside the ${asset.name} archive.`);

      const targetPath = path.join(BIN_DIR, asset.binary);
      fs.copyFileSync(binary, targetPath);
      fs.chmodSync(targetPath, 0o755);

      const licenseFiles = {
        mediamtx: ['LICENSE'],
        ndistreamer: ['LICENSE', 'README.md'],
        ffmpeg: ['GPLv3.txt', 'README.txt'],
      }[asset.binary] || [];
      if (licenseFiles.length > 0) {
        const licensesDir = path.join(BIN_DIR, 'licenses');
        fs.mkdirSync(licensesDir, { recursive: true });
        for (const file of licenseFiles) {
          const found = findBinary(extractDir, file);
          if (found) fs.copyFileSync(found, path.join(licensesDir, `${asset.binary}-${file}`));
        }
      }
      console.log(`  Installed bin/${asset.binary}`);
    }
  } finally {
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
  }

  console.log('');
  console.log('Binaries are ready. Start the server with "npm start".');
  console.log('NDI output also needs the NDI runtime on this machine. See README.md.');
}

main();
