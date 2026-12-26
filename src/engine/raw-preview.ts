import { parseImageExif } from './exif';
import type { PhotoExif, RawFormat } from './types';

export const RAW_EXTENSIONS = ['.arw', '.cr2', '.nef', '.raf', '.dng'] as const;
export const RAW_ACCEPT_ATTR = '.arw,.cr2,.nef,.raf,.dng';
const RAW_EXT_RE = /\.(arw|cr2|nef|raf|dng)$/i;

const RAW_MIME_SET = new Set([
  'image/x-sony-arw',
  'image/x-canon-cr2',
  'image/x-nikon-nef',
  'image/x-fuji-raf',
  'image/x-adobe-dng',
  'image/dng',
  'image/x-dcraw',
]);

export type RawExtractionMethod =
  | 'raf-header'
  | 'tiff-ifd'
  | 'tiff-subifd'
  | 'tiff-strip'
  | 'soi-eoi-scan';

export type RawPreviewErrorCode =
  | 'EMPTY_BUFFER'
  | 'UNSUPPORTED_CONTAINER'
  | 'NO_EMBEDDED_PREVIEW';

export class RawPreviewError extends Error {
  readonly code: RawPreviewErrorCode;

  constructor(code: RawPreviewErrorCode, message: string) {
    super(message);
    this.name = 'RawPreviewError';
    this.code = code;
  }
}

export interface RawPreviewResult {
  format: RawFormat;
  jpegBytes: Uint8Array;
  jpegOffset: number;
  jpegLength: number;
  extractionMethod: RawExtractionMethod;
  exif: PhotoExif;
  orientation: number;
  parseTimeMs: number;
}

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

const RAF_MAGIC = 'FUJIFILMCCD-RAW';

function readUint16(view: DataView, offset: number, littleEndian: boolean): number {
  if (offset < 0 || offset + 2 > view.byteLength) return 0;
  return view.getUint16(offset, littleEndian);
}

function readUint32(view: DataView, offset: number, littleEndian: boolean): number {
  if (offset < 0 || offset + 4 > view.byteLength) return 0;
  return view.getUint32(offset, littleEndian);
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

export function hasCr2MagicBytes(buffer: Uint8Array | ArrayBuffer): boolean {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (!hasTiffMagicBytes(bytes) || bytes.byteLength < 12) return false;
  return bytes[8] === 0x43 && bytes[9] === 0x52 && bytes[10] === 0x02;
}

function formatFromFileName(fileName?: string): RawFormat | null {
  if (!fileName) return null;
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith('.arw')) return 'ARW';
  if (lower.endsWith('.cr2')) return 'CR2';
  if (lower.endsWith('.nef')) return 'NEF';
  if (lower.endsWith('.raf')) return 'RAF';
  if (lower.endsWith('.dng')) return 'DNG';
  return null;
}

export function detectRawFormat(
  buffer?: Uint8Array | ArrayBuffer,
  fileName?: string,
): RawFormat | null {
  if (buffer) {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    if (hasRafMagicBytes(bytes)) return 'RAF';
    if (hasCr2MagicBytes(bytes)) return 'CR2';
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
    if (hasRafMagicBytes(headerBytes) || hasCr2MagicBytes(headerBytes)) return true;
  }
  return false;
}

function parseIfdEntries(
  view: DataView,
  tiffStart: number,
  ifdOffset: number,
  littleEndian: boolean,
): { entries: Map<number, TiffIfdEntry>; nextIfdOffset: number } {
  const entries = new Map<number, TiffIfdEntry>();
  const dirStart = tiffStart + ifdOffset;
  if (dirStart < tiffStart || dirStart + 2 > view.byteLength) {
    return { entries, nextIfdOffset: 0 };
  }

  const numEntries = readUint16(view, dirStart, littleEndian);
  // Guard against corrupted gigantic entry counts
  const safeCount = Math.min(numEntries, 512);
  for (let i = 0; i < safeCount; i++) {
    const entryOffset = dirStart + 2 + i * 12;
    if (entryOffset + 12 > view.byteLength) break;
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
    nextPtrPos + 4 <= view.byteLength ? readUint32(view, nextPtrPos, littleEndian) : 0;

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

function extractExifFromIfd(
  bytes: Uint8Array,
  view: DataView,
  tiffStart: number,
  ifd: Map<number, TiffIfdEntry>,
  littleEndian: boolean,
  exif: PhotoExif,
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

  if (exifPtr && exifPtr.rawValue > 0) {
    const { entries: subIfd } = parseIfdEntries(view, tiffStart, exifPtr.rawValue, littleEndian);

    const dtOrig = subIfd.get(0x9003);
    if (dtOrig) {
      const parsed = parseExifDate(readAscii(bytes, dtOrig.valueOffset, dtOrig.count));
      if (parsed) exif.takenAt = parsed;
    }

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
}

/**
 * Walks a valid JPEG stream starting at `startOffset` (0xFFD8) to find its exact matching EOI (0xFFD9).
 * Skips APPn/DQT/DHT/SOFn segments by declared length so nested EXIF thumbnails never truncate early.
 */
function findJpegStreamEnd(bytes: Uint8Array, startOffset: number): number {
  const len = bytes.byteLength;
  if (!isValidJpegStart(bytes, startOffset)) return -1;

  const view = new DataView(bytes.buffer, bytes.byteOffset, len);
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
 * inside arbitrary RAW / MakerNote binary containers without relying on WASM or external decoders.
 */
export function scanLargestEmbeddedJpeg(
  bytes: Uint8Array,
  startOffset = 0,
): { offset: number; length: number } | null {
  let best: { offset: number; length: number } | null = null;
  const len = bytes.byteLength;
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
        const end = findJpegStreamEnd(bytes, i);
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
  if (cam.includes('leica') || cam.includes('adobe')) return 'DNG';
  return 'RAW';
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
      if (
        off > 0 &&
        length > 16 &&
        off + length <= bytes.byteLength &&
        isValidJpegStart(bytes, off)
      ) {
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
      if (
        off > 0 &&
        length > 16 &&
        off + length <= bytes.byteLength &&
        isValidJpegStart(bytes, off)
      ) {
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

/**
 * Zero-WASM pure TypeScript Camera RAW embedded preview & EXIF parser.
 * Extracts the largest full-size embedded JPEG preview and EXIF telemetry from:
 *  - TIFF-based RAW containers (.ARW, .CR2, .NEF, .DNG) via IFD/SubIFD pointers + SOI..EOI fallback
 *  - Fujifilm .RAF containers via the header offset/length at bytes 84..91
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
  let tiffExif: PhotoExif = { width: 0, height: 0 };
  let chosen: JpegCandidate | null = null;

  // Path 1: Fujifilm .RAF container (bytes 84..87 = big-endian JPEG offset, 88..91 = JPEG length)
  if (hasRafMagicBytes(bytes)) {
    finalFormat = 'RAF';
    if (bytes.byteLength >= 92) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const jpegOffset = view.getUint32(84, false);
      const jpegLength = view.getUint32(88, false);
      if (
        jpegOffset >= 92 &&
        jpegLength > 16 &&
        jpegOffset + jpegLength <= bytes.byteLength &&
        isValidJpegStart(bytes, jpegOffset)
      ) {
        chosen = {
          offset: jpegOffset,
          length: jpegLength,
          method: 'raf-header',
        };
      }
    }
  } else if (hasTiffMagicBytes(bytes)) {
    // Path 2: TIFF-based RAW (.ARW, .CR2, .NEF, .DNG)
    const parsed = parseTiffRawContainer(bytes, detectedFormat);
    finalFormat = parsed.format;
    tiffExif = parsed.exif;
    chosen = parsed.candidate;
  }

  // Path 3: Robust SOI (0xFFD8) .. EOI (0xFFD9) largest-frame scanner fallback
  if (!chosen) {
    const scanned = scanLargestEmbeddedJpeg(bytes, hasRafMagicBytes(bytes) ? 92 : 0);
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
  const exif = mergeExifFields(tiffExif, jpegExif);
  // Prefer JPEG preview's actual decoded SOF dimensions when TIFF width/height is unset
  if (jpegExif.width > 0 && jpegExif.height > 0) {
    exif.width = jpegExif.width;
    exif.height = jpegExif.height;
  }

  const orientation = exif.orientation ?? 1;
  exif.orientation = orientation;

  return {
    format: finalFormat,
    jpegBytes,
    jpegOffset: chosen.offset,
    jpegLength: chosen.length,
    extractionMethod: chosen.method,
    exif,
    orientation,
    parseTimeMs: Number((nowMs() - start).toFixed(3)),
  };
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
