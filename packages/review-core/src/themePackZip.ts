/**
 * Zero-dependency Minecraft Resource Pack-style .zip reader & writer
 * for Outpost Theme Packs.
 *
 * Pack layout inside the .zip:
 *   pack.json                     (metadata: id, name, author, version, description, mode, borderRadiusPx, fontFamily)
 *   assets/palette.json           (optional partial or full palette overrides — delete to inherit lower packs)
 *   assets/board.json             (optional board square/highlight overrides — delete to inherit lower packs)
 *   assets/board.{svg,png,webp,jpg}       (optional custom board image)
 *   assets/background.{svg,png,webp,jpg}  (optional page background image)
 *   assets/custom.css             (optional raw CSS overrides — sanitized on load)
 *   assets/pieces/meta.json       (optional { "scope": "both" | "self" | "opponent" | "none" })
 *   assets/pieces/{wK,wQ,wR,wB,wN,wP,bK,bQ,bR,bB,bN,bP}.{svg,png,webp,jpg,gif}
 *
 * Users can open the .zip in any archive manager, delete any file they dislike
 * (e.g. a single pawn SVG or palette.json), and re-import it seamlessly.
 */

import {
  ALL_PIECE_KEYS,
  ALL_SOUND_KEYS,
  isValidSoundSynthId,
  validateLichessTheme,
  type LichessTheme,
  type PieceKey,
  type PieceScope,
  type SoundClipSource,
  type SoundEventKey,
  type ThemeBoardStyle,
  type ThemePalette,
  type ThemeSoundsConfig,
  type ThemeValidationResult,
} from './themes.js';

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8');

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function dataUrlToFile(dataUrl: string): { ext: string; bytes: Uint8Array } | null {
  const m = dataUrl.match(/^data:image\/([a-z0-9+.-]+)(;charset=[^;,]+)?(;base64)?,(.*)$/i);
  if (!m) return null;
  const subtype = m[1].toLowerCase();
  const isBase64 = Boolean(m[3]);
  const payload = m[4];
  const ext =
    subtype === 'svg+xml'
      ? 'svg'
      : subtype === 'jpeg'
      ? 'jpg'
      : subtype === 'png' || subtype === 'webp' || subtype === 'gif'
      ? subtype
      : 'png';
  try {
    const bytes = isBase64 ? base64ToBytes(payload) : textEncoder.encode(decodeURIComponent(payload));
    return { ext, bytes };
  } catch {
    return null;
  }
}

function fileToDataUrl(ext: string, bytes: Uint8Array): string {
  const lower = ext.toLowerCase();
  if (lower === 'svg') {
    return `data:image/svg+xml,${encodeURIComponent(textDecoder.decode(bytes))}`;
  }
  const mime =
    lower === 'jpg' || lower === 'jpeg'
      ? 'image/jpeg'
      : lower === 'webp'
      ? 'image/webp'
      : lower === 'gif'
      ? 'image/gif'
      : 'image/png';
  return `data:${mime};base64,${bytesToBase64(bytes)}`;
}

function audioDataUrlToFile(dataUrl: string): { ext: string; bytes: Uint8Array } | null {
  const m = dataUrl.match(/^data:audio\/([a-z0-9+.-]+)(;charset=[^;,]+)?(;base64)?,(.*)$/i);
  if (!m) return null;
  const subtype = m[1].toLowerCase();
  const isBase64 = Boolean(m[3]);
  const payload = m[4];
  const ext =
    subtype === 'mpeg' || subtype === 'mp3'
      ? 'mp3'
      : subtype === 'wav' || subtype === 'x-wav'
      ? 'wav'
      : subtype === 'ogg' || subtype === 'webm' || subtype === 'flac' || subtype === 'aac'
      ? subtype
      : 'mp3';
  try {
    const bytes = isBase64 ? base64ToBytes(payload) : textEncoder.encode(decodeURIComponent(payload));
    return { ext, bytes };
  } catch {
    return null;
  }
}

function audioFileToDataUrl(ext: string, bytes: Uint8Array): string {
  const lower = ext.toLowerCase();
  const mime =
    lower === 'wav'
      ? 'audio/wav'
      : lower === 'ogg'
      ? 'audio/ogg'
      : lower === 'webm'
      ? 'audio/webm'
      : lower === 'flac'
      ? 'audio/flac'
      : lower === 'aac'
      ? 'audio/aac'
      : 'audio/mpeg';
  return `data:${mime};base64,${bytesToBase64(bytes)}`;
}

export interface ZipEntryInput {
  path: string;
  bytes: Uint8Array;
}

/**
 * Builds a standards-compliant uncompressed (Store, method 0) ZIP archive.
 * Readable by every OS, archive tool (Windows, macOS, Linux, 7-Zip), and browser.
 */
export function buildZipArchive(entries: ZipEntryInput[]): Uint8Array {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = textEncoder.encode(entry.path.replace(/^\/+/, ''));
    const data = entry.bytes;
    const crc = crc32(data);

    // Local file header (30 bytes + name)
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 flag
    lv.setUint16(8, 0, true); // method 0 (store)
    lv.setUint16(10, 0, true); // mod time
    lv.setUint16(12, 0, true); // mod date
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);

    localParts.push(local, data);

    // Central directory header (46 bytes + name)
    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true); // version made by
    cv.setUint16(6, 20, true); // version needed
    cv.setUint16(8, 0x0800, true); // UTF-8 flag
    cv.setUint16(10, 0, true); // store
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);

    centralParts.push(central);
    offset += local.length + data.length;
  }

  const centralSize = centralParts.reduce((sum, p) => sum + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLen = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const part of localParts) {
    out.set(part, pos);
    pos += part.length;
  }
  for (const part of centralParts) {
    out.set(part, pos);
    pos += part.length;
  }
  out.set(eocd, pos);
  return out;
}

const MAX_ZIP_ENTRIES = 256;
const MAX_UNCOMPRESSED_FILE_BYTES = 10 * 1024 * 1024; // 10 MB per file
const MAX_TOTAL_UNCOMPRESSED_BYTES = 25 * 1024 * 1024; // 25 MB total

async function inflateRawBytes(compressed: Uint8Array, maxBytes = MAX_UNCOMPRESSED_FILE_BYTES): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'undefined') {
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    const reader = ds.readable.getReader();

    // Start writing and reading concurrently so payloads >64 KB never deadlock on stream backpressure.
    const writePromise = (async () => {
      try {
        await writer.write(new Uint8Array(compressed));
        await writer.close();
      } catch {
        // Ignore writer abort if reader cancels early due to size limit
      }
    })();

    const readPromise = (async () => {
      const chunks: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          total += value.length;
          if (total > maxBytes) {
            await reader.cancel().catch(() => {});
            throw new Error(`ZIP entry exceeds maximum uncompressed size (${maxBytes} bytes).`);
          }
          chunks.push(value);
        }
      }
      const result = new Uint8Array(total);
      let offset = 0;
      for (const c of chunks) {
        result.set(c, offset);
        offset += c.length;
      }
      return result;
    })();

    const [result] = await Promise.all([readPromise, writePromise]);
    return result;
  }
  throw new Error('Deflate decompression is not supported in this runtime.');
}

/**
 * Extracts files from a ZIP archive (supports Store method 0 and Deflate method 8).
 */
export async function extractZipArchive(zipBytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  const files = new Map<string, Uint8Array>();
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);

  // Locate End of Central Directory (EOCD)
  let eocdOffset = -1;
  const minPos = Math.max(0, zipBytes.length - 65557);
  for (let i = zipBytes.length - 22; i >= minPos; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Not a valid .zip archive (missing central directory).');
  }

  const entryCount = view.getUint16(eocdOffset + 10, true);
  if (entryCount > MAX_ZIP_ENTRIES) {
    throw new Error(`ZIP archive has too many entries (max ${MAX_ZIP_ENTRIES}).`);
  }
  const centralDirOffset = view.getUint32(eocdOffset + 16, true);
  let ptr = centralDirOffset;
  let totalUncompressed = 0;

  for (let i = 0; i < entryCount; i++) {
    if (ptr + 46 > zipBytes.length || view.getUint32(ptr, true) !== 0x02014b50) break;
    const method = view.getUint16(ptr + 10, true);
    const compSize = view.getUint32(ptr + 20, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localHeaderOffset = view.getUint32(ptr + 42, true);

    if (ptr + 46 + nameLen > zipBytes.length) break;
    const rawName = textDecoder.decode(zipBytes.subarray(ptr + 46, ptr + 46 + nameLen));
    ptr += 46 + nameLen + extraLen + commentLen;

    if (rawName.endsWith('/') || rawName.startsWith('__MACOSX/')) continue;
    if (rawName.includes('\0') || /^[a-zA-Z]:/.test(rawName)) {
      throw new Error(`Unsafe ZIP entry path: "${rawName.slice(0, 60)}"`);
    }
    const normalized = rawName.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!normalized || normalized.split('/').some((seg) => seg === '..' || seg === '.')) {
      throw new Error(`Unsafe ZIP entry path traversal: "${rawName.slice(0, 60)}"`);
    }

    // Read local header to find exact data start
    if (localHeaderOffset + 30 > zipBytes.length) continue;
    if (view.getUint32(localHeaderOffset, true) !== 0x04034b50) continue;
    const lNameLen = view.getUint16(localHeaderOffset + 26, true);
    const lExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
    if (dataStart > zipBytes.length || dataStart + compSize > zipBytes.length) continue;
    const compSlice = zipBytes.subarray(dataStart, dataStart + compSize);

    const remainingTotal = MAX_TOTAL_UNCOMPRESSED_BYTES - totalUncompressed;
    if (remainingTotal <= 0) {
      throw new Error(`ZIP archive exceeds maximum total uncompressed size (${MAX_TOTAL_UNCOMPRESSED_BYTES} bytes).`);
    }
    const entryBudget = Math.min(MAX_UNCOMPRESSED_FILE_BYTES, remainingTotal);

    let data: Uint8Array;
    if (method === 0) {
      if (compSlice.byteLength > entryBudget) {
        throw new Error(`ZIP entry "${rawName}" exceeds size limit.`);
      }
      data = new Uint8Array(compSlice);
    } else if (method === 8) {
      data = await inflateRawBytes(compSlice, entryBudget);
    } else {
      continue;
    }

    totalUncompressed += data.byteLength;
    if (totalUncompressed > MAX_TOTAL_UNCOMPRESSED_BYTES) {
      throw new Error(`ZIP archive exceeds maximum total uncompressed size (${MAX_TOTAL_UNCOMPRESSED_BYTES} bytes).`);
    }

    files.set(normalized, data);
  }

  return files;
}

/**
 * Serializes a LichessTheme into a Minecraft-style .zip Theme Pack.
 * Each subsystem lives in its own file under assets/ so users can open the .zip
 * and delete any file they don't want.
 */
export function packThemeToZip(theme: LichessTheme): Uint8Array {
  const entries: ZipEntryInput[] = [];

  const packMeta = {
    format: 'lctheme-pack',
    packVersion: 1,
    id: theme.id,
    name: theme.name,
    author: theme.author,
    version: theme.version,
    description: theme.description,
    mode: theme.mode,
    tags: theme.tags ?? [],
    ...(typeof theme.borderRadiusPx === 'number' ? { borderRadiusPx: theme.borderRadiusPx } : {}),
    ...(theme.fontFamily ? { fontFamily: theme.fontFamily } : {}),
    ...(typeof theme.backgroundOpacity === 'number' ? { backgroundOpacity: theme.backgroundOpacity } : {}),
    ...(theme.backgroundImageUrl && theme.backgroundImageUrl.startsWith('https://')
      ? { backgroundImageUrl: theme.backgroundImageUrl }
      : {}),
  };
  entries.push({
    path: 'pack.json',
    bytes: textEncoder.encode(JSON.stringify(packMeta, null, 2)),
  });

  // README so users opening the .zip immediately know how easy it is to tweak!
  const readme = [
    `${theme.name} — Outpost Theme Pack`,
    '==========================================',
    '',
    'Works just like a Minecraft Resource Pack!',
    'Delete any file you do not want and re-import this .zip:',
    '  - assets/palette.json   -> Site & Outpost colors',
    '  - assets/board.json     -> Chessboard square & highlight colors',
    '  - assets/pieces/*.svg   -> Individual chess pieces (delete any piece to fall back to lower packs/default)',
    '  - assets/pieces/meta.json -> Piece scope ("both", "self", "opponent", or "none")',
    '  - assets/sounds/*.{mp3,wav,ogg,webm} -> Custom sound effects per move event',
    '  - assets/sounds/meta.json -> Sound pack volume, synth presets, and https:// audio URLs',
    '  - assets/custom.css     -> Extra custom CSS rules',
    '',
  ].join('\n');
  entries.push({ path: 'README.txt', bytes: textEncoder.encode(readme) });

  if (theme.palette && Object.keys(theme.palette).length > 0) {
    entries.push({
      path: 'assets/palette.json',
      bytes: textEncoder.encode(JSON.stringify(theme.palette, null, 2)),
    });
  }

  if (theme.board && Object.keys(theme.board).length > 0) {
    const boardJson: ThemeBoardStyle = { ...theme.board };
    if (boardJson.boardImageUrl?.startsWith('data:')) {
      const f = dataUrlToFile(boardJson.boardImageUrl);
      if (f) {
        entries.push({ path: `assets/board.${f.ext}`, bytes: f.bytes });
        delete boardJson.boardImageUrl;
      }
    }
    if (Object.keys(boardJson).length > 0) {
      entries.push({
        path: 'assets/board.json',
        bytes: textEncoder.encode(JSON.stringify(boardJson, null, 2)),
      });
    }
  }

  if (theme.backgroundImageUrl?.startsWith('data:')) {
    const f = dataUrlToFile(theme.backgroundImageUrl);
    if (f) {
      entries.push({ path: `assets/background.${f.ext}`, bytes: f.bytes });
    }
  }

  if (theme.pieces) {
    const urlRefs: Partial<Record<PieceKey, string>> = {};
    for (const pk of ALL_PIECE_KEYS) {
      const img = theme.pieces.images[pk];
      if (!img) continue;
      if (img.startsWith('data:')) {
        const f = dataUrlToFile(img);
        if (f) {
          entries.push({ path: `assets/pieces/${pk}.${f.ext}`, bytes: f.bytes });
        }
      } else if (img.startsWith('https://')) {
        urlRefs[pk] = img;
      }
    }
    entries.push({
      path: 'assets/pieces/meta.json',
      bytes: textEncoder.encode(
        JSON.stringify(
          {
            scope: theme.pieces.scope ?? 'both',
            ...(Object.keys(urlRefs).length > 0 ? { urls: urlRefs } : {}),
          },
          null,
          2
        )
      ),
    });
  }

  if (theme.sounds?.clips && Object.keys(theme.sounds.clips).length > 0) {
    const urlRefs: Partial<Record<SoundEventKey, string>> = {};
    const synths: Partial<Record<SoundEventKey, string>> = {};
    const gains: Partial<Record<SoundEventKey, number>> = {};
    for (const sk of ALL_SOUND_KEYS) {
      const clip = theme.sounds.clips[sk];
      if (!clip) continue;
      if (clip.url?.startsWith('data:audio/')) {
        const f = audioDataUrlToFile(clip.url);
        if (f) {
          entries.push({ path: `assets/sounds/${sk}.${f.ext}`, bytes: f.bytes });
        }
      } else if (clip.url?.startsWith('https://')) {
        urlRefs[sk] = clip.url;
      }
      if (clip.synth) {
        synths[sk] = clip.synth;
      }
      if (typeof clip.gain === 'number') {
        gains[sk] = clip.gain;
      }
    }
    entries.push({
      path: 'assets/sounds/meta.json',
      bytes: textEncoder.encode(
        JSON.stringify(
          {
            ...(theme.sounds.preset ? { preset: theme.sounds.preset } : {}),
            ...(typeof theme.sounds.volume === 'number' ? { volume: theme.sounds.volume } : {}),
            ...(Object.keys(synths).length > 0 ? { synths } : {}),
            ...(Object.keys(urlRefs).length > 0 ? { urls: urlRefs } : {}),
            ...(Object.keys(gains).length > 0 ? { gains } : {}),
          },
          null,
          2
        )
      ),
    });
  }

  if (theme.customCss && theme.customCss.trim()) {
    entries.push({
      path: 'assets/custom.css',
      bytes: textEncoder.encode(theme.customCss),
    });
  }

  return buildZipArchive(entries);
}

/**
 * Unpacks a Minecraft-style .zip Theme Pack into a validated LichessTheme.
 * Automatically handles single top-level wrapper folders (common when users re-zip a folder!).
 */
export async function unpackThemeFromZip(
  zipBytes: Uint8Array,
  fallbackFilename?: string
): Promise<ThemeValidationResult> {
  let rawFiles: Map<string, Uint8Array>;
  try {
    rawFiles = await extractZipArchive(zipBytes);
  } catch (err) {
    return {
      valid: false,
      errors: [err instanceof Error ? err.message : 'Failed to read .zip archive.'],
      warnings: [],
    };
  }

  // Strip optional single top-level directory wrapper (e.g. "my-theme/pack.json" -> "pack.json")
  const files = new Map<string, Uint8Array>();
  const allPaths = Array.from(rawFiles.keys());
  let stripPrefix = '';
  if (allPaths.length > 0 && !rawFiles.has('pack.json')) {
    const firstSeg = allPaths[0].split('/')[0];
    if (firstSeg && allPaths.every((p) => p.startsWith(`${firstSeg}/`))) {
      stripPrefix = `${firstSeg}/`;
    }
  }
  for (const [k, v] of rawFiles.entries()) {
    const rel = stripPrefix && k.startsWith(stripPrefix) ? k.slice(stripPrefix.length) : k;
    files.set(rel, v);
  }

  const readJson = (p: string): Record<string, unknown> | null => {
    const b = files.get(p);
    if (!b) return null;
    try {
      const parsed = JSON.parse(textDecoder.decode(b));
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };

  const packMeta = readJson('pack.json') ?? {};
  const fallbackSlug = (fallbackFilename ?? 'custom-pack')
    .replace(/\.(zip|lctheme|json)$/gi, '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'custom-pack';

  const paletteJson = readJson('assets/palette.json') as Partial<ThemePalette> | null;
  const boardJson = readJson('assets/board.json') as ThemeBoardStyle | null;
  const piecesMeta = readJson('assets/pieces/meta.json');
  const soundsMeta = readJson('assets/sounds/meta.json');
  const customCssBytes = files.get('assets/custom.css');

  // Detect optional board/background image files
  let boardObj: ThemeBoardStyle | undefined = boardJson ? { ...boardJson } : undefined;
  for (const ext of ['svg', 'png', 'webp', 'jpg', 'jpeg']) {
    const bImg = files.get(`assets/board.${ext}`);
    if (bImg) {
      boardObj = { ...(boardObj ?? {}), boardImageUrl: fileToDataUrl(ext, bImg) };
      break;
    }
  }

  let backgroundImageUrl =
    typeof packMeta.backgroundImageUrl === 'string' ? packMeta.backgroundImageUrl : undefined;
  for (const ext of ['svg', 'png', 'webp', 'jpg', 'jpeg']) {
    const bgImg = files.get(`assets/background.${ext}`);
    if (bgImg) {
      backgroundImageUrl = fileToDataUrl(ext, bgImg);
      break;
    }
  }

  // Detect piece files in assets/pieces/
  const pieceImages: Partial<Record<PieceKey, string>> = {};
  if (piecesMeta && piecesMeta.urls && typeof piecesMeta.urls === 'object') {
    for (const pk of ALL_PIECE_KEYS) {
      const u = (piecesMeta.urls as Record<string, unknown>)[pk];
      if (typeof u === 'string' && u.trim()) pieceImages[pk] = u.trim();
    }
  }
  for (const pk of ALL_PIECE_KEYS) {
    for (const ext of ['svg', 'png', 'webp', 'jpg', 'jpeg', 'gif']) {
      const pBytes = files.get(`assets/pieces/${pk}.${ext}`);
      if (pBytes) {
        pieceImages[pk] = fileToDataUrl(ext, pBytes);
        break;
      }
    }
  }

  const pieceScope: PieceScope =
    piecesMeta?.scope === 'self' || piecesMeta?.scope === 'opponent' || piecesMeta?.scope === 'none'
      ? (piecesMeta.scope as PieceScope)
      : 'both';

  // Detect sound clips in assets/sounds/
  const soundClips: Partial<Record<SoundEventKey, SoundClipSource>> = {};
  const metaSynths =
    soundsMeta?.synths && typeof soundsMeta.synths === 'object'
      ? (soundsMeta.synths as Record<string, unknown>)
      : {};
  const metaSoundUrls =
    soundsMeta?.urls && typeof soundsMeta.urls === 'object'
      ? (soundsMeta.urls as Record<string, unknown>)
      : {};
  const metaSoundGains =
    soundsMeta?.gains && typeof soundsMeta.gains === 'object'
      ? (soundsMeta.gains as Record<string, unknown>)
      : {};
  for (const sk of ALL_SOUND_KEYS) {
    const clip: SoundClipSource = {};
    const sVal = metaSynths[sk];
    if (isValidSoundSynthId(sVal)) clip.synth = sVal;
    const uVal = metaSoundUrls[sk];
    if (typeof uVal === 'string' && uVal.trim()) clip.url = uVal.trim();
    for (const ext of ['mp3', 'wav', 'ogg', 'webm', 'flac', 'aac']) {
      const aBytes = files.get(`assets/sounds/${sk}.${ext}`);
      if (aBytes) {
        clip.url = audioFileToDataUrl(ext, aBytes);
        break;
      }
    }
    const gVal = metaSoundGains[sk];
    if (typeof gVal === 'number' && Number.isFinite(gVal)) clip.gain = gVal;
    if (clip.url || clip.synth) {
      soundClips[sk] = clip;
    }
  }
  const soundsObj: ThemeSoundsConfig | undefined =
    Object.keys(soundClips).length > 0
      ? {
          preset: typeof soundsMeta?.preset === 'string' ? soundsMeta.preset : undefined,
          volume: typeof soundsMeta?.volume === 'number' ? soundsMeta.volume : undefined,
          clips: soundClips,
        }
      : undefined;

  const assembled = {
    format: 'lctheme',
    id: typeof packMeta.id === 'string' && packMeta.id.trim() ? packMeta.id : fallbackSlug,
    name:
      typeof packMeta.name === 'string' && packMeta.name.trim()
        ? packMeta.name
        : fallbackSlug.replace(/-/g, ' '),
    author: typeof packMeta.author === 'string' ? packMeta.author : 'Community',
    version: typeof packMeta.version === 'string' ? packMeta.version : '1.0.0',
    description:
      typeof packMeta.description === 'string'
        ? packMeta.description
        : 'Custom Outpost theme pack (.zip).',
    mode: packMeta.mode === 'light' ? 'light' : packMeta.mode === 'dark' ? 'dark' : undefined,
    tags: Array.isArray(packMeta.tags) ? packMeta.tags : undefined,
    palette: paletteJson ?? {},
    borderRadiusPx: typeof packMeta.borderRadiusPx === 'number' ? packMeta.borderRadiusPx : undefined,
    fontFamily: typeof packMeta.fontFamily === 'string' ? packMeta.fontFamily : undefined,
    backgroundImageUrl,
    backgroundOpacity:
      typeof packMeta.backgroundOpacity === 'number' ? packMeta.backgroundOpacity : undefined,
    board: boardObj,
    pieces: Object.keys(pieceImages).length > 0 ? { scope: pieceScope, images: pieceImages } : undefined,
    sounds: soundsObj,
    customCss: customCssBytes ? textDecoder.decode(customCssBytes) : undefined,
  };

  return validateLichessTheme(assembled, { allowPartialPalette: true });
}
