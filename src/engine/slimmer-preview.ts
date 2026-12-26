import type { RawImageData } from './types';

export type SlimmerQualityGrade = 'lossless-visual' | 'high' | 'balanced' | 'aggressive';

export interface SplitPreviewMetrics {
  originalBytes: number;
  compressedBytes: number;
  savedBytes: number;
  savedPct: number;
  psnrDb: number;
  qualityGrade: SlimmerQualityGrade;
}

export function clampSplitPosition(pct: number): number {
  if (!Number.isFinite(pct)) return 50;
  return Math.max(5, Math.min(95, Math.round(pct * 10) / 10));
}

/**
 * Computes Peak Signal-to-Noise Ratio (dB) between two equal-dimension RGBA images.
 * Higher dB = closer to bit-identical original (>40 dB is visually lossless).
 */
export function computePsnrDb(original: RawImageData, compressed: RawImageData): number {
  const w = Math.min(original.width, compressed.width);
  const h = Math.min(original.height, compressed.height);
  if (w <= 0 || h <= 0) return 0;

  let sse = 0;
  let samples = 0;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idxA = (y * original.width + x) * 4;
      const idxB = (y * compressed.width + x) * 4;
      const dr = original.data[idxA] - compressed.data[idxB];
      const dg = original.data[idxA + 1] - compressed.data[idxB + 1];
      const db = original.data[idxA + 2] - compressed.data[idxB + 2];
      sse += dr * dr + dg * dg + db * db;
      samples += 3;
    }
  }

  if (samples === 0) return 0;
  const mse = sse / samples;
  if (mse <= 1e-9) return 99.9;
  const psnr = 10 * Math.log10((255 * 255) / mse);
  return Number(Math.max(0, Math.min(99.9, psnr)).toFixed(1));
}

export function computeSplitPreviewMetrics(
  originalBytes: number,
  compressedBytes: number,
  psnrDb: number,
): SplitPreviewMetrics {
  const safeOrig = Math.max(0, Math.round(originalBytes));
  const safeComp = Math.max(0, Math.round(compressedBytes));
  const savedBytes = Math.max(0, safeOrig - safeComp);
  const savedPct = safeOrig > 0 ? Number(((savedBytes / safeOrig) * 100).toFixed(1)) : 0;

  let qualityGrade: SlimmerQualityGrade = 'aggressive';
  if (psnrDb >= 40) qualityGrade = 'lossless-visual';
  else if (psnrDb >= 36) qualityGrade = 'high';
  else if (psnrDb >= 32) qualityGrade = 'balanced';

  return {
    originalBytes: safeOrig,
    compressedBytes: safeComp,
    savedBytes,
    savedPct,
    psnrDb: Number(psnrDb.toFixed(1)),
    qualityGrade,
  };
}
