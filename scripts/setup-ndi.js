#!/usr/bin/env node
// Windows NDI sender setup: downloads RTMP2NDI from the NDI Starter Pack and
// unpacks it to bin/rtmp2ndi. RTMP2NDI runs as rtmp2ndi.exe plus its DLLs.
// On Linux, NDI uses ndi-streamer from "npm run setup" instead.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const BIN_DIR = path.join(ROOT, 'bin');
const TARGET_DIR = path.join(BIN_DIR, 'rtmp2ndi');
const TMP_DIR = path.join(ROOT, '.setup-ndi-tmp');

const ASSET = {
  name: 'RTMP2NDI v0.2 (NDI Starter Pack)',
  url: 'https://github.com/AlexanderBabansky/RTMP2NDI/releases/download/v0.2/RTMP2NDI_windows.zip',
  sha256: 'b9d01347a97e3202a829983f1c6b1329f127ad2e9f04bfd9b407356bee5156c4',
};

function fail(message) {
  console.error(`NDI setup failed: ${message}`);
  process.exit(1);
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function main() {
  if (process.platform !== 'win32') {
    console.log('NDI on Linux uses ndi-streamer from "npm run setup". Nothing else is needed.');
    return;
  }
  const force = process.argv.includes('--force');
  const existing = path.join(TARGET_DIR, 'rtmp2ndi.exe');
  if (!force && fs.existsSync(existing) && fs.statSync(existing).size > 0) {
    console.log('RTMP2NDI is already installed: bin/rtmp2ndi/rtmp2ndi.exe (add --force to download it again)');
    return;
  }
  fs.mkdirSync(BIN_DIR, { recursive: true });
  fs.rmSync(TMP_DIR, { recursive: true, force: true });
  fs.mkdirSync(TMP_DIR, { recursive: true });

  const archivePath = path.join(TMP_DIR, 'rtmp2ndi.zip');
  console.log(`Downloading ${ASSET.name}...`);
  try {
    execFileSync('curl', ['-fL', '--retry', '3', '--connect-timeout', '20', '-o', archivePath, ASSET.url], {
      stdio: ['ignore', 'ignore', 'inherit'],
    });
  } catch {
    try {
      execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-Command',
          `$ProgressPreference='SilentlyContinue'; Invoke-WebRequest -Uri '${ASSET.url}' -OutFile '${archivePath}' -UseBasicParsing`,
        ],
        { stdio: ['ignore', 'ignore', 'inherit'], timeout: 300000 },
      );
    } catch {
      fail(`could not download ${ASSET.name} from ${ASSET.url}`);
    }
  }

  const actualHash = sha256File(archivePath);
  if (actualHash !== ASSET.sha256) {
    fail(`${ASSET.name} did not match the expected checksum. The download may be incomplete or the upstream file changed.`);
  }

  fs.rmSync(TARGET_DIR, { recursive: true, force: true });
  fs.mkdirSync(TARGET_DIR, { recursive: true });
  try {
    execFileSync('tar', ['-xf', archivePath, '-C', TARGET_DIR], { stdio: ['ignore', 'ignore', 'inherit'] });
  } catch {
    try {
      execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-Command',
          `Expand-Archive -LiteralPath '${archivePath}' -DestinationPath '${TARGET_DIR}' -Force`,
        ],
        { stdio: ['ignore', 'ignore', 'inherit'], timeout: 300000 },
      );
    } catch {
      fail(`could not unpack ${ASSET.name}.`);
    }
  }
  fs.rmSync(TMP_DIR, { recursive: true, force: true });

  const exe = path.join(TARGET_DIR, 'rtmp2ndi.exe');
  if (!fs.existsSync(exe)) fail('rtmp2ndi.exe was not found inside the archive.');
  console.log(`  Installed ${path.relative(ROOT, exe)}`);
  console.log('NDI sender is ready. Turn on NDI in the dashboard and apply.');
}

main();
