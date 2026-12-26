import type {
  ExposureAudit,
  ExposureStatus,
  FocalPoint,
  HistogramSummary,
  QualityIssue,
  QualityMetrics,
  RawImageData,
} from './types';

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/**
 * Downsample RGBA image cleanly using box-averaging when exceeding maxLongEdge.
 * Preserves local sharpness structure while bounding compute time for 24-60MP files.
 */
export function downscaleForAnalysis(
  image: RawImageData,
  maxLongEdge = 960,
): RawImageData {
  const { width, height, data } = image;
  const longEdge = Math.max(width, height);
  if (longEdge <= maxLongEdge || maxLongEdge <= 0) {
    return image;
  }

  const scale = maxLongEdge / longEdge;
  const targetW = Math.max(16, Math.round(width * scale));
  const targetH = Math.max(16, Math.round(height * scale));
  const out = new Uint8ClampedArray(targetW * targetH * 4);

  const ratioX = width / targetW;
  const ratioY = height / targetH;

  for (let ty = 0; ty < targetH; ty++) {
    const sy0 = Math.floor(ty * ratioY);
    const sy1 = Math.min(height, Math.max(sy0 + 1, Math.ceil((ty + 1) * ratioY)));
    for (let tx = 0; tx < targetW; tx++) {
      const sx0 = Math.floor(tx * ratioX);
      const sx1 = Math.min(width, Math.max(sx0 + 1, Math.ceil((tx + 1) * ratioX)));
      let r = 0;
      let g = 0;
      let b = 0;
      let count = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        let rowOffset = (sy * width + sx0) * 4;
        for (let sx = sx0; sx < sx1; sx++) {
          r += data[rowOffset];
          g += data[rowOffset + 1];
          b += data[rowOffset + 2];
          rowOffset += 4;
          count++;
        }
      }
      const dst = (ty * targetW + tx) * 4;
      const inv = count > 0 ? 1 / count : 1;
      out[dst] = Math.round(r * inv);
      out[dst + 1] = Math.round(g * inv);
      out[dst + 2] = Math.round(b * inv);
      out[dst + 3] = 255;
    }
  }

  return { width: targetW, height: targetH, data: out };
}

/**
 * Convert RGBA pixel buffer to Float32 grayscale luminance array (Rec.601).
 */
export function extractLuminance(image: RawImageData): Float32Array {
  const { width, height, data } = image;
  const n = width * height;
  const luma = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    luma[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  }
  return luma;
}

/**
 * Compute exact 256-bin RGB + Luminance histogram and Exposure/Dynamic Range Audit.
 */
export function analyzeExposure(
  image: RawImageData,
  luma?: Float32Array,
): { exposure: ExposureAudit; histogram: HistogramSummary } {
  const { width, height, data } = image;
  const n = Math.max(1, width * height);
  const lum = luma ?? extractLuminance(image);

  const lumaBins = new Uint32Array(256);
  const rBins = new Uint32Array(256);
  const gBins = new Uint32Array(256);
  const bBins = new Uint32Array(256);

  let sumLuma = 0;
  let blownCount = 0;
  let crushedCount = 0;

  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const y = lum[i];
    const yBin = clamp(Math.round(y), 0, 255);

    lumaBins[yBin]++;
    rBins[r]++;
    gBins[g]++;
    bBins[b]++;
    sumLuma += y;

    if (y >= 244 || (r >= 252 && g >= 252 && b >= 252)) {
      blownCount++;
    }
    if (y <= 12) {
      crushedCount++;
    }
  }

  const meanLuma = sumLuma / n;
  const blownHighlightsPct = (blownCount / n) * 100;
  const crushedShadowsPct = (crushedCount / n) * 100;

  // Compute 5th and 95th percentile spread for dynamic range utilization
  let acc = 0;
  let p05 = 0;
  let p95 = 255;
  const target05 = n * 0.05;
  const target95 = n * 0.95;
  for (let i = 0; i < 256; i++) {
    acc += lumaBins[i];
    if (acc >= target05 && p05 === 0) {
      p05 = i;
    }
    if (acc >= target95) {
      p95 = i;
      break;
    }
  }
  const spread = Math.max(0, p95 - p05); // ideal photographic tonal spread ~130-225

  // Exposure balance score (ideal mean luma ~70-175, low clipping, rich tonal spread)
  let exposureScore = 100;
  if (meanLuma > 175) {
    exposureScore -= (meanLuma - 175) * 1.15;
  } else if (meanLuma < 62) {
    exposureScore -= (62 - meanLuma) * 1.1;
  }
  exposureScore -= Math.max(0, blownHighlightsPct - 2.5) * 2.4;
  exposureScore -= Math.max(0, crushedShadowsPct - 12) * 1.15;
  if (spread < 95) {
    exposureScore -= (95 - spread) * 0.45;
  }
  const dynamicRangeScore = Math.round(clamp(exposureScore, 0, 100));

  let status: ExposureStatus = 'balanced';
  if (blownHighlightsPct >= 14 || meanLuma >= 198) {
    status = 'overexposed';
  } else if (crushedShadowsPct >= 38 || meanLuma <= 38) {
    status = 'underexposed';
  } else if (blownHighlightsPct >= 7 || crushedShadowsPct >= 24) {
    status = 'clipped';
  }

  // Normalize histogram bins smoothly for UI rendering (ignore extreme 0/255 spike scaling distortion)
  let maxLumaBin = 1;
  let maxRgbBin = 1;
  for (let i = 2; i < 254; i++) {
    if (lumaBins[i] > maxLumaBin) maxLumaBin = lumaBins[i];
    if (rBins[i] > maxRgbBin) maxRgbBin = rBins[i];
    if (gBins[i] > maxRgbBin) maxRgbBin = gBins[i];
    if (bBins[i] > maxRgbBin) maxRgbBin = bBins[i];
  }
  // Fallback if image is purely clipped black/white
  if (maxLumaBin <= 1) {
    maxLumaBin = Math.max(1, lumaBins[0], lumaBins[255]);
  }
  if (maxRgbBin <= 1) {
    maxRgbBin = Math.max(1, rBins[0], rBins[255], gBins[0], gBins[255], bBins[0], bBins[255]);
  }

  const histogram: HistogramSummary = {
    luma: Array.from(lumaBins, (v) => Number(Math.min(1, v / maxLumaBin).toFixed(4))),
    red: Array.from(rBins, (v) => Number(Math.min(1, v / maxRgbBin).toFixed(4))),
    green: Array.from(gBins, (v) => Number(Math.min(1, v / maxRgbBin).toFixed(4))),
    blue: Array.from(bBins, (v) => Number(Math.min(1, v / maxRgbBin).toFixed(4))),
  };

  return {
    exposure: {
      meanLuma: Number(meanLuma.toFixed(1)),
      blownHighlightsPct: Number(blownHighlightsPct.toFixed(1)),
      crushedShadowsPct: Number(crushedShadowsPct.toFixed(1)),
      dynamicRangeScore,
      status,
    },
    histogram,
  };
}

/**
 * Detect primary subject / portrait focal point (with upper-third eye-line weighting).
 * Uses YCbCr skin-tone chrominance clustering + local Sobel gradient saliency + rule-of-thirds prior.
 */
export function detectFocalPoint(image: RawImageData, luma: Float32Array): FocalPoint {
  const { width, height, data } = image;
  if (width < 12 || height < 12) {
    return {
      x: 0.5,
      y: 0.42,
      confidence: 0.5,
      regionType: 'center',
      box: { x: 0.25, y: 0.2, w: 0.5, h: 0.55 },
    };
  }

  const cols = 12;
  const rows = 9;
  const skinScores = new Float32Array(cols * rows);
  const edgeScores = new Float32Array(cols * rows);
  let totalSkinPixels = 0;

  for (let gy = 0; gy < rows; gy++) {
    const y0 = Math.max(1, Math.floor((gy * height) / rows));
    const y1 = Math.min(height - 1, Math.floor(((gy + 1) * height) / rows));
    for (let gx = 0; gx < cols; gx++) {
      const x0 = Math.max(1, Math.floor((gx * width) / cols));
      const x1 = Math.min(width - 1, Math.floor(((gx + 1) * width) / cols));

      let skinCount = 0;
      let edgeSum = 0;
      let count = 0;

      // Stride 2 for fast O(N/4) saliency grid
      for (let y = y0; y < y1; y += 2) {
        for (let x = x0; x < x1; x += 2) {
          const idx = y * width + x;
          const p = idx * 4;
          const r = data[p];
          const g = data[p + 1];
          const b = data[p + 2];

          // YCbCr skin tone band (robust across diverse lighting & skin tones)
          const yVal = luma[idx];
          const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
          const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
          if (
            yVal > 52 &&
            yVal < 238 &&
            cb >= 77 &&
            cb <= 127 &&
            cr >= 133 &&
            cr <= 174 &&
            r > g * 1.03 &&
            r > b * 1.08
          ) {
            skinCount++;
          }

          const gxVal =
            luma[idx + 1] - luma[idx - 1];
          const gyVal =
            luma[idx + width] - luma[idx - width];
          edgeSum += Math.abs(gxVal) + Math.abs(gyVal);
          count++;
        }
      }

      const cellIdx = gy * cols + gx;
      const skinRatio = count > 0 ? skinCount / count : 0;
      skinScores[cellIdx] = skinRatio;
      edgeScores[cellIdx] = count > 0 ? edgeSum / count : 0;
      totalSkinPixels += skinCount;
    }
  }

  // Check if a coherent portrait/face region exists in the central-upper area
  let bestPortraitWeight = 0;
  let portraitSumX = 0;
  let portraitSumY = 0;
  let portraitWeightTotal = 0;
  let minSkinX = 1;
  let maxSkinX = 0;
  let minSkinY = 1;
  let maxSkinY = 0;

  for (let gy = 1; gy < rows - 1; gy++) {
    for (let gx = 2; gx < cols - 2; gx++) {
      const idx = gy * cols + gx;
      const skin = skinScores[idx];
      if (skin > 0.14) {
        const cx = (gx + 0.5) / cols;
        const cy = (gy + 0.5) / rows;
        // Portrait prior favors center-horizontal and upper-middle vertical band
        const prior = Math.exp(-(((cx - 0.5) ** 2) / 0.12 + ((cy - 0.42) ** 2) / 0.14));
        const w = skin * prior * (1 + edgeScores[idx] * 0.025);
        portraitSumX += cx * w;
        portraitSumY += cy * w;
        portraitWeightTotal += w;
        if (w > bestPortraitWeight) bestPortraitWeight = w;
        if (cx < minSkinX) minSkinX = cx;
        if (cx > maxSkinX) maxSkinX = cx;
        if (cy < minSkinY) minSkinY = cy;
        if (cy > maxSkinY) maxSkinY = cy;
      }
    }
  }

  const sampledTotal = (width * height) / 4;
  const globalSkinFraction = totalSkinPixels / Math.max(1, sampledTotal);

  // Exclude high-contrast sharp architectural window grids (which have extreme hard cell edges)
  let avgSkinCellEdge = 0;
  let skinCellCount = 0;
  for (let gy = 1; gy < rows - 1; gy++) {
    for (let gx = 2; gx < cols - 2; gx++) {
      const idx = gy * cols + gx;
      if (skinScores[idx] > 0.14) {
        avgSkinCellEdge += edgeScores[idx];
        skinCellCount++;
      }
    }
  }
  avgSkinCellEdge = skinCellCount > 0 ? avgSkinCellEdge / skinCellCount : 0;

  if (
    portraitWeightTotal > 0.35 &&
    bestPortraitWeight > 0.14 &&
    globalSkinFraction > 0.015 &&
    globalSkinFraction < 0.55 &&
    avgSkinCellEdge < 34
  ) {
    const faceCx = clamp(portraitSumX / portraitWeightTotal, 0.18, 0.82);
    const faceCy = clamp(portraitSumY / portraitWeightTotal, 0.18, 0.72);
    // Eyes live in the upper-third of the detected face/head skin cluster
    const boxW = clamp(Math.max(0.24, maxSkinX - minSkinX + 0.12), 0.24, 0.55);
    const boxH = clamp(Math.max(0.28, maxSkinY - minSkinY + 0.14), 0.28, 0.62);
    const eyeY = clamp(minSkinY + (maxSkinY - minSkinY) * 0.34, 0.18, faceCy);
    return {
      x: Number(faceCx.toFixed(3)),
      y: Number(eyeY.toFixed(3)),
      confidence: Number(clamp(0.65 + bestPortraitWeight * 0.5, 0.65, 0.98).toFixed(2)),
      regionType: 'portrait',
      box: {
        x: Number(clamp(faceCx - boxW / 2, 0.05, 1 - boxW).toFixed(3)),
        y: Number(clamp(eyeY - boxH * 0.35, 0.04, 1 - boxH).toFixed(3)),
        w: Number(boxW.toFixed(3)),
        h: Number(boxH.toFixed(3)),
      },
    };
  }

  // Otherwise locate the highest-detail salient subject region using edge energy + rule-of-thirds prior
  let bestScore = -1;
  let bestGx = Math.floor(cols / 2);
  let bestGy = Math.floor(rows / 2);
  let totalEdge = 0;

  for (let gy = 1; gy < rows - 1; gy++) {
    for (let gx = 1; gx < cols - 1; gx++) {
      const idx = gy * cols + gx;
      const e = edgeScores[idx];
      totalEdge += e;
      const cx = (gx + 0.5) / cols;
      const cy = (gy + 0.5) / rows;
      const centerPrior = Math.exp(-(((cx - 0.5) ** 2) / 0.22 + ((cy - 0.46) ** 2) / 0.22));
      const score = e * (0.45 + 0.55 * centerPrior);
      if (score > bestScore) {
        bestScore = score;
        bestGx = gx;
        bestGy = gy;
      }
    }
  }

  const avgEdge = totalEdge / Math.max(1, (cols - 2) * (rows - 2));
  const fx = clamp((bestGx + 0.5) / cols, 0.16, 0.84);
  const fy = clamp((bestGy + 0.5) / rows, 0.16, 0.84);

  if (avgEdge > 2.5 && bestScore > avgEdge * 0.85) {
    const boxW = 0.42;
    const boxH = 0.44;
    return {
      x: Number(fx.toFixed(3)),
      y: Number(fy.toFixed(3)),
      confidence: Number(clamp(0.55 + Math.min(0.4, bestScore / (avgEdge * 4 + 1)), 0.55, 0.95).toFixed(2)),
      regionType: 'subject',
      box: {
        x: Number(clamp(fx - boxW / 2, 0.04, 1 - boxW).toFixed(3)),
        y: Number(clamp(fy - boxH / 2, 0.04, 1 - boxH).toFixed(3)),
        w: boxW,
        h: boxH,
      },
    };
  }

  return {
    x: 0.5,
    y: 0.46,
    confidence: 0.45,
    regionType: 'center',
    box: { x: 0.25, y: 0.22, w: 0.5, h: 0.52 },
  };
}

/**
 * Compute Laplacian variance, directional Laplacian variance (for motion-blur detection),
 * Tenengrad (Sobel) gradient energy, and local micro-contrast inside a bounding rectangle.
 */
export function computeRegionSharpness(
  luma: Float32Array,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): {
  laplacianVariance: number;
  tenengradEnergy: number;
  microContrast: number;
  directionalRatio: number;
} {
  const sx = Math.max(1, Math.floor(x0));
  const sy = Math.max(1, Math.floor(y0));
  const ex = Math.min(width - 1, Math.ceil(x1));
  const ey = Math.min(height - 1, Math.ceil(y1));

  let lapSum = 0;
  let lapSqSum = 0;
  let lapXSqSum = 0;
  let lapYSqSum = 0;
  let sobelEnergySum = 0;
  let contrastSum = 0;
  let count = 0;

  for (let y = sy; y < ey; y++) {
    const row = y * width;
    const rowUp = row - width;
    const rowDn = row + width;
    for (let x = sx; x < ex; x++) {
      const c = luma[row + x];
      const l = luma[row + x - 1];
      const r = luma[row + x + 1];
      const u = luma[rowUp + x];
      const d = luma[rowDn + x];

      // Clipping suppression: blown-out highlight boundaries produce artificial step edges
      const isClipped = c >= 246 || l >= 248 || r >= 248 || u >= 248 || d >= 248;
      const damp = isClipped ? 0.15 : 1;

      // 4-neighbor Laplacian + split X/Y second derivatives
      const lx = (l + r - 2 * c) * damp;
      const ly = (u + d - 2 * c) * damp;
      const lap = lx + ly;

      lapSum += lap;
      lapSqSum += lap * lap;
      lapXSqSum += lx * lx;
      lapYSqSum += ly * ly;

      // 3x3 Sobel gradients (Tenengrad)
      const ul = luma[rowUp + x - 1];
      const ur = luma[rowUp + x + 1];
      const dl = luma[rowDn + x - 1];
      const dr = luma[rowDn + x + 1];

      const gx = (-ul + ur - 2 * l + 2 * r - dl + dr) * damp;
      const gy = (-ul - 2 * u - ur + dl + 2 * d + dr) * damp;
      sobelEnergySum += gx * gx + gy * gy;

      // Local micro-contrast (max - min in 3x3 neighborhood)
      const localMin = Math.min(c, l, r, u, d, ul, ur, dl, dr);
      const localMax = Math.max(c, l, r, u, d, ul, ur, dl, dr);
      contrastSum += (localMax - localMin) * damp;

      count++;
    }
  }

  if (count === 0) {
    return {
      laplacianVariance: 0,
      tenengradEnergy: 0,
      microContrast: 0,
      directionalRatio: 1,
    };
  }

  const meanLap = lapSum / count;
  const rawLaplacianVariance = Math.max(0, lapSqSum / count - meanLap * meanLap);
  const tenengradEnergy = sobelEnergySum / count;
  const microContrast = contrastSum / count;

  const meanLx = lapXSqSum / count + 0.25;
  const meanLy = lapYSqSum / count + 0.25;
  const directionalRatio = Math.max(meanLx / meanLy, meanLy / meanLx);

  // Penalize severely anisotropic directional smear (motion blur wipes out edges along motion vector
  // while leaving orthogonal edges artificially sharp) using geometric mean damping.
  const geometricAxisEnergy = 2 * Math.sqrt(meanLx * meanLy);
  const laplacianVariance =
    directionalRatio > 2.2
      ? Math.min(rawLaplacianVariance, geometricAxisEnergy * (2.2 / directionalRatio))
      : rawLaplacianVariance;

  return {
    laplacianVariance,
    tenengradEnergy,
    microContrast,
    directionalRatio,
  };
}

function normalizeLaplacianScore(variance: number): number {
  if (variance <= 0) return 0;
  // Smooth perceptually calibrated logarithmic mapping:
  // var=8 -> ~11, var=25 -> ~24, var=65 -> ~39, var=180 -> ~58, var=480 -> ~78, var=1200+ -> ~96-100
  const scaled = Math.log1p(variance / 10) / Math.log1p(125);
  return Math.round(clamp(scaled * 100, 0, 100));
}

function normalizeTenengradScore(energy: number): number {
  if (energy <= 0) return 0;
  // Sobel gradient squared mean: crisp edges ~4000-45000, blurred ~150-1500
  const scaled = Math.log1p(energy / 160) / Math.log1p(220);
  return Math.round(clamp(scaled * 100, 0, 100));
}

function normalizeMicroContrastScore(meanRange: number): number {
  if (meanRange <= 0) return 0;
  // Mean 3x3 local contrast range: flat ~3-8, soft ~10-18, crisp ~24-58+
  const scaled = Math.log1p(meanRange / 3.5) / Math.log1p(14.5);
  return Math.round(clamp(scaled * 100, 0, 100));
}

/**
 * Full deterministic Multi-Metric Optical Quality & Sharpness Scorer.
 * Computes global & subject/portrait-weighted Laplacian variance, Tenengrad Sobel crispness,
 * micro-contrast, 256-bin exposure/dynamic-range audit, focal point detection, and 0-100 Crown Pick score.
 */
export function analyzePhotoQuality(rawImage: RawImageData): QualityMetrics {
  const image = downscaleForAnalysis(rawImage, 960);
  const { width, height } = image;
  const luma = extractLuminance(image);

  const { exposure, histogram } = analyzeExposure(image, luma);
  const focalPoint = detectFocalPoint(image, luma);

  const globalStats = computeRegionSharpness(luma, width, height, 1, 1, width - 1, height - 1);

  const bx0 = Math.max(1, Math.floor(focalPoint.box.x * width));
  const by0 = Math.max(1, Math.floor(focalPoint.box.y * height));
  const bx1 = Math.min(width - 1, Math.ceil((focalPoint.box.x + focalPoint.box.w) * width));
  const by1 = Math.min(height - 1, Math.ceil((focalPoint.box.y + focalPoint.box.h) * height));

  const subjectStats = computeRegionSharpness(luma, width, height, bx0, by0, bx1, by1);

  // Upper-third eye/detail focus boost inside detected portrait/subject region
  const eyeY1 = Math.min(by1, Math.max(by0 + 4, by0 + Math.round((by1 - by0) * 0.55)));
  const eyeStats = computeRegionSharpness(luma, width, height, bx0, by0, bx1, eyeY1);

  const weightedSubjectLap =
    focalPoint.regionType === 'portrait'
      ? subjectStats.laplacianVariance * 0.5 + eyeStats.laplacianVariance * 0.5
      : subjectStats.laplacianVariance * 0.72 + globalStats.laplacianVariance * 0.28;

  const weightedTenengrad =
    focalPoint.regionType === 'portrait'
      ? subjectStats.tenengradEnergy * 0.55 + eyeStats.tenengradEnergy * 0.45
      : subjectStats.tenengradEnergy * 0.7 + globalStats.tenengradEnergy * 0.3;

  const globalSharpScore = normalizeLaplacianScore(globalStats.laplacianVariance);
  const subjectSharpScore = normalizeLaplacianScore(weightedSubjectLap);
  const sharpnessScore = Math.round(subjectSharpScore * 0.76 + globalSharpScore * 0.24);
  const tenengradScore = normalizeTenengradScore(weightedTenengrad);
  const microContrastScore = normalizeMicroContrastScore(
    subjectStats.microContrast * 0.7 + globalStats.microContrast * 0.3,
  );

  const issues: QualityIssue[] = [];
  const directionalRatio = Number(
    Math.max(subjectStats.directionalRatio, globalStats.directionalRatio).toFixed(2),
  );

  // Prioritize explicit exposure clipping/crushing defects first
  if (exposure.status === 'overexposed') {
    issues.push('overexposed');
  } else if (exposure.status === 'underexposed') {
    issues.push('underexposed');
  }

  // Only label blur defects when exposure isn't the sole root cause of dark gradient loss
  if (exposure.status !== 'underexposed' && exposure.status !== 'overexposed') {
    if (sharpnessScore < 48 || tenengradScore < 44) {
      if (directionalRatio >= 2.35) {
        issues.push('motion-blur');
      } else {
        issues.push('soft-focus');
      }
    } else if (directionalRatio >= 2.6 && sharpnessScore < 82) {
      issues.push('motion-blur');
    }
  }
  if (microContrastScore < 32 && issues.length === 0) {
    issues.push('flat-contrast');
  }

  // Weighted Composite Crown Pick Score (0-100)
  let composite =
    subjectSharpScore * 0.42 +
    globalSharpScore * 0.12 +
    tenengradScore * 0.20 +
    microContrastScore * 0.10 +
    exposure.dynamicRangeScore * 0.16;

  // Explicit optical defect penalties so blown or blurred frames never outscore a sharp balanced frame
  if (exposure.status === 'overexposed') {
    composite -= Math.min(28, 12 + exposure.blownHighlightsPct * 0.45);
  } else if (exposure.status === 'underexposed') {
    composite -= Math.min(26, 10 + exposure.crushedShadowsPct * 0.28);
  }
  if (issues.includes('motion-blur')) {
    composite -= 10;
  } else if (issues.includes('soft-focus')) {
    composite -= 7;
  }

  const compositeScore = Math.round(clamp(composite, 0, 100));

  return {
    globalLaplacian: Number(globalStats.laplacianVariance.toFixed(1)),
    subjectLaplacian: Number(weightedSubjectLap.toFixed(1)),
    sharpnessScore,
    tenengradScore,
    microContrastScore,
    directionalRatio,
    exposure,
    focalPoint,
    compositeScore,
    issues,
    histogram,
  };
}

/**
 * Deterministic separable Gaussian blur (real optical defocus PSF).
 */
export function applyGaussianBlur(image: RawImageData, radius: number): RawImageData {
  const { width, height, data } = image;
  const r = Math.max(1, Math.round(radius));
  const sigma = Math.max(0.8, radius * 0.55);
  const kernelSize = r * 2 + 1;
  const kernel = new Float32Array(kernelSize);
  let sum = 0;
  for (let i = -r; i <= r; i++) {
    const v = Math.exp(-(i * i) / (2 * sigma * sigma));
    kernel[i + r] = v;
    sum += v;
  }
  for (let i = 0; i < kernelSize; i++) kernel[i] /= sum;

  const temp = new Float32Array(width * height * 4);
  const out = new Uint8ClampedArray(width * height * 4);

  // Horizontal pass
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      for (let k = -r; k <= r; k++) {
        const sx = clamp(x + k, 0, width - 1);
        const idx = (y * width + sx) * 4;
        const w = kernel[k + r];
        sr += data[idx] * w;
        sg += data[idx + 1] * w;
        sb += data[idx + 2] * w;
      }
      const dst = (y * width + x) * 4;
      temp[dst] = sr;
      temp[dst + 1] = sg;
      temp[dst + 2] = sb;
      temp[dst + 3] = 255;
    }
  }

  // Vertical pass
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      for (let k = -r; k <= r; k++) {
        const sy = clamp(y + k, 0, height - 1);
        const idx = (sy * width + x) * 4;
        const w = kernel[k + r];
        sr += temp[idx] * w;
        sg += temp[idx + 1] * w;
        sb += temp[idx + 2] * w;
      }
      const dst = (y * width + x) * 4;
      out[dst] = Math.round(sr);
      out[dst + 1] = Math.round(sg);
      out[dst + 2] = Math.round(sb);
      out[dst + 3] = 255;
    }
  }

  return { width, height, data: out };
}

/**
 * Deterministic directional linear motion-blur PSF (simulates camera shake / subject motion).
 */
export function applyMotionBlur(
  image: RawImageData,
  length = 11,
  angleDeg = 6,
): RawImageData {
  const { width, height, data } = image;
  const steps = Math.max(3, Math.round(length));
  const half = (steps - 1) / 2;
  const rad = (angleDeg * Math.PI) / 180;
  const dx = Math.cos(rad);
  const dy = Math.sin(rad);

  const out = new Uint8ClampedArray(width * height * 4);
  const inv = 1 / steps;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      for (let s = 0; s < steps; s++) {
        const t = s - half;
        const sx = clamp(Math.round(x + t * dx), 0, width - 1);
        const sy = clamp(Math.round(y + t * dy), 0, height - 1);
        const idx = (sy * width + sx) * 4;
        sr += data[idx];
        sg += data[idx + 1];
        sb += data[idx + 2];
      }
      const dst = (y * width + x) * 4;
      out[dst] = Math.round(sr * inv);
      out[dst + 1] = Math.round(sg * inv);
      out[dst + 2] = Math.round(sb * inv);
      out[dst + 3] = 255;
    }
  }

  return { width, height, data: out };
}

/**
 * Deterministic photographic EV exposure shift (simulates blown highlights or crushed shadows).
 */
export function applyExposureShift(image: RawImageData, evDelta: number): RawImageData {
  const { width, height, data } = image;
  const gain = Math.pow(2, evDelta * 0.72);
  const bias = evDelta > 0 ? evDelta * 26 : evDelta * 18;
  const out = new Uint8ClampedArray(width * height * 4);

  for (let i = 0; i < data.length; i += 4) {
    out[i] = clamp(Math.round(data[i] * gain + bias), 0, 255);
    out[i + 1] = clamp(Math.round(data[i + 1] * gain + bias), 0, 255);
    out[i + 2] = clamp(Math.round(data[i + 2] * gain + bias), 0, 255);
    out[i + 3] = 255;
  }

  return { width, height, data: out };
}
