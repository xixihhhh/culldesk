import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import jpeg from 'jpeg-js';
import { afterEach, describe, expect, it } from 'vitest';
import { scanPhotoDirectory } from '../src/cli/scanner';
import {
  detectRawFormat,
  extractRawPreview,
  hasCr3MagicBytes,
  hasOrfMagicBytes,
  hasRafMagicBytes,
  hasRw2MagicBytes,
  isRawFile,
  isRawFileName,
  RAW_EXTENSIONS,
  tryExtractRawPreview,
} from '../src/engine/raw-preview';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeJpeg(width: number, height: number, seed = 1): Uint8Array {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const v = ((Math.floor(x / 5) + Math.floor(y / 5) + seed) & 1) === 0 ? 225 : 34;
      rgba[i] = v;
      rgba[i + 1] = Math.min(255, v + 12);
      rgba[i + 2] = Math.max(0, v - 14);
      rgba[i + 3] = 255;
    }
  }
  return new Uint8Array(jpeg.encode({ width, height, data: rgba }, 90).data);
}

function writeBox(type: string, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + payload.byteLength);
  const view = new DataView(out.buffer);
  view.setUint32(0, out.byteLength, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(payload, 8);
  return out;
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((acc, c) => acc + c.byteLength, 0);
  const out = new Uint8Array(total);
  let cursor = 0;
  for (const chunk of chunks) {
    out.set(chunk, cursor);
    cursor += chunk.byteLength;
  }
  return out;
}

function buildCmt1ExifBlock(make: string, model: string, orientation = 1): Uint8Array {
  const buf = new Uint8Array(256);
  const view = new DataView(buf.buffer);
  buf[0] = 0x49;
  buf[1] = 0x49;
  view.setUint16(2, 0x002a, true);
  view.setUint32(4, 8, true);

  let dataPos = 96;
  const writeStr = (text: string) => {
    const start = dataPos;
    for (let i = 0; i < text.length; i++) buf[dataPos++] = text.charCodeAt(i);
    buf[dataPos++] = 0;
    return { offset: start, len: text.length + 1 };
  };

  view.setUint16(8, 3, true);
  const mk = writeStr(make);
  view.setUint16(10, 0x010f, true);
  view.setUint16(12, 2, true);
  view.setUint32(14, mk.len, true);
  view.setUint32(18, mk.offset, true);

  const md = writeStr(model);
  view.setUint16(22, 0x0110, true);
  view.setUint16(24, 2, true);
  view.setUint32(26, md.len, true);
  view.setUint32(30, md.offset, true);

  view.setUint16(34, 0x0112, true);
  view.setUint16(36, 3, true);
  view.setUint32(38, 1, true);
  view.setUint16(42, orientation, true);

  return buf.subarray(0, dataPos);
}

function buildCmt2ExifBlock(lens: string, iso: number, focalMm: number): Uint8Array {
  const buf = new Uint8Array(256);
  const view = new DataView(buf.buffer);
  buf[0] = 0x49;
  buf[1] = 0x49;
  view.setUint16(2, 0x002a, true);
  view.setUint32(4, 8, true);

  let dataPos = 96;
  const writeStr = (text: string) => {
    const start = dataPos;
    for (let i = 0; i < text.length; i++) buf[dataPos++] = text.charCodeAt(i);
    buf[dataPos++] = 0;
    return { offset: start, len: text.length + 1 };
  };
  const writeRational = (num: number, den: number) => {
    const start = dataPos;
    view.setUint32(dataPos, num, true);
    view.setUint32(dataPos + 4, den, true);
    dataPos += 8;
    return start;
  };

  view.setUint16(8, 3, true);
  view.setUint16(10, 0x8827, true);
  view.setUint16(12, 3, true);
  view.setUint32(14, 1, true);
  view.setUint16(18, iso, true);

  const flOff = writeRational(focalMm, 1);
  view.setUint16(22, 0x920a, true);
  view.setUint16(24, 5, true);
  view.setUint32(26, 1, true);
  view.setUint32(30, flOff, true);

  const ln = writeStr(lens);
  view.setUint16(34, 0xa434, true);
  view.setUint16(36, 2, true);
  view.setUint32(38, ln.len, true);
  view.setUint32(42, ln.offset, true);

  return buf.subarray(0, dataPos);
}

/**
 * Builds a minimal valid TIFF RAW container (LE or BE) with multiple IFDs + SubIFDs
 * (optionally embedding a truncated/corrupt candidate alongside small + large valid JPEGs).
 */
function buildMultiIfdTiffRaw(options: {
  littleEndian: boolean;
  magic?: number;
  smallThumb: Uint8Array;
  largePreview: Uint8Array;
  useStripInSubIfd?: boolean;
  includeTruncatedBiggerCandidate?: boolean;
}): Uint8Array {
  const le = options.littleEndian;
  const truncatedFake = new Uint8Array(options.largePreview.byteLength + 512);
  truncatedFake[0] = 0xff;
  truncatedFake[1] = 0xd8;
  truncatedFake[2] = 0xff;
  truncatedFake[3] = 0xe0;
  // Deliberately NO 0xFFD9 EOI marker at the end!

  const headerSize = 512;
  const thumbOff = headerSize;
  const largeOff = thumbOff + options.smallThumb.byteLength + 16;
  const corruptOff = largeOff + options.largePreview.byteLength + 16;
  const totalSize =
    corruptOff + (options.includeTruncatedBiggerCandidate ? truncatedFake.byteLength + 16 : 16);

  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);

  out[0] = le ? 0x49 : 0x4d;
  out[1] = le ? 0x49 : 0x4d;
  view.setUint16(2, options.magic ?? 0x002a, le);
  view.setUint32(4, 8, le); // IFD0 at 8

  out.set(options.smallThumb, thumbOff);
  out.set(options.largePreview, largeOff);
  if (options.includeTruncatedBiggerCandidate) {
    out.set(truncatedFake, corruptOff);
  }

  const subIfd1Off = 140;
  const subIfd2Off = 220;
  const subOffsetsArrayOff = 100;
  const ifd1Off = 320;

  // IFD0: 1 entry (SubIFDs 0x014A pointing to 2 SubIFDs) + nextIFD -> IFD1
  view.setUint16(8, 1, le);
  view.setUint16(10, 0x014a, le);
  view.setUint16(12, 4, le);
  view.setUint32(14, options.includeTruncatedBiggerCandidate ? 2 : 1, le);
  view.setUint32(
    18,
    options.includeTruncatedBiggerCandidate ? subOffsetsArrayOff : subIfd1Off,
    le,
  );
  view.setUint32(22, ifd1Off, le);

  if (options.includeTruncatedBiggerCandidate) {
    view.setUint32(subOffsetsArrayOff, subIfd1Off, le);
    view.setUint32(subOffsetsArrayOff + 4, subIfd2Off, le);
  }

  // SubIFD 1: large valid preview (via JPEGInterchangeFormat or StripOffsets)
  const offTag = options.useStripInSubIfd ? 0x0111 : 0x0201;
  const lenTag = options.useStripInSubIfd ? 0x0117 : 0x0202;
  view.setUint16(subIfd1Off, 2, le);
  view.setUint16(subIfd1Off + 2, offTag, le);
  view.setUint16(subIfd1Off + 4, 4, le);
  view.setUint32(subIfd1Off + 6, 1, le);
  view.setUint32(subIfd1Off + 10, largeOff, le);
  view.setUint16(subIfd1Off + 14, lenTag, le);
  view.setUint16(subIfd1Off + 16, 4, le);
  view.setUint32(subIfd1Off + 18, 1, le);
  view.setUint32(subIfd1Off + 22, options.largePreview.byteLength, le);

  // SubIFD 2 (optional): larger but truncated JPEG without EOI -> must be rejected!
  if (options.includeTruncatedBiggerCandidate) {
    view.setUint16(subIfd2Off, 2, le);
    view.setUint16(subIfd2Off + 2, 0x0201, le);
    view.setUint16(subIfd2Off + 4, 4, le);
    view.setUint32(subIfd2Off + 6, 1, le);
    view.setUint32(subIfd2Off + 10, corruptOff, le);
    view.setUint16(subIfd2Off + 14, 0x0202, le);
    view.setUint16(subIfd2Off + 16, 4, le);
    view.setUint32(subIfd2Off + 18, 1, le);
    view.setUint32(subIfd2Off + 22, truncatedFake.byteLength, le);
  }

  // IFD1: small thumbnail
  view.setUint16(ifd1Off, 2, le);
  view.setUint16(ifd1Off + 2, 0x0201, le);
  view.setUint16(ifd1Off + 4, 4, le);
  view.setUint32(ifd1Off + 6, 1, le);
  view.setUint32(ifd1Off + 10, thumbOff, le);
  view.setUint16(ifd1Off + 14, 0x0202, le);
  view.setUint16(ifd1Off + 16, 4, le);
  view.setUint32(ifd1Off + 18, 1, le);
  view.setUint32(ifd1Off + 22, options.smallThumb.byteLength, le);

  return out;
}

const CANON_META_UUID = new Uint8Array([
  0x85, 0xc0, 0xb6, 0x87, 0x82, 0x0f, 0x11, 0xe0, 0x81, 0x11, 0xf4, 0xce, 0x46, 0x2b, 0x6a, 0x48,
]);
const CANON_PRVW_UUID = new Uint8Array([
  0xea, 0xf4, 0x2b, 0x5e, 0x1c, 0x98, 0x4b, 0x88, 0xb9, 0xfb, 0xb7, 0xdc, 0x40, 0x6e, 0x4d, 0x16,
]);

function buildCr3Ftyp(): Uint8Array {
  const payload = new Uint8Array(16);
  // major brand: 'crx ', minor_version: 1, compatible: 'crx ', 'isom'
  payload.set([0x63, 0x72, 0x78, 0x20], 0);
  new DataView(payload.buffer).setUint32(4, 1, false);
  payload.set([0x63, 0x72, 0x78, 0x20], 8);
  payload.set([0x69, 0x73, 0x6f, 0x6d], 12);
  return writeBox('ftyp', payload);
}

function buildPrvwBox(jpegBytes: Uint8Array, width = 240, height = 160): Uint8Array {
  const header = new Uint8Array(16);
  const view = new DataView(header.buffer);
  view.setUint16(6, width, false);
  view.setUint16(8, height, false);
  view.setUint32(12, jpegBytes.byteLength, false);
  return writeBox('PRVW', concatBytes(header, jpegBytes));
}

function buildThmbBox(jpegBytes: Uint8Array, width = 64, height = 48): Uint8Array {
  const header = new Uint8Array(16);
  const view = new DataView(header.buffer);
  view.setUint16(4, width, false);
  view.setUint16(6, height, false);
  view.setUint32(8, jpegBytes.byteLength, false);
  return writeBox('THMB', concatBytes(header, jpegBytes));
}

function buildSyntheticCr3MoovUuid(options: {
  thmbJpeg: Uint8Array;
  prvwJpeg: Uint8Array;
  cameraMake?: string;
  cameraModel?: string;
  lens?: string;
}): Uint8Array {
  const cmt1 = writeBox(
    'CMT1',
    buildCmt1ExifBlock(options.cameraMake ?? 'Canon', options.cameraModel ?? 'Canon EOS R5', 1),
  );
  const cmt2 = writeBox(
    'CMT2',
    buildCmt2ExifBlock(options.lens ?? 'RF 50mm F1.2L USM', 400, 50),
  );
  const thmb = buildThmbBox(options.thmbJpeg, 48, 32);
  const prvw = buildPrvwBox(options.prvwJpeg, 224, 160);
  const metaUuid = writeBox('uuid', concatBytes(CANON_META_UUID, cmt1, cmt2, thmb, prvw));
  const moov = writeBox('moov', metaUuid);
  const mdat = writeBox('mdat', new Uint8Array(256));
  return concatBytes(buildCr3Ftyp(), moov, mdat);
}

function buildSyntheticCr3TopLevelPrvwUuid(options: {
  thmbJpeg: Uint8Array;
  prvwJpeg: Uint8Array;
}): Uint8Array {
  const cmt1 = writeBox('CMT1', buildCmt1ExifBlock('Canon', 'Canon EOS R6m2', 6));
  const thmb = buildThmbBox(options.thmbJpeg, 48, 32);
  const metaUuid = writeBox('uuid', concatBytes(CANON_META_UUID, cmt1, thmb));
  const moov = writeBox('moov', metaUuid);

  // Real Canon CR3 top-level PRVW UUID box carries an 8-byte prefix before the nested PRVW box
  const prefix8 = new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00]);
  const prvwUuid = writeBox('uuid', concatBytes(CANON_PRVW_UUID, prefix8, buildPrvwBox(options.prvwJpeg)));
  const mdat = writeBox('mdat', new Uint8Array(128));
  return concatBytes(buildCr3Ftyp(), moov, prvwUuid, mdat);
}

function buildSyntheticRaf(jpegBytes: Uint8Array): Uint8Array {
  const jpegOffset = 144;
  const out = new Uint8Array(jpegOffset + jpegBytes.byteLength + 512);
  const view = new DataView(out.buffer);
  const magic = 'FUJIFILMCCD-RAW 0201';
  for (let i = 0; i < magic.length; i++) out[i] = magic.charCodeAt(i);
  view.setUint32(84, jpegOffset, false);
  view.setUint32(88, jpegBytes.byteLength, false);
  out.set(jpegBytes, jpegOffset);
  return out;
}

describe('Issue #9: Pure-TS Camera RAW Embedded JPEG Preview Extractor', () => {
  it('recognizes all supported RAW extensions (.arw/.cr2/.cr3/.nef/.raf/.dng/.orf/.rw2/.pef)', () => {
    expect(RAW_EXTENSIONS).toEqual([
      '.arw',
      '.cr2',
      '.cr3',
      '.nef',
      '.raf',
      '.dng',
      '.orf',
      '.rw2',
      '.pef',
    ]);
    for (const ext of RAW_EXTENSIONS) {
      expect(isRawFileName(`DSC01234${ext.toUpperCase()}`)).toBe(true);
      expect(isRawFile({ name: `photo${ext}` })).toBe(true);
    }
    expect(isRawFile({ type: 'image/x-canon-cr3' })).toBe(true);
  });

  it('extracts exact largest valid JPEG from Little-Endian TIFF/ARW with multiple IFDs + SubIFDs (ignoring tiny thumb & truncated fake)', () => {
    const smallThumb = makeJpeg(32, 24, 1);
    const largePreview = makeJpeg(240, 160, 4);
    const arw = buildMultiIfdTiffRaw({
      littleEndian: true,
      smallThumb,
      largePreview,
      includeTruncatedBiggerCandidate: true,
    });

    // Pass raw ArrayBuffer (identical to Browser Web Worker transferable buffer)
    const arrayBuf: ArrayBuffer = new Uint8Array(arw).buffer;
    const res = extractRawPreview(arrayBuf, 'DSC01234.ARW');

    expect(res.ok).toBe(true);
    expect(res.format).toBe('ARW');
    expect(res.sourceName).toBe('DSC01234.ARW');
    expect(res.extractionMethod).toBe('tiff-subifd');
    expect(res.length).toBe(largePreview.byteLength);
    expect(res.offset).toBe(res.jpegOffset);
    expect(Buffer.from(res.jpegBytes)).toEqual(Buffer.from(largePreview));
    expect(res.jpegBytes[0]).toBe(0xff);
    expect(res.jpegBytes[1]).toBe(0xd8);
    expect(res.jpegBytes[res.jpegBytes.length - 2]).toBe(0xff);
    expect(res.jpegBytes[res.jpegBytes.length - 1]).toBe(0xd9);
  });

  it('extracts exact largest valid JPEG from Big-Endian TIFF/NEF (MM + 42) including StripOffsets fallback', () => {
    const smallThumb = makeJpeg(40, 30, 2);
    const largePreview = makeJpeg(224, 152, 7);
    const nef = buildMultiIfdTiffRaw({
      littleEndian: false,
      smallThumb,
      largePreview,
      useStripInSubIfd: true,
    });

    const res = extractRawPreview(nef, 'DSC_8801.NEF');
    expect(res.ok).toBe(true);
    expect(res.format).toBe('NEF');
    expect(res.length).toBe(largePreview.byteLength);
    expect(Buffer.from(res.jpegBytes)).toEqual(Buffer.from(largePreview));
  });

  it('supports Olympus .ORF (IIRO), Panasonic .RW2 (II\\x55\\x00), and Pentax .PEF TIFF-based containers', () => {
    const smallThumb = makeJpeg(32, 24, 1);
    const largePreview = makeJpeg(192, 128, 3);

    const orf = buildMultiIfdTiffRaw({
      littleEndian: true,
      magic: 0x4f52, // 'RO' in LE -> IIRO
      smallThumb,
      largePreview,
    });
    expect(hasOrfMagicBytes(orf)).toBe(true);
    expect(detectRawFormat(orf)).toBe('ORF');
    const orfRes = extractRawPreview(orf, 'P1010012.ORF');
    expect(orfRes.format).toBe('ORF');
    expect(Buffer.from(orfRes.jpegBytes)).toEqual(Buffer.from(largePreview));

    const rw2 = buildMultiIfdTiffRaw({
      littleEndian: true,
      magic: 0x0055,
      smallThumb,
      largePreview,
    });
    expect(hasRw2MagicBytes(rw2)).toBe(true);
    expect(detectRawFormat(rw2)).toBe('RW2');
    const rw2Res = extractRawPreview(rw2, 'P1090044.RW2');
    expect(rw2Res.format).toBe('RW2');
    expect(Buffer.from(rw2Res.jpegBytes)).toEqual(Buffer.from(largePreview));

    const pef = buildMultiIfdTiffRaw({
      littleEndian: false,
      smallThumb,
      largePreview,
    });
    const pefRes = extractRawPreview(pef, 'IMGP2048.PEF');
    expect(pefRes.format).toBe('PEF');
    expect(Buffer.from(pefRes.jpegBytes)).toEqual(Buffer.from(largePreview));
  });

  it('extracts Canon .CR3 ISOBMFF largest preview + CMT1/CMT2 EXIF from moov/uuid/PRVW and top-level PRVW UUID', () => {
    const thmbJpeg = makeJpeg(48, 32, 1);
    const prvwJpeg = makeJpeg(256, 176, 6);

    // Layout A: PRVW & THMB inside moov -> Canon metadata uuid (85c0b687-...)
    const cr3A = buildSyntheticCr3MoovUuid({
      thmbJpeg,
      prvwJpeg,
      cameraMake: 'Canon',
      cameraModel: 'Canon EOS R5',
      lens: 'RF 50mm F1.2L USM',
    });
    expect(hasCr3MagicBytes(cr3A)).toBe(true);
    expect(detectRawFormat(cr3A)).toBe('CR3');
    expect(isRawFile({ name: 'unknown.bin' }, cr3A.subarray(0, 64))).toBe(true);

    const resA = extractRawPreview(cr3A, 'IMG_5001.CR3');
    expect(resA.ok).toBe(true);
    expect(resA.format).toBe('CR3');
    expect(resA.extractionMethod).toBe('cr3-prvw');
    expect(resA.sourceName).toBe('IMG_5001.CR3');
    expect(Buffer.from(resA.jpegBytes)).toEqual(Buffer.from(prvwJpeg));
    expect(resA.exif.camera).toBe('Canon EOS R5');
    expect(resA.exif.lens).toBe('RF 50mm F1.2L USM');
    expect(resA.exif.iso).toBe(400);
    expect(resA.exif.focalLength).toBe('50mm');
    expect(resA.exif.width).toBe(256);
    expect(resA.exif.height).toBe(176);

    // Layout B: Real Canon camera layout with top-level PRVW UUID (eaf42b5e-...) + 8-byte prefix
    const cr3B = buildSyntheticCr3TopLevelPrvwUuid({ thmbJpeg, prvwJpeg });
    const resB = extractRawPreview(cr3B, 'IMG_5002.CR3');
    expect(resB.ok).toBe(true);
    expect(resB.format).toBe('CR3');
    expect(resB.extractionMethod).toBe('cr3-prvw');
    expect(resB.orientation).toBe(6);
    expect(resB.exif.camera).toBe('Canon EOS R6m2');
    expect(Buffer.from(resB.jpegBytes)).toEqual(Buffer.from(prvwJpeg));

    // Layout C: CR3 with custom mdat-embedded JPEG preview fallback
    const mdatPayload = concatBytes(new Uint8Array(24), prvwJpeg, new Uint8Array(64));
    const cr3C = concatBytes(buildCr3Ftyp(), writeBox('moov', new Uint8Array(0)), writeBox('mdat', mdatPayload));
    const resC = extractRawPreview(cr3C, 'IMG_5003.CR3');
    expect(resC.ok).toBe(true);
    expect(resC.format).toBe('CR3');
    expect(resC.extractionMethod).toBe('cr3-box-scan');
    expect(Buffer.from(resC.jpegBytes)).toEqual(Buffer.from(prvwJpeg));
  });

  it('extracts exact byte-for-byte JPEG from Fujifilm .RAF (16-byte magic + bytes 84..91)', () => {
    const preview = makeJpeg(240, 160, 8);
    const raf = buildSyntheticRaf(preview);

    expect(hasRafMagicBytes(raf)).toBe(true);
    const res = extractRawPreview(raf, 'DSCF7712.RAF');
    expect(res.ok).toBe(true);
    expect(res.format).toBe('RAF');
    expect(res.extractionMethod).toBe('raf-header');
    expect(res.offset).toBe(144);
    expect(res.length).toBe(preview.byteLength);
    expect(Buffer.from(res.jpegBytes)).toEqual(Buffer.from(preview));
  });

  it('returns structured { ok: false, reason, message } gracefully on corrupt, truncated, or previewless inputs', () => {
    const empty = tryExtractRawPreview(new Uint8Array(4), 'empty.arw');
    expect(empty.ok).toBe(false);
    if (!empty.ok) {
      expect(empty.reason).toBe('EMPTY_BUFFER');
      expect(empty.sourceName).toBe('empty.arw');
      expect(empty.message).toMatch(/empty|truncated/i);
    }

    const truncatedRaf = new Uint8Array(40);
    const rafMagic = 'FUJIFILMCCD-RAW ';
    for (let i = 0; i < rafMagic.length; i++) truncatedRaf[i] = rafMagic.charCodeAt(i);
    const rafFail = tryExtractRawPreview(truncatedRaf, 'cut.raf');
    expect(rafFail.ok).toBe(false);
    if (!rafFail.ok) {
      expect(rafFail.reason).toBe('TRUNCATED_HEADER');
    }

    const unsupported = tryExtractRawPreview(new Uint8Array(128).fill(0x41), 'notes.txt');
    expect(unsupported.ok).toBe(false);
    if (!unsupported.ok) {
      expect(unsupported.reason).toBe('UNSUPPORTED_CONTAINER');
    }

    const previewlessCr3 = concatBytes(buildCr3Ftyp(), writeBox('moov', new Uint8Array(0)), writeBox('mdat', new Uint8Array(64)));
    const cr3Fail = tryExtractRawPreview(previewlessCr3, 'empty.cr3');
    expect(cr3Fail.ok).toBe(false);
    if (!cr3Fail.ok) {
      expect(cr3Fail.reason).toBe('NO_EMBEDDED_PREVIEW');
      expect(cr3Fail.message).toContain('empty.cr3');
    }
  });

  it('preserves 1:1 original RAW filenames across CLI scan, sidecars (.xmp/.cos), and reject cleanup scripts', () => {
    const dir = createTempDir('culldesk-raw-1to1-');
    const xmpOut = join(dir, 'sidecars-xmp');
    const cosOut = join(dir, 'sidecars-cos');
    const scriptPath = join(dir, 'move-rejects.sh');

    const makeSceneJpeg = (blurred: boolean) => {
      const w = 200;
      const h = 140;
      const rgba = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          const baseR = Math.round((x / w) * 140 + 50);
          const baseG = Math.round((y / h) * 120 + 60);
          const baseB = 110;
          const fine = blurred
            ? 0
            : ((Math.floor(x / 3) + Math.floor(y / 3)) & 1) === 0
              ? 48
              : -48;
          rgba[i] = Math.max(0, Math.min(255, baseR + fine));
          rgba[i + 1] = Math.max(0, Math.min(255, baseG + fine));
          rgba[i + 2] = Math.max(0, Math.min(255, baseB + fine));
          rgba[i + 3] = 255;
        }
      }
      return new Uint8Array(jpeg.encode({ width: w, height: h, data: rgba }, 90).data);
    };

    const sharpJpeg = makeSceneJpeg(false);
    const blurryJpeg = makeSceneJpeg(true);

    const arw = buildMultiIfdTiffRaw({
      littleEndian: true,
      smallThumb: makeJpeg(32, 24, 1),
      largePreview: sharpJpeg,
    });
    const cr3 = buildSyntheticCr3MoovUuid({
      thmbJpeg: makeJpeg(32, 24, 1),
      prvwJpeg: blurryJpeg,
    });
    const nef = buildMultiIfdTiffRaw({
      littleEndian: false,
      smallThumb: makeJpeg(32, 24, 2),
      largePreview: sharpJpeg,
    });
    const raf = buildSyntheticRaf(sharpJpeg);
    const dng = buildMultiIfdTiffRaw({
      littleEndian: true,
      smallThumb: makeJpeg(32, 24, 3),
      largePreview: sharpJpeg,
    });

    writeFileSync(join(dir, 'DSC01234.ARW'), arw);
    writeFileSync(join(dir, 'IMG_5678.CR3'), cr3);
    writeFileSync(join(dir, 'DSC_9012.NEF'), nef);
    writeFileSync(join(dir, 'DSCF3456.RAF'), raf);
    writeFileSync(join(dir, 'L1007890.DNG'), dng);

    const reportXmp = scanPhotoDirectory(dir, {
      sidecarDir: xmpOut,
      sidecarFormat: 'darktable',
      generateScriptPath: scriptPath,
    });

    expect(reportXmp.summary.totalPhotos).toBe(5);
    expect(reportXmp.photos.map((p) => p.name).sort()).toEqual([
      'DSC01234.ARW',
      'DSCF3456.RAF',
      'DSC_9012.NEF',
      'IMG_5678.CR3',
      'L1007890.DNG',
    ]);

    for (const stem of ['DSC01234', 'IMG_5678', 'DSC_9012', 'DSCF3456', 'L1007890']) {
      const xml = readFileSync(join(xmpOut, `${stem}.xmp`), 'utf8');
      expect(xml).toContain('xmlns:darktable="http://darktable.sf.net/"');
    }
    expect(readFileSync(join(xmpOut, 'IMG_5678.xmp'), 'utf8')).toContain(
      'xmpMM:DerivedFrom="IMG_5678.CR3"',
    );

    // Reject script must reference the exact original RAW filename (not .jpg)
    const scriptText = readFileSync(scriptPath, 'utf8');
    expect(scriptText).toContain('IMG_5678.CR3');

    // Capture One .cos export matches 1:1 RAW stems
    scanPhotoDirectory(dir, {
      sidecarDir: cosOut,
      sidecarFormat: 'captureone',
    });
    const cosContent = readFileSync(join(cosOut, 'DSC01234.cos'), 'utf8');
    expect(cosContent).toContain('<SL Engine="1300">');
    expect(cosContent).toContain('<E K="CullDeskSource" V="DSC01234.ARW" />');
  });
});
