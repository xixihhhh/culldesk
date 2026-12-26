import { describe, expect, it } from 'vitest';
import {
  clusterIntoBursts,
  colorCosineSimilarity,
  computeColorHistogram,
  computeDHash64,
  extractBurstFeatures,
  hammingDistance64,
} from '../src/engine/burst';
import { analyzePhotoQuality, applyExposureShift } from '../src/engine/quality';
import { buildSampleGallerySession } from '../src/engine/samples';
import type { PhotoRecord, RawImageData } from '../src/engine/types';

function makeGradientImage(
  width: number,
  height: number,
  mode: 'ltr' | 'rtl' | 'checker' | 'red' | 'blue',
): RawImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      let r = 0;
      let g = 0;
      let b = 0;
      if (mode === 'ltr') {
        const v = Math.round((x / Math.max(1, width - 1)) * 255);
        r = v;
        g = v;
        b = v;
      } else if (mode === 'rtl') {
        const v = Math.round(((width - 1 - x) / Math.max(1, width - 1)) * 255);
        r = v;
        g = v;
        b = v;
      } else if (mode === 'checker') {
        const on = ((Math.floor(x / 8) + Math.floor(y / 8)) & 1) === 0;
        const v = on ? 225 : 28;
        r = v;
        g = v;
        b = v;
      } else if (mode === 'red') {
        r = 220;
        g = 30;
        b = 25;
      } else {
        r = 25;
        g = 40;
        b = 225;
      }
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = 255;
    }
  }
  return { width, height, data };
}

function makePhotoRecord(
  id: string,
  name: string,
  image: RawImageData,
  takenAt: number,
): PhotoRecord {
  const metrics = analyzePhotoQuality(image);
  const features = extractBurstFeatures(image);
  return {
    id,
    name,
    sizeBytes: 4_000_000,
    mimeType: 'image/jpeg',
    lastModified: takenAt,
    exif: { takenAt, width: image.width, height: image.height },
    metrics,
    dHashHex: features.dHashHex,
    colorHistogram: features.colorHistogram,
    stackId: '',
    isCrownPick: false,
    flag: 'unflagged',
    rating: 0,
  };
}

describe('Perceptual dHash & Burst Clustering Engine', () => {
  it('computes deterministic 16-char 64-bit dHash hex strings', () => {
    const img = makeGradientImage(72, 64, 'rtl');
    const a = computeDHash64(img);
    const b = computeDHash64(img);
    expect(a.hex).toHaveLength(16);
    expect(a.hash).toBe(b.hash);
    expect(a.hex).toBe(b.hex);
  });

  it('produces Hamming distance 0 for identical images and 64 for opposite horizontal gradients', () => {
    const ltr = computeDHash64(makeGradientImage(90, 80, 'ltr'));
    const rtl = computeDHash64(makeGradientImage(90, 80, 'rtl'));
    expect(hammingDistance64(ltr.hash, ltr.hash)).toBe(0);
    expect(hammingDistance64(ltr.hash, rtl.hash)).toBe(64);
  });

  it('computes exact 64-bit Hamming distance for known bitmasks (bigint and hex)', () => {
    expect(hammingDistance64(0n, 0xffffffffffffffffn)).toBe(64);
    expect(hammingDistance64('0000000000000000', '000000000000000f')).toBe(4);
    expect(hammingDistance64('f0f0f0f0f0f0f0f0', '0f0f0f0f0f0f0f0f')).toBe(64);
    expect(hammingDistance64('0000000000000001', '0000000000000003')).toBe(1);
  });

  it('preserves low dHash distance under exposure shift on the same scene', () => {
    const portrait = buildSampleGallerySession(180, 120).frames[0].image;
    const shifted = applyExposureShift(portrait, 0.7);
    const hBase = computeDHash64(portrait);
    const hShifted = computeDHash64(shifted);
    expect(hammingDistance64(hBase.hash, hShifted.hash)).toBeLessThanOrEqual(8);
  });

  it('computes L2-normalized color histograms and accurate cosine similarity', () => {
    const red = computeColorHistogram(makeGradientImage(64, 48, 'red'));
    const blue = computeColorHistogram(makeGradientImage(64, 48, 'blue'));
    expect(red).toHaveLength(48);
    expect(colorCosineSimilarity(red, red)).toBeCloseTo(1, 3);
    expect(colorCosineSimilarity(red, blue)).toBeLessThan(0.2);
  });

  it('clusters the 12-photo realistic sample gallery into exactly 3 burst stacks of 4', () => {
    const { photos, stacks } = buildSampleGallerySession(360, 240);
    expect(photos).toHaveLength(12);
    expect(stacks).toHaveLength(3);
    expect(stacks.map((s) => s.photoIds.length)).toEqual([4, 4, 4]);
  });

  it('automatically crowns the razor-sharp balanced frame #1 in every sample burst stack', () => {
    const { photos, stacks } = buildSampleGallerySession(360, 240);
    const crownNames = stacks.map(
      (s) => photos.find((p) => p.id === s.crownPhotoId)?.name,
    );
    expect(crownNames).toEqual([
      'SHIBUYA_0412.JPG',
      'GINZA_0882.JPG',
      'DOLOMITES_1203.JPG',
    ]);
    expect(photos.filter((p) => p.isCrownPick)).toHaveLength(3);
  });

  it('separates visually distinct shots even when taken 1 second apart', () => {
    const t0 = Date.UTC(2026, 5, 1, 10, 0, 0);
    const p1 = makePhotoRecord('1', 'IMG_01.JPG', makeGradientImage(96, 64, 'ltr'), t0);
    const p2 = makePhotoRecord('2', 'IMG_02.JPG', makeGradientImage(96, 64, 'rtl'), t0 + 1000);
    const { stacks } = clusterIntoBursts([p1, p2]);
    expect(stacks).toHaveLength(2);
  });

  it('separates different scenes taken minutes apart even if color tone overlaps', () => {
    const t0 = Date.UTC(2026, 5, 1, 10, 0, 0);
    const p1 = makePhotoRecord('1', 'A.JPG', makeGradientImage(96, 64, 'checker'), t0);
    const p2 = makePhotoRecord('2', 'B.JPG', makeGradientImage(96, 64, 'ltr'), t0 + 600_000);
    const { stacks } = clusterIntoBursts([p1, p2]);
    expect(stacks).toHaveLength(2);
  });

  it('handles empty and single-photo sessions gracefully', () => {
    expect(clusterIntoBursts([])).toEqual({ photos: [], stacks: [] });

    const single = makePhotoRecord(
      'solo',
      'SOLO_001.JPG',
      makeGradientImage(96, 64, 'checker'),
      Date.UTC(2026, 5, 1, 12, 0, 0),
    );
    const res = clusterIntoBursts([single]);
    expect(res.stacks).toHaveLength(1);
    expect(res.photos[0].isCrownPick).toBe(true);
    expect(res.stacks[0].crownPhotoId).toBe('solo');
  });
});
