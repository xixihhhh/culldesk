import type { RawImageData } from './types';

export const DEFAULT_HIGHLIGHT_THRESHOLD = 252;
export const DEFAULT_SHADOW_THRESHOLD = 3;

/** Crisp Leica-darkroom vermilion (#EF4444) for blown highlights (>= 252). */
export const BLOWN_OVERLAY_RGBA: readonly [number, number, number, number] = [239, 68, 68, 224];

/** Crisp steel-blue (#4A90E2) for crushed shadows (<= 3). */
export const CRUSHED_OVERLAY_RGBA: readonly [number, number, number, number] = [74, 144, 226, 224];

export interface ClippingMaskOptions {
  highlightThreshold?: number;
  shadowThreshold?: number;
}

export interface ClippingMaskResult {
  width: number;
  height: number;
  maskRgba: Uint8ClampedArray;
  blownPixels: number;
  crushedPixels: number;
  totalPixels: number;
  blownPct: number;
  crushedPct: number;
  highlightThreshold: number;
  shadowThreshold: number;
}

/**
 * Computes a pixel-exact Exposure Clipping Overlay ("Blinkies") RGBA mask:
 * - Blown highlights (any RGB channel >= highlightThreshold, default 252) -> Vermilion
 * - Crushed shadows (all RGB channels <= shadowThreshold, default 3) -> Steel-Blue
 * - Midtones -> Transparent (0, 0, 0, 0)
 */
export function computeClippingMask(
  image: RawImageData,
  options: ClippingMaskOptions = {},
): ClippingMaskResult {
  const highlightThreshold = Math.max(
    1,
    Math.min(255, Math.round(options.highlightThreshold ?? DEFAULT_HIGHLIGHT_THRESHOLD)),
  );
  const shadowThreshold = Math.max(
    0,
    Math.min(254, Math.round(options.shadowThreshold ?? DEFAULT_SHADOW_THRESHOLD)),
  );

  const { width, height, data } = image;
  const totalPixels = Math.max(0, width * height);
  const maskRgba = new Uint8ClampedArray(totalPixels * 4);

  let blownPixels = 0;
  let crushedPixels = 0;

  for (let i = 0, p = 0; i < totalPixels; i++, p += 4) {
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];

    if (r >= highlightThreshold || g >= highlightThreshold || b >= highlightThreshold) {
      maskRgba[p] = BLOWN_OVERLAY_RGBA[0];
      maskRgba[p + 1] = BLOWN_OVERLAY_RGBA[1];
      maskRgba[p + 2] = BLOWN_OVERLAY_RGBA[2];
      maskRgba[p + 3] = BLOWN_OVERLAY_RGBA[3];
      blownPixels++;
    } else if (r <= shadowThreshold && g <= shadowThreshold && b <= shadowThreshold) {
      maskRgba[p] = CRUSHED_OVERLAY_RGBA[0];
      maskRgba[p + 1] = CRUSHED_OVERLAY_RGBA[1];
      maskRgba[p + 2] = CRUSHED_OVERLAY_RGBA[2];
      maskRgba[p + 3] = CRUSHED_OVERLAY_RGBA[3];
      crushedPixels++;
    }
  }

  const denom = Math.max(1, totalPixels);
  return {
    width,
    height,
    maskRgba,
    blownPixels,
    crushedPixels,
    totalPixels,
    blownPct: Number(((blownPixels / denom) * 100).toFixed(2)),
    crushedPct: Number(((crushedPixels / denom) * 100).toFixed(2)),
    highlightThreshold,
    shadowThreshold,
  };
}
