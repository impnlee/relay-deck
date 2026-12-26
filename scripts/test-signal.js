#!/usr/bin/env node
// Sends a DJI-like test feed (720p30 H.264 + AAC) to impnlee Relay Deck.
// Usage: npm run test-signal -- [seconds] [stream-key: live or drone]
// Works on Windows and Linux: it runs FFmpeg from bin/ or FFMPEG_PATH.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const EXE = process.platform === 'win32' ? '.exe' : '';
const FFMPEG = process.env.FFMPEG_PATH || path.join(ROOT, 'bin', `ffmpeg${EXE}`);
const DURATION = process.argv[2] || '60';
const TARGET_PATH = process.argv[3] || 'live';
const HOST = process.env.RELAY_HOST || '127.0.0.1';
const PORT = process.env.RELAY_RTMP_PORT || '1935';

if (!fs.existsSync(FFMPEG)) {
  console.error(`FFmpeg was not found at ${FFMPEG}. Run "npm run setup" first.`);
  process.exit(1);
}

const args = [
  '-hide_banner', '-loglevel', 'warning', '-re',
  '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30',
  '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-profile:v', 'main', '-pix_fmt', 'yuv420p', '-g', '30',
  '-b:v', '2500k', '-maxrate', '2500k', '-bufsize', '5000k',
  '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2',
  '-t', String(DURATION),
  '-f', 'flv', `rtmp://${HOST}:${PORT}/${TARGET_PATH}`,
];

const child = spawn(FFMPEG, args, { stdio: 'inherit' });
child.once('error', (error) => {
  console.error(`Could not start FFmpeg: ${error.message}`);
  process.exit(1);
});
child.once('close', (code) => process.exit(code ?? 1));
