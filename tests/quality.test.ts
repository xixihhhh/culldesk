import { describe, expect, it } from 'vitest';
import {
  analyzeExposure,
  analyzePhotoQuality,
  applyExposureShift,
  applyGaussianBlur,
  applyMotionBlur,
  downscaleForAnalysis,
} from '../src/engine/quality';
import { generateSampleBurstFrames } from '../src/engine/samples';
import type { RawImageData } from '../src/engine/types';

function makeHighFreqDetailImage(width = 192, height = 128): RawImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const grid =
        ((x % 6 === 0 || y % 6 === 0) ? 215 : 42) +
        ((x + y) % 5 === 0 ? 25 : -10);
      const v = Math.max(20, Math.min(235, grid));
      data[idx] = v;
      data[idx + 1] = v;
      data[idx + 2] = v;
      data[idx + 3] = 255;
    }
  }
  return { width, height, data };
}

function makeSolidImage(width: number, height: number, r: number, g: number, b: number): RawImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = 255;
  }
  return { width, height, data };
}

describe('Multi-Metric Optical Quality & Sharpness Scorer', () => {
  it('mathematically ranks sharp image strictly above progressive Gaussian defocus blur', () => {
    const sharp = makeHighFreqDetailImage();
    const mildBlur = applyGaussianBlur(sharp, 2);
    const mediumBlur = applyGaussianBlur(sharp, 4);
    const heavyBlur = applyGaussianBlur(sharp, 7);

    const mSharp = analyzePhotoQuality(sharp);
    const mMild = analyzePhotoQuality(mildBlur);
    const mMed = analyzePhotoQuality(mediumBlur);
    const mHeavy = analyzePhotoQuality(heavyBlur);

    expect(mSharp.globalLaplacian).toBeGreaterThan(mMild.globalLaplacian);
    expect(mMild.globalLaplacian).toBeGreaterThan(mMed.globalLaplacian);
    expect(mMed.globalLaplacian).toBeGreaterThan(mHeavy.globalLaplacian);

    expect(mSharp.sharpnessScore).toBeGreaterThan(mMild.sharpnessScore);
    expect(mMild.sharpnessScore).toBeGreaterThan(mHeavy.sharpnessScore);
    expect(mSharp.tenengradScore).toBeGreaterThan(mMed.tenengradScore);
  });

  it('strictly ranks razor-sharp portrait burst winner above motion-blur, soft-focus, and blown-highlight frames', () => {
    const frames = generateSampleBurstFrames(360, 240).slice(0, 4);
    const [sharp, motion, soft, blown] = frames.map((f) => analyzePhotoQuality(f.image));

    expect(sharp.compositeScore).toBeGreaterThan(motion.compositeScore + 15);
    expect(sharp.compositeScore).toBeGreaterThan(soft.compositeScore + 15);
    expect(sharp.compositeScore).toBeGreaterThan(blown.compositeScore + 10);

    expect(sharp.subjectLaplacian).toBeGreaterThan(motion.subjectLaplacian * 2);
    expect(sharp.subjectLaplacian).toBeGreaterThan(soft.subjectLaplacian * 2);
  });

  it('detects directional motion blur smear and flags motion-blur issue', () => {
    const sharp = makeHighFreqDetailImage();
    const motion = applyMotionBlur(sharp, 15, 0);
    const metrics = analyzePhotoQuality(motion);

    expect(metrics.directionalRatio).toBeGreaterThan(1.75);
    expect(metrics.sharpnessScore).toBeLessThan(analyzePhotoQuality(sharp).sharpnessScore);
    expect(metrics.issues).toContain('motion-blur');
  });

  it('flags isotropic heavy Gaussian defocus as soft-focus', () => {
    const sharp = makeHighFreqDetailImage();
    const defocused = applyGaussianBlur(sharp, 6);
    const metrics = analyzePhotoQuality(defocused);

    expect(metrics.issues).toContain('soft-focus');
    expect(metrics.compositeScore).toBeLessThan(analyzePhotoQuality(sharp).compositeScore);
  });

  it('audits severely overexposed frames and reports exact blown highlights %', () => {
    const blown = makeSolidImage(64, 48, 252, 251, 250);
    const { exposure } = analyzeExposure(blown);
    expect(exposure.blownHighlightsPct).toBeGreaterThan(95);
    expect(exposure.status).toBe('overexposed');

    const sharp = makeHighFreqDetailImage();
    const over = applyExposureShift(sharp, 2.5);
    const overMetrics = analyzePhotoQuality(over);
    expect(overMetrics.exposure.status).toBe('overexposed');
    expect(overMetrics.issues).toContain('overexposed');
  });

  it('audits severely underexposed frames and reports exact crushed shadows %', () => {
    const crushed = makeSolidImage(64, 48, 4, 5, 6);
    const { exposure } = analyzeExposure(crushed);
    expect(exposure.crushedShadowsPct).toBeGreaterThan(95);
    expect(exposure.status).toBe('underexposed');

    const sharp = makeHighFreqDetailImage();
    const under = applyExposureShift(sharp, -2.5);
    const underMetrics = analyzePhotoQuality(under);
    expect(underMetrics.exposure.status).toBe('underexposed');
    expect(underMetrics.issues).toContain('underexposed');
  });

  it('produces valid normalized 256-bin RGB + Luminance histograms', () => {
    const frames = generateSampleBurstFrames(240, 160);
    const metrics = analyzePhotoQuality(frames[0].image);
    expect(metrics.histogram.luma).toHaveLength(256);
    expect(metrics.histogram.red).toHaveLength(256);
    expect(metrics.histogram.green).toHaveLength(256);
    expect(metrics.histogram.blue).toHaveLength(256);
    expect(Math.max(...metrics.histogram.luma)).toBeLessThanOrEqual(1);
    expect(Math.min(...metrics.histogram.luma)).toBeGreaterThanOrEqual(0);
  });

  it('detects portrait skin/eye focal zone on the Street Portrait sample scene', () => {
    const portrait = generateSampleBurstFrames(360, 240)[0];
    const metrics = analyzePhotoQuality(portrait.image);
    expect(metrics.focalPoint.regionType).toBe('portrait');
    expect(metrics.focalPoint.x).toBeGreaterThan(0.35);
    expect(metrics.focalPoint.x).toBeLessThan(0.65);
    expect(metrics.focalPoint.y).toBeGreaterThan(0.2);
    expect(metrics.focalPoint.y).toBeLessThan(0.5);
  });

  it('downscales oversized buffers cleanly while leaving smaller images untouched', () => {
    const small = makeHighFreqDetailImage(200, 100);
    expect(downscaleForAnalysis(small, 960)).toBe(small);

    const large = makeHighFreqDetailImage(1200, 600);
    const scaled = downscaleForAnalysis(large, 600);
    expect(scaled.width).toBe(600);
    expect(scaled.height).toBe(300);
    expect(scaled.data.length).toBe(600 * 300 * 4);
  });

  it('computes higher composite score for Tokyo Night sharp frame vs shake, underexposed, and soft frames', () => {
    const frames = generateSampleBurstFrames(360, 240).slice(4, 8);
    const [shake, sharp, under, soft] = frames.map((f) => analyzePhotoQuality(f.image));
    expect(sharp.compositeScore).toBeGreaterThan(shake.compositeScore + 10);
    expect(sharp.compositeScore).toBeGreaterThan(under.compositeScore + 10);
    expect(sharp.compositeScore).toBeGreaterThan(soft.compositeScore + 10);
  });

  it('computes higher composite score for Golden Alpine sharp frame vs soft, blown sky, and wind blur', () => {
    const frames = generateSampleBurstFrames(360, 240).slice(8, 12);
    const [soft, blown, sharp, wind] = frames.map((f) => analyzePhotoQuality(f.image));
    expect(sharp.compositeScore).toBeGreaterThan(soft.compositeScore + 10);
    expect(sharp.compositeScore).toBeGreaterThan(blown.compositeScore + 10);
    expect(sharp.compositeScore).toBeGreaterThan(wind.compositeScore + 10);
  });
});
