import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { afterEach, describe, expect, it } from 'vitest';
import {
  formatScanReportText,
  scanPhotoDirectory,
  writeDemoBurstDirectory,
} from '../src/cli/scanner';
import { parseImageExif } from '../src/engine/exif';

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

/**
 * Builds a minimal valid JPEG containing SOF0 dimensions and an APP1 TIFF EXIF segment.
 */
function buildSyntheticExifJpeg(littleEndian: boolean): Uint8Array {
  const tiff = new Uint8Array(256);
  const view = new DataView(tiff.buffer);

  // Header: 'II' or 'MM', 0x002A, offset to IFD0 = 8
  tiff[0] = littleEndian ? 0x49 : 0x4d;
  tiff[1] = littleEndian ? 0x49 : 0x4d;
  view.setUint16(2, 42, littleEndian);
  view.setUint32(4, 8, littleEndian);

  // IFD0 at offset 8 with 3 entries: Make(0x010f), Model(0x0110), ExifIFD(0x8769)
  view.setUint16(8, 3, littleEndian);
  let pos = 10;
  let dataCursor = 140;

  const writeAscii = (str: string): { offset: number; len: number } => {
    const start = dataCursor;
    for (let i = 0; i < str.length; i++) {
      tiff[dataCursor++] = str.charCodeAt(i);
    }
    tiff[dataCursor++] = 0;
    return { offset: start, len: str.length + 1 };
  };

  const writeRational = (num: number, den: number): number => {
    const start = dataCursor;
    view.setUint32(dataCursor, num, littleEndian);
    view.setUint32(dataCursor + 4, den, littleEndian);
    dataCursor += 8;
    return start;
  };

  const make = writeAscii('Leica');
  view.setUint16(pos, 0x010f, littleEndian);
  view.setUint16(pos + 2, 2, littleEndian);
  view.setUint32(pos + 4, make.len, littleEndian);
  view.setUint32(pos + 8, make.offset, littleEndian);
  pos += 12;

  const model = 'SL3\0';
  view.setUint16(pos, 0x0110, littleEndian);
  view.setUint16(pos + 2, 2, littleEndian);
  view.setUint32(pos + 4, model.length, littleEndian);
  // Inline 4-byte ASCII per TIFF 6.0 spec
  for (let i = 0; i < model.length; i++) {
    tiff[pos + 8 + i] = model.charCodeAt(i);
  }
  pos += 12;

  const subIfdOffset = 60;
  view.setUint16(pos, 0x8769, littleEndian);
  view.setUint16(pos + 2, 4, littleEndian);
  view.setUint32(pos + 4, 1, littleEndian);
  view.setUint32(pos + 8, subIfdOffset, littleEndian);

  // Sub-IFD at offset 60: DateTimeOriginal, ExposureTime, FNumber, ISO, FocalLength
  view.setUint16(subIfdOffset, 5, littleEndian);
  let sp = subIfdOffset + 2;

  const dt = writeAscii('2026:10:18 18:42:10');
  view.setUint16(sp, 0x9003, littleEndian);
  view.setUint16(sp + 2, 2, littleEndian);
  view.setUint32(sp + 4, dt.len, littleEndian);
  view.setUint32(sp + 8, dt.offset, littleEndian);
  sp += 12;

  const expOff = writeRational(1, 500);
  view.setUint16(sp, 0x829a, littleEndian);
  view.setUint16(sp + 2, 5, littleEndian);
  view.setUint32(sp + 4, 1, littleEndian);
  view.setUint32(sp + 8, expOff, littleEndian);
  sp += 12;

  const fOff = writeRational(14, 10);
  view.setUint16(sp, 0x829d, littleEndian);
  view.setUint16(sp + 2, 5, littleEndian);
  view.setUint32(sp + 4, 1, littleEndian);
  view.setUint32(sp + 8, fOff, littleEndian);
  sp += 12;

  view.setUint16(sp, 0x8827, littleEndian);
  view.setUint16(sp + 2, 3, littleEndian);
  view.setUint32(sp + 4, 1, littleEndian);
  view.setUint16(sp + 8, 200, littleEndian);
  sp += 12;

  const flOff = writeRational(50, 1);
  view.setUint16(sp, 0x920a, littleEndian);
  view.setUint16(sp + 2, 5, littleEndian);
  view.setUint32(sp + 4, 1, littleEndian);
  view.setUint32(sp + 8, flOff, littleEndian);

  // Assemble JPEG: SOI + APP1(Exif\0\0 + tiff) + SOF0(4000x2667) + EOI
  const app1Len = 2 + 6 + tiff.byteLength;
  const sof0 = new Uint8Array([0xff, 0xc0, 0x00, 0x0b, 0x08, 0x0a, 0x6b, 0x0f, 0xa0, 0x01, 0x01, 0x11, 0x00]);
  const out = new Uint8Array(2 + 2 + app1Len + sof0.byteLength + 2);
  const outView = new DataView(out.buffer);
  let p = 0;
  out[p++] = 0xff;
  out[p++] = 0xd8;
  out[p++] = 0xff;
  out[p++] = 0xe1;
  outView.setUint16(p, app1Len, false);
  p += 2;
  out.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], p);
  p += 6;
  out.set(tiff, p);
  p += tiff.byteLength;
  out.set(sof0, p);
  p += sof0.byteLength;
  out[p++] = 0xff;
  out[p++] = 0xd9;
  return out;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('Pure-TS EXIF Parser & Local CLI Folder Scanner', () => {
  it('parses PNG IHDR dimensions accurately', () => {
    const png = new PNG({ width: 320, height: 200 });
    const buf = PNG.sync.write(png);
    const exif = parseImageExif(buf);
    expect(exif.width).toBe(320);
    expect(exif.height).toBe(200);
  });

  it('parses JPEG APP1 EXIF metadata & SOF0 dimensions in both little-endian and big-endian', () => {
    for (const le of [true, false]) {
      const bytes = buildSyntheticExifJpeg(le);
      const exif = parseImageExif(bytes);
      expect(exif.camera).toBe('Leica SL3');
      expect(exif.aperture).toBe('f/1.4');
      expect(exif.shutter).toBe('1/500s');
      expect(exif.iso).toBe(200);
      expect(exif.focalLength).toBe('50mm');
      expect(exif.takenAt).toBe(Date.UTC(2026, 9, 18, 18, 42, 10));
      expect(exif.width).toBe(4000);
      expect(exif.height).toBe(2667);
    }
  });

  it('handles empty or corrupted buffers gracefully without throwing', () => {
    expect(parseImageExif(new Uint8Array([]), 100, 50)).toEqual({ width: 100, height: 50 });
    expect(parseImageExif(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x99]))).toEqual({
      width: 0,
      height: 0,
    });
  });

  it('writes 12 real JPEG multi-burst demo files and scans them into 3 stacks with exact Crown Picks', () => {
    const dir = createTempDir('culldesk-demo-');
    const files = writeDemoBurstDirectory(dir, 360, 240);
    expect(files).toHaveLength(12);

    const report = scanPhotoDirectory(dir);
    expect(report.summary.totalPhotos).toBe(12);
    expect(report.summary.totalStacks).toBe(3);
    expect(report.summary.picksCount).toBe(3);
    expect(report.summary.rejectsCount).toBeGreaterThanOrEqual(6);
    expect(report.summary.reclaimableBytes).toBeGreaterThan(0);

    const crownNames = report.photos.filter((p) => p.isCrownPick).map((p) => p.name);
    expect(crownNames).toEqual([
      'SHIBUYA_0412.JPG',
      'GINZA_0882.JPG',
      'DOLOMITES_1203.JPG',
    ]);
  });

  it('decodes PNG images alongside JPEGs in folder scans', () => {
    const dir = createTempDir('culldesk-png-');
    const png = new PNG({ width: 120, height: 80 });
    for (let y = 0; y < 80; y++) {
      for (let x = 0; x < 120; x++) {
        const idx = (y * 120 + x) * 4;
        const v = (x + y) % 4 === 0 ? 220 : 40;
        png.data[idx] = v;
        png.data[idx + 1] = v;
        png.data[idx + 2] = v;
        png.data[idx + 3] = 255;
      }
    }
    writeFileSync(join(dir, 'STUDIO_01.png'), PNG.sync.write(png));
    const report = scanPhotoDirectory(dir);
    expect(report.summary.totalPhotos).toBe(1);
    expect(report.photos[0].isCrownPick).toBe(true);
    expect(report.photos[0].sharpnessScore).toBeGreaterThan(50);
  });

  it('previews safe reject triage in --dry-run mode without moving any files', () => {
    const dir = createTempDir('culldesk-dry-');
    const rejectDir = join(dir, '_culldesk_rejects');
    writeDemoBurstDirectory(dir, 300, 200);

    const report = scanPhotoDirectory(dir, {
      moveRejectsDir: rejectDir,
      dryRun: true,
    });
    expect(report.movedRejects.length).toBeGreaterThan(0);
    expect(report.movedRejects.every((m) => m.dryRun)).toBe(true);
    expect(existsSync(rejectDir)).toBe(false);
    expect(readdirSync(dir)).toHaveLength(12);
  });

  it('non-destructively moves rejected files into reject bin while preserving Crown Picks', () => {
    const dir = createTempDir('culldesk-move-');
    const rejectDir = join(dir, '_culldesk_rejects');
    writeDemoBurstDirectory(dir, 300, 200);

    const report = scanPhotoDirectory(dir, {
      moveRejectsDir: rejectDir,
      dryRun: false,
    });
    expect(existsSync(rejectDir)).toBe(true);
    expect(readdirSync(rejectDir)).toHaveLength(report.movedRejects.length);
    // All 3 Crown Picks stay untouched in root dir
    expect(existsSync(join(dir, 'SHIBUYA_0412.JPG'))).toBe(true);
    expect(existsSync(join(dir, 'GINZA_0882.JPG'))).toBe(true);
    expect(existsSync(join(dir, 'DOLOMITES_1203.JPG'))).toBe(true);
  });

  it('generates OS cleanup scripts (.sh and .bat) from scan results', () => {
    const dir = createTempDir('culldesk-script-');
    writeDemoBurstDirectory(dir, 240, 160);

    const shPath = join(dir, 'move-rejects.sh');
    const batPath = join(dir, 'move-rejects.bat');

    scanPhotoDirectory(dir, { generateScriptPath: shPath });
    scanPhotoDirectory(dir, { generateScriptPath: batPath });

    expect(readFileSync(shPath, 'utf8')).toContain('mv -n');
    expect(readFileSync(batPath, 'utf8')).toContain('move /-Y');
  });

  it('formats readable bilingual terminal reports in both English and Chinese', () => {
    const dir = createTempDir('culldesk-fmt-');
    writeDemoBurstDirectory(dir, 240, 160);
    const report = scanPhotoDirectory(dir);

    const en = formatScanReportText(report, 'en');
    const zh = formatScanReportText(report, 'zh');

    expect(en).toContain('CullDesk · Local Burst Photo Culling Report');
    expect(en).toContain('★ CROWN');
    expect(zh).toContain('CullDesk 挑片台 · 本地扫描报告');
    expect(zh).toContain('连拍组');
  });

  it('throws a clear error when scanning a nonexistent directory', () => {
    expect(() => scanPhotoDirectory('/tmp/culldesk-does-not-exist-xyz')).toThrow(
      /Directory not found/,
    );
  });

  it('executes built CLI binary `dist/cli.js demo` and `dist/cli.js scan --format json` end-to-end', () => {
    const cliPath = join(process.cwd(), 'dist', 'cli.js');
    if (!existsSync(cliPath)) return;
    const dir = createTempDir('culldesk-bin-');

    execFileSync(process.execPath, [cliPath, 'demo', dir], { encoding: 'utf8' });
    const stdout = execFileSync(process.execPath, [cliPath, 'scan', dir, '--format', 'json'], {
      encoding: 'utf8',
    });
    const parsed = JSON.parse(stdout) as {
      summary: { totalPhotos: number; totalStacks: number; picksCount: number };
    };
    expect(parsed.summary.totalPhotos).toBe(12);
    expect(parsed.summary.totalStacks).toBe(3);
    expect(parsed.summary.picksCount).toBe(3);
  });
});
