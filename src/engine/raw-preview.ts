import { parseImageExif, readCaptureClock } from './exif';
import type { PhotoExif, RawFormat } from './types';

export const RAW_EXTENSIONS = [
  '.arw',
  '.cr2',
  '.cr3',
  '.nef',
  '.raf',
  '.dng',
  '.orf',
  '.rw2',
  '.pef',
] as const;
export const RAW_ACCEPT_ATTR = RAW_EXTENSIONS.join(',');
const RAW_EXT_RE = /\.(arw|cr2|cr3|nef|raf|dng|orf|rw2|pef)$/i;

const RAW_MIME_SET = new Set([
  'image/x-sony-arw',
  'image/x-canon-cr2',
  'image/x-canon-cr3',
  'image/x-nikon-nef',
  'image/x-fuji-raf',
  'image/x-adobe-dng',
  'image/dng',
  'image/x-olympus-orf',
  'image/x-panasonic-rw2',
  'image/x-pentax-pef',
  'image/x-dcraw',
]);

export type RawExtractionMethod =
  | 'raf-header'
  | 'tiff-ifd'
  | 'tiff-subifd'
  | 'tiff-strip'
  | 'cr3-prvw'
  | 'cr3-thmb'
  | 'cr3-box-scan'
  | 'soi-eoi-scan';

export type RawPreviewErrorCode =
  | 'EMPTY_BUFFER'
  | 'TRUNCATED_HEADER'
  | 'UNSUPPORTED_CONTAINER'
  | 'NO_EMBEDDED_PREVIEW'
  | 'MALFORMED_CONTAINER';

export class RawPreviewError extends Error {
  readonly code: RawPreviewErrorCode;

  constructor(code: RawPreviewErrorCode, message: string) {
    super(message);
    this.name = 'RawPreviewError';
    this.code = code;
  }
}

export interface RawPreviewResult {
  ok: true;
  format: RawFormat;
  jpegBytes: Uint8Array;
  offset: number;
  length: number;
  jpegOffset: number;
  jpegLength: number;
  sourceName?: string;
  extractionMethod: RawExtractionMethod;
  exif: PhotoExif;
  orientation: number;
  parseTimeMs: number;
}

export interface RawPreviewFailure {
  ok: false;
  reason: RawPreviewErrorCode;
  message: string;
  sourceName?: string;
}

export type RawPreviewOutcome = RawPreviewResult | RawPreviewFailure;

interface JpegCandidate {
  offset: number;
  length: number;
  method: RawExtractionMethod;
}

interface TiffIfdEntry {
  tag: number;
  type: number;
  count: number;
  valueFieldOffset: number;
  valueOffset: number;
  rawValue: number;
}

const RAF_MAGIC = 'FUJIFILMCCD-RAW ';

// Canon CR3 metadata UUID: 85c0b687-820f-11e0-8111-f4ce462b6a48
const CANON_CR3_META_UUID = new Uint8Array([
  0x85, 0xc0, 0xb6, 0x87, 0x82, 0x0f, 0x11, 0xe0, 0x81, 0x11, 0xf4, 0xce, 0x46, 0x2b, 0x6a, 0x48,
]);

// Canon CR3 preview UUID: eaf42b5e-1c98-4b88-b9fb-b7dc406e4d16
const CANON_CR3_PRVW_UUID = new Uint8Array([
  0xea, 0xf4, 0x2b, 0x5e, 0x1c, 0x98, 0x4b, 0x88, 0xb9, 0xfb, 0xb7, 0xdc, 0x40, 0x6e, 0x4d, 0x16,
]);

const MAX_CR3_MDAT_FALLBACK_SCAN = 4 * 1024 * 1024;

function readUint16(view: DataView, offset: number, littleEndian: boolean): number {
  if (offset < 0 || offset + 2 > view.byteLength) return 0;
  return view.getUint16(offset, littleEndian);
}

function readUint32(view: DataView, offset: number, littleEndian: boolean): number {
  if (offset < 0 || offset + 4 > view.byteLength) return 0;
  return view.getUint32(offset, littleEndian);
}

function readFourCC(bytes: Uint8Array, offset: number): string {
  if (offset < 0 || offset + 4 > bytes.byteLength) return '';
  return String.fromCharCode(
    bytes[offset],
    bytes[offset + 1],
    bytes[offset + 2],
    bytes[offset + 3],
  );
}

function matchesBytes(bytes: Uint8Array, offset: number, expected: Uint8Array): boolean {
  if (offset < 0 || offset + expected.byteLength > bytes.byteLength) return false;
  for (let i = 0; i < expected.byteLength; i++) {
    if (bytes[offset + i] !== expected[i]) return false;
  }
  return true;
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  if (offset < 0 || length <= 0 || offset >= bytes.byteLength) return '';
  const end = Math.min(bytes.byteLength, offset + length);
  let out = '';
  for (let i = offset; i < end; i++) {
    const ch = bytes[i];
    if (ch === 0) break;
    out += String.fromCharCode(ch);
  }
  return out.trim();
}

function readRational(view: DataView, offset: number, littleEndian: boolean): number | undefined {
  if (offset < 0 || offset + 8 > view.byteLength) return undefined;
  const num = view.getUint32(offset, littleEndian);
  const den = view.getUint32(offset + 4, littleEndian);
  if (den === 0) return undefined;
  return num / den;
}

function parseExifDate(raw: string): number | undefined {
  const m = raw.match(/^(\d{4}):(\d{2}):(\d{2})\s+(\d{2}):(\d{2}):(\d{2})$/);
  if (!m) return undefined;
  const [, y, mo, d, h, mi, s] = m;
  const ts = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
  return Number.isFinite(ts) ? ts : undefined;
}

function formatShutter(seconds: number): string {
  if (seconds <= 0) return '';
  if (seconds >= 1) {
    return `${Number(seconds.toFixed(1))}s`;
  }
  const denom = Math.round(1 / seconds);
  return `1/${Math.max(1, denom)}s`;
}

function isValidJpegStart(bytes: Uint8Array, offset: number): boolean {
  return (
    offset >= 0 &&
    offset + 3 < bytes.byteLength &&
    bytes[offset] === 0xff &&
    bytes[offset + 1] === 0xd8 &&
    bytes[offset + 2] === 0xff
  );
}

/**
 * Validates that `[offset, offset + length)` starts with JPEG SOI (`0xFFD8FF`) and terminates
 * cleanly at JPEG EOI (`0xFFD9`), tolerating small trailing NUL padding from camera firmware.
 */
function isValidJpegRange(bytes: Uint8Array, offset: number, length: number): boolean {
  if (offset < 0 || length < 16 || offset + length > bytes.byteLength) return false;
  if (!isValidJpegStart(bytes, offset)) return false;
  const end = offset + length;
  if (bytes[end - 2] === 0xff && bytes[end - 1] === 0xd9) return true;
  let trimEnd = end;
  const minTrim = Math.max(offset + 4, end - 16);
  while (trimEnd > minTrim && bytes[trimEnd - 1] === 0x00) {
    trimEnd--;
  }
  return trimEnd >= offset + 4 && bytes[trimEnd - 2] === 0xff && bytes[trimEnd - 1] === 0xd9;
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

export function isRawFileName(name: string): boolean {
  return RAW_EXT_RE.test(name.trim());
}

export function isRawMimeType(mime: string): boolean {
  return RAW_MIME_SET.has(mime.trim().toLowerCase());
}

export function hasRafMagicBytes(buffer: Uint8Array | ArrayBuffer): boolean {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.byteLength < RAF_MAGIC.length) return false;
  for (let i = 0; i < RAF_MAGIC.length; i++) {
    if (bytes[i] !== RAF_MAGIC.charCodeAt(i)) return false;
  }
  return true;
}

export function hasTiffMagicBytes(buffer: Uint8Array | ArrayBuffer): boolean {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.byteLength < 8) return false;
  const isLE = bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00;
  const isBE = bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a;
  return isLE || isBE;
}

export function hasOrfMagicBytes(buffer: Uint8Array | ArrayBuffer): boolean {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.byteLength < 8) return false;
  return (
    bytes[0] === 0x49 &&
    bytes[1] === 0x49 &&
    (bytes[2] === 0x52 || bytes[2] === 0x53) &&
    (bytes[3] === 0x4f || bytes[3] === 0x53)
  );
}

export function hasRw2MagicBytes(buffer: Uint8Array | ArrayBuffer): boolean {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.byteLength < 8) return false;
  return bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x55 && bytes[3] === 0x00;
}

function hasTiffLikeRawMagic(bytes: Uint8Array): boolean {
  return hasTiffMagicBytes(bytes) || hasOrfMagicBytes(bytes) || hasRw2MagicBytes(bytes);
}

export function hasCr2MagicBytes(buffer: Uint8Array | ArrayBuffer): boolean {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (!hasTiffMagicBytes(bytes) || bytes.byteLength < 12) return false;
  return bytes[8] === 0x43 && bytes[9] === 0x52 && bytes[10] === 0x02;
}

/**
 * Detects Canon `.CR3` ISOBMFF containers by checking the `ftyp` box for the `crx ` brand.
 */
export function hasCr3MagicBytes(buffer: Uint8Array | ArrayBuffer): boolean {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.byteLength < 16) return false;
  if (readFourCC(bytes, 4) !== 'ftyp') return false;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const boxSize = view.getUint32(0, false);
  if (boxSize < 16 || boxSize > bytes.byteLength) {
    // Allow header probes (e.g. first 64 bytes) where boxSize fits within the real file
    if (boxSize < 16 || boxSize > 256) return false;
  }
  const boxEnd = Math.min(bytes.byteLength, boxSize);
  const majorBrand = readFourCC(bytes, 8).toLowerCase();
  if (majorBrand === 'crx ') return true;

  for (let off = 16; off + 4 <= boxEnd; off += 4) {
    if (readFourCC(bytes, off).toLowerCase() === 'crx ') return true;
  }
  return false;
}

function formatFromFileName(fileName?: string): RawFormat | null {
  if (!fileName) return null;
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith('.arw')) return 'ARW';
  if (lower.endsWith('.cr2')) return 'CR2';
  if (lower.endsWith('.cr3')) return 'CR3';
  if (lower.endsWith('.nef')) return 'NEF';
  if (lower.endsWith('.raf')) return 'RAF';
  if (lower.endsWith('.dng')) return 'DNG';
  if (lower.endsWith('.orf')) return 'ORF';
  if (lower.endsWith('.rw2')) return 'RW2';
  if (lower.endsWith('.pef')) return 'PEF';
  return null;
}

export function detectRawFormat(
  buffer?: Uint8Array | ArrayBuffer,
  fileName?: string,
): RawFormat | null {
  if (buffer) {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    if (hasRafMagicBytes(bytes)) return 'RAF';
    if (hasCr3MagicBytes(bytes)) return 'CR3';
    if (hasCr2MagicBytes(bytes)) return 'CR2';
    if (hasOrfMagicBytes(bytes)) return 'ORF';
    if (hasRw2MagicBytes(bytes)) return 'RW2';
  }
  const byExt = formatFromFileName(fileName);
  if (byExt) return byExt;
  if (buffer && hasTiffMagicBytes(buffer)) {
    return 'RAW';
  }
  return null;
}

export function isRawFile(
  file: { name?: string; type?: string },
  headerBytes?: Uint8Array | ArrayBuffer,
): boolean {
  if (file.name && isRawFileName(file.name)) return true;
  if (file.type && isRawMimeType(file.type)) return true;
  if (headerBytes) {
    if (
      hasRafMagicBytes(headerBytes) ||
      hasCr3MagicBytes(headerBytes) ||
      hasCr2MagicBytes(headerBytes) ||
      hasOrfMagicBytes(headerBytes) ||
      hasRw2MagicBytes(headerBytes)
    ) {
      return true;
    }
  }
  return false;
}

function parseIfdEntries(
  view: DataView,
  tiffStart: number,
  ifdOffset: number,
  littleEndian: boolean,
  maxOffset = view.byteLength,
): { entries: Map<number, TiffIfdEntry>; nextIfdOffset: number } {
  const entries = new Map<number, TiffIfdEntry>();
  const dirStart = tiffStart + ifdOffset;
  if (dirStart < tiffStart || dirStart + 2 > maxOffset) {
    return { entries, nextIfdOffset: 0 };
  }

  const numEntries = readUint16(view, dirStart, littleEndian);
  // Guard against corrupted gigantic entry counts
  const safeCount = Math.min(numEntries, 512);
  for (let i = 0; i < safeCount; i++) {
    const entryOffset = dirStart + 2 + i * 12;
    if (entryOffset + 12 > maxOffset) break;
    const tag = readUint16(view, entryOffset, littleEndian);
    const type = readUint16(view, entryOffset + 2, littleEndian);
    const count = readUint32(view, entryOffset + 4, littleEndian);
    const valueFieldOffset = entryOffset + 8;
    const rawValue =
      type === 3 && count === 1
        ? readUint16(view, valueFieldOffset, littleEndian)
        : readUint32(view, valueFieldOffset, littleEndian);
    const valueOffset =
      type === 2 && count <= 4
        ? valueFieldOffset
        : tiffStart + readUint32(view, valueFieldOffset, littleEndian);

    entries.set(tag, {
      tag,
      type,
      count,
      valueFieldOffset,
      valueOffset,
      rawValue,
    });
  }

  const nextPtrPos = dirStart + 2 + safeCount * 12;
  const nextIfdOffset =
    nextPtrPos + 4 <= maxOffset ? readUint32(view, nextPtrPos, littleEndian) : 0;

  return { entries, nextIfdOffset };
}

function readUint32ArrayEntry(
  view: DataView,
  tiffStart: number,
  entry: TiffIfdEntry,
  littleEndian: boolean,
): number[] {
  if (entry.count === 0) return [];
  if (entry.count === 1) {
    return [entry.rawValue];
  }
  const out: number[] = [];
  const base = tiffStart + readUint32(view, entry.valueFieldOffset, littleEndian);
  const safeCount = Math.min(entry.count, 32);
  const stride = entry.type === 3 ? 2 : 4;
  for (let i = 0; i < safeCount; i++) {
    const pos = base + i * stride;
    if (pos + stride > view.byteLength) break;
    out.push(stride === 2 ? readUint16(view, pos, littleEndian) : readUint32(view, pos, littleEndian));
  }
  return out;
}

function extractExifSubTags(
  bytes: Uint8Array,
  view: DataView,
  subIfd: Map<number, TiffIfdEntry>,
  littleEndian: boolean,
  exif: PhotoExif,
): void {
  readCaptureClock(bytes, subIfd, exif);

  const expTag = subIfd.get(0x829a);
  if (expTag && !exif.shutter) {
    const expSec = readRational(view, expTag.valueOffset, littleEndian);
    if (expSec !== undefined) exif.shutter = formatShutter(expSec);
  }

  const fNumTag = subIfd.get(0x829d);
  if (fNumTag && !exif.aperture) {
    const fVal = readRational(view, fNumTag.valueOffset, littleEndian);
    if (fVal !== undefined && fVal > 0) {
      exif.aperture = `f/${Number(fVal.toFixed(1))}`;
    }
  }

  const isoTag = subIfd.get(0x8827);
  if (isoTag && !exif.iso && isoTag.rawValue > 0 && isoTag.rawValue < 409600) {
    exif.iso = isoTag.rawValue;
  }

  const flTag = subIfd.get(0x920a);
  if (flTag && !exif.focalLength) {
    const flVal = readRational(view, flTag.valueOffset, littleEndian);
    if (flVal !== undefined && flVal > 0) {
      exif.focalLength = `${Math.round(flVal)}mm`;
    }
  }

  const lensTag = subIfd.get(0xa434);
  if (lensTag && !exif.lens) {
    const lens = readAscii(bytes, lensTag.valueOffset, lensTag.count);
    if (lens) exif.lens = lens;
  }
}

function extractExifFromIfd(
  bytes: Uint8Array,
  view: DataView,
  tiffStart: number,
  ifd: Map<number, TiffIfdEntry>,
  littleEndian: boolean,
  exif: PhotoExif,
  maxOffset = view.byteLength,
): void {
  const makeTag = ifd.get(0x010f);
  const modelTag = ifd.get(0x0110);
  const orientTag = ifd.get(0x0112);
  const dateTag = ifd.get(0x0132);
  const exifPtr = ifd.get(0x8769);

  if (!exif.camera) {
    const make = makeTag ? readAscii(bytes, makeTag.valueOffset, makeTag.count) : '';
    const model = modelTag ? readAscii(bytes, modelTag.valueOffset, modelTag.count) : '';
    if (model) {
      exif.camera =
        make && !model.toLowerCase().startsWith(make.toLowerCase()) ? `${make} ${model}` : model;
    } else if (make) {
      exif.camera = make;
    }
  }

  if (orientTag && orientTag.rawValue >= 1 && orientTag.rawValue <= 8 && !exif.orientation) {
    exif.orientation = orientTag.rawValue;
  }

  if (dateTag && !exif.takenAt) {
    const parsed = parseExifDate(readAscii(bytes, dateTag.valueOffset, dateTag.count));
    if (parsed) exif.takenAt = parsed;
  }

  // Also inspect direct Exif SubIFD tags (used by Canon CR3 CMT2 blocks where Exif tags sit at IFD0)
  extractExifSubTags(bytes, view, ifd, littleEndian, exif);

  if (exifPtr && exifPtr.rawValue > 0) {
    const { entries: subIfd } = parseIfdEntries(
      view,
      tiffStart,
      exifPtr.rawValue,
      littleEndian,
      maxOffset,
    );
    extractExifSubTags(bytes, view, subIfd, littleEndian, exif);
  }
}

/**
 * Walks a valid JPEG stream starting at `startOffset` (0xFFD8) to find its exact matching EOI (0xFFD9).
 * Skips APPn/DQT/DHT/SOFn segments by declared length so nested EXIF thumbnails never truncate early.
 */
function findJpegStreamEnd(
  bytes: Uint8Array,
  startOffset: number,
  maxEnd = bytes.byteLength,
): number {
  const len = Math.min(bytes.byteLength, maxEnd);
  if (startOffset < 0 || startOffset + 3 >= len) return -1;
  if (!isValidJpegStart(bytes, startOffset)) return -1;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = startOffset + 2;
  let sawValidSegment = false;

  while (pos + 2 <= len) {
    if (bytes[pos] !== 0xff) {
      return -1;
    }
    while (pos < len && bytes[pos] === 0xff) pos++;
    if (pos >= len) return -1;
    const marker = bytes[pos++];

    if (marker === 0xd9) {
      return sawValidSegment ? pos : -1;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue;
    }

    if (pos + 2 > len) return -1;
    const segLen = view.getUint16(pos, false);
    if (segLen < 2 || pos + segLen > len) return -1;

    sawValidSegment = true;
    pos += segLen;

    // Start of Scan (0xDA): scan entropy-coded data until next non-stuffed/non-restart marker
    if (marker === 0xda) {
      while (pos + 1 < len) {
        if (bytes[pos] !== 0xff) {
          pos++;
          continue;
        }
        const next = bytes[pos + 1];
        // Stuffed 0xFF00 or restart marker 0xFFD0..0xFFD7 or padding 0xFFFF
        if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) {
          pos += 2;
          continue;
        }
        if (next === 0xff) {
          pos++;
          continue;
        }
        if (next === 0xd9) {
          return pos + 2;
        }
        // Another marker (e.g. progressive JPEG subsequent DHT/SOS scan): return to outer marker loop
        break;
      }
    }
  }

  return -1;
}

/**
 * Robust fallback scanner that locates the largest embedded JPEG frame (SOI 0xFFD8 .. EOI 0xFFD9)
 * inside arbitrary RAW / MakerNote / ISOBMFF binary ranges without relying on WASM or external decoders.
 */
export function scanLargestEmbeddedJpeg(
  bytes: Uint8Array,
  startOffset = 0,
  endOffset = bytes.byteLength,
): { offset: number; length: number } | null {
  let best: { offset: number; length: number } | null = null;
  const len = Math.min(bytes.byteLength, Math.max(startOffset, endOffset));
  let i = Math.max(0, startOffset);

  while (i + 3 < len) {
    if (bytes[i] === 0xff && bytes[i + 1] === 0xd8 && bytes[i + 2] === 0xff) {
      const m = bytes[i + 3];
      // Standard JPEG first-marker whitelist (APP0..APP15, DQT, DHT, SOF0/2, DRI, COM)
      const plausibleMarker =
        (m >= 0xe0 && m <= 0xef) ||
        m === 0xdb ||
        m === 0xc4 ||
        m === 0xc0 ||
        m === 0xc2 ||
        m === 0xdd ||
        m === 0xfe;

      if (plausibleMarker) {
        const end = findJpegStreamEnd(bytes, i, len);
        if (end > i + 16) {
          const frameLen = end - i;
          if (!best || frameLen > best.length) {
            best = { offset: i, length: frameLen };
          }
          // Skip past this complete top-level JPEG frame (avoid rescanning its inner EXIF thumbnail)
          i = end;
          continue;
        }
      }
    }
    i++;
  }

  return best;
}

function mergeExifFields(primary: PhotoExif, secondary: PhotoExif): PhotoExif {
  return {
    width: primary.width || secondary.width || 0,
    height: primary.height || secondary.height || 0,
    takenAt: primary.takenAt ?? secondary.takenAt,
    bodySerialNumber: primary.bodySerialNumber ?? secondary.bodySerialNumber,
    camera: primary.camera ?? secondary.camera,
    lens: primary.lens ?? secondary.lens,
    aperture: primary.aperture ?? secondary.aperture,
    shutter: primary.shutter ?? secondary.shutter,
    iso: primary.iso ?? secondary.iso,
    focalLength: primary.focalLength ?? secondary.focalLength,
    orientation: primary.orientation ?? secondary.orientation ?? 1,
  };
}

function refineTiffFormat(
  baseFormat: RawFormat,
  ifd0: Map<number, TiffIfdEntry>,
  exif: PhotoExif,
): RawFormat {
  if (baseFormat !== 'RAW') return baseFormat;
  if (ifd0.has(0xc612)) return 'DNG';
  const cam = (exif.camera ?? '').toLowerCase();
  if (cam.includes('sony')) return 'ARW';
  if (cam.includes('canon')) return 'CR2';
  if (cam.includes('nikon')) return 'NEF';
  if (cam.includes('fuji')) return 'RAF';
  if (cam.includes('olympus') || cam.includes('om digital')) return 'ORF';
  if (cam.includes('panasonic') || cam.includes('lumix')) return 'RW2';
  if (cam.includes('pentax') || cam.includes('ricoh')) return 'PEF';
  if (cam.includes('leica') || cam.includes('adobe')) return 'DNG';
  return 'RAW';
}

function parseEmbeddedTiffExif(
  bytes: Uint8Array,
  view: DataView,
  tiffStart: number,
  tiffEnd: number,
  exif: PhotoExif,
): void {
  if (tiffStart < 0 || tiffStart + 8 > tiffEnd) return;
  const isLE =
    bytes[tiffStart] === 0x49 &&
    bytes[tiffStart + 1] === 0x49 &&
    bytes[tiffStart + 2] === 0x2a &&
    bytes[tiffStart + 3] === 0x00;
  const isBE =
    bytes[tiffStart] === 0x4d &&
    bytes[tiffStart + 1] === 0x4d &&
    bytes[tiffStart + 2] === 0x00 &&
    bytes[tiffStart + 3] === 0x2a;
  if (!isLE && !isBE) return;
  const littleEndian = isLE;
  const firstIfdOffset = readUint32(view, tiffStart + 4, littleEndian);
  if (firstIfdOffset === 0 || tiffStart + firstIfdOffset >= tiffEnd) return;
  const { entries } = parseIfdEntries(view, tiffStart, firstIfdOffset, littleEndian, tiffEnd);
  extractExifFromIfd(bytes, view, tiffStart, entries, littleEndian, exif, tiffEnd);
}

function parseTiffRawContainer(
  bytes: Uint8Array,
  initialFormat: RawFormat,
): {
  format: RawFormat;
  exif: PhotoExif;
  candidate: JpegCandidate | null;
} {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const littleEndian = bytes[0] === 0x49;
  const firstIfdOffset = readUint32(view, 4, littleEndian);
  const exif: PhotoExif = { width: 0, height: 0 };

  const visited = new Set<number>();
  const queue: Array<{ offset: number; isSubIfd: boolean }> = [];
  if (firstIfdOffset > 0 && firstIfdOffset < bytes.byteLength) {
    queue.push({ offset: firstIfdOffset, isSubIfd: false });
  }

  const candidates: JpegCandidate[] = [];
  let ifd0Entries = new Map<number, TiffIfdEntry>();
  let steps = 0;

  while (queue.length > 0 && steps < 48) {
    const current = queue.shift()!;
    if (visited.has(current.offset) || current.offset <= 0 || current.offset >= bytes.byteLength) {
      continue;
    }
    visited.add(current.offset);
    steps++;

    const { entries, nextIfdOffset } = parseIfdEntries(view, 0, current.offset, littleEndian);
    if (steps === 1) {
      ifd0Entries = entries;
    }

    extractExifFromIfd(bytes, view, 0, entries, littleEndian, exif);

    // 1. Standard TIFF/EXIF JPEG preview tags (0x0201 / 0x0202)
    const jpegOffEntry = entries.get(0x0201);
    const jpegLenEntry = entries.get(0x0202);
    if (jpegOffEntry && jpegLenEntry) {
      const off = jpegOffEntry.rawValue;
      const length = jpegLenEntry.rawValue;
      if (isValidJpegRange(bytes, off, length)) {
        candidates.push({
          offset: off,
          length,
          method: current.isSubIfd ? 'tiff-subifd' : 'tiff-ifd',
        });
      }
    }

    // 2. StripOffsets (0x0111) + StripByteCounts (0x0117) JPEG preview (Canon CR2 IFD0, some DNG/NEF)
    const stripOffEntry = entries.get(0x0111);
    const stripLenEntry = entries.get(0x0117);
    if (stripOffEntry && stripLenEntry && stripOffEntry.count === 1 && stripLenEntry.count === 1) {
      const off = stripOffEntry.rawValue;
      const length = stripLenEntry.rawValue;
      if (isValidJpegRange(bytes, off, length)) {
        candidates.push({
          offset: off,
          length,
          method: current.isSubIfd ? 'tiff-subifd' : 'tiff-strip',
        });
      }
    }

    // 3. Queue SubIFDs (0x014A) — Sony ARW, Nikon NEF, Adobe DNG store full-size previews here
    const subIfdEntry = entries.get(0x014a);
    if (subIfdEntry) {
      const subOffsets = readUint32ArrayEntry(view, 0, subIfdEntry, littleEndian);
      for (const subOff of subOffsets) {
        if (subOff > 0 && subOff < bytes.byteLength && !visited.has(subOff)) {
          queue.push({ offset: subOff, isSubIfd: true });
        }
      }
    }

    // 4. Follow chained IFD0 -> IFD1 -> IFD2 -> IFD3
    if (nextIfdOffset > 0 && nextIfdOffset < bytes.byteLength && !visited.has(nextIfdOffset)) {
      queue.push({ offset: nextIfdOffset, isSubIfd: current.isSubIfd });
    }
  }

  let best: JpegCandidate | null = null;
  for (const c of candidates) {
    if (!best || c.length > best.length) {
      best = c;
    }
  }

  return {
    format: refineTiffFormat(initialFormat, ifd0Entries, exif),
    exif,
    candidate: best,
  };
}

function isPlausibleIsoBoxAt(bytes: Uint8Array, view: DataView, pos: number, end: number): boolean {
  if (pos < 0 || pos + 8 > end) return false;
  const size32 = view.getUint32(pos, false);
  const headerSize = size32 === 1 ? 16 : 8;
  const boxSize =
    size32 === 0
      ? end - pos
      : size32 === 1 && pos + 16 <= end
        ? view.getUint32(pos + 8, false) * 0x100000000 + view.getUint32(pos + 12, false)
        : size32;
  if (boxSize < headerSize || pos + boxSize > end) return false;
  for (let i = 4; i < 8; i++) {
    const ch = bytes[pos + i];
    if (ch < 0x20 || ch > 0x7e) return false;
  }
  return true;
}

/**
 * Pure-TS Canon ISOBMFF `.CR3` container parser.
 * Recursively walks `moov` / `uuid` (Canon metadata & preview UUIDs) / `PRVW` / `THMB` / `trak`
 * boxes plus `CMT1`/`CMT2` EXIF blocks, and selects the largest valid embedded JPEG preview.
 */
function parseCr3Container(bytes: Uint8Array): {
  exif: PhotoExif;
  candidate: JpegCandidate | null;
} {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const exif: PhotoExif = { width: 0, height: 0 };
  const candidates: JpegCandidate[] = [];
  const mdatRanges: Array<{ start: number; end: number }> = [];
  let steps = 0;

  interface TrackSampleTable {
    offsets: number[];
    sizes: number[];
  }
  const trackTables: TrackSampleTable[] = [];

  const extractPreviewBox = (
    boxType: 'PRVW' | 'THMB',
    payloadStart: number,
    boxEnd: number,
  ): void => {
    const method: RawExtractionMethod = boxType === 'PRVW' ? 'cr3-prvw' : 'cr3-thmb';
    const payloadLen = boxEnd - payloadStart;
    if (payloadLen < 16) return;

    // 1. Standard Canon PRVW header: 16 bytes (bytes +12..+15 = big-endian JPEG size), followed by JPEG
    if (boxType === 'PRVW' && payloadLen > 16) {
      const declaredLen = readUint32(view, payloadStart + 12, false);
      if (
        declaredLen > 16 &&
        payloadStart + 16 + declaredLen <= boxEnd &&
        isValidJpegRange(bytes, payloadStart + 16, declaredLen)
      ) {
        candidates.push({ offset: payloadStart + 16, length: declaredLen, method });
        return;
      }
    }

    // 2. Standard Canon THMB header: 16 bytes (bytes +8..+11 = big-endian JPEG size), followed by JPEG
    if (boxType === 'THMB' && payloadLen > 16) {
      const declaredLen = readUint32(view, payloadStart + 8, false);
      if (
        declaredLen > 16 &&
        payloadStart + 16 + declaredLen <= boxEnd &&
        isValidJpegRange(bytes, payloadStart + 16, declaredLen)
      ) {
        candidates.push({ offset: payloadStart + 16, length: declaredLen, method });
        return;
      }
    }

    // 3. Direct JPEG payload starting at payloadStart or custom offset inside the PRVW/THMB box
    if (isValidJpegStart(bytes, payloadStart)) {
      const end = findJpegStreamEnd(bytes, payloadStart, boxEnd);
      if (end > payloadStart + 16) {
        candidates.push({ offset: payloadStart, length: end - payloadStart, method });
        return;
      }
    }

    const scanned = scanLargestEmbeddedJpeg(bytes, payloadStart, boxEnd);
    if (scanned) {
      candidates.push({ offset: scanned.offset, length: scanned.length, method });
    }
  };

  const walkBoxes = (
    rangeStart: number,
    rangeEnd: number,
    depth: number,
    currentTrack?: TrackSampleTable,
  ): void => {
    if (depth > 8) return;
    let pos = rangeStart;

    while (pos + 8 <= rangeEnd && steps < 512) {
      steps++;
      const size32 = view.getUint32(pos, false);
      const boxType = readFourCC(bytes, pos + 4);
      let headerSize = 8;
      let boxSize = size32;

      if (size32 === 1) {
        if (pos + 16 > rangeEnd) break;
        const hi = view.getUint32(pos + 8, false);
        const lo = view.getUint32(pos + 12, false);
        boxSize = hi * 0x100000000 + lo;
        headerSize = 16;
      } else if (size32 === 0) {
        boxSize = rangeEnd - pos;
      }

      if (!Number.isFinite(boxSize) || boxSize < headerSize || pos + boxSize > rangeEnd) {
        break;
      }

      const payloadStart = pos + headerSize;
      const boxEnd = pos + boxSize;

      if (boxType === 'moov' || boxType === 'mdia' || boxType === 'minf' || boxType === 'stbl') {
        walkBoxes(payloadStart, boxEnd, depth + 1, currentTrack);
      } else if (boxType === 'trak') {
        const table: TrackSampleTable = { offsets: [], sizes: [] };
        trackTables.push(table);
        walkBoxes(payloadStart, boxEnd, depth + 1, table);
      } else if (boxType === 'stco' && currentTrack && payloadStart + 8 <= boxEnd) {
        const count = Math.min(readUint32(view, payloadStart + 4, false), 16);
        for (let i = 0; i < count; i++) {
          const entryPos = payloadStart + 8 + i * 4;
          if (entryPos + 4 > boxEnd) break;
          currentTrack.offsets.push(view.getUint32(entryPos, false));
        }
      } else if (boxType === 'co64' && currentTrack && payloadStart + 8 <= boxEnd) {
        const count = Math.min(readUint32(view, payloadStart + 4, false), 16);
        for (let i = 0; i < count; i++) {
          const entryPos = payloadStart + 8 + i * 8;
          if (entryPos + 8 > boxEnd) break;
          const off =
            view.getUint32(entryPos, false) * 0x100000000 + view.getUint32(entryPos + 4, false);
          currentTrack.offsets.push(off);
        }
      } else if (boxType === 'stsz' && currentTrack && payloadStart + 12 <= boxEnd) {
        const uniformSize = readUint32(view, payloadStart + 4, false);
        const count = Math.min(readUint32(view, payloadStart + 8, false), 16);
        if (uniformSize > 0) {
          for (let i = 0; i < Math.max(1, count); i++) currentTrack.sizes.push(uniformSize);
        } else {
          for (let i = 0; i < count; i++) {
            const entryPos = payloadStart + 12 + i * 4;
            if (entryPos + 4 > boxEnd) break;
            currentTrack.sizes.push(view.getUint32(entryPos, false));
          }
        }
      } else if (boxType === 'uuid' && payloadStart + 16 <= boxEnd) {
        const innerStart = payloadStart + 16;
        if (matchesBytes(bytes, payloadStart, CANON_CR3_META_UUID)) {
          walkBoxes(innerStart, boxEnd, depth + 1, currentTrack);
        } else if (matchesBytes(bytes, payloadStart, CANON_CR3_PRVW_UUID)) {
          if (isPlausibleIsoBoxAt(bytes, view, innerStart, boxEnd)) {
            walkBoxes(innerStart, boxEnd, depth + 1, currentTrack);
          } else if (
            innerStart + 8 < boxEnd &&
            isPlausibleIsoBoxAt(bytes, view, innerStart + 8, boxEnd)
          ) {
            walkBoxes(innerStart + 8, boxEnd, depth + 1, currentTrack);
          } else {
            const scanned = scanLargestEmbeddedJpeg(bytes, innerStart, boxEnd);
            if (scanned) {
              candidates.push({ offset: scanned.offset, length: scanned.length, method: 'cr3-prvw' });
            }
          }
        } else if (isPlausibleIsoBoxAt(bytes, view, innerStart, boxEnd)) {
          walkBoxes(innerStart, boxEnd, depth + 1, currentTrack);
        }
      } else if (boxType === 'PRVW' || boxType === 'THMB') {
        extractPreviewBox(boxType, payloadStart, boxEnd);
      } else if (boxType === 'CMT1' || boxType === 'CMT2') {
        parseEmbeddedTiffExif(bytes, view, payloadStart, boxEnd, exif);
      } else if (boxType === 'mdat') {
        mdatRanges.push({ start: payloadStart, end: boxEnd });
        // Real Canon CR3 often places the full-res JPEG right at the start of `mdat`
        if (isValidJpegStart(bytes, payloadStart)) {
          const end = findJpegStreamEnd(bytes, payloadStart, boxEnd);
          if (end > payloadStart + 16) {
            candidates.push({
              offset: payloadStart,
              length: end - payloadStart,
              method: 'cr3-box-scan',
            });
          }
        }
      }

      pos = boxEnd;
    }
  };

  walkBoxes(0, bytes.byteLength, 0);

  // Check any track sample table entries (`stco`/`co64` + `stsz`) pointing to JPEG frames inside `mdat`
  for (const table of trackTables) {
    const count = Math.min(table.offsets.length, table.sizes.length);
    for (let i = 0; i < count; i++) {
      const off = table.offsets[i];
      const len = table.sizes[i];
      if (isValidJpegRange(bytes, off, len)) {
        candidates.push({ offset: off, length: len, method: 'cr3-box-scan' });
      }
    }
  }

  // Safe bounded fallback inside `mdat` when custom CR3 writers omit PRVW/THMB/stbl pointers
  if (candidates.length === 0) {
    for (const range of mdatRanges) {
      const boundedEnd = Math.min(range.end, range.start + MAX_CR3_MDAT_FALLBACK_SCAN);
      const scanned = scanLargestEmbeddedJpeg(bytes, range.start, boundedEnd);
      if (scanned) {
        candidates.push({
          offset: scanned.offset,
          length: scanned.length,
          method: 'cr3-box-scan',
        });
      }
    }
  }

  let best: JpegCandidate | null = null;
  for (const c of candidates) {
    if (!best || c.length > best.length) {
      best = c;
    }
  }

  return { exif, candidate: best };
}

/**
 * Zero-WASM pure TypeScript Camera RAW embedded preview & EXIF parser.
 * Extracts the largest full-size embedded JPEG preview and EXIF telemetry from:
 *  - TIFF-based RAW containers (.ARW, .CR2, .NEF, .DNG, .ORF, .RW2, .PEF) via IFD/SubIFD + Strip pointers
 *  - Canon ISOBMFF containers (.CR3) via `ftyp`/`moov`/`uuid`/`PRVW`/`THMB`/`trak` boxes
 *  - Fujifilm .RAF containers via the header offset/length at bytes 84..91
 *  - Robust SOI (0xFFD8)..EOI (0xFFD9) largest-frame fallback scanner
 */
export function extractRawPreview(
  buffer: Uint8Array | ArrayBuffer,
  fileName?: string,
): RawPreviewResult {
  const start = nowMs();
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.byteLength < 16) {
    throw new RawPreviewError('EMPTY_BUFFER', 'RAW file is empty or truncated.');
  }

  const detectedFormat = detectRawFormat(bytes, fileName);
  if (!detectedFormat) {
    throw new RawPreviewError(
      'UNSUPPORTED_CONTAINER',
      `Unsupported camera RAW container${fileName ? ` (${fileName})` : ''}.`,
    );
  }

  let finalFormat: RawFormat = detectedFormat;
  let containerExif: PhotoExif = { width: 0, height: 0 };
  let chosen: JpegCandidate | null = null;

  // Path 1: Fujifilm .RAF container (bytes 84..87 = big-endian JPEG offset, 88..91 = JPEG length)
  if (hasRafMagicBytes(bytes)) {
    finalFormat = 'RAF';
    if (bytes.byteLength < 92) {
      throw new RawPreviewError(
        'TRUNCATED_HEADER',
        `Fujifilm RAF header is truncated${fileName ? ` (${fileName})` : ''}.`,
      );
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const jpegOffset = view.getUint32(84, false);
    const jpegLength = view.getUint32(88, false);
    if (jpegOffset >= 92 && isValidJpegRange(bytes, jpegOffset, jpegLength)) {
      chosen = {
        offset: jpegOffset,
        length: jpegLength,
        method: 'raf-header',
      };
    }
  } else if (hasCr3MagicBytes(bytes)) {
    // Path 2: Canon ISOBMFF .CR3 container
    finalFormat = 'CR3';
    const parsed = parseCr3Container(bytes);
    containerExif = parsed.exif;
    chosen = parsed.candidate;
  } else if (hasTiffLikeRawMagic(bytes)) {
    // Path 3: TIFF-based RAW (.ARW, .CR2, .NEF, .DNG, .ORF, .RW2, .PEF)
    const parsed = parseTiffRawContainer(bytes, detectedFormat);
    finalFormat = parsed.format;
    containerExif = parsed.exif;
    chosen = parsed.candidate;
  }

  // Path 4: Robust SOI (0xFFD8) .. EOI (0xFFD9) largest-frame scanner fallback
  if (!chosen) {
    const scanStart = hasRafMagicBytes(bytes) ? 92 : 0;
    const scanEnd =
      finalFormat === 'CR3' ? Math.min(bytes.byteLength, MAX_CR3_MDAT_FALLBACK_SCAN) : bytes.byteLength;
    const scanned = scanLargestEmbeddedJpeg(bytes, scanStart, scanEnd);
    if (scanned) {
      chosen = {
        offset: scanned.offset,
        length: scanned.length,
        method: 'soi-eoi-scan',
      };
    }
  }

  if (!chosen) {
    throw new RawPreviewError(
      'NO_EMBEDDED_PREVIEW',
      `No embedded JPEG preview found inside ${fileName || finalFormat} container.`,
    );
  }

  const jpegBytes = bytes.subarray(chosen.offset, chosen.offset + chosen.length);
  const jpegExif = parseImageExif(jpegBytes);
  const exif = mergeExifFields(containerExif, jpegExif);
  // Prefer JPEG preview's actual decoded SOF dimensions when container width/height is unset
  if (jpegExif.width > 0 && jpegExif.height > 0) {
    exif.width = jpegExif.width;
    exif.height = jpegExif.height;
  }

  const orientation = exif.orientation ?? 1;
  exif.orientation = orientation;

  return {
    ok: true,
    format: finalFormat,
    jpegBytes,
    offset: chosen.offset,
    length: chosen.length,
    jpegOffset: chosen.offset,
    jpegLength: chosen.length,
    sourceName: fileName,
    extractionMethod: chosen.method,
    exif,
    orientation,
    parseTimeMs: Number((nowMs() - start).toFixed(3)),
  };
}

/**
 * Non-throwing wrapper around `extractRawPreview` returning a structured discriminated union
 * `{ ok: true, ... } | { ok: false, reason, message, sourceName }` for graceful error handling.
 */
export function tryExtractRawPreview(
  buffer: Uint8Array | ArrayBuffer,
  fileName?: string,
): RawPreviewOutcome {
  try {
    return extractRawPreview(buffer, fileName);
  } catch (err) {
    if (err instanceof RawPreviewError) {
      return {
        ok: false,
        reason: err.code,
        message: err.message,
        sourceName: fileName,
      };
    }
    return {
      ok: false,
      reason: 'MALFORMED_CONTAINER',
      message: err instanceof Error ? err.message : 'Unable to parse camera RAW container.',
      sourceName: fileName,
    };
  }
}

export function getRawFallbackTip(locale: 'en' | 'zh', fileNames: string[]): string {
  const previewNames = fileNames.slice(0, 3).join(', ');
  const extra =
    fileNames.length > 3
      ? locale === 'zh'
        ? ` 等 ${fileNames.length} 张`
        : ` +${fileNames.length - 3} more`
      : '';
  if (locale === 'zh') {
    return `部分相机 RAW 文件（${previewNames}${extra}）未包含可提取的内嵌 JPEG 预览或已损坏，已自动跳过。`;
  }
  return `Skipped camera RAW file (${previewNames}${extra}) without an extractable embedded JPEG preview.`;
}
