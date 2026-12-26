import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BLOWN_OVERLAY_RGBA,
  CRUSHED_OVERLAY_RGBA,
  computeClippingMask,
} from '../src/engine/clipping';
import {
  createDefaultFilterCriteria,
  extractExifFilterFacets,
  filterPhotosByCriteria,
  hasActiveExifFilters,
} from '../src/engine/filter';
import { buildSampleGallerySession } from '../src/engine/samples';
import {
  clampSplitPosition,
  computePsnrDb,
  computeSplitPreviewMetrics,
} from '../src/engine/slimmer-preview';
import {
  createInitialTriageState,
  mapKeyboardShortcutToAction,
  triageReducer,
} from '../src/engine/triage';
import type { RawImageData } from '../src/engine/types';

describe('CullDesk v0.2.0 — Real-Time Exposure Clipping Overlay (Blinkies)', () => {
  it('flags blown highlights (>=252) in vermilion, crushed shadows (<=3) in steel-blue, and leaves midtones transparent', () => {
    const img: RawImageData = {
      width: 4,
      height: 1,
      data: new Uint8ClampedArray([
        252, 120, 40, 255, // blown red channel (>=252) -> vermilion
        251, 251, 251, 255, // just below highlight threshold -> transparent
        3, 2, 0, 255, // all channels <=3 -> crushed steel-blue
        4, 0, 0, 255, // red=4 > 3 -> transparent
      ]),
    };

    const res = computeClippingMask(img);
    expect(res.totalPixels).toBe(4);
    expect(res.blownPixels).toBe(1);
    expect(res.crushedPixels).toBe(1);
    expect(res.blownPct).toBe(25);
    expect(res.crushedPct).toBe(25);

    // Pixel 0: Vermilion
    expect(Array.from(res.maskRgba.slice(0, 4))).toEqual(Array.from(BLOWN_OVERLAY_RGBA));
    // Pixel 1: Transparent
    expect(Array.from(res.maskRgba.slice(4, 8))).toEqual([0, 0, 0, 0]);
    // Pixel 2: Steel-blue
    expect(Array.from(res.maskRgba.slice(8, 12))).toEqual(Array.from(CRUSHED_OVERLAY_RGBA));
    // Pixel 3: Transparent
    expect(Array.from(res.maskRgba.slice(12, 16))).toEqual([0, 0, 0, 0]);
  });

  it('detects substantial highlight clipping on overexposed demo frames and shadow clipping on underexposed demo frames', () => {
    const sample = buildSampleGallerySession(240, 160);
    const overFrame = sample.frames.find((f) => f.id === 'demo-p-4')!;
    const underFrame = sample.frames.find((f) => f.id === 'demo-t-3')!;

    const overMask = computeClippingMask(overFrame.image);
    const underMask = computeClippingMask(underFrame.image);

    expect(overMask.blownPixels).toBeGreaterThan(200);
    expect(overMask.blownPct).toBeGreaterThan(1);
    expect(underMask.crushedPixels).toBeGreaterThan(100);
    expect(underMask.crushedPct).toBeGreaterThan(0.5);
  });

  it('wires shortcut H to TOGGLE_BLINKIES in keyboard mapper and triage reducer', () => {
    expect(mapKeyboardShortcutToAction('h', 'demo-p-1')).toEqual({ type: 'TOGGLE_BLINKIES' });
    expect(mapKeyboardShortcutToAction('H', null)).toEqual({ type: 'TOGGLE_BLINKIES' });

    const sample = buildSampleGallerySession(160, 120);
    let state = createInitialTriageState(sample.photos, sample.stacks);
    expect(state.blinkiesEnabled).toBe(false);

    state = triageReducer(state, { type: 'TOGGLE_BLINKIES' });
    expect(state.blinkiesEnabled).toBe(true);

    state = triageReducer(state, { type: 'SET_BLINKIES', enabled: false });
    expect(state.blinkiesEnabled).toBe(false);
  });
});

describe('CullDesk v0.2.0 — EXIF Filter & Search Bar Engine', () => {
  const sample = buildSampleGallerySession(180, 120);
  const photos = sample.photos.map((p, idx) => ({
    ...p,
    rating: idx === 0 ? 5 : idx === 4 ? 4 : 2,
  }));

  it('extracts sorted unique cameras, lenses, and numerically ordered apertures', () => {
    const facets = extractExifFilterFacets(photos);
    expect(facets.cameras).toEqual(['Fujifilm GFX100 II', 'Leica SL3', 'Sony A7R V']);
    expect(facets.lenses).toHaveLength(3);
    expect(facets.apertures).toEqual(['f/1.4', 'f/2.8', 'f/8.0']);
  });

  it('filters accurately by Camera, Lens, Aperture, Flag, Rating, Sharpness, and text Query', () => {
    const base = createDefaultFilterCriteria();
    expect(hasActiveExifFilters(base)).toBe(false);
    expect(filterPhotosByCriteria(photos, base)).toHaveLength(12);

    const leica = filterPhotosByCriteria(photos, { ...base, camera: 'Leica SL3' });
    expect(leica).toHaveLength(4);
    expect(leica.every((p) => p.exif.camera === 'Leica SL3')).toBe(true);

    const f8 = filterPhotosByCriteria(photos, { ...base, aperture: 'f/8.0' });
    expect(f8).toHaveLength(4);

    const fourStars = filterPhotosByCriteria(photos, { ...base, minRating: 4 });
    expect(fourStars).toHaveLength(2);

    const sharpOnly = filterPhotosByCriteria(photos, { ...base, minSharpness: 75 });
    expect(sharpOnly.length).toBeGreaterThan(0);
    expect(sharpOnly.every((p) => p.metrics.sharpnessScore >= 75)).toBe(true);

    const searchShibuya = filterPhotosByCriteria(photos, { ...base, query: 'shibuya_0412' });
    expect(searchShibuya).toHaveLength(1);
    expect(searchShibuya[0].name).toBe('SHIBUYA_0412.JPG');

    const combined = { ...base, camera: 'Leica SL3', flag: 'crowns' as const, minRating: 5 };
    expect(hasActiveExifFilters(combined)).toBe(true);
    expect(filterPhotosByCriteria(photos, combined)).toHaveLength(1);
  });
});

describe('CullDesk v0.2.0 — Interactive Storage Slimmer Split Preview Math', () => {
  it('clamps split positions safely within 5..95%', () => {
    expect(clampSplitPosition(-10)).toBe(5);
    expect(clampSplitPosition(140)).toBe(95);
    expect(clampSplitPosition(52.36)).toBe(52.4);
    expect(clampSplitPosition(Number.NaN)).toBe(50);
  });

  it('computes accurate PSNR (dB) and quality grades between original and compressed buffers', () => {
    const orig: RawImageData = {
      width: 2,
      height: 2,
      data: new Uint8ClampedArray([
        100, 120, 140, 255,
        80, 90, 100, 255,
        200, 180, 160, 255,
        40, 50, 60, 255,
      ]),
    };
    const subtleLoss: RawImageData = {
      width: 2,
      height: 2,
      data: new Uint8ClampedArray([
        101, 119, 141, 255,
        80, 91, 99, 255,
        199, 181, 160, 255,
        41, 50, 59, 255,
      ]),
    };
    const heavyLoss: RawImageData = {
      width: 2,
      height: 2,
      data: new Uint8ClampedArray([
        130, 150, 170, 255,
        50, 60, 70, 255,
        170, 150, 130, 255,
        70, 80, 90, 255,
      ]),
    };

    expect(computePsnrDb(orig, orig)).toBe(99.9);
    const highPsnr = computePsnrDb(orig, subtleLoss);
    const lowPsnr = computePsnrDb(orig, heavyLoss);
    expect(highPsnr).toBeGreaterThan(42);
    expect(lowPsnr).toBeLessThan(25);

    const summary = computeSplitPreviewMetrics(4_000_000, 1_400_000, highPsnr);
    expect(summary.savedBytes).toBe(2_600_000);
    expect(summary.savedPct).toBe(65);
    expect(summary.qualityGrade).toBe('lossless-visual');
  });
});

describe('CullDesk v0.2.0 — PWA & SEO Discovery Kit Integrity', () => {
  const docsDir = join(process.cwd(), 'docs');

  it('ships valid manifest.webmanifest, sw.js, robots.txt, sitemap.xml, and llms.txt', () => {
    for (const file of ['manifest.webmanifest', 'sw.js', 'robots.txt', 'sitemap.xml', 'llms.txt']) {
      expect(existsSync(join(docsDir, file))).toBe(true);
    }

    const manifest = JSON.parse(readFileSync(join(docsDir, 'manifest.webmanifest'), 'utf8'));
    expect(manifest.short_name).toBe('CullDesk');
    expect(manifest.display).toBe('standalone');
    expect(manifest.icons.some((i: { sizes: string }) => i.sizes === '192x192')).toBe(true);
    expect(manifest.icons.some((i: { sizes: string }) => i.sizes === '512x512')).toBe(true);

    const sw = readFileSync(join(docsDir, 'sw.js'), 'utf8');
    expect(sw).toContain('caches.open');
    expect(sw).toContain('manifest.webmanifest');

    const llms = readFileSync(join(docsDir, 'llms.txt'), 'utf8');
    expect(llms).toContain('https://xixihhhh.github.io/culldesk/');
    expect(llms).toContain('Blinkies');
  });
});
