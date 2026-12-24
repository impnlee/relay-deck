#!/usr/bin/env node
// Starts impnlee Relay Deck in the background with no terminal window.
// Windows uses the hidden launcher scripts/start-hidden.vbs; Linux uses a detached node process.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const RUN_DIR = path.join(ROOT, 'run');
const SERVER = path.join(ROOT, 'server', 'index.js');

fs.mkdirSync(RUN_DIR, { recursive: true });

if (process.platform === 'win32') {
  const launcher = path.join(ROOT, 'scripts', 'start-hidden.vbs');
  const wscript = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'wscript.exe');
  const child = spawn(fs.existsSync(wscript) ? wscript : 'wscript.exe', ['//B', '//Nologo', launcher], {
    cwd: ROOT,
    stdio: 'ignore',
    detached: true,
    windowsHide: true,
  });
  child.once('error', (error) => {
    console.error(`Could not start impnlee Relay Deck: ${error.message}`);
    process.exit(1);
  });
  child.unref();
  console.log('impnlee Relay Deck is starting in the background. Open http://localhost:3000 in your browser.');
  process.exit(0);
}

const env = { ...process.env };
delete env.PORT;
const logFd = fs.openSync(path.join(RUN_DIR, 'relay.log'), 'a');
const child = spawn(process.execPath, [SERVER], {
  cwd: ROOT,
  env,
  detached: true,
  stdio: ['ignore', logFd, logFd],
});
child.once('error', (error) => {
  console.error(`Could not start impnlee Relay Deck: ${error.message}`);
  process.exit(1);
});
child.unref();
console.log('impnlee Relay Deck is starting in the background. The log is run/relay.log.');
