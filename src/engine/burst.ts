import type {
  BurstClusterOptions,
  BurstFeatures,
  BurstStack,
  PhotoRecord,
  RawImageData,
} from './types';

/**
 * Compute deterministic 64-bit Perceptual Difference Hash (dHash).
 * Area-averages image into a 9x8 grayscale grid and compares adjacent horizontal cells.
 */
export function computeDHash64(image: RawImageData): { hash: bigint; hex: string } {
  const { width, height, data } = image;
  const gridW = 9;
  const gridH = 8;
  const grid = new Float64Array(gridW * gridH);

  for (let gy = 0; gy < gridH; gy++) {
    const sy0 = Math.floor((gy * height) / gridH);
    const sy1 = Math.max(sy0 + 1, Math.floor(((gy + 1) * height) / gridH));
    for (let gx = 0; gx < gridW; gx++) {
      const sx0 = Math.floor((gx * width) / gridW);
      const sx1 = Math.max(sx0 + 1, Math.floor(((gx + 1) * width) / gridW));

      let sum = 0;
      let count = 0;
      for (let y = sy0; y < Math.min(height, sy1); y++) {
        let p = (y * width + sx0) * 4;
        for (let x = sx0; x < Math.min(width, sx1); x++) {
          sum += 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
          p += 4;
          count++;
        }
      }
      grid[gy * gridW + gx] = count > 0 ? sum / count : 0;
    }
  }

  let hash = 0n;
  for (let y = 0; y < gridH; y++) {
    for (let x = 0; x < 8; x++) {
      const left = grid[y * gridW + x];
      const right = grid[y * gridW + x + 1];
      const bitIndex = BigInt(y * 8 + x);
      if (left > right) {
        hash |= 1n << bitIndex;
      }
    }
  }

  const hex = hash.toString(16).padStart(16, '0');
  return { hash, hex };
}

export function hexToDHash64(hex: string): bigint {
  const clean = hex.trim().replace(/^0x/i, '');
  if (!clean) return 0n;
  return BigInt(`0x${clean}`);
}

/**
 * Exact 64-bit Hamming distance (number of differing bits in [0, 64]).
 */
export function hammingDistance64(a: bigint | string, b: bigint | string): number {
  const ba = typeof a === 'string' ? hexToDHash64(a) : a;
  const bb = typeof b === 'string' ? hexToDHash64(b) : b;
  let xor = (ba ^ bb) & 0xffffffffffffffffn;
  let count = 0;
  while (xor !== 0n) {
    xor &= xor - 1n;
    count++;
  }
  return count;
}

/**
 * Compute 48-bin L2-normalized RGB color histogram (16 bins per channel).
 */
export function computeColorHistogram(image: RawImageData): number[] {
  const { width, height, data } = image;
  const bins = new Float64Array(48);
  const stride = Math.max(1, Math.floor((width * height) / 40000));

  for (let idx = 0; idx < width * height; idx += stride) {
    const p = idx * 4;
    const rBin = data[p] >> 4;
    const gBin = data[p + 1] >> 4;
    const bBin = data[p + 2] >> 4;
    bins[rBin]++;
    bins[16 + gBin]++;
    bins[32 + bBin]++;
  }

  let normSq = 0;
  for (let i = 0; i < 48; i++) normSq += bins[i] * bins[i];
  const invNorm = normSq > 0 ? 1 / Math.sqrt(normSq) : 0;

  return Array.from(bins, (v) => Number((v * invNorm).toFixed(5)));
}

/**
 * Cosine similarity between two L2-normalized color histograms in [0, 1].
 */
export function colorCosineSimilarity(a: readonly number[], b: readonly number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA <= 0 || normB <= 0) return 0;
  const sim = dot / (Math.sqrt(normA) * Math.sqrt(normB));
  return Math.max(0, Math.min(1, sim));
}

export function extractBurstFeatures(image: RawImageData): BurstFeatures {
  const { hash, hex } = computeDHash64(image);
  const colorHistogram = computeColorHistogram(image);
  return {
    dHash: hash,
    dHashHex: hex,
    colorHistogram,
  };
}

export function cameraKey(exif: PhotoRecord['exif']): string {
  const model = exif.camera?.trim() ?? '';
  const serial = exif.bodySerialNumber?.trim();
  return serial ? `${model}#${serial}` : model;
}

function applyClock(photo: PhotoRecord, offsets: Readonly<Record<string, number>>): PhotoRecord {
  const key = cameraKey(photo.exif);
  const configured = key && Object.hasOwn(offsets, key) ? offsets[key] : 0;
  if (!Number.isFinite(configured) || Math.abs(configured) > 86400) throw new RangeError('Camera offset must be within ±86400 seconds.');
  // Always start with the original EXIF time, even on repeated live reclustering.
  const offset = photo.exif.takenAt == null ? 0 : Math.round(configured * 1000) / 1000;
  return {
    ...photo,
    cameraOffsetSec: offset,
    syncedTimeMs: photo.exif.takenAt == null ? undefined : photo.exif.takenAt + Math.round(offset * 1000),
  };
}

function getPhotoTimestamp(photo: PhotoRecord): number {
  return photo.syncedTimeMs ?? photo.exif.takenAt ?? photo.lastModified;
}

function pairVisualSimilarity(a: PhotoRecord, b: PhotoRecord): {
  hamming: number;
  colorSim: number;
  combinedPct: number;
} {
  const hamming = hammingDistance64(a.dHashHex, b.dHashHex);
  const colorSim = colorCosineSimilarity(a.colorHistogram, b.colorHistogram);
  const dHashSim = Math.max(0, 1 - hamming / 64);
  const combinedPct = Math.round((dHashSim * 0.68 + colorSim * 0.32) * 100);
  return { hamming, colorSim, combinedPct };
}

function isSameBurst(
  candidate: PhotoRecord,
  anchor: PhotoRecord,
  prev: PhotoRecord,
  options: Required<BurstClusterOptions>,
): { matched: boolean; similarityPct: number } {
  const tCand = getPhotoTimestamp(candidate);
  const tPrev = getPhotoTimestamp(prev);
  const timeDelta = Math.abs(tCand - tPrev);

  const vsPrev = pairVisualSimilarity(candidate, prev);
  const vsAnchor = pairVisualSimilarity(candidate, anchor);
  const bestHamming = Math.min(vsPrev.hamming, vsAnchor.hamming);
  const bestColorSim = Math.max(vsPrev.colorSim, vsAnchor.colorSim);
  const bestPct = Math.max(vsPrev.combinedPct, vsAnchor.combinedPct);

  const camera = cameraKey(candidate.exif);
  const other = cameraKey(prev.exif);
  if (camera && other && camera !== other && candidate.syncedTimeMs !== undefined &&
      prev.syncedTimeMs !== undefined && options.syncWindowMs >= 0) {
    // Two cameras may see entirely different perspectives of the same instant.
    if (timeDelta <= options.syncWindowMs) return { matched: true, similarityPct: bestPct };
    if (timeDelta > options.timeWindowMs) return { matched: false, similarityPct: bestPct };
  }

  // If timestamps are far apart, only merge if images are virtually identical duplicates
  if (timeDelta > options.timeWindowMs) {
    const nearDuplicate = bestHamming <= Math.max(3, Math.floor(options.maxHamming * 0.35)) && bestColorSim >= 0.94;
    return { matched: nearDuplicate, similarityPct: bestPct };
  }

  // Within burst time window: dHash handles exposure shifts; dHash + color cosine handles slight pan/motion blur
  const directHashMatch = bestHamming <= options.maxHamming;
  const colorAssistedMatch =
    bestHamming <= options.maxHamming + 5 && bestColorSim >= options.minColorSimilarity;

  return {
    matched: directHashMatch || colorAssistedMatch,
    similarityPct: bestPct,
  };
}

function pickCrownPhoto(photos: PhotoRecord[]): PhotoRecord {
  return [...photos].sort((a, b) => {
    if (b.metrics.compositeScore !== a.metrics.compositeScore) {
      return b.metrics.compositeScore - a.metrics.compositeScore;
    }
    if (b.metrics.subjectLaplacian !== a.metrics.subjectLaplacian) {
      return b.metrics.subjectLaplacian - a.metrics.subjectLaplacian;
    }
    return b.metrics.sharpnessScore - a.metrics.sharpnessScore;
  })[0];
}

function deriveStackLabel(photos: PhotoRecord[], index: number): { labelEn: string; labelZh: string } {
  const first = photos[0];
  if (first.demoStackKey === 'street-portrait') {
    return { labelEn: 'Shibuya Portrait Burst', labelZh: '涩谷街头肖像连拍' };
  }
  if (first.demoStackKey === 'tokyo-night') {
    return { labelEn: 'Tokyo Night Facade', labelZh: '东京夜景建筑连拍' };
  }
  if (first.demoStackKey === 'golden-alpine') {
    return { labelEn: 'Golden Hour Alpine', labelZh: '日落雪山风光连拍' };
  }

  const basePrefix = first.name.replace(/\.[^.]+$/, '').replace(/[-_ ]?\d+$/, '');
  const cleanPrefix = basePrefix.length >= 2 ? basePrefix : `Burst ${String(index + 1).padStart(2, '0')}`;
  if (photos.length === 1) {
    return {
      labelEn: `${cleanPrefix} · Single`,
      labelZh: `${cleanPrefix} · 单张`,
    };
  }
  return {
    labelEn: `${cleanPrefix} · ${photos.length} Frames`,
    labelZh: `${cleanPrefix} · ${photos.length} 张连拍`,
  };
}

/**
 * Group photos into chronological + perceptual Burst Stacks and automatically crown
 * the #1 sharpest, best-exposed frame inside every stack.
 */
export function clusterIntoBursts(
  inputPhotos: PhotoRecord[],
  opts: BurstClusterOptions = {},
): { photos: PhotoRecord[]; stacks: BurstStack[] } {
  const options: Required<BurstClusterOptions> = {
    maxHamming: opts.maxHamming ?? 12,
    timeWindowMs: opts.timeWindowMs ?? 15000,
    minColorSimilarity: opts.minColorSimilarity ?? 0.78,
    cameraOffsetsSec: opts.cameraOffsetsSec ?? {},
    syncWindowMs: opts.syncWindowMs ?? (opts.cameraOffsetsSec ? 1000 : -1),
  };

  if (inputPhotos.length === 0) {
    return { photos: [], stacks: [] };
  }

  const sorted = inputPhotos.map(photo => applyClock(photo, options.cameraOffsetsSec)).sort((a, b) => {
    const dt = getPhotoTimestamp(a) - getPhotoTimestamp(b);
    if (dt !== 0) return dt;
    return a.name.localeCompare(b.name);
  });

  const groups: Array<{ items: PhotoRecord[]; sims: number[] }> = [];

  for (const photo of sorted) {
    const currentGroup = groups[groups.length - 1];
    if (!currentGroup) {
      groups.push({ items: [photo], sims: [] });
      continue;
    }

    const anchor = currentGroup.items[0];
    const prev = currentGroup.items[currentGroup.items.length - 1];
    const check = isSameBurst(photo, anchor, prev, options);
    if (check.matched) {
      currentGroup.items.push(photo);
      currentGroup.sims.push(check.similarityPct);
    } else {
      groups.push({ items: [photo], sims: [] });
    }
  }

  const outPhotos: PhotoRecord[] = [];
  const stacks: BurstStack[] = [];

  groups.forEach((group, idx) => {
    const stackId = `stack-${String(idx + 1).padStart(2, '0')}`;
    const crown = pickCrownPhoto(group.items);
    const timestamps = group.items.map(getPhotoTimestamp);
    const timeSpanMs = Math.max(0, Math.max(...timestamps) - Math.min(...timestamps));
    const avgSimilarity =
      group.sims.length > 0
        ? Math.round(group.sims.reduce((acc, v) => acc + v, 0) / group.sims.length)
        : 100;
    const { labelEn, labelZh } = deriveStackLabel(group.items, idx);

    for (const item of group.items) {
      outPhotos.push({
        ...item,
        stackId,
        isCrownPick: item.id === crown.id,
      });
    }

    stacks.push({
      id: stackId,
      index: idx,
      labelEn,
      labelZh,
      photoIds: group.items.map((p) => p.id),
      crownPhotoId: crown.id,
      collapsed: false,
      avgSimilarity,
      timeSpanMs,
    });
  });

  return { photos: outPhotos, stacks };
}
