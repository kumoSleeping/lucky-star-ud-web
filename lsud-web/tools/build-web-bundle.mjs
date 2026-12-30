/**
 * Cross-Platform One-Click Static Web Bundle Builder for Lucky☆Star Universe Destiny (kumo #184, #186).
 *
 * Pure Node.js + WASM/JS implementation (works on Linux, macOS, and Windows without `which`, Python, or 7z CLI):
 * - Safe `--out` management via `.lsud-bundle-manifest.json` (never wipes unrelated files; refuses non-empty foreign dirs).
 * - Happy Eyeballs 5000ms connection attempt timeout + 4x retry with underlying cause diagnostics.
 * - Extracts `.7z` via `7z-wasm` (WebAssembly 7-Zip).
 * - Automatically prepares official RPG Maker VX RTP (`vx_rtp202.zip`, SHA-256 verified, unpacked via pure-JS
 *   `fflate` + `rDlPtS` Inno Setup 5.3.10 solid LZMA1 reader with per-file SHA-1 verification — zero `.exe` execution)
 *   or accepts `--rtp-dir` / `--rtp-archive`.
 * - Scans all 277 `.rvdata` files at the end of the build to verify 100% of referenced Graphics & Audio assets exist;
 *   exits non-zero if even a single referenced asset is missing.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';
import SevenZipFactory from '7z-wasm';
import { readMarshal } from './extract-l10n-source.mjs';

// Fix Node Happy Eyeballs 250ms per-address timeout on dual-stack hosts
if (typeof net.setDefaultAutoSelectFamilyAttemptTimeout === 'function') {
  net.setDefaultAutoSelectFamilyAttemptTimeout(5000);
}

export const CANONICAL_7Z_SHA256 =
  '01954889b74b35cb42846aff01bec18d4c173f2820dc5f2cefb4128313b56486';
export const CANONICAL_7Z_BYTES = 139_961_820;

export const OFFICIAL_VX_RTP202_URLS = [
  'https://cdn.tkool.jp/updata/rtp/vx_rtp202.zip',
  'https://rpgmakerofficial.com/wp-content/themes/official/assets/files/support/rtp/vx_rtp202.zip',
];
export const OFFICIAL_VX_RTP202_SHA256 =
  'ac668cd1ea09abd6fcd66fc67f8203a2ae8a0c4e696389241549973dcdde42d0';

const BUNDLE_MANIFEST_FILE = '.lsud-bundle-manifest.json';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');

export function parseArgs(argv) {
  const opts = {
    url: null,
    archive: null,
    gameDir: null,
    rtpDir: null,
    rtpArchive: null,
    l10nDir: null,
    noL10n: false,
    audioOpus: 'off', // 'off' | 'wav' | 'all'
    outDir: path.resolve(PROJECT_ROOT, 'dist-bundle'),
    expectedSha256: CANONICAL_7Z_SHA256,
    skipHash: false,
    skipVite: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--url') opts.url = argv[++i];
    else if (a === '--archive') opts.archive = argv[++i];
    else if (a === '--game-dir') opts.gameDir = argv[++i];
    else if (a === '--rtp-dir') opts.rtpDir = argv[++i];
    else if (a === '--rtp-archive') opts.rtpArchive = argv[++i];
    else if (a === '--l10n-dir') opts.l10nDir = argv[++i];
    else if (a === '--no-l10n') opts.noL10n = true;
    else if (a === '--audio-opus') opts.audioOpus = argv[++i];
    else if (a === '--out') opts.outDir = path.resolve(argv[++i]);
    else if (a === '--sha256') opts.expectedSha256 = argv[++i];
    else if (a === '--skip-hash') opts.skipHash = true;
    else if (a === '--skip-vite') opts.skipVite = true;
    else if (a === '--help' || a === '-h') {
      console.log(`Usage:
  node tools/build-web-bundle.mjs --archive "/path/to/Lucky Star Universe Destiny.7z" [--out ./dist-bundle]
  node tools/build-web-bundle.mjs --url "<archive-or-mega-folder-url>" [--out ./dist-bundle]
  node tools/build-web-bundle.mjs --game-dir "/path/to/unpacked/game" [--rtp-dir "/path/to/RTP"]`);
      process.exit(0);
    } else {
      throw new Error(`Unknown CLI option: ${a}`);
    }
  }
  return opts;
}

function formatErrorCause(err) {
  const parts = [err?.message || String(err)];
  let cur = err?.cause;
  let depth = 0;
  while (cur && depth < 4) {
    depth++;
    const code = cur.code ? `[${cur.code}] ` : '';
    parts.push(`caused by: ${code}${cur.message || String(cur)}`);
    cur = cur.cause;
  }
  return parts.join(' -> ');
}

async function sleep(ms) {
  await new Promise((r) => setTimeout(r, ms));
}

async function fetchWithRetry(url, init = {}, maxAttempts = 4) {
  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(url, init);
      if (res.status >= 500 && attempt < maxAttempts) {
        lastErr = new Error(`HTTP ${res.status} ${res.statusText} from ${url}`);
        console.warn(`[build-bundle] Attempt ${attempt}/${maxAttempts} got HTTP ${res.status}; retrying...`);
        await sleep(500 * attempt);
        continue;
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts) {
        console.warn(
          `[build-bundle] Attempt ${attempt}/${maxAttempts} failed (${formatErrorCause(err)}); retrying...`,
        );
        await sleep(600 * attempt);
      }
    }
  }
  throw new Error(`Network request to ${url} failed after ${maxAttempts} attempts: ${formatErrorCause(lastErr)}`);
}

async function megaApiPost(url, payload, maxAttempts = 4) {
  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetchWithRetry(
        url,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
        2,
      );
      if (!res.ok) {
        throw new Error(`MEGA HTTP ${res.status} ${res.statusText}`);
      }
      const json = await res.json();
      // MEGA returns negative integer (e.g. -3 EAGAIN) on transient congestion
      if (typeof json === 'number' && json < 0) {
        throw new Error(`MEGA transient API error code ${json}`);
      }
      if (Array.isArray(json) && typeof json[0] === 'number' && json[0] < 0) {
        throw new Error(`MEGA API error code ${json[0]}`);
      }
      return json;
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts) {
        console.warn(`[build-bundle] MEGA API attempt ${attempt}/${maxAttempts} retry: ${formatErrorCause(err)}`);
        await sleep(750 * attempt);
      }
    }
  }
  throw lastErr;
}

export async function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const stream = fs.createReadStream(filePath);
  for await (const chunk of stream) {
    hash.update(chunk);
  }
  return hash.digest('hex');
}

function b64UrlToBuffer(b64url) {
  const norm = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm.length % 4 === 0 ? '' : '='.repeat(4 - (norm.length % 4));
  return Buffer.from(norm + pad, 'base64');
}

export function parseMegaFolderUrl(urlStr) {
  const u = new URL(urlStr);
  const mPath = /^\/folder\/([A-Za-z0-9_-]+)/.exec(u.pathname);
  if (!mPath) return null;
  const rootHandle = mPath[1];
  const hash = u.hash.replace(/^#/, '');
  const parts = hash.split('/');
  const rootKeyB64 = parts[0];
  let subFolderHandle = null;
  if (parts[1] === 'folder' && parts[2]) {
    subFolderHandle = parts[2];
  }
  return { rootHandle, rootKey: b64UrlToBuffer(rootKeyB64), subFolderHandle };
}

export function decryptMegaNodeKey(encKeyB64, masterKey16) {
  const enc = b64UrlToBuffer(encKeyB64);
  const decipher = crypto.createDecipheriv('aes-128-ecb', masterKey16, null);
  decipher.setAutoPadding(false);
  const raw = Buffer.concat([decipher.update(enc), decipher.final()]);
  if (raw.length === 32) {
    const aesKey = Buffer.alloc(16);
    for (let i = 0; i < 16; i++) {
      aesKey[i] = raw[i] ^ raw[i + 16];
    }
    const iv8 = raw.subarray(16, 24);
    return { aesKey, iv8, raw };
  }
  return { aesKey: raw.subarray(0, 16), iv8: Buffer.alloc(8, 0), raw };
}

export function decryptMegaAttributes(attrB64, aesKey16) {
  const enc = b64UrlToBuffer(attrB64);
  const decipher = crypto.createDecipheriv('aes-128-cbc', aesKey16, Buffer.alloc(16, 0));
  decipher.setAutoPadding(false);
  const dec = Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
  if (!dec.startsWith('MEGA{')) return null;
  const end = dec.lastIndexOf('}');
  if (end < 0) return null;
  try {
    return JSON.parse(dec.slice(4, end + 1));
  } catch {
    return null;
  }
}

async function downloadFromUrl(urlStr, destArchivePath) {
  const mega = parseMegaFolderUrl(urlStr);
  if (!mega) {
    console.log(`[build-bundle] Downloading archive via HTTPS: ${urlStr}`);
    const res = await fetchWithRetry(urlStr);
    if (!res.ok || !res.body) {
      throw new Error(`HTTP download failed (${res.status} ${res.statusText})`);
    }
    await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(destArchivePath));
    return;
  }

  console.log(
    `[build-bundle] Querying MEGA folder metadata (root=${mega.rootHandle}, sub=${mega.subFolderHandle ?? 'root'})...`,
  );
  const listJson = await megaApiPost(`https://g.api.mega.co.nz/cs?id=1&n=${mega.rootHandle}`, [
    { a: 'f', c: 1, r: 1 },
  ]);
  const nodes = listJson?.[0]?.f;
  if (!Array.isArray(nodes)) {
    throw new Error(`Unexpected MEGA API response: ${JSON.stringify(listJson)}`);
  }

  let targetNode = null;
  let targetKeyInfo = null;
  for (const node of nodes) {
    if (node.t !== 0 || typeof node.k !== 'string') continue;
    if (mega.subFolderHandle && node.p !== mega.subFolderHandle) continue;
    const keyPart = node.k.includes(':') ? node.k.split(':')[1] : node.k;
    const keyInfo = decryptMegaNodeKey(keyPart, mega.rootKey);
    const attrs = node.a ? decryptMegaAttributes(node.a, keyInfo.aesKey) : null;
    if (attrs && attrs.n && attrs.n.toLowerCase().endsWith('.7z')) {
      targetNode = { ...node, name: attrs.n };
      targetKeyInfo = keyInfo;
      break;
    }
  }

  if (!targetNode || !targetKeyInfo) {
    throw new Error('Could not locate .7z archive node inside the specified MEGA folder URL.');
  }

  console.log(`[build-bundle] Found "${targetNode.name}" (${targetNode.s} bytes). Requesting download ticket...`);
  const dlTicketJson = await megaApiPost(`https://g.api.mega.co.nz/cs?id=2&n=${mega.rootHandle}`, [
    { a: 'g', g: 1, n: targetNode.h },
  ]);
  const dlUrl = dlTicketJson?.[0]?.g;
  if (!dlUrl) {
    throw new Error(`Failed to obtain MEGA download URL: ${JSON.stringify(dlTicketJson)}`);
  }

  const encRes = await fetchWithRetry(dlUrl);
  if (!encRes.ok || !encRes.body) {
    throw new Error(`MEGA content fetch failed: ${encRes.status}`);
  }
  const ctrIv = Buffer.concat([targetKeyInfo.iv8, Buffer.alloc(8, 0)]);
  const decipher = crypto.createDecipheriv('aes-128-ctr', targetKeyInfo.aesKey, ctrIv);
  await pipeline(Readable.fromWeb(encRes.body), decipher, fs.createWriteStream(destArchivePath));
}

/**
 * Pure WebAssembly 7-Zip extraction via `7z-wasm` (works on Windows, macOS, Linux with zero native CLI).
 */
async function extract7zArchiveWasm(archivePath, extractRoot) {
  fs.mkdirSync(extractRoot, { recursive: true });
  console.log('[build-bundle] Extracting .7z archive via 7z-wasm...');
  const sevenZip = await SevenZipFactory({
    print: () => {},
    printErr: (msg) => {
      if (msg && /error/i.test(msg)) console.error('[7z-wasm]', msg);
    },
  });

  const mountIn = '/in_dir';
  const mountOut = '/out_dir';
  sevenZip.FS.mkdir(mountIn);
  sevenZip.FS.mkdir(mountOut);
  sevenZip.FS.mount(sevenZip.NODEFS, { root: path.dirname(archivePath) }, mountIn);
  sevenZip.FS.mount(sevenZip.NODEFS, { root: extractRoot }, mountOut);

  const archiveInWasm = `${mountIn}/${path.basename(archivePath)}`;
  const code = sevenZip.callMain(['x', '-y', `-o${mountOut}`, archiveInWasm, '-x!Game.exe']);
  if (code !== 0) {
    throw new Error(`7z-wasm exited with non-zero status ${code}`);
  }
  return findUnpackedGameRoot(extractRoot);
}

function findUnpackedGameRoot(dir) {
  if (fs.existsSync(path.join(dir, 'Data', 'System.rvdata'))) return dir;
  if (fs.existsSync(dir)) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        const sub = path.join(dir, entry.name);
        if (fs.existsSync(path.join(sub, 'Data', 'System.rvdata'))) return sub;
      }
    }
  }
  throw new Error(`Directory ${dir} does not contain Data/System.rvdata`);
}

async function decompressLzmaAloneWasm(rawPropsAndStream, uncompressedSizeBigInt = -1n) {
  const header = Buffer.alloc(13);
  rawPropsAndStream.copy(header, 0, 0, 5);
  if (uncompressedSizeBigInt >= 0n) {
    header.writeBigUInt64LE(uncompressedSizeBigInt, 5);
  } else {
    header.fill(0xff, 5, 13);
  }
  const full = Buffer.concat([header, rawPropsAndStream.subarray(5)]);
  const sz = await SevenZipFactory({ print: () => {}, printErr: () => {} });
  sz.FS.mkdir('/lz');
  sz.FS.writeFile('/lz/in.lzma', full);
  const code = sz.callMain(['e', '-y', '-o/lz', '/lz/in.lzma']);
  if (code !== 0) {
    throw new Error(`7z-wasm LZMA1 stream decode failed with code ${code}`);
  }
  return Buffer.from(sz.FS.readFile('/lz/in'));
}

async function readInnoBlockStream(buf, pos) {
  const compLen = buf.readUInt32LE(pos + 4);
  const isComp = buf[pos + 8];
  pos += 9;
  const end = pos + compLen;
  const chunks = [];
  while (pos < end) {
    const rem = end - pos;
    const expectedCrc = buf.readUInt32LE(pos);
    pos += 4;
    const take = Math.min(4096, rem - 4);
    const slice = buf.subarray(pos, pos + take);
    const actualCrc = zlib.crc32(slice) >>> 0;
    if (actualCrc !== expectedCrc) {
      throw new Error(`Inno Setup block CRC mismatch at ${pos}`);
    }
    chunks.push(slice);
    pos += take;
  }
  const raw = Buffer.concat(chunks);
  if (isComp) {
    return { data: await decompressLzmaAloneWasm(raw), nextOffset: end };
  }
  return { data: raw, nextOffset: end };
}

/**
 * Pure-WASM/JS cross-platform extractor for official `vx_rtp202.zip` (Inno Setup 5.3.10).
 * Extracts all 441 Graphics/Audio/Fonts assets and verifies per-file SHA-1 digests
 * without running any `.exe` or external binary.
 */
export async function extractOfficialVxRtpZip(zipPath, outRtpDir) {
  console.log(`[build-bundle] Unpacking official RPG Maker VX RTP from ${path.basename(zipPath)} (7z-wasm)...`);
  const zipBytes = new Uint8Array(fs.readFileSync(zipPath));
  const unzipped = unzipSync(zipBytes);
  const setupEntryName = Object.keys(unzipped).find((k) => k.toLowerCase().endsWith('setup.exe'));
  if (!setupEntryName) {
    const directTile = Object.keys(unzipped).find((k) => k.toLowerCase().endsWith('graphics/system/tilea2.png'));
    if (directTile) {
      const prefix = directTile.slice(0, directTile.length - 'Graphics/System/TileA2.png'.length);
      for (const [entryPath, content] of Object.entries(unzipped)) {
        if (!entryPath.startsWith(prefix) || content.length === 0 || entryPath.endsWith('/')) continue;
        const rel = entryPath.slice(prefix.length);
        if (!/^(Graphics|Audio|Fonts)\//i.test(rel)) continue;
        const dest = path.join(outRtpDir, rel);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, content);
      }
      return outRtpDir;
    }
    throw new Error(`RTP archive ${zipPath} contains neither setup.exe nor Graphics/System/TileA2.png`);
  }

  const exeBuf = Buffer.from(unzipped[setupEntryName]);
  const rdlPos = exeBuf.indexOf(Buffer.from('rDlPtS', 'ascii'));
  if (rdlPos < 0) {
    throw new Error('Unsupported RTP setup.exe format: rDlPtS pointer header not found');
  }
  const hdrOffset = exeBuf.readUInt32LE(rdlPos + 12 + 5 * 4);
  const dataOffset = exeBuf.readUInt32LE(rdlPos + 12 + 6 * 4);

  const s1Res = await readInnoBlockStream(exeBuf, hdrOffset + 64);
  const s2Res = await readInnoBlockStream(exeBuf, s1Res.nextOffset);
  const s1 = s1Res.data;
  const s2 = s2Res.data;
  const nLocs = Math.floor(s2.length / 74);

  const destPaths = [];
  const appMarker = Buffer.from('{app}\\', 'ascii');
  let searchPos = 10000;
  while (searchPos < s1.length) {
    const idx = s1.indexOf(appMarker, searchPos);
    if (idx < 0) break;
    const strLen = s1.readUInt32LE(idx - 4);
    const strBytes = s1.subarray(idx, idx + strLen);
    destPaths.push(strBytes.toString('ascii'));
    searchPos = idx + strLen;
  }
  if (destPaths.length !== nLocs) {
    throw new Error(`Inno Setup entry count mismatch: ${destPaths.length} paths vs ${nLocs} location records`);
  }

  // Precompute exact uncompressed size per solid chunk for fast 7z-wasm LZMA1 decoding
  const chunkMaxEnd = new Map();
  for (let i = 0; i < nLocs; i++) {
    const recOff = i * 74;
    const startOff = s2.readUInt32LE(recOff + 8);
    const endByte = s2.readBigUInt64LE(recOff + 12) + s2.readBigUInt64LE(recOff + 20);
    const prev = chunkMaxEnd.get(startOff) ?? 0n;
    if (endByte > prev) chunkMaxEnd.set(startOff, endByte);
  }

  const solidChunks = new Map();
  let verifiedCount = 0;
  for (let i = 0; i < nLocs; i++) {
    const rel = destPaths[i].replace(/^\{app\}\\/, '').replace(/\\/g, '/');
    if (!/^(Graphics|Audio|Fonts)\//i.test(rel)) continue;

    const recOff = i * 74;
    const startOff = s2.readUInt32LE(recOff + 8);
    const subOff = Number(s2.readBigUInt64LE(recOff + 12));
    const origSize = Number(s2.readBigUInt64LE(recOff + 20));
    const compSize = Number(s2.readBigUInt64LE(recOff + 28));
    const expectedSha1 = s2.subarray(recOff + 36, recOff + 56);
    const opts = s2.readUInt16LE(recOff + 72);

    let chunkBuf = solidChunks.get(startOff);
    if (!chunkBuf) {
      const cpos = dataOffset + startOff;
      if (exeBuf.subarray(cpos, cpos + 4).toString('ascii') !== 'zlb\x1a') {
        throw new Error(`Invalid Inno solid chunk header at 0x${cpos.toString(16)}`);
      }
      const rawStream = exeBuf.subarray(cpos + 4, cpos + 4 + compSize);
      const exactUncomp = chunkMaxEnd.get(startOff) ?? -1n;
      chunkBuf = (opts & 0x80) !== 0 ? await decompressLzmaAloneWasm(rawStream, exactUncomp) : rawStream;
      solidChunks.set(startOff, chunkBuf);
    }

    const fileBlob = chunkBuf.subarray(subOff, subOff + origSize);
    const actualSha1 = crypto.createHash('sha1').update(fileBlob).digest();
    if (!actualSha1.equals(expectedSha1)) {
      throw new Error(`RTP SHA-1 integrity check failed on ${rel}`);
    }
    const dest = path.join(outRtpDir, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, fileBlob);
    verifiedCount++;
  }

  console.log(`[build-bundle] Extracted and SHA-1 verified ${verifiedCount} official VX RTP files.`);
  return outRtpDir;
}

async function ensureOfficialRtpDir(opts, tmpDir) {
  if (opts.rtpDir) {
    const resolved = path.resolve(opts.rtpDir);
    if (!fs.existsSync(resolved) || !fs.existsSync(path.join(resolved, 'Graphics', 'System', 'TileA2.png'))) {
      throw new Error(`Invalid --rtp-dir "${resolved}": Graphics/System/TileA2.png not found.`);
    }
    return resolved;
  }

  let rtpZipPath = null;
  if (opts.rtpArchive) {
    rtpZipPath = path.resolve(opts.rtpArchive);
    if (!fs.existsSync(rtpZipPath) || !fs.statSync(rtpZipPath).isFile()) {
      throw new Error(`Invalid --rtp-archive "${rtpZipPath}": file does not exist.`);
    }
  } else {
    // Check workspace cache for official vx_rtp202.zip before downloading
    const localCacheDir = path.resolve(PROJECT_ROOT, '.cache-rtp');
    const candidateCaches = [
      path.resolve(PROJECT_ROOT, '../.work-rtp/vx_rtp202.zip'),
      path.join(localCacheDir, 'vx_rtp202.zip'),
    ];
    for (const cand of candidateCaches) {
      if (fs.existsSync(cand)) {
        const h = await sha256File(cand);
        if (h === OFFICIAL_VX_RTP202_SHA256) {
          rtpZipPath = cand;
          console.log(`[build-bundle] Using cached official vx_rtp202.zip (${cand})`);
          break;
        }
      }
    }

    if (!rtpZipPath) {
      fs.mkdirSync(localCacheDir, { recursive: true });
      const dlTarget = path.join(localCacheDir, 'vx_rtp202.zip');
      let downloaded = false;
      let lastErr = null;
      for (const rtpUrl of OFFICIAL_VX_RTP202_URLS) {
        try {
          console.log(`[build-bundle] Downloading official RPG Maker VX RTP from ${rtpUrl}...`);
          const res = await fetchWithRetry(rtpUrl);
          if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
          await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(dlTarget));
          const h = await sha256File(dlTarget);
          if (h !== OFFICIAL_VX_RTP202_SHA256) {
            throw new Error(`vx_rtp202.zip SHA-256 mismatch (got ${h})`);
          }
          rtpZipPath = dlTarget;
          downloaded = true;
          break;
        } catch (err) {
          lastErr = err;
        }
      }
      if (!downloaded || !rtpZipPath) {
        throw new Error(`Failed to download official RPG Maker VX RTP: ${formatErrorCause(lastErr)}`);
      }
    }
  }

  const unpackedRtpDir = path.join(tmpDir, 'rtp-unpacked');
  return await extractOfficialVxRtpZip(rtpZipPath, unpackedRtpDir);
}

export function buildAssetIndex(gameDir) {
  const files = [];
  const lookup = {};

  function walk(relDir) {
    const absDir = path.join(gameDir, relDir);
    if (!fs.existsSync(absDir)) return;
    for (const ent of fs.readdirSync(absDir, { withFileTypes: true })) {
      const rel = relDir ? `${relDir}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        walk(rel);
      } else if (ent.isFile()) {
        if (ent.name.toLowerCase() === 'game.exe') continue;
        files.push(rel);
        const lowerRel = rel.toLowerCase();
        lookup[lowerRel] = rel;
        const extIdx = lowerRel.lastIndexOf('.');
        if (extIdx > 0) {
          const withoutExt = lowerRel.slice(0, extIdx);
          if (!lookup[withoutExt]) lookup[withoutExt] = rel;
          const trimmedDots = withoutExt.replace(/\.+$/, '');
          if (!lookup[trimmedDots]) lookup[trimmedDots] = rel;
        }
      }
    }
  }

  walk('Data');
  walk('Graphics');
  walk('Audio');
  walk('Fonts');
  return { version: 1, fileCount: files.length, files, lookup };
}

/**
 * Parses all 277 `.rvdata` files in `gameDir/Data` and verifies that 100% of referenced
 * Graphics and Audio assets (including TileA1..TileE, Faces, SE, BGM, Animations, Battlers)
 * resolve to existing non-empty files in `gameDir`.
 */
export function verifyAllReferencedAssets(gameDir, assetIndex = buildAssetIndex(gameDir)) {
  const dataDir = path.join(gameDir, 'Data');
  if (!fs.existsSync(path.join(dataDir, 'System.rvdata'))) {
    throw new Error(`Missing Data/System.rvdata in ${gameDir}`);
  }

  const refs = new Set();
  const addRef = (folder, name) => {
    if (typeof name === 'string' && name.trim().length > 0) {
      refs.add(`${folder}/${name}`);
    }
  };
  const addAudio = (audioObj, defaultFolder) => {
    if (!audioObj || typeof audioObj !== 'object') return;
    const cls = audioObj.__class || '';
    const folder =
      cls === 'RPG::BGM'
        ? 'Audio/BGM'
        : cls === 'RPG::BGS'
          ? 'Audio/BGS'
          : cls === 'RPG::ME'
            ? 'Audio/ME'
            : cls === 'RPG::SE'
              ? 'Audio/SE'
              : defaultFolder;
    if (folder && audioObj.name) addRef(folder, audioObj.name);
  };
  const scanCmds = (cmds) => {
    for (const c of cmds ?? []) {
      if (!c) continue;
      const prm = c.parameters ?? [];
      if (c.code === 101) addRef('Graphics/Faces', prm[0]);
      else if (c.code === 132) addAudio(prm[0], 'Audio/BGM');
      else if (c.code === 133) addAudio(prm[0], 'Audio/ME');
      else if (c.code === 205 && prm[1]?.list) {
        for (const mc of prm[1].list) {
          if (mc?.code === 41) addRef('Graphics/Characters', mc.parameters?.[0]);
          else if (mc?.code === 44) addAudio(mc.parameters?.[0], 'Audio/SE');
        }
      } else if (c.code === 231) addRef('Graphics/Pictures', prm[1]);
      else if (c.code === 241) addAudio(prm[0], 'Audio/BGM');
      else if (c.code === 245) addAudio(prm[0], 'Audio/BGS');
      else if (c.code === 249) addAudio(prm[0], 'Audio/ME');
      else if (c.code === 250) addAudio(prm[0], 'Audio/SE');
      else if (c.code === 284) addRef('Graphics/Parallaxes', prm[0]);
      else if (c.code === 322) {
        addRef('Graphics/Characters', prm[1]);
        addRef('Graphics/Faces', prm[3]);
      }
    }
  };

  for (const sysSheet of [
    'TileA1',
    'TileA2',
    'TileA3',
    'TileA4',
    'TileA5',
    'TileB',
    'TileC',
    'TileD',
    'TileE',
    'Window',
    'IconSet',
    'Balloon',
    'Shadow',
    'BattleFloor',
  ]) {
    addRef('Graphics/System', sysSheet);
  }

  const loadRv = (fn) => readMarshal(fs.readFileSync(path.join(dataDir, fn)));

  for (const a of loadRv('Actors.rvdata') ?? []) {
    if (a) {
      addRef('Graphics/Characters', a.character_name);
      addRef('Graphics/Faces', a.face_name);
    }
  }
  for (const an of loadRv('Animations.rvdata') ?? []) {
    if (an) {
      addRef('Graphics/Animations', an.animation1_name);
      addRef('Graphics/Animations', an.animation2_name);
      for (const tm of an.timings ?? []) addAudio(tm?.se, 'Audio/SE');
    }
  }
  for (const en of loadRv('Enemies.rvdata') ?? []) {
    if (en) addRef('Graphics/Battlers', en.battler_name);
  }
  for (const ce of loadRv('CommonEvents.rvdata') ?? []) {
    if (ce) scanCmds(ce.list);
  }
  for (const tr of loadRv('Troops.rvdata') ?? []) {
    if (tr) {
      for (const pg of tr.pages ?? []) scanCmds(pg?.list);
    }
  }
  const sysd = loadRv('System.rvdata');
  addRef('Graphics/Battlers', sysd?.battler_name);
  for (const k of ['title_bgm', 'battle_bgm', 'battle_end_me', 'gameover_me']) {
    addAudio(sysd?.[k]);
  }
  for (const s of sysd?.sounds ?? []) addAudio(s, 'Audio/SE');
  for (const vk of ['boat', 'ship', 'airship']) {
    addRef('Graphics/Characters', sysd?.[vk]?.character_name);
    addAudio(sysd?.[vk]?.bgm, 'Audio/BGM');
  }

  for (const ent of fs.readdirSync(dataDir)) {
    if (!/^Map\d{3}\.rvdata$/i.test(ent)) continue;
    const mp = loadRv(ent);
    if (mp?.autoplay_bgm) addAudio(mp.bgm, 'Audio/BGM');
    if (mp?.autoplay_bgs) addAudio(mp.bgs, 'Audio/BGS');
    addRef('Graphics/Parallaxes', mp?.parallax_name);
    for (const ev of Object.values(mp?.events ?? {})) {
      for (const pg of ev?.pages ?? []) {
        addRef('Graphics/Characters', pg?.graphic?.character_name);
        for (const mc of pg?.move_route?.list ?? []) {
          if (mc?.code === 41) addRef('Graphics/Characters', mc.parameters?.[0]);
          else if (mc?.code === 44) addAudio(mc.parameters?.[0], 'Audio/SE');
        }
        scanCmds(pg?.list);
      }
    }
  }

  const missing = [];
  for (const ref of Array.from(refs).sort()) {
    const lower = ref.toLowerCase();
    const resolved = assetIndex.lookup[lower] ?? assetIndex.lookup[lower.replace(/\.+$/, '')];
    if (!resolved) {
      missing.push(ref);
      continue;
    }
    const diskPath = path.join(gameDir, resolved);
    if (!fs.existsSync(diskPath) || fs.statSync(diskPath).size === 0) {
      missing.push(ref);
    }
  }

  return { referencedCount: refs.size, missing };
}

function listAllRelativeFiles(rootDir, curRel = '', out = []) {
  for (const ent of fs.readdirSync(path.join(rootDir, curRel), { withFileTypes: true })) {
    const rel = curRel ? `${curRel}/${ent.name}` : ent.name;
    if (ent.isDirectory()) {
      listAllRelativeFiles(rootDir, rel, out);
    } else {
      out.push(rel);
    }
  }
  return out;
}

function prepareSafeOutputDirectory(outDir) {
  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true });
    return;
  }
  if (!fs.statSync(outDir).isDirectory()) {
    throw new Error(`--out "${outDir}" exists and is not a directory.`);
  }
  const entries = fs.readdirSync(outDir);
  if (entries.length === 0) return;

  const manifestPath = path.join(outDir, BUNDLE_MANIFEST_FILE);
  if (!fs.existsSync(manifestPath)) {
    throw new Error(
      `Refusing to overwrite non-empty directory "${outDir}" because it was not generated by build-web-bundle (${BUNDLE_MANIFEST_FILE} missing). Choose a new --out path or an empty directory.`,
    );
  }

  const prev = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (prev?.generator !== 'lsud-web-bundle' || !Array.isArray(prev?.files)) {
    throw new Error(`Invalid ${BUNDLE_MANIFEST_FILE} in "${outDir}"; refusing to delete files.`);
  }

  // Delete ONLY files previously created by build-web-bundle, leaving any user files untouched
  const dirsToCheck = new Set();
  for (const rel of prev.files) {
    const target = path.resolve(outDir, rel);
    if (!target.startsWith(outDir + path.sep)) continue;
    if (fs.existsSync(target) && fs.statSync(target).isFile()) {
      fs.unlinkSync(target);
      let parent = path.dirname(target);
      while (parent.startsWith(outDir + path.sep)) {
        dirsToCheck.add(parent);
        parent = path.dirname(parent);
      }
    }
  }
  // Prune directories that are now empty (deepest first)
  const sortedDirs = Array.from(dirsToCheck).sort((a, b) => b.length - a.length);
  for (const d of sortedDirs) {
    if (fs.existsSync(d) && fs.readdirSync(d).length === 0) {
      fs.rmdirSync(d);
    }
  }
}

function computeBundleContentHash(stageOutDir) {
  const hash = crypto.createHash('sha256');
  const allRel = listAllRelativeFiles(stageOutDir)
    .filter(
      (f) =>
        f === 'index.html' ||
        (f.startsWith('assets/') && !f.endsWith('.map')) ||
        (f.startsWith('l10n/') && (f.endsWith('.json') || f.endsWith('.svg'))),
    )
    .sort();
  for (const rel of allRel) {
    hash.update(rel);
    hash.update('\0');
    hash.update(fs.readFileSync(path.join(stageOutDir, rel)));
    hash.update('\0');
  }
  return hash.digest('hex');
}

function writeBuildMetadata(stageOutDir, appBuildId) {
  const builtAt = new Date().toISOString();
  const contentHash = computeBundleContentHash(stageOutDir).slice(0, 16);
  const compactTs = builtAt.replace(/[-:.TZ]/g, '').slice(0, 14);
  const meta = {
    version: 1,
    buildId: `${compactTs}-${contentHash.slice(0, 12)}`,
    appBuildId,
    contentHash,
    builtAt,
  };
  fs.writeFileSync(path.join(stageOutDir, 'build-meta.json'), JSON.stringify(meta, null, 2));
  return meta;
}

function commitStagingToOutDir(stageOutDir, outDir) {
  const generatedFiles = listAllRelativeFiles(stageOutDir).filter((f) => f !== BUNDLE_MANIFEST_FILE);
  for (const rel of generatedFiles) {
    const src = path.join(stageOutDir, rel);
    const dst = path.join(outDir, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
  const manifest = {
    generator: 'lsud-web-bundle',
    builtAt: new Date().toISOString(),
    files: generatedFiles,
  };
  fs.writeFileSync(path.join(outDir, BUNDLE_MANIFEST_FILE), JSON.stringify(manifest, null, 2));
}

function stageGameAssets(srcGameDir, destGameDir, { rtpDir, audioOpus }) {
  fs.mkdirSync(destGameDir, { recursive: true });

  // 1. Copy official VX RTP Graphics, Audio, and Fonts first so game's own assets override them
  console.log(`[build-bundle] Merging official RPG Maker VX RTP from ${rtpDir}...`);
  for (const sub of ['Graphics', 'Audio', 'Fonts']) {
    const s = path.join(rtpDir, sub);
    if (fs.existsSync(s)) {
      fs.cpSync(s, path.join(destGameDir, sub), { recursive: true, force: true });
    }
  }

  // 2. Overlay game Data, Graphics, Audio, Game.ini (never Game.exe)
  for (const sub of ['Data', 'Graphics', 'Audio', 'Game.ini']) {
    const s = path.join(srcGameDir, sub);
    if (!fs.existsSync(s)) continue;
    const d = path.join(destGameDir, sub);
    fs.cpSync(s, d, { recursive: true, force: true });
  }

  // 3. Optional audio Opus transcoding via ffmpeg
  if (audioOpus === 'wav' || audioOpus === 'all') {
    console.log(`[build-bundle] Transcoding audio (mode=${audioOpus}) to Opus .ogg via ffmpeg...`);
    for (const sub of ['Audio/BGM', 'Audio/BGS', 'Audio/ME', 'Audio/SE']) {
      const dir = path.join(destGameDir, sub);
      if (!fs.existsSync(dir)) continue;
      const bitrate = sub === 'Audio/SE' ? '64k' : '80k';
      for (const name of fs.readdirSync(dir)) {
        const lower = name.toLowerCase();
        const shouldConvert =
          lower.endsWith('.wav') || (audioOpus === 'all' && lower.endsWith('.mp3'));
        if (!shouldConvert) continue;
        const srcFile = path.join(dir, name);
        const outFile = path.join(dir, name.replace(/\.(wav|mp3)$/i, '.ogg'));
        execFileSync(
          'ffmpeg',
          ['-y', '-loglevel', 'error', '-i', srcFile, '-c:a', 'libopus', '-b:a', bitrate, outFile],
          { stdio: 'inherit' },
        );
        fs.unlinkSync(srcFile);
      }
    }
  }

  const index = buildAssetIndex(destGameDir);
  const check = verifyAllReferencedAssets(destGameDir, index);
  if (check.missing.length > 0) {
    throw new Error(
      `Asset verification failed! ${check.missing.length} of ${check.referencedCount} referenced assets are missing:\n  - ${check.missing.slice(0, 20).join('\n  - ')}`,
    );
  }
  fs.writeFileSync(path.join(destGameDir, 'asset-index.json'), JSON.stringify(index, null, 2));
  console.log(
    `[build-bundle] Verified 100% of ${check.referencedCount} referenced game+RTP assets (${index.fileCount} total files indexed).`,
  );
}

function stagePublicL10n(l10nSrcDir, destL10nDir) {
  fs.mkdirSync(destL10nDir, { recursive: true });
  const allowItems = [
    'translations',
    'annotations',
    'assets',
    'style_table.json',
    'master_glossary.json',
    'image_l10n_manifest.json',
  ];
  for (const item of allowItems) {
    const s = path.join(l10nSrcDir, item);
    if (fs.existsSync(s)) {
      fs.cpSync(s, path.join(destL10nDir, item), { recursive: true, force: true });
    }
  }
  console.log(`[build-bundle] Bundled localization & SVG overlays from ${l10nSrcDir}`);
}

export async function runBuildBundle(opts) {
  // Upfront strict validation of user-supplied paths & output safety BEFORE heavy downloads
  prepareSafeOutputDirectory(opts.outDir);

  if (opts.gameDir) {
    const g = path.resolve(opts.gameDir);
    if (!fs.existsSync(g) || !fs.existsSync(path.join(g, 'Data', 'System.rvdata'))) {
      throw new Error(`Invalid --game-dir "${g}": Data/System.rvdata not found.`);
    }
  }
  if (opts.archive) {
    const a = path.resolve(opts.archive);
    if (!fs.existsSync(a) || !fs.statSync(a).isFile()) {
      throw new Error(`Invalid --archive "${a}": file not found.`);
    }
  }
  if (!opts.gameDir && !opts.archive && !opts.url) {
    throw new Error('Provide one of --game-dir, --archive, or --url (run with --help for usage).');
  }

  let l10nDir = null;
  if (!opts.noL10n) {
    if (opts.l10nDir) {
      l10nDir = path.resolve(opts.l10nDir);
    } else if (fs.existsSync(path.resolve(PROJECT_ROOT, '../l10n'))) {
      l10nDir = path.resolve(PROJECT_ROOT, '../l10n');
    } else if (fs.existsSync(path.resolve(PROJECT_ROOT, 'l10n'))) {
      l10nDir = path.resolve(PROJECT_ROOT, 'l10n');
    }
    if (!l10nDir || !fs.existsSync(path.join(l10nDir, 'translations', 'db_zh.json'))) {
      throw new Error(
        `Invalid or missing localization directory "${l10nDir ?? '(none)'}": translations/db_zh.json not found.`,
      );
    }
  }

  const parentForTmp = fs.existsSync(path.dirname(opts.outDir))
    ? path.dirname(opts.outDir)
    : os.tmpdir();
  const tmpDir = fs.mkdtempSync(path.join(parentForTmp, '.lsud-build-tmp-'));
  try {
    let resolvedGameDir = opts.gameDir ? path.resolve(opts.gameDir) : null;

    if (!resolvedGameDir) {
      let archivePath = opts.archive ? path.resolve(opts.archive) : null;
      if (!archivePath && opts.url) {
        archivePath = path.join(tmpDir, 'Lucky Star Universe Destiny.7z');
        await downloadFromUrl(opts.url, archivePath);
      }

      if (!opts.skipHash) {
        console.log(`[build-bundle] Verifying SHA-256 of ${path.basename(archivePath)}...`);
        const actualHash = await sha256File(archivePath);
        if (actualHash !== opts.expectedSha256.toLowerCase()) {
          throw new Error(
            `SHA-256 mismatch!\n  Expected: ${opts.expectedSha256}\n  Actual:   ${actualHash}\nUse --skip-hash only if building a modified archive you trust.`,
          );
        }
        console.log(`[build-bundle] SHA-256 verified: ${actualHash}`);
      }

      const extractDir = path.join(tmpDir, 'extracted');
      resolvedGameDir = await extract7zArchiveWasm(archivePath, extractDir);
    }

    const resolvedRtpDir = await ensureOfficialRtpDir(opts, tmpDir);

    const stageOutDir = path.join(tmpDir, 'stage-out');
    fs.mkdirSync(stageOutDir, { recursive: true });
    const appBuildId = `${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;

    if (!opts.skipVite) {
      console.log('[build-bundle] Compiling web engine via Vite...');
      const viteCliJs = path.resolve(PROJECT_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
      if (!fs.existsSync(viteCliJs)) {
        throw new Error(`Vite CLI entry not found at ${viteCliJs}; run npm install first.`);
      }
      execFileSync(process.execPath, [viteCliJs, 'build', '--outDir', stageOutDir, '--emptyOutDir'], {
        cwd: PROJECT_ROOT,
        env: { ...process.env, LSUD_APP_BUILD_ID: appBuildId },
        stdio: 'inherit',
      });
    }

    stageGameAssets(resolvedGameDir, path.join(stageOutDir, 'game'), {
      rtpDir: resolvedRtpDir,
      audioOpus: opts.audioOpus,
    });

    if (l10nDir) {
      stagePublicL10n(l10nDir, path.join(stageOutDir, 'l10n'));
    }

    const buildMeta = writeBuildMetadata(stageOutDir, appBuildId);
    console.log(`[build-bundle] Generated live update metadata build-meta.json (${buildMeta.buildId})`);

    commitStagingToOutDir(stageOutDir, opts.outDir);
    console.log(`[build-bundle] Done! Complete deployable static web package ready at: ${opts.outDir}`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runBuildBundle(parseArgs(process.argv.slice(2))).catch((err) => {
    console.error('[build-bundle] Error:', formatErrorCause(err));
    process.exit(1);
  });
}
