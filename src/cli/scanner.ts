import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import {
  buildSidecars,
  parseSidecarFormat,
  xmpColor,
  xmpRating,
  type SidecarFormat,
} from '../engine/export-formats';
import { XMP_COLORS, type XmpColor } from '../engine/types';
import { cameraKey, clusterIntoBursts, extractBurstFeatures } from '../engine/burst';
import { parseImageExif } from '../engine/exif';
import { analyzePhotoQuality } from '../engine/quality';
import { extractRawPreview, isRawFileName } from '../engine/raw-preview';
import { generateSampleBurstFrames } from '../engine/samples';
import { formatBytes, generateCleanupScript } from '../engine/triage';
import type { BurstStack, PhotoExif, PhotoRecord, RawFormat, RawImageData } from '../engine/types';

const SUPPORTED_EXTS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.arw',
  '.cr2',
  '.cr3',
  '.nef',
  '.raf',
  '.dng',
  '.orf',
  '.rw2',
  '.pef',
]);

export interface ScanOptions {
  recursive?: boolean;
  maxHamming?: number;
  timeWindowSec?: number;
  cameraOffsetsSec?: Record<string, number>;
  syncWindowSec?: number;
  xmpDir?: string;
  sidecarDir?: string;
  sidecarFormat?: SidecarFormat | string;
  pickRating?: number;
  pickColor?: XmpColor;
  blurThreshold?: number;
  moveRejectsDir?: string;
  dryRun?: boolean;
  generateScriptPath?: string;
}

export interface ScanReportPhoto {
  id: string;
  name: string;
  filePath: string;
  camera: string;
  takenAt?: number;
  syncedTimeMs?: number;
  cameraOffsetSec: number;
  rating: number;
  colorLabel: XmpColor;
  xmpSidecar?: string;
  sidecarPath?: string;
  sizeBytes: number;
  stackId: string;
  isCrownPick: boolean;
  flag: 'pick' | 'reject' | 'unflagged';
  compositeScore: number;
  sharpnessScore: number;
  tenengradScore: number;
  microContrastScore: number;
  subjectLaplacian: number;
  globalLaplacian: number;
  blownHighlightsPct: number;
  crushedShadowsPct: number;
  exposureStatus: string;
  issues: string[];
  dHashHex: string;
  focalPoint: { x: number; y: number; regionType: string };
}

export interface ScanReport {
  scannedDir: string;
  generatedAt: string;
  sidecarFormat: SidecarFormat;
  summary: {
    totalPhotos: number;
    totalStacks: number;
    picksCount: number;
    rejectsCount: number;
    unflaggedCount: number;
    totalBytes: number;
    reclaimableBytes: number;
    reclaimablePct: number;
  };
  stacks: BurstStack[];
  photos: ScanReportPhoto[];
  movedRejects: Array<{ from: string; to: string; dryRun: boolean }>;
  scriptWritten?: string;
}

export function decodeImageFile(filePath: string): {
  image: RawImageData;
  bytes: Buffer;
  mimeType: string;
  isRaw?: boolean;
  rawFormat?: RawFormat;
  extractedExif?: PhotoExif;
} {
  const bytes = readFileSync(filePath);
  const ext = extname(filePath).toLowerCase();

  if (isRawFileName(filePath)) {
    const rawPreview = extractRawPreview(bytes, basename(filePath));
    const decoded = jpeg.decode(rawPreview.jpegBytes, {
      useTArray: true,
      formatAsRGBA: true,
      tolerantDecoding: true,
      maxMemoryUsageInMB: 512,
    });
    return {
      image: {
        width: decoded.width,
        height: decoded.height,
        data: new Uint8ClampedArray(
          decoded.data.buffer,
          decoded.data.byteOffset,
          decoded.data.byteLength,
        ),
      },
      bytes,
      mimeType: `image/x-${rawPreview.format.toLowerCase()}`,
      isRaw: true,
      rawFormat: rawPreview.format,
      extractedExif: {
        ...rawPreview.exif,
        width: rawPreview.exif.width || decoded.width,
        height: rawPreview.exif.height || decoded.height,
      },
    };
  }

  if (ext === '.png') {
    const png = PNG.sync.read(bytes);
    return {
      image: {
        width: png.width,
        height: png.height,
        data: new Uint8ClampedArray(png.data.buffer, png.data.byteOffset, png.data.byteLength),
      },
      bytes,
      mimeType: 'image/png',
    };
  }

  const decoded = jpeg.decode(bytes, {
    useTArray: true,
    formatAsRGBA: true,
    tolerantDecoding: true,
    maxMemoryUsageInMB: 512,
  });

  return {
    image: {
      width: decoded.width,
      height: decoded.height,
      data: new Uint8ClampedArray(
        decoded.data.buffer,
        decoded.data.byteOffset,
        decoded.data.byteLength,
      ),
    },
    bytes,
    mimeType: 'image/jpeg',
  };
}

function collectImageFiles(dir: string, recursive: boolean): string[] {
  const results: string[] = [];
  const entries = readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === '_culldesk_rejects') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (recursive) {
        results.push(...collectImageFiles(full, true));
      }
    } else if (entry.isFile() && SUPPORTED_EXTS.has(extname(entry.name).toLowerCase())) {
      results.push(full);
    }
  }
  return results.sort((a, b) => a.localeCompare(b));
}

function uniqueDestPath(targetDir: string, fileName: string): string {
  const ext = extname(fileName);
  const stem = basename(fileName, ext);
  let candidate = join(targetDir, fileName);
  let counter = 1;
  while (existsSync(candidate)) {
    candidate = join(targetDir, `${stem}_${counter}${ext}`);
    counter++;
  }
  return candidate;
}

export function scanPhotoDirectory(dirPath: string, options: ScanOptions = {}): ScanReport {
  const resolvedDir = resolve(dirPath);
  if (!existsSync(resolvedDir)) {
    throw new Error(`Directory not found: ${resolvedDir}`);
  }

  if (options.pickRating !== undefined && (!Number.isInteger(options.pickRating) || options.pickRating < 0 || options.pickRating > 5)) {
    throw new Error('Pick rating must be an integer from 0 to 5.');
  }
  if (options.pickColor && !XMP_COLORS.includes(options.pickColor)) {
    throw new Error('Pick color must be Red, Yellow, Green, Blue or Purple.');
  }
  if (options.syncWindowSec !== undefined && !(options.syncWindowSec >= 0 && options.syncWindowSec <= 60)) {
    throw new Error('Sync window must be between 0 and 60 seconds.');
  }
  const sidecarFormat = parseSidecarFormat(options.sidecarFormat);
  const files = collectImageFiles(resolvedDir, Boolean(options.recursive));
  const rawRecords: PhotoRecord[] = [];

  files.forEach((filePath, idx) => {
    const stat = statSync(filePath);
    const { image, bytes, mimeType, isRaw, rawFormat, extractedExif } = decodeImageFile(filePath);
    const exif = extractedExif ?? parseImageExif(bytes, image.width, image.height);
    const metrics = analyzePhotoQuality(image);
    const burst = extractBurstFeatures(image);

    rawRecords.push({
      id: `cli-${idx + 1}`,
      name: basename(filePath),
      filePath,
      sizeBytes: stat.size,
      mimeType,
      lastModified: stat.mtimeMs,
      exif,
      metrics,
      dHashHex: burst.dHashHex,
      colorHistogram: burst.colorHistogram,
      stackId: '',
      isCrownPick: false,
      flag: 'unflagged',
      rating: 0,
      isRaw,
      rawFormat,
    });
  });

  const cameras = new Set(rawRecords.filter(p => p.exif.takenAt !== undefined).map(p => cameraKey(p.exif)));
  for (const key of Object.keys(options.cameraOffsetsSec ?? {})) {
    if (!cameras.has(key)) throw new Error(`No EXIF capture times found for ${key}. Available cameras: ${[...cameras].filter(Boolean).join(', ')}`);
  }
  const { photos: clustered, stacks } = clusterIntoBursts(rawRecords, {
    cameraOffsetsSec: options.cameraOffsetsSec,
    syncWindowMs: options.syncWindowSec === undefined ? undefined : options.syncWindowSec * 1000,
    maxHamming: options.maxHamming ?? 12,
    timeWindowMs: (options.timeWindowSec ?? 15) * 1000,
  });

  const blurThreshold = options.blurThreshold ?? 52;
  const triaged: PhotoRecord[] = clustered.map((p) => {
    if (p.isCrownPick) {
      return { ...p, flag: 'pick', rating: options.pickRating ?? 5, colorLabel: options.pickColor };
    }
    if (p.metrics.compositeScore < blurThreshold || p.metrics.issues.length > 0) {
      return { ...p, flag: 'reject' };
    }
    return { ...p, flag: 'unflagged' };
  });

  const sidecarOutDir = options.sidecarDir ?? options.xmpDir;
  const xmpPaths = new Map<string, string>();
  if (sidecarOutDir) {
    const sidecars = buildSidecars(triaged, sidecarFormat);
    for (const entry of sidecars) {
      const destination = resolve(sidecarOutDir, entry.name);
      if (existsSync(destination)) throw new Error(`Sidecar already exists: ${destination}`);
      xmpPaths.set(entry.photoId, destination);
    }
    if (!options.dryRun) {
      for (const entry of sidecars) {
        const destination = xmpPaths.get(entry.photoId)!;
        mkdirSync(dirname(destination), { recursive: true });
        writeFileSync(destination, entry.bytes, { flag: 'wx' });
      }
    }
  }

  const movedRejects: Array<{ from: string; to: string; dryRun: boolean }> = [];
  if (options.moveRejectsDir) {
    const targetDir = resolve(options.moveRejectsDir);
    if (!options.dryRun) {
      mkdirSync(targetDir, { recursive: true });
    }
    for (const p of triaged) {
      if (p.flag === 'reject' && p.filePath) {
        const dest = uniqueDestPath(targetDir, p.name);
        if (!options.dryRun) {
          renameSync(p.filePath, dest);
        }
        movedRejects.push({ from: p.filePath, to: dest, dryRun: Boolean(options.dryRun) });
      }
    }
  }

  let scriptWritten: string | undefined;
  if (options.generateScriptPath) {
    const scriptPath = resolve(options.generateScriptPath);
    const format: 'sh' | 'bat' =
      extname(scriptPath).toLowerCase() === '.bat' || extname(scriptPath).toLowerCase() === '.cmd'
        ? 'bat'
        : 'sh';
    const rejectedNames = triaged.filter((p) => p.flag === 'reject').map((p) => p.name);
    const content = generateCleanupScript(rejectedNames, format);
    writeFileSync(scriptPath, content, 'utf8');
    scriptWritten = scriptPath;
  }

  const totalBytes = triaged.reduce((acc, p) => acc + p.sizeBytes, 0);
  const picksCount = triaged.filter((p) => p.flag === 'pick').length;
  const rejects = triaged.filter((p) => p.flag === 'reject');
  const rejectsCount = rejects.length;
  const unflaggedCount = triaged.length - picksCount - rejectsCount;
  const reclaimableBytes = rejects.reduce((acc, p) => acc + p.sizeBytes, 0);
  const reclaimablePct =
    totalBytes > 0 ? Number(((reclaimableBytes / totalBytes) * 100).toFixed(1)) : 0;

  return {
    scannedDir: resolvedDir,
    generatedAt: new Date().toISOString(),
    sidecarFormat,
    summary: {
      totalPhotos: triaged.length,
      totalStacks: stacks.length,
      picksCount,
      rejectsCount,
      unflaggedCount,
      totalBytes,
      reclaimableBytes,
      reclaimablePct,
    },
    stacks,
    photos: triaged.map((p) => ({
      id: p.id,
      name: p.name,
      filePath: p.filePath ?? p.name,
      camera: cameraKey(p.exif),
      takenAt: p.exif.takenAt,
      syncedTimeMs: p.syncedTimeMs,
      cameraOffsetSec: p.cameraOffsetSec ?? 0,
      rating: xmpRating(p),
      colorLabel: xmpColor(p),
      xmpSidecar: xmpPaths.get(p.id),
      sidecarPath: xmpPaths.get(p.id),
      sizeBytes: p.sizeBytes,
      stackId: p.stackId,
      isCrownPick: p.isCrownPick,
      flag: p.flag,
      compositeScore: p.metrics.compositeScore,
      sharpnessScore: p.metrics.sharpnessScore,
      tenengradScore: p.metrics.tenengradScore,
      microContrastScore: p.metrics.microContrastScore,
      subjectLaplacian: p.metrics.subjectLaplacian,
      globalLaplacian: p.metrics.globalLaplacian,
      blownHighlightsPct: p.metrics.exposure.blownHighlightsPct,
      crushedShadowsPct: p.metrics.exposure.crushedShadowsPct,
      exposureStatus: p.metrics.exposure.status,
      issues: p.metrics.issues,
      dHashHex: p.dHashHex,
      focalPoint: {
        x: p.metrics.focalPoint.x,
        y: p.metrics.focalPoint.y,
        regionType: p.metrics.focalPoint.regionType,
      },
    })),
    movedRejects,
    scriptWritten,
  };
}

/**
 * Writes the realistic 12-photo / 3-burst-stack demo dataset as real JPEG files with
 * authentic burst timestamps so users can test `npx -y --package https://github.com/xixihhhh/culldesk/releases/download/v0.6.0/culldesk-0.6.0.tgz culldesk scan <dir>` immediately.
 */
export function writeDemoBurstDirectory(outDir: string, width = 480, height = 320): string[] {
  const resolved = resolve(outDir);
  mkdirSync(resolved, { recursive: true });
  const frames = generateSampleBurstFrames(width, height);
  const written: string[] = [];

  for (const frame of frames) {
    const encoded = jpeg.encode(
      {
        width: frame.image.width,
        height: frame.image.height,
        data: frame.image.data,
      },
      92,
    );
    const outPath = join(resolved, frame.name);
    writeFileSync(outPath, encoded.data);
    const ts = new Date(frame.lastModified);
    utimesSync(outPath, ts, ts);
    written.push(outPath);
  }

  return written;
}

export function formatScanReportText(report: ScanReport, lang: 'en' | 'zh' = 'en'): string {
  const zh = lang === 'zh';
  const lines: string[] = [];

  lines.push(
    zh
      ? `CullDesk 挑片台 · 本地扫描报告 (${report.scannedDir})`
      : `CullDesk · Local Burst Photo Culling Report (${report.scannedDir})`,
  );
  lines.push('─'.repeat(78));
  lines.push(
    zh
      ? `照片总数: ${report.summary.totalPhotos}  |  连拍组: ${report.summary.totalStacks}  |  精选 Keep: ${report.summary.picksCount}  |  淘汰 Reject: ${report.summary.rejectsCount}`
      : `Photos: ${report.summary.totalPhotos}  |  Burst Stacks: ${report.summary.totalStacks}  |  Picks: ${report.summary.picksCount}  |  Rejects: ${report.summary.rejectsCount}`,
  );
  lines.push(
    zh
      ? `总占用: ${formatBytes(report.summary.totalBytes)}  |  淘汰可释放: ${formatBytes(report.summary.reclaimableBytes)} (${report.summary.reclaimablePct}%)`
      : `Total Size: ${formatBytes(report.summary.totalBytes)}  |  Reclaimable: ${formatBytes(report.summary.reclaimableBytes)} (${report.summary.reclaimablePct}%)`,
  );
  lines.push('');

  for (const stack of report.stacks) {
    const title = zh ? stack.labelZh : stack.labelEn;
    lines.push(`[${stack.id.toUpperCase()}] ${title} (${stack.photoIds.length} frames · sim ${stack.avgSimilarity}%)`);
    const items = report.photos.filter((p) => p.stackId === stack.id);
    for (const p of items) {
      const badge = p.isCrownPick
        ? '★ CROWN'
        : p.flag === 'reject'
          ? '✕ REJ  '
          : '· KEEP ';
      const issueStr = p.issues.length > 0 ? p.issues.join(', ') : 'clean';
      lines.push(
        `  ${badge}  ${p.name.padEnd(20)}  Score ${String(p.compositeScore).padStart(3)}  Sharp ${String(p.sharpnessScore).padStart(3)}  Blown ${String(p.blownHighlightsPct).padStart(4)}%  [${issueStr}]`,
      );
    }
    lines.push('');
  }

  if (report.movedRejects.length > 0) {
    const mode = report.movedRejects[0].dryRun ? '(dry-run) ' : '';
    lines.push(
      zh
        ? `${mode}安全移入淘汰目录: ${report.movedRejects.length} 张`
        : `${mode}Safely triaged ${report.movedRejects.length} reject(s) into reject bin`,
    );
  }
  if (report.scriptWritten) {
    lines.push(
      zh
        ? `已生成安全清理脚本: ${report.scriptWritten}`
        : `Generated safe cleanup script: ${report.scriptWritten}`,
    );
  }

  return lines.join('\n');
}
