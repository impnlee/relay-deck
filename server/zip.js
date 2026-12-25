import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// Small zip reader with no dependencies. It reads regular zip files that use
// store (0) or deflate (8), which is what GitHub, Python zipfile and PowerShell make.

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const MAX_FILE_BYTES = 128 * 1024 * 1024;

function findEndOfCentralDirectory(buffer) {
  const min = Math.max(0, buffer.length - 65557);
  for (let i = buffer.length - 22; i >= min; i--) {
    if (buffer.readUInt32LE(i) === EOCD_SIGNATURE) return i;
  }
  throw new Error('The zip file is not valid: no end of central directory.');
}

function safeRelativePath(name) {
  const normalized = name.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) {
    throw new Error(`The zip file has an unsafe path: ${name}`);
  }
  const parts = normalized.split('/').filter((part) => part !== '' && part !== '.');
  if (parts.some((part) => part === '..')) {
    throw new Error(`The zip file has an unsafe path: ${name}`);
  }
  return parts.join('/');
}

export function extractZip(buffer, destDir) {
  const eocd = findEndOfCentralDirectory(buffer);
  const entryCount = buffer.readUInt16LE(eocd + 10);
  const centralOffset = buffer.readUInt32LE(eocd + 16);
  if (entryCount === 0xffff || centralOffset === 0xffffffff) {
    throw new Error('This zip file uses zip64, which is not supported.');
  }
  const root = path.resolve(destDir);
  fs.mkdirSync(root, { recursive: true });
  const written = [];
  let offset = centralOffset;

  for (let index = 0; index < entryCount; index++) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== CENTRAL_SIGNATURE) {
      throw new Error('The zip file is not valid: bad central directory entry.');
    }
    const versionMadeBy = buffer.readUInt16LE(offset + 4);
    const flags = buffer.readUInt16LE(offset + 8);
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const externalAttrs = buffer.readUInt32LE(offset + 38);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const rawName = buffer.subarray(offset + 46, offset + 46 + nameLength).toString('utf8');
    offset += 46 + nameLength + extraLength + commentLength;

    if (flags & 1) throw new Error('The zip file is encrypted, which is not supported.');
    const relative = safeRelativePath(rawName);
    if (!relative) continue;
    const target = path.resolve(root, relative);
    if (target !== root && !target.startsWith(root + path.sep)) {
      throw new Error(`The zip file has an unsafe path: ${rawName}`);
    }
    // Zip files made on Windows can mark folders with a backslash.
    if (rawName.endsWith('/') || rawName.endsWith('\\')) {
      fs.mkdirSync(target, { recursive: true });
      continue;
    }
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== LOCAL_SIGNATURE) {
      throw new Error('The zip file is not valid: bad local header.');
    }
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    if (dataStart + compressedSize > buffer.length) {
      throw new Error(`The zip entry ${rawName} is cut off.`);
    }
    const compressed = buffer.subarray(dataStart, dataStart + compressedSize);
    if (uncompressedSize > MAX_FILE_BYTES) throw new Error(`The zip entry ${rawName} is too large.`);
    let data;
    if (method === 0) data = compressed;
    else if (method === 8) data = zlib.inflateRawSync(compressed, { maxOutputLength: MAX_FILE_BYTES });
    else throw new Error(`Unsupported zip compression method ${method} in ${rawName}.`);
    if (data.length !== uncompressedSize) throw new Error(`The zip entry ${rawName} has a bad size.`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data);
    // Zip files made on Linux or by git archive store the Unix mode (for example 0755 on install.sh).
    const madeOnUnix = versionMadeBy >> 8 === 3;
    const unixMode = (externalAttrs >>> 16) & 0o777;
    if (madeOnUnix && unixMode && process.platform !== 'win32') {
      fs.chmodSync(target, unixMode);
    }
    written.push(relative);
  }
  return written;
}
