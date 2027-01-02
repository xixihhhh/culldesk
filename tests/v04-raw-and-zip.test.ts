import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import jpeg from 'jpeg-js';
import { afterEach, describe, expect, it } from 'vitest';
import { scanPhotoDirectory } from '../src/cli/scanner';
import { extractBurstFeatures } from '../src/engine/burst';
import { analyzePhotoQuality } from '../src/engine/quality';
import {
  detectRawFormat,
  extractRawPreview,
  hasCr2MagicBytes,
  hasRafMagicBytes,
  isRawFile,
  isRawFileName,
  RawPreviewError,
  scanLargestEmbeddedJpeg,
} from '../src/engine/raw-preview';
import { buildSampleGallerySession } from '../src/engine/samples';
import {
  buildPickedBatchZip,
  crc32,
  createZipArchive,
  type CullZipManifest,
} from '../src/engine/zip-export';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

/**
 * Generates a real decodable RGB JPEG (with optional APP1 EXIF segment) so synthetic RAW
 * containers carry authentic, decodable full-size embedded JPEG previews.
 */
function buildRealJpegBuffer(
  width: number,
  height: number,
  options?: {
    exifTiff?: Uint8Array;
    seed?: number;
  },
): Uint8Array {
  const rgba = new Uint8ClampedArray(width * height * 4);
  const seed = options?.seed ?? 1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const checker = ((Math.floor(x / 6) + Math.floor(y / 6) + seed) & 1) === 0 ? 215 : 42;
      rgba[idx] = checker;
      rgba[idx + 1] = Math.min(255, checker + 15);
      rgba[idx + 2] = Math.max(0, checker - 10);
      rgba[idx + 3] = 255;
    }
  }
  const encoded = jpeg.encode({ width, height, data: rgba }, 90).data;
  if (!options?.exifTiff) {
    return new Uint8Array(encoded);
  }

  // Inject APP1 ("Exif\0\0" + tiff) immediately after SOI 0xFFD8
  const app1Len = 2 + 6 + options.exifTiff.byteLength;
  const out = new Uint8Array(2 + 2 + app1Len + (encoded.byteLength - 2));
  const view = new DataView(out.buffer);
  out[0] = 0xff;
  out[1] = 0xd8;
  out[2] = 0xff;
  out[3] = 0xe1;
  view.setUint16(4, app1Len, false);
  out.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 6);
  out.set(options.exifTiff, 12);
  out.set(encoded.subarray(2), 12 + options.exifTiff.byteLength);
  return out;
}

interface SyntheticExifSpec {
  make: string;
  model: string;
  lens: string;
  focalMm: number;
  apertureTimes10: number;
  shutterDenom: number;
  iso: number;
  orientation: number;
  dateTime?: string;
}

function buildTiffExifBlock(spec: SyntheticExifSpec, littleEndian = true): Uint8Array {
  const buf = new Uint8Array(512);
  const view = new DataView(buf.buffer);
  buf[0] = littleEndian ? 0x49 : 0x4d;
  buf[1] = littleEndian ? 0x49 : 0x4d;
  view.setUint16(2, 0x002a, littleEndian);
  view.setUint32(4, 8, littleEndian);

  let dataPos = 240;
  const writeAscii = (text: string) => {
    const start = dataPos;
    for (let i = 0; i < text.length; i++) buf[dataPos++] = text.charCodeAt(i);
    buf[dataPos++] = 0;
    return { offset: start, len: text.length + 1 };
  };
  const writeRational = (num: number, den: number) => {
    const start = dataPos;
    view.setUint32(dataPos, num, littleEndian);
    view.setUint32(dataPos + 4, den, littleEndian);
    dataPos += 8;
    return start;
  };

  // IFD0 at 8: Make, Model, Orientation, ExifIFD
  view.setUint16(8, 4, littleEndian);
  let p = 10;
  const make = writeAscii(spec.make);
  view.setUint16(p, 0x010f, littleEndian);
  view.setUint16(p + 2, 2, littleEndian);
  view.setUint32(p + 4, make.len, littleEndian);
  view.setUint32(p + 8, make.offset, littleEndian);
  p += 12;

  const model = writeAscii(spec.model);
  view.setUint16(p, 0x0110, littleEndian);
  view.setUint16(p + 2, 2, littleEndian);
  view.setUint32(p + 4, model.len, littleEndian);
  view.setUint32(p + 8, model.offset, littleEndian);
  p += 12;

  view.setUint16(p, 0x0112, littleEndian);
  view.setUint16(p + 2, 3, littleEndian);
  view.setUint32(p + 4, 1, littleEndian);
  view.setUint16(p + 8, spec.orientation, littleEndian);
  p += 12;

  const exifIfdOff = 80;
  view.setUint16(p, 0x8769, littleEndian);
  view.setUint16(p + 2, 4, littleEndian);
  view.setUint32(p + 4, 1, littleEndian);
  view.setUint32(p + 8, exifIfdOff, littleEndian);

  // Exif SubIFD at 80: DateTimeOriginal, ExposureTime, FNumber, ISO, FocalLength, LensModel
  view.setUint16(exifIfdOff, 6, littleEndian);
  let sp = exifIfdOff + 2;

  const dt = writeAscii(spec.dateTime ?? '2026:11:02 17:30:00');
  view.setUint16(sp, 0x9003, littleEndian);
  view.setUint16(sp + 2, 2, littleEndian);
  view.setUint32(sp + 4, dt.len, littleEndian);
  view.setUint32(sp + 8, dt.offset, littleEndian);
  sp += 12;

  const expOff = writeRational(1, spec.shutterDenom);
  view.setUint16(sp, 0x829a, littleEndian);
  view.setUint16(sp + 2, 5, littleEndian);
  view.setUint32(sp + 4, 1, littleEndian);
  view.setUint32(sp + 8, expOff, littleEndian);
  sp += 12;

  const fOff = writeRational(spec.apertureTimes10, 10);
  view.setUint16(sp, 0x829d, littleEndian);
  view.setUint16(sp + 2, 5, littleEndian);
  view.setUint32(sp + 4, 1, littleEndian);
  view.setUint32(sp + 8, fOff, littleEndian);
  sp += 12;

  view.setUint16(sp, 0x8827, littleEndian);
  view.setUint16(sp + 2, 3, littleEndian);
  view.setUint32(sp + 4, 1, littleEndian);
  view.setUint16(sp + 8, spec.iso, littleEndian);
  sp += 12;

  const flOff = writeRational(spec.focalMm, 1);
  view.setUint16(sp, 0x920a, littleEndian);
  view.setUint16(sp + 2, 5, littleEndian);
  view.setUint32(sp + 4, 1, littleEndian);
  view.setUint32(sp + 8, flOff, littleEndian);
  sp += 12;

  const lens = writeAscii(spec.lens);
  view.setUint16(sp, 0xa434, littleEndian);
  view.setUint16(sp + 2, 2, littleEndian);
  view.setUint32(sp + 4, lens.len, littleEndian);
  view.setUint32(sp + 8, lens.offset, littleEndian);

  return buf.subarray(0, dataPos);
}

/**
 * Builds a realistic synthetic TIFF-based RAW container (.ARW, .CR2, .NEF, .DNG) with:
 * - IFD0 EXIF tags + optional DNGVersion (0xC612) or Canon CR2 header
 * - Small thumbnail in IFD1 (to verify parser picks the LARGEST preview, not the tiny thumbnail!)
 * - Full-size embedded JPEG preview pointed to by SubIFD (0x014A) or StripOffsets (CR2) or SOI..EOI fallback
 */
function buildSyntheticTiffRaw(options: {
  kind: 'ARW' | 'CR2' | 'NEF' | 'DNG' | 'FALLBACK_SCAN';
  exif: SyntheticExifSpec;
  fullJpeg: Uint8Array;
  smallThumbJpeg?: Uint8Array;
  littleEndian?: boolean;
}): Uint8Array {
  const le = options.littleEndian ?? true;
  const smallThumb = options.smallThumbJpeg ?? buildRealJpegBuffer(32, 24, { seed: 2 });
  const headerOverhead = 2048;
  const totalLen = headerOverhead + smallThumb.byteLength + options.fullJpeg.byteLength + 128;
  const out = new Uint8Array(totalLen);
  const view = new DataView(out.buffer);

  // TIFF Header
  out[0] = le ? 0x49 : 0x4d;
  out[1] = le ? 0x49 : 0x4d;
  view.setUint16(2, 0x002a, le);
  const ifd0Offset = options.kind === 'CR2' ? 16 : 8;
  view.setUint32(4, ifd0Offset, le);

  if (options.kind === 'CR2') {
    out[8] = 0x43; // 'C'
    out[9] = 0x52; // 'R'
    out[10] = 0x02; // CR2 major
    out[11] = 0x00;
  }

  const thumbOffset = headerOverhead;
  const fullOffset = headerOverhead + smallThumb.byteLength + 32;
  out.set(smallThumb, thumbOffset);
  out.set(options.fullJpeg, fullOffset);

  let dataPos = 900;
  const writeAscii = (text: string) => {
    const start = dataPos;
    for (let i = 0; i < text.length; i++) out[dataPos++] = text.charCodeAt(i);
    out[dataPos++] = 0;
    return { offset: start, len: text.length + 1 };
  };
  const writeRational = (num: number, den: number) => {
    const start = dataPos;
    view.setUint32(dataPos, num, le);
    view.setUint32(dataPos + 4, den, le);
    dataPos += 8;
    return start;
  };

  const exifIfdOff = 320;
  const subIfdOff = 520;
  const ifd1Off = 640;

  type Entry = {
    tag: number;
    type: number;
    count: number;
    val: number;
    isShort?: boolean;
    inlineAscii?: string;
  };
  const ifd0Entries: Entry[] = [];
  const makeStr = `${options.exif.make}\0`;
  const modelStr = `${options.exif.model}\0`;
  if (makeStr.length <= 4) {
    ifd0Entries.push({ tag: 0x010f, type: 2, count: makeStr.length, val: 0, inlineAscii: makeStr });
  } else {
    const make = writeAscii(options.exif.make);
    ifd0Entries.push({ tag: 0x010f, type: 2, count: make.len, val: make.offset });
  }
  if (modelStr.length <= 4) {
    ifd0Entries.push({ tag: 0x0110, type: 2, count: modelStr.length, val: 0, inlineAscii: modelStr });
  } else {
    const model = writeAscii(options.exif.model);
    ifd0Entries.push({ tag: 0x0110, type: 2, count: model.len, val: model.offset });
  }
  ifd0Entries.push({ tag: 0x0112, type: 3, count: 1, val: options.exif.orientation, isShort: true });
  ifd0Entries.push({ tag: 0x8769, type: 4, count: 1, val: exifIfdOff });

  if (options.kind === 'DNG') {
    ifd0Entries.push({ tag: 0xc612, type: 1, count: 4, val: 0x01040000 });
  }
  if (options.kind === 'CR2') {
    // Canon CR2 stores full-size embedded JPEG preview via StripOffsets (0x0111) + StripByteCounts (0x0117)
    ifd0Entries.push({ tag: 0x0111, type: 4, count: 1, val: fullOffset });
    ifd0Entries.push({ tag: 0x0117, type: 4, count: 1, val: options.fullJpeg.byteLength });
  } else if (options.kind === 'ARW' || options.kind === 'NEF' || options.kind === 'DNG') {
    // Sony ARW, Nikon NEF, Adobe DNG point SubIFDs (0x014A) to full-size preview IFD
    ifd0Entries.push({ tag: 0x014a, type: 4, count: 1, val: subIfdOff });
  }

  // Write IFD0
  view.setUint16(ifd0Offset, ifd0Entries.length, le);
  let p = ifd0Offset + 2;
  for (const e of ifd0Entries) {
    view.setUint16(p, e.tag, le);
    view.setUint16(p + 2, e.type, le);
    view.setUint32(p + 4, e.count, le);
    if (e.inlineAscii) {
      for (let i = 0; i < e.inlineAscii.length; i++) {
        out[p + 8 + i] = e.inlineAscii.charCodeAt(i);
      }
    } else if (e.isShort) {
      view.setUint16(p + 8, e.val, le);
    } else {
      view.setUint32(p + 8, e.val, le);
    }
    p += 12;
  }
  // Link IFD1 (small thumbnail) for TIFF-IFD cases, or 0 for fallback scan
  view.setUint32(p, options.kind === 'FALLBACK_SCAN' ? 0 : ifd1Off, le);

  // Write Exif SubIFD
  view.setUint16(exifIfdOff, 6, le);
  let sp = exifIfdOff + 2;
  const dt = writeAscii(options.exif.dateTime ?? '2026:11:02 17:30:00');
  const expOff = writeRational(1, options.exif.shutterDenom);
  const fOff = writeRational(options.exif.apertureTimes10, 10);
  const flOff = writeRational(options.exif.focalMm, 1);
  const lens = writeAscii(options.exif.lens);

  const subEntries: Entry[] = [
    { tag: 0x9003, type: 2, count: dt.len, val: dt.offset },
    { tag: 0x829a, type: 5, count: 1, val: expOff },
    { tag: 0x829d, type: 5, count: 1, val: fOff },
    { tag: 0x8827, type: 3, count: 1, val: options.exif.iso, isShort: true },
    { tag: 0x920a, type: 5, count: 1, val: flOff },
    { tag: 0xa434, type: 2, count: lens.len, val: lens.offset },
  ];
  for (const e of subEntries) {
    view.setUint16(sp, e.tag, le);
    view.setUint16(sp + 2, e.type, le);
    view.setUint32(sp + 4, e.count, le);
    if (e.isShort) view.setUint16(sp + 8, e.val, le);
    else view.setUint32(sp + 8, e.val, le);
    sp += 12;
  }

  // Write SubIFD with full-size JPEGInterchangeFormat (0x0201 / 0x0202)
  if (options.kind === 'ARW' || options.kind === 'NEF' || options.kind === 'DNG') {
    view.setUint16(subIfdOff, 2, le);
    view.setUint16(subIfdOff + 2, 0x0201, le);
    view.setUint16(subIfdOff + 4, 4, le);
    view.setUint32(subIfdOff + 6, 1, le);
    view.setUint32(subIfdOff + 10, fullOffset, le);

    view.setUint16(subIfdOff + 14, 0x0202, le);
    view.setUint16(subIfdOff + 16, 4, le);
    view.setUint32(subIfdOff + 18, 1, le);
    view.setUint32(subIfdOff + 22, options.fullJpeg.byteLength, le);
  }

  // Write IFD1 with tiny thumbnail (parser MUST ignore tiny thumb in favor of larger full preview)
  if (options.kind !== 'FALLBACK_SCAN') {
    view.setUint16(ifd1Off, 2, le);
    view.setUint16(ifd1Off + 2, 0x0201, le);
    view.setUint16(ifd1Off + 4, 4, le);
    view.setUint32(ifd1Off + 6, 1, le);
    view.setUint32(ifd1Off + 10, thumbOffset, le);

    view.setUint16(ifd1Off + 14, 0x0202, le);
    view.setUint16(ifd1Off + 16, 4, le);
    view.setUint32(ifd1Off + 18, 1, le);
    view.setUint32(ifd1Off + 22, smallThumb.byteLength, le);
  }

  return out;
}

/**
 * Builds a valid Fujifilm .RAF binary container:
 * - Bytes 0..15: "FUJIFILMCCD-RAW "
 * - Bytes 84..87: Big-endian uint32 JPEG offset
 * - Bytes 88..91: Big-endian uint32 JPEG length
 * - Embedded JPEG carrying full EXIF APP1 metadata
 */
function buildSyntheticFujifilmRaf(fullJpeg: Uint8Array): Uint8Array {
  const jpegOffset = 160;
  const trailingRawPayload = 2048;
  const out = new Uint8Array(jpegOffset + fullJpeg.byteLength + trailingRawPayload);
  const view = new DataView(out.buffer);

  const magic = 'FUJIFILMCCD-RAW 0201';
  for (let i = 0; i < magic.length; i++) {
    out[i] = magic.charCodeAt(i);
  }
  view.setUint32(84, jpegOffset, false);
  view.setUint32(88, fullJpeg.byteLength, false);
  out.set(fullJpeg, jpegOffset);

  return out;
}

describe('Zero-WASM Camera RAW Embedded Preview Engine (.ARW / .CR2 / .NEF / .RAF / .DNG)', () => {
  it('detects all 5 RAW extensions, MIME types, CR2 magic, and Fujifilm RAF magic bytes', () => {
    for (const name of ['DSC001.ARW', 'IMG_001.CR2', 'DSC_8821.NEF', 'DSCF1024.RAF', 'L100021.DNG']) {
      expect(isRawFileName(name)).toBe(true);
      expect(isRawFile({ name })).toBe(true);
    }
    expect(isRawFileName('photo.jpg')).toBe(false);
    expect(isRawFile({ name: 'photo.jpg', type: 'image/jpeg' })).toBe(false);

    const preview = buildRealJpegBuffer(128, 96);
    const raf = buildSyntheticFujifilmRaf(preview);
    expect(hasRafMagicBytes(raf)).toBe(true);
    expect(detectRawFormat(raf)).toBe('RAF');

    const cr2 = buildSyntheticTiffRaw({
      kind: 'CR2',
      fullJpeg: preview,
      exif: {
        make: 'Canon',
        model: 'EOS R5',
        lens: 'RF 50mm f/1.2L USM',
        focalMm: 50,
        apertureTimes10: 12,
        shutterDenom: 1000,
        iso: 100,
        orientation: 1,
      },
    });
    expect(hasCr2MagicBytes(cr2)).toBe(true);
    expect(detectRawFormat(cr2)).toBe('CR2');
  });

  it('extracts largest full-size JPEG preview + full EXIF in <10ms across .ARW, .CR2, .NEF, .DNG', () => {
    const cases: Array<{
      kind: 'ARW' | 'CR2' | 'NEF' | 'DNG';
      fileName: string;
      littleEndian: boolean;
      exif: SyntheticExifSpec;
    }> = [
      {
        kind: 'ARW',
        fileName: 'SONY_A7RV_001.ARW',
        littleEndian: true,
        exif: {
          make: 'Sony',
          model: 'ILCE-7RM5',
          lens: 'FE 50mm F1.2 GM',
          focalMm: 50,
          apertureTimes10: 12,
          shutterDenom: 800,
          iso: 160,
          orientation: 1,
        },
      },
      {
        kind: 'CR2',
        fileName: 'CANON_R5_002.CR2',
        littleEndian: true,
        exif: {
          make: 'Canon',
          model: 'EOS 5D Mark IV',
          lens: 'EF 85mm f/1.4L IS USM',
          focalMm: 85,
          apertureTimes10: 14,
          shutterDenom: 640,
          iso: 400,
          orientation: 6,
        },
      },
      {
        kind: 'NEF',
        fileName: 'NIKON_Z8_003.NEF',
        littleEndian: false, // Big-endian TIFF test!
        exif: {
          make: 'Nikon',
          model: 'NIKON Z 8',
          lens: 'NIKKOR Z 35mm f/1.8 S',
          focalMm: 35,
          apertureTimes10: 18,
          shutterDenom: 250,
          iso: 800,
          orientation: 1,
        },
      },
      {
        kind: 'DNG',
        fileName: 'LEICA_SL3_004.DNG',
        littleEndian: true,
        exif: {
          make: 'Leica',
          model: 'SL3',
          lens: 'APO-Summicron-SL 50mm f/2 ASPH.',
          focalMm: 50,
          apertureTimes10: 20,
          shutterDenom: 500,
          iso: 200,
          orientation: 3,
        },
      },
    ];

    for (const tc of cases) {
      const fullJpeg = buildRealJpegBuffer(240, 160, { seed: 3 });
      const rawBytes = buildSyntheticTiffRaw({
        kind: tc.kind,
        fileName: tc.fileName,
        exif: tc.exif,
        fullJpeg,
        littleEndian: tc.littleEndian,
      } as Parameters<typeof buildSyntheticTiffRaw>[0]);

      // Warm up JIT once so parallel CI workers don't trip cold-start timing jitter
      extractRawPreview(rawBytes, tc.fileName);
      const result = extractRawPreview(rawBytes, tc.fileName);
      expect(result.format).toBe(tc.kind);
      expect(result.parseTimeMs).toBeLessThan(10);
      expect(result.jpegLength).toBe(fullJpeg.byteLength);
      expect(result.jpegBytes[0]).toBe(0xff);
      expect(result.jpegBytes[1]).toBe(0xd8);
      expect(result.orientation).toBe(tc.exif.orientation);

      // Verify full EXIF metadata extraction
      expect(result.exif.camera).toContain(tc.exif.model);
      expect(result.exif.lens).toBe(tc.exif.lens);
      expect(result.exif.focalLength).toBe(`${tc.exif.focalMm}mm`);
      expect(result.exif.aperture).toBe(`f/${Number((tc.exif.apertureTimes10 / 10).toFixed(1))}`);
      expect(result.exif.shutter).toBe(`1/${tc.exif.shutterDenom}s`);
      expect(result.exif.iso).toBe(tc.exif.iso);
      expect(result.exif.width).toBe(240);
      expect(result.exif.height).toBe(160);

      // Verify extracted JPEG decodes cleanly into RGBA pixels for dHash + sharpness scoring
      const decoded = jpeg.decode(result.jpegBytes, { useTArray: true, formatAsRGBA: true });
      expect(decoded.width).toBe(240);
      expect(decoded.height).toBe(160);
      const metrics = analyzePhotoQuality({
        width: decoded.width,
        height: decoded.height,
        data: new Uint8ClampedArray(decoded.data.buffer, decoded.data.byteOffset, decoded.data.byteLength),
      });
      const burst = extractBurstFeatures({
        width: decoded.width,
        height: decoded.height,
        data: new Uint8ClampedArray(decoded.data.buffer, decoded.data.byteOffset, decoded.data.byteLength),
      });
      expect(metrics.sharpnessScore).toBeGreaterThan(20);
      expect(burst.dHashHex).toHaveLength(16);
    }
  });

  it('extracts Fujifilm .RAF embedded JPEG via bytes 84..91 + full EXIF in <10ms', () => {
    const tiffExif = buildTiffExifBlock({
      make: 'FUJIFILM',
      model: 'GFX100 II',
      lens: 'GF55mmF1.7 R WR',
      focalMm: 55,
      apertureTimes10: 17,
      shutterDenom: 1250,
      iso: 320,
      orientation: 8,
    });
    const fullJpeg = buildRealJpegBuffer(256, 192, { exifTiff: tiffExif, seed: 5 });
    const raf = buildSyntheticFujifilmRaf(fullJpeg);

    const result = extractRawPreview(raf, 'DSCF4091.RAF');
    expect(result.format).toBe('RAF');
    expect(result.extractionMethod).toBe('raf-header');
    expect(result.parseTimeMs).toBeLessThan(10);
    expect(result.jpegOffset).toBe(160);
    expect(result.jpegLength).toBe(fullJpeg.byteLength);
    expect(result.exif.camera).toBe('FUJIFILM GFX100 II');
    expect(result.exif.lens).toBe('GF55mmF1.7 R WR');
    expect(result.exif.focalLength).toBe('55mm');
    expect(result.exif.aperture).toBe('f/1.7');
    expect(result.exif.shutter).toBe('1/1250s');
    expect(result.exif.iso).toBe(320);
    expect(result.orientation).toBe(8);
    expect(result.exif.width).toBe(256);
    expect(result.exif.height).toBe(192);
  });

  it('falls back to robust SOI (0xFFD8)..EOI (0xFFD9) largest-frame scanner when IFD pointers are absent', () => {
    const smallThumb = buildRealJpegBuffer(32, 24, { seed: 1 });
    const fullJpeg = buildRealJpegBuffer(220, 148, { seed: 9 });
    const rawFallback = buildSyntheticTiffRaw({
      kind: 'FALLBACK_SCAN',
      fullJpeg,
      smallThumbJpeg: smallThumb,
      exif: {
        make: 'Sony',
        model: 'A7 IV',
        lens: 'FE 35mm F1.4 GM',
        focalMm: 35,
        apertureTimes10: 14,
        shutterDenom: 400,
        iso: 640,
        orientation: 1,
      },
    });

    const scanned = scanLargestEmbeddedJpeg(rawFallback);
    expect(scanned).not.toBeNull();
    expect(scanned!.length).toBe(fullJpeg.byteLength);

    const result = extractRawPreview(rawFallback, 'DSC07777.ARW');
    expect(result.extractionMethod).toBe('soi-eoi-scan');
    expect(result.parseTimeMs).toBeLessThan(10);
    expect(result.jpegLength).toBe(fullJpeg.byteLength);
    expect(result.exif.camera).toBe('Sony A7 IV');
    expect(result.exif.width).toBe(220);
    expect(result.exif.height).toBe(148);
  });

  it('scans a directory of Camera RAW files (.ARW + .RAF) via CLI scanner seamlessly', () => {
    const dir = mkdtempSync(join(tmpdir(), 'culldesk-raw-cli-'));
    tempDirs.push(dir);

    const jpeg1 = buildRealJpegBuffer(180, 120, { seed: 1 });
    const arw = buildSyntheticTiffRaw({
      kind: 'ARW',
      fullJpeg: jpeg1,
      exif: {
        make: 'Sony',
        model: 'ILCE-7RM5',
        lens: 'FE 24-70mm F2.8 GM II',
        focalMm: 50,
        apertureTimes10: 28,
        shutterDenom: 500,
        iso: 100,
        orientation: 1,
      },
    });

    const tiffExif = buildTiffExifBlock({
      make: 'FUJIFILM',
      model: 'X-T5',
      lens: 'XF23mmF1.4 R LM WR',
      focalMm: 23,
      apertureTimes10: 14,
      shutterDenom: 250,
      iso: 200,
      orientation: 1,
    });
    const raf = buildSyntheticFujifilmRaf(buildRealJpegBuffer(180, 120, { exifTiff: tiffExif, seed: 4 }));

    writeFileSync(join(dir, 'DSC00101.ARW'), arw);
    writeFileSync(join(dir, 'DSCF0202.RAF'), raf);

    const report = scanPhotoDirectory(dir);
    expect(report.summary.totalPhotos).toBe(2);
    expect(report.photos.map((p) => p.name).sort()).toEqual(['DSC00101.ARW', 'DSCF0202.RAF']);
  });

  it('throws structured RawPreviewError on empty or corrupt containers', () => {
    expect(() => extractRawPreview(new Uint8Array(4), 'bad.arw')).toThrow(RawPreviewError);
    expect(() => extractRawPreview(new Uint8Array(64), 'bad.arw')).toThrow(/NO_EMBEDDED_PREVIEW|embedded JPEG/i);
  });
});

describe('Zero-Dependency Picked Batch ZIP Export (src/engine/zip-export.ts)', () => {
  it('computes exact IEEE 802.3 CRC-32 checksum ("123456789" -> 0xCBF43926)', () => {
    const bytes = new TextEncoder().encode('123456789');
    expect(crc32(bytes)).toBe(0xcbf43926);
  });

  it('creates standard PKWARE ZIP archives readable by independent unzipper (including UTF-8 Chinese filenames)', () => {
    const encoder = new TextEncoder();
    const rawPayload = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xaa, 0xbb, 0xff, 0xd9]);
    const zipBytes = createZipArchive([
      { name: '精选/渋谷_01.jpg', data: rawPayload },
      { name: 'notes.txt', data: encoder.encode('CullDesk zero-dep ZIP!') },
    ]);

    // PKWARE Local File Header signature at byte 0
    expect(zipBytes[0]).toBe(0x50);
    expect(zipBytes[1]).toBe(0x4b);
    expect(zipBytes[2]).toBe(0x03);
    expect(zipBytes[3]).toBe(0x04);

    // Independently decompress with fflate unzipSync to guarantee 100% ZIP spec compliance
    const unpacked = unzipSync(zipBytes);
    expect(Object.keys(unpacked).sort()).toEqual(['notes.txt', '精选/渋谷_01.jpg']);
    expect(Array.from(unpacked['精选/渋谷_01.jpg'])).toEqual(Array.from(rawPayload));
    expect(new TextDecoder().decode(unpacked['notes.txt'])).toBe('CullDesk zero-dep ZIP!');
  });

  it('bundles Picked photos (Original RAW & Slimmed WebP) + Lightroom .xmp sidecars + cull-manifest.json', () => {
    const session = buildSampleGallerySession(180, 120);
    const picks = session.photos.filter((p) => p.isCrownPick).slice(0, 2);
    // Mark first pick as Camera RAW to verify RAW metadata flows into cull-manifest.json
    const rawPick = { ...picks[0], name: 'SONY_001.ARW', isRaw: true, rawFormat: 'ARW' as const };
    const jpgPick = picks[1];

    const origBytesA = new Uint8Array([0x49, 0x49, 0x2a, 0x00, 1, 2, 3, 4, 5, 6]);
    const origBytesB = buildRealJpegBuffer(64, 48);

    const origBatch = buildPickedBatchZip({
      mode: 'original',
      stacks: session.stacks,
      includeXmp: true,
      includeManifest: true,
      items: [
        { photo: rawPick, fileName: rawPick.name, bytes: origBytesA },
        { photo: jpgPick, fileName: jpgPick.name, bytes: origBytesB },
      ],
    });

    expect(origBatch.fileName).toBe('culldesk-picked-originals-batch.zip');
    expect(origBatch.entryCount).toBe(5); // 2 photos + 2 .xmp + 1 cull-manifest.json
    expect(origBatch.manifest.version).toBe('0.6.0');
    expect(origBatch.manifest.summary.pickedCount).toBe(2);
    expect(origBatch.manifest.summary.rawCount).toBe(1);
    expect(origBatch.manifest.summary.xmpCount).toBe(2);

    const unpackedOrig = unzipSync(origBatch.zipBytes);
    expect(unpackedOrig['SONY_001.ARW']).toBeDefined();
    expect(unpackedOrig['SONY_001.xmp']).toBeDefined();
    expect(unpackedOrig[jpgPick.name]).toBeDefined();
    expect(unpackedOrig['cull-manifest.json']).toBeDefined();

    const parsedManifest = JSON.parse(
      new TextDecoder().decode(unpackedOrig['cull-manifest.json']),
    ) as CullZipManifest;
    expect(parsedManifest.tool).toBe('CullDesk');
    expect(parsedManifest.mode).toBe('original');
    expect(parsedManifest.entries[0].isRaw).toBe(true);
    expect(parsedManifest.entries[0].rawFormat).toBe('ARW');
    expect(parsedManifest.entries[0].xmpSidecar).toBe('SONY_001.xmp');

    const xmpContent = new TextDecoder().decode(unpackedOrig['SONY_001.xmp']);
    expect(xmpContent).toContain('xmp:Label="Green"');
    expect(xmpContent).toContain('CullDesk 0.6.0');

    // Slimmed WebP mode
    const slimBatch = buildPickedBatchZip({
      mode: 'slimmed',
      stacks: session.stacks,
      slimmerConfig: { format: 'image/webp', quality: 0.88, maxLongEdge: 2400 },
      items: [
        { photo: rawPick, fileName: 'SONY_001.webp', bytes: new Uint8Array([0x52, 0x49, 0x46, 0x46]) },
      ],
    });
    expect(slimBatch.fileName).toBe('culldesk-picked-slimmed-batch.zip');
    expect(slimBatch.manifest.mode).toBe('slimmed');
    expect(slimBatch.manifest.slimmerConfig?.format).toBe('image/webp');
    const unpackedSlim = unzipSync(slimBatch.zipBytes);
    expect(Object.keys(unpackedSlim).sort()).toEqual([
      'SONY_001.webp',
      'SONY_001.xmp',
      'cull-manifest.json',
    ]);
  });
});
