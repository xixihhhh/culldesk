import { describe, expect, it, vi } from 'vitest';
import { parseImageExif } from '../src/engine/exif';
import {
  decodeHeicBuffer,
  downscaleRgbaImage,
  getHeicFallbackTip,
  hasHeicMagicBytes,
  HeicDecodeError,
  isHeicFile,
  isHeicFileName,
  isHeicMimeType,
  type HeicDecoderModule,
} from '../src/engine/heic';
import {
  detectInitialLocale,
  formatAuditBytes,
  isExternalResourceUrl,
  summarizePrivacyAudit,
} from '../src/engine/privacy-audit';

// Real 16x16 iPhone-compatible HEIC (ftypheic) fixture — 503 bytes, RGB ~(240, 120, 40)
const REAL_16X16_HEIC_BASE64 =
  'AAAAJGZ0eXBoZWljAAAAAG1pZjFNaVBybWlhZk1pSEJoZWljAAABhm1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAHBpY3QAAAAAAAAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAAADnBpdG0AAAAAAAEAAAAjaWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABodmMxAAAAAOZpcHJwAAAAxWlwY28AAAATY29scm5jbHgAAgACAAaAAAAADGNsbGkAywBAAAAAFGlzcGUAAAAAAAAAEAAAABAAAAAJaXJvdAAAAAAQcGl4aQAAAAADCAgIAAAAcWh2Y0MBA3AAAACwAAAAAAAe8AD8/fj4AAALA6AAAQAXQAEMAf//A3AAAAMAsAAAAwAAAwAecCShAAEAI0IBAQNwAAADALAAAAMAAAMAHqAUIEHAkwziHuRZVNwICBgCogABAAlEAcBhcshEU2QAAAAZaXBtYQAAAAAAAAABAAEGgQIDBYaEAAAAHmlsb2MAAAAARAAAAQABAAAAAQAAAboAAAA9AAAAAW1kYXQAAAAAAAAATQAAADkoAa+i9kaBfMX55Z//5QvsvpJ71f/ygfI+1ui/1Uj3TLJn+iD5w/+fBkOz07+6dCL2FfgrcISbIrg=';

function buildSyntheticHeicWithExif(): Uint8Array {
  // Build minimal ftyp + ispe + embedded Exif\0\0 little-endian TIFF block
  const ftyp = new Uint8Array([
    0x00, 0x00, 0x00, 0x18, // box size 24
    0x66, 0x74, 0x79, 0x70, // 'ftyp'
    0x68, 0x65, 0x69, 0x63, // major 'heic'
    0x00, 0x00, 0x00, 0x00, // minor version
    0x6d, 0x69, 0x66, 0x31, // compat 'mif1'
    0x68, 0x65, 0x69, 0x63, // compat 'heic'
  ]);

  const ispe = new Uint8Array([
    0x00, 0x00, 0x00, 0x14, // size 20
    0x69, 0x73, 0x70, 0x65, // 'ispe'
    0x00, 0x00, 0x00, 0x00, // version + flags
    0x00, 0x00, 0x0f, 0xc0, // width = 4032
    0x00, 0x00, 0x0b, 0xd0, // height = 3024
  ]);

  // Embedded Exif\0\0 + TIFF (II*)
  const exifBytes = new Uint8Array(256);
  const dv = new DataView(exifBytes.buffer);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) exifBytes[off + i] = s.charCodeAt(i);
  };
  writeStr(0, 'Exif');
  exifBytes[4] = 0;
  exifBytes[5] = 0;

  const tiff = 6;
  writeStr(tiff, 'II');
  dv.setUint16(tiff + 2, 0x002a, true);
  dv.setUint32(tiff + 4, 8, true); // IFD0 at offset 8

  const ifd0 = tiff + 8;
  dv.setUint16(ifd0, 3, true); // 3 entries: Make, Model, ExifIFD
  let cur = ifd0 + 2;

  // Entry 1: Make (0x010f) = "Apple\0" at tiff+90
  dv.setUint16(cur, 0x010f, true);
  dv.setUint16(cur + 2, 2, true);
  dv.setUint32(cur + 4, 6, true);
  dv.setUint32(cur + 8, 90, true);
  writeStr(tiff + 90, 'Apple\0');
  cur += 12;

  // Entry 2: Model (0x0110) = "iPhone 16 Pro\0" at tiff+100
  dv.setUint16(cur, 0x0110, true);
  dv.setUint16(cur + 2, 2, true);
  dv.setUint32(cur + 4, 14, true);
  dv.setUint32(cur + 8, 100, true);
  writeStr(tiff + 100, 'iPhone 16 Pro\0');
  cur += 12;

  // Entry 3: ExifSubIFD (0x8769) at tiff+130
  dv.setUint16(cur, 0x8769, true);
  dv.setUint16(cur + 2, 4, true);
  dv.setUint32(cur + 4, 1, true);
  dv.setUint32(cur + 8, 130, true);

  const subIfd = tiff + 130;
  dv.setUint16(subIfd, 2, true); // ISO + FNumber
  // ISO (0x8827) = 125
  dv.setUint16(subIfd + 2, 0x8827, true);
  dv.setUint16(subIfd + 4, 3, true);
  dv.setUint32(subIfd + 6, 1, true);
  dv.setUint16(subIfd + 10, 125, true);
  // FNumber (0x829d) = 18/10 = f/1.8 at tiff+180
  dv.setUint16(subIfd + 14, 0x829d, true);
  dv.setUint16(subIfd + 16, 5, true);
  dv.setUint32(subIfd + 18, 1, true);
  dv.setUint32(subIfd + 22, 180, true);
  dv.setUint32(tiff + 180, 18, true);
  dv.setUint32(tiff + 184, 10, true);

  const out = new Uint8Array(ftyp.length + ispe.length + exifBytes.length);
  out.set(ftyp, 0);
  out.set(ispe, ftyp.length);
  out.set(exifBytes, ftyp.length + ispe.length);
  return out;
}

describe('HEIC/HEIF detection, EXIF preservation & local WASM decoder dispatch (v0.3.0)', () => {
  it('detects .heic/.heif by extension, MIME type, and ISO-BMFF ftyp magic bytes', () => {
    expect(isHeicFileName('IMG_4021.HEIC')).toBe(true);
    expect(isHeicFileName('burst.heif')).toBe(true);
    expect(isHeicFileName('photo.jpg')).toBe(false);

    expect(isHeicMimeType('image/heic')).toBe(true);
    expect(isHeicMimeType('IMAGE/HEIF')).toBe(true);
    expect(isHeicMimeType('image/jpeg')).toBe(false);

    const realHeic = Uint8Array.from(Buffer.from(REAL_16X16_HEIC_BASE64, 'base64'));
    expect(hasHeicMagicBytes(realHeic)).toBe(true);
    expect(isHeicFile({ name: 'unnamed', type: '' }, realHeic)).toBe(true);

    const fakeMp4 = new Uint8Array([
      0x00, 0x00, 0x00, 0x14, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x00,
      0x00, 0x6d, 0x70, 0x34, 0x31,
    ]);
    expect(hasHeicMagicBytes(fakeMp4)).toBe(false);
    expect(isHeicFile({ name: 'clip.mp4', type: 'video/mp4' }, fakeMp4)).toBe(false);
  });

  it('preserves iPhone EXIF metadata & dimensions from HEIC containers', () => {
    const heicWithExif = buildSyntheticHeicWithExif();
    const exif = parseImageExif(heicWithExif);
    expect(exif.width).toBe(4032);
    expect(exif.height).toBe(3024);
    expect(exif.camera).toBe('Apple iPhone 16 Pro');
    expect(exif.iso).toBe(125);
    expect(exif.aperture).toBe('f/1.8');
  });

  it('decodes a real 16x16 iPhone HEIC container locally via bundled libheif-js WASM', async () => {
    const realHeic = Uint8Array.from(Buffer.from(REAL_16X16_HEIC_BASE64, 'base64'));
    const decoded = await decodeHeicBuffer(realHeic, { maxLongEdge: 960 });
    expect(decoded.naturalWidth).toBe(16);
    expect(decoded.naturalHeight).toBe(16);
    expect(decoded.image.width).toBe(16);
    expect(decoded.image.height).toBe(16);
    expect(decoded.image.data.length).toBe(16 * 16 * 4);
    // Warm orange test pixel ~(240, 120, 40)
    expect(decoded.image.data[0]).toBeGreaterThan(220);
    expect(decoded.image.data[1]).toBeGreaterThan(100);
    expect(decoded.image.data[1]).toBeLessThan(140);
    expect(decoded.image.data[3]).toBe(255);
  });

  it('dispatches through injected lazy decoder and downscales large frames cleanly', async () => {
    const freeSpy = vi.fn();
    const mockLoader = vi.fn(
      async (): Promise<HeicDecoderModule> => ({
        HeifDecoder: class {
          decode() {
            return [
              {
                get_width: () => 200,
                get_height: () => 100,
                display(
                  imgData: { data: Uint8ClampedArray; width: number; height: number },
                  cb: (
                    displayData: { data: Uint8ClampedArray; width: number; height: number } | null,
                  ) => void,
                ) {
                  imgData.data.fill(180);
                  cb(imgData);
                },
                free: freeSpy,
              },
            ];
          }
        },
      }),
    );

    const result = await decodeHeicBuffer(new Uint8Array(32), {
      maxLongEdge: 100,
      loadDecoder: mockLoader,
    });
    expect(mockLoader).toHaveBeenCalledTimes(1);
    expect(freeSpy).toHaveBeenCalledTimes(1);
    expect(result.naturalWidth).toBe(200);
    expect(result.naturalHeight).toBe(100);
    expect(result.image.width).toBe(100);
    expect(result.image.height).toBe(50);

    const kept = downscaleRgbaImage(result.image, 200);
    expect(kept.width).toBe(100);
  });

  it('throws structured HeicDecodeError & actionable bilingual tips on unsupported variants', async () => {
    await expect(decodeHeicBuffer(new Uint8Array(4))).rejects.toMatchObject({
      name: 'HeicDecodeError',
      code: 'EMPTY_BUFFER',
    });

    const failingLoader = async (): Promise<HeicDecoderModule> => ({
      HeifDecoder: class {
        decode() {
          return [
            {
              get_width: () => 100,
              get_height: () => 100,
              display(
                _imgData: { data: Uint8ClampedArray; width: number; height: number },
                cb: (
                  displayData: { data: Uint8ClampedArray; width: number; height: number } | null,
                ) => void,
              ) {
                cb(null);
              },
            },
          ];
        }
      },
    });

    await expect(
      decodeHeicBuffer(new Uint8Array(32), { loadDecoder: failingLoader }),
    ).rejects.toBeInstanceOf(HeicDecodeError);

    expect(getHeicFallbackTip('en', ['IMG_001.HEIC'])).toContain('IMG_001.HEIC');
    expect(getHeicFallbackTip('zh', ['IMG_001.HEIC', 'IMG_002.HEIC'])).toContain('macOS');
  });
});

describe('Automatic language detection (P0-2) & Live Zero-Upload Privacy Audit (P0-3)', () => {
  it('resolves language precedence: URL ?lang > localStorage > navigator.language', () => {
    expect(detectInitialLocale('?lang=zh', 'en', 'en-US')).toBe('zh');
    expect(detectInitialLocale('?lang=en', 'zh', 'zh-CN')).toBe('en');
    expect(detectInitialLocale('', 'zh', 'en-US')).toBe('zh');
    expect(detectInitialLocale('', 'en', 'zh-CN')).toBe('en');
    expect(detectInitialLocale('', null, 'zh-CN')).toBe('zh');
    expect(detectInitialLocale('', undefined, 'zh-Hant-TW')).toBe('zh');
    expect(detectInitialLocale('', null, 'en-US')).toBe('en');
    expect(detectInitialLocale('', null, 'ja-JP')).toBe('en');
  });

  it('classifies same-origin/blob/data as local and counts external requests accurately', () => {
    const origin = 'https://xixihhhh.github.io';
    expect(isExternalResourceUrl('https://xixihhhh.github.io/culldesk/app/index.js', origin)).toBe(false);
    expect(isExternalResourceUrl('blob:https://xixihhhh.github.io/abc', origin)).toBe(false);
    expect(isExternalResourceUrl('data:image/jpeg;base64,abc', origin)).toBe(false);
    expect(isExternalResourceUrl('https://cdn.example.com/lib.js', origin)).toBe(true);

    const clean = summarizePrivacyAudit(
      [
        { name: 'https://xixihhhh.github.io/culldesk/app/index.js' },
        { name: 'blob:https://xixihhhh.github.io/1234' },
      ],
      origin,
    );
    expect(clean.uploadedBytes).toBe(0);
    expect(clean.externalRequests).toBe(0);
    expect(clean.localRequests).toBe(2);
    expect(formatAuditBytes(clean.uploadedBytes)).toBe('0 B');
    expect(formatAuditBytes(1536)).toBe('1.5 KB');
  });
});
