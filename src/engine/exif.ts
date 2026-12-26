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

/**
 * Pure TypeScript EXIF + image dimension reader for JPEG and PNG buffers.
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
        const tiffStart = offset + 8;
        const endian = readAscii(bytes, tiffStart, 2);
        const littleEndian = endian === 'II';
        if (endian === 'II' || endian === 'MM') {
          const firstIfdOffset = readUint32(view, tiffStart + 4, littleEndian);
          const ifd0 = parseIfd(view, tiffStart, firstIfdOffset, littleEndian);

          const makeTag = ifd0.get(0x010f);
          const modelTag = ifd0.get(0x0110);
          const dateTag = ifd0.get(0x0132);
          const exifPtr = ifd0.get(0x8769);

          const make = makeTag ? readAscii(bytes, makeTag.valueOffset, makeTag.count) : '';
          const model = modelTag ? readAscii(bytes, modelTag.valueOffset, modelTag.count) : '';
          if (model) {
            exif.camera = make && !model.toLowerCase().startsWith(make.toLowerCase())
              ? `${make} ${model}`
              : model;
          } else if (make) {
            exif.camera = make;
          }

          if (dateTag) {
            const parsed = parseExifDate(readAscii(bytes, dateTag.valueOffset, dateTag.count));
            if (parsed) exif.takenAt = parsed;
          }

          if (exifPtr) {
            const subIfd = parseIfd(view, tiffStart, exifPtr.rawValue, littleEndian);

            const dtOrig = subIfd.get(0x9003);
            if (dtOrig) {
              const parsed = parseExifDate(readAscii(bytes, dtOrig.valueOffset, dtOrig.count));
              if (parsed) exif.takenAt = parsed;
            }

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
        }
      }
    }

    offset += segLength;
  }

  return exif;
}
