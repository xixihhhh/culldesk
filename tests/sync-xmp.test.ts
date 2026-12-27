import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import { scanPhotoDirectory } from '../src/cli/scanner';
import { cameraKey, clusterIntoBursts } from '../src/engine/burst';
import { parseImageExif } from '../src/engine/exif';
import { buildXmpSidecars, generateLightroomXmp, xmpColor } from '../src/engine/export-formats';
import { buildSampleGallerySession } from '../src/engine/samples';
import { createInitialTriageState, triageReducer } from '../src/engine/triage';
import { buildPickedBatchZip } from '../src/engine/zip-export';
import { XMP_COLORS } from '../src/engine/types';

const folder = 'tests/fixtures/clocks';
const clock = { 'Demo Lab#CAM2': -30 };
const sample = buildSampleGallerySession(160, 120);
const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach(d => rmSync(d, { recursive: true, force: true })));

describe('Time alignment using two synthetic JPEGs from the same model', () => {
  it('reads serial, timezone and subsecond capture times independently of local timezone', () => {
    const exif = parseImageExif(readFileSync(join(folder, 'angle-1.jpg')));
    expect(cameraKey(exif)).toBe('Demo Lab#CAM1');
    expect(exif.takenAt).toBe(Date.UTC(2026, 11, 20, 1, 4, 1, 121));
  });

  it('merges distinct viewpoints after compensation and never modifies the source', () => {
    const original = readFileSync(join(folder, 'angle-2.jpg'));
    expect(scanPhotoDirectory(folder).summary.totalStacks).toBe(2);
    const report = scanPhotoDirectory(folder, { cameraOffsetsSec: clock });
    expect(report.summary.totalStacks).toBe(1);
    expect(report.stacks[0].timeSpanMs).toBe(1);
    expect(report.photos[1].syncedTimeMs).toBe(report.photos[1].takenAt! - 30000);
    expect(scanPhotoDirectory(folder, { cameraOffsetsSec: { 'Demo Lab#CAM1': 0.002, ...clock } }).photos[0].name)
      .toBe('angle-2.jpg');
    expect(readFileSync(join(folder, 'angle-2.jpg'))).toEqual(original);
    expect(() => scanPhotoDirectory(folder, { cameraOffsetsSec: { Other: 1 } })).toThrow('No EXIF');
    expect(() => scanPhotoDirectory(folder, { cameraOffsetsSec: { 'Demo Lab#CAM2': Infinity } })).toThrow('offset');
  });

  it('does not accumulate offsets or invent EXIF times when reclustering', () => {
    const p = sample.photos[0];
    const opts = { cameraOffsetsSec: { [cameraKey(p.exif)]: -3.125 } };
    const aligned = clusterIntoBursts([p], opts);
    const repeated = clusterIntoBursts(aligned.photos, opts);
    expect(repeated.photos[0].syncedTimeMs).toBe(p.exif.takenAt! - 3125);
    expect(clusterIntoBursts(repeated.photos).photos[0].syncedTimeMs).toBe(p.exif.takenAt);
    const missing = clusterIntoBursts([{ ...p, exif: { ...p.exif, takenAt: undefined } }], opts);
    expect(missing.photos[0].syncedTimeMs).toBeUndefined();
    expect(missing.photos[0].cameraOffsetSec).toBe(0);
  });
});

describe('XMP stars, manual color and batch delivery', () => {
  it.each(XMP_COLORS)('preserves independent %s color through flag changes', color => {
    const p = sample.photos[0];
    const initial = createInitialTriageState([p], []);
    const manual = triageReducer(initial, { type: 'SET_COLOR', photoId: p.id, color });
    const flagged = triageReducer(manual, { type: 'SET_FLAG', photoId: p.id, flag: 'pick' });
    const xml = generateLightroomXmp({ ...flagged.photos[0], rating: 4, stackId: 'x <a>&"' });
    expect(xml).toContain('xmp:Rating="4"');
    expect(xml).toContain(`xmp:Label="${color}"`);
    expect(xml).toContain('x &lt;a&gt;&amp;&quot;');
    expect(xmpColor({ ...flagged.photos[0], colorLabel: '' })).toBe('');
    expect(xmpColor({ ...flagged.photos[0], colorLabel: undefined })).toBe('Green');
  });

  it('keeps matching stems for same-name files, including different extensions and casing', () => {
    const [a, b] = sample.photos;
    const entries = buildXmpSidecars([{ ...a, name: 'IMG_01.CR2' }, { ...b, name: 'img_01.jpg' }]);
    expect(entries.map(f => f.name)).toEqual(['IMG_01.xmp', 'duplicate-2/img_01.xmp']);
    const result = buildPickedBatchZip({
      mode: 'original',
      items: [a, b].map((photo, i) => ({ photo, fileName: i === 0 ? 'IMG_01.CR2' : 'img_01.JPG', bytes: new Uint8Array([42]) })),
    });
    const files = unzipSync(result.zipBytes);
    for (const item of result.manifest.entries) {
      expect(item.xmpSidecar).toBe(item.exportedName.replace(/\.[^.]+$/, '.xmp'));
      expect(files[item.xmpSidecar!].byteLength).toBeGreaterThan(100);
    }
  });

  it('exports CLI sidecars without overwriting existing ratings and respects dry-run', () => {
    const dir = mkdtempSync(join(tmpdir(), 'culldesk-xmp-'));
    dirs.push(dir);
    const opts = { cameraOffsetsSec: clock, xmpDir: join(dir, 'out'), pickColor: 'Blue' as const, pickRating: 4 };
    scanPhotoDirectory(folder, { ...opts, dryRun: true });
    expect(existsSync(opts.xmpDir)).toBe(false);
    const report = scanPhotoDirectory(folder, opts);
    const pick = report.photos.find(p => p.flag === 'pick')!;
    expect(readFileSync(pick.xmpSidecar!, 'utf8')).toContain('xmp:Label="Blue"');
    expect(readFileSync(pick.xmpSidecar!, 'utf8')).toContain('xmp:Rating="4"');
    expect(() => scanPhotoDirectory(folder, opts)).toThrow('already exists');
    expect(() => scanPhotoDirectory(folder, { pickRating: 6 })).toThrow('rating');
  });
});
