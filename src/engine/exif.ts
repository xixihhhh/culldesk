import { hasHeicMagicBytes } from './heic';
import type { PhotoExif } from './types';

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
  // Format: "YYYY:MM:DD HH:MM:SS"
  const m = raw.match(/^(\d{4}):(\d{2}):(\d{2})\s+(\d{2}):(\d{2}):(\d{2})$/);
  if (!m) return undefined;
  const [, y, mo, d, h, mi, s] = m;
  const ts = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
  return Number.isFinite(ts) ? ts : undefined;
}

/** Shared by JPEG, HEIF and TIFF-based RAW parsers. */
export function readCaptureClock(
  bytes: Uint8Array,
  ifd: ReadonlyMap<number, { count: number; valueOffset: number }>,
  exif: PhotoExif,
): void {
  const value = (tag: number) => {
    const entry = ifd.get(tag);
    return entry ? readAscii(bytes, entry.valueOffset, Math.min(entry.count, 128)) : '';
  };
  const serial = value(0xa431);
  if (serial) exif.bodySerialNumber = serial;
  const original = parseExifDate(value(0x9003));
  if (original === undefined) return;
  const subsecond = value(0x9291);
  const ms = /^\d+$/.test(subsecond) ? Number(subsecond.padEnd(3, '0').slice(0, 3)) : 0;
  const zone = /^([+-])(\d{2}):(\d{2})$/.exec(value(0x9011));
  const minutes = zone && Number(zone[2]) <= 14 && Number(zone[3]) < 60
    ? (zone[1] === '+' ? 1 : -1) * (Number(zone[2]) * 60 + Number(zone[3])) : 0;
  exif.takenAt = original + ms - minutes * 60000;
}

function formatShutter(seconds: number): string {
  if (seconds <= 0) return '';
  if (seconds >= 1) {
    return `${Number(seconds.toFixed(1))}s`;
  }
  const denom = Math.round(1 / seconds);
  return `1/${Math.max(1, denom)}s`;
}

function parsePngDimensions(bytes: Uint8Array): { width: number; height: number } | undefined {
  // PNG signature: 89 50 4E 47 0D 0A 1A 0A
  if (bytes.byteLength < 24) return undefined;
  if (
    bytes[0] !== 0x89 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x4e ||
    bytes[3] !== 0x47
  ) {
    return undefined;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);
  return { width, height };
}

function parseIfd(
  view: DataView,
  tiffStart: number,
  ifdOffset: number,
  littleEndian: boolean,
): Map<number, { type: number; count: number; valueOffset: number; rawValue: number }> {
  const entries = new Map<number, { type: number; count: number; valueOffset: number; rawValue: number }>();
  const dirStart = tiffStart + ifdOffset;
  if (dirStart < tiffStart || dirStart + 2 > view.byteLength) return entries;

  const numEntries = readUint16(view, dirStart, littleEndian);
  for (let i = 0; i < numEntries; i++) {
    const entryOffset = dirStart + 2 + i * 12;
    if (entryOffset + 12 > view.byteLength) break;
    const tag = readUint16(view, entryOffset, littleEndian);
    const type = readUint16(view, entryOffset + 2, littleEndian);
    const count = readUint32(view, entryOffset + 4, littleEndian);
    const rawValue =
      type === 3 && count === 1
        ? readUint16(view, entryOffset + 8, littleEndian)
        : readUint32(view, entryOffset + 8, littleEndian);
    // Per TIFF 6.0 spec, ASCII values with count <= 4 are stored inline at entryOffset + 8
    const valueOffset =
      type === 2 && count <= 4
        ? entryOffset + 8
        : tiffStart + readUint32(view, entryOffset + 8, littleEndian);
    entries.set(tag, { type, count, valueOffset, rawValue });
  }
  return entries;
}

function parseTiffBlockIntoExif(
  bytes: Uint8Array,
  view: DataView,
  tiffStart: number,
  exif: PhotoExif,
): boolean {
  if (tiffStart < 0 || tiffStart + 8 > bytes.byteLength) return false;
  const endian = readAscii(bytes, tiffStart, 2);
  if (endian !== 'II' && endian !== 'MM') return false;
  const littleEndian = endian === 'II';
  const magic = readUint16(view, tiffStart + 2, littleEndian);
  if (magic !== 0x002a) return false;

  const firstIfdOffset = readUint32(view, tiffStart + 4, littleEndian);
  const ifd0 = parseIfd(view, tiffStart, firstIfdOffset, littleEndian);

  const makeTag = ifd0.get(0x010f);
  const modelTag = ifd0.get(0x0110);
  const orientTag = ifd0.get(0x0112);
  const dateTag = ifd0.get(0x0132);
  const exifPtr = ifd0.get(0x8769);

  if (orientTag && orientTag.rawValue >= 1 && orientTag.rawValue <= 8) {
    exif.orientation = orientTag.rawValue;
  }

  const make = makeTag ? readAscii(bytes, makeTag.valueOffset, makeTag.count) : '';
  const model = modelTag ? readAscii(bytes, modelTag.valueOffset, modelTag.count) : '';
  if (model) {
    exif.camera =
      make && !model.toLowerCase().startsWith(make.toLowerCase()) ? `${make} ${model}` : model;
  } else if (make) {
    exif.camera = make;
  }

  if (dateTag) {
    const parsed = parseExifDate(readAscii(bytes, dateTag.valueOffset, dateTag.count));
    if (parsed) exif.takenAt = parsed;
  }

  if (exifPtr) {
    const subIfd = parseIfd(view, tiffStart, exifPtr.rawValue, littleEndian);

    readCaptureClock(bytes, subIfd, exif);

    const expTag = subIfd.get(0x829a);
    if (expTag) {
      const expSec = readRational(view, expTag.valueOffset, littleEndian);
      if (expSec !== undefined) exif.shutter = formatShutter(expSec);
    }

    const fNumTag = subIfd.get(0x829d);
    if (fNumTag) {
      const fVal = readRational(view, fNumTag.valueOffset, littleEndian);
      if (fVal !== undefined && fVal > 0) {
        exif.aperture = `f/${Number(fVal.toFixed(1))}`;
      }
    }

    const isoTag = subIfd.get(0x8827);
    if (isoTag && isoTag.rawValue > 0 && isoTag.rawValue < 409600) {
      exif.iso = isoTag.rawValue;
    }

    const flTag = subIfd.get(0x920a);
    if (flTag) {
      const flVal = readRational(view, flTag.valueOffset, littleEndian);
      if (flVal !== undefined && flVal > 0) {
        exif.focalLength = `${Math.round(flVal)}mm`;
      }
    }

    const lensTag = subIfd.get(0xa434);
    if (lensTag) {
      const lens = readAscii(bytes, lensTag.valueOffset, lensTag.count);
      if (lens) exif.lens = lens;
    }
  }

  return true;
}

/**
 * Extracts `ispe` image spatial extents and embedded TIFF EXIF payload (`Exif\0\0` + `II*`/`MM*`)
 * from iPhone HEIC / HEIF ISO-BMFF containers.
 */
function parseHeicExif(bytes: Uint8Array, exif: PhotoExif): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // Scan for `ispe` box (fullbox: version/flags 4B + width 4B + height 4B)
  for (let i = 4; i + 16 <= bytes.byteLength; i++) {
    if (
      bytes[i] === 0x69 && // i
      bytes[i + 1] === 0x73 && // s
      bytes[i + 2] === 0x70 && // p
      bytes[i + 3] === 0x65 // e
    ) {
      const w = view.getUint32(i + 8, false);
      const h = view.getUint32(i + 12, false);
      if (w >= 16 && w <= 32768 && h >= 16 && h <= 32768) {
        exif.width = w;
        exif.height = h;
        break;
      }
    }
  }

  // Scan for embedded EXIF header (`Exif\0\0`) followed by TIFF header (`II\x2a\x00` or `MM\x00\x2a`)
  for (let i = 0; i + 14 <= bytes.byteLength; i++) {
    if (
      bytes[i] === 0x45 && // E
      bytes[i + 1] === 0x78 && // x
      bytes[i + 2] === 0x69 && // i
      bytes[i + 3] === 0x66 && // f
      bytes[i + 4] === 0x00 &&
      bytes[i + 5] === 0x00
    ) {
      if (parseTiffBlockIntoExif(bytes, view, i + 6, exif)) {
        return;
      }
    }
  }
}

/**
 * Pure TypeScript EXIF + image dimension reader for JPEG, PNG, and HEIC/HEIF buffers.
 * Never throws on truncated or malformed inputs.
 */
export function parseImageExif(
  buffer: Uint8Array | ArrayBuffer,
  fallbackWidth = 0,
  fallbackHeight = 0,
): PhotoExif {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const exif: PhotoExif = {
    width: fallbackWidth,
    height: fallbackHeight,
  };

  if (bytes.byteLength < 12) return exif;

  const pngDims = parsePngDimensions(bytes);
  if (pngDims) {
    exif.width = pngDims.width || fallbackWidth;
    exif.height = pngDims.height || fallbackHeight;
    return exif;
  }

  if (hasHeicMagicBytes(bytes)) {
    parseHeicExif(bytes, exif);
    return exif;
  }

  // Check JPEG SOI 0xFFD8
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return exif;
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;

  while (offset + 4 < bytes.byteLength) {
    if (bytes[offset] !== 0xff) break;
    const marker = bytes[offset + 1];
    offset += 2;

    // SOS or EOI
    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;

    const segLength = readUint16(view, offset, false);
    if (segLength < 2 || offset + segLength > bytes.byteLength) break;

    // SOF0 / SOF2 dimensions
    if ((marker === 0xc0 || marker === 0xc2) && segLength >= 7) {
      const height = readUint16(view, offset + 3, false);
      const width = readUint16(view, offset + 5, false);
      if (width > 0 && height > 0) {
        exif.width = width;
        exif.height = height;
      }
    }

    // APP1 EXIF
    if (marker === 0xe1 && segLength > 14) {
      const header = readAscii(bytes, offset + 2, 4);
      if (header === 'Exif') {
        parseTiffBlockIntoExif(bytes, view, offset + 8, exif);
      }
    }

    offset += segLength;
  }

  return exif;
}
