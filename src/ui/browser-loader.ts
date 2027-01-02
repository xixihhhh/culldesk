import { analyzeImageBuffer, type WorkerAnalyzeResponse } from '../engine/analyzer';
import { clusterIntoBursts } from '../engine/burst';
import { computeClippingMask } from '../engine/clipping';
import { parseImageExif } from '../engine/exif';
import type { SidecarFormat } from '../engine/export-formats';
import { decodeHeicBuffer, HeicDecodeError, isHeicFile } from '../engine/heic';
import {
  extractRawPreview,
  isRawFile,
  RawPreviewError,
} from '../engine/raw-preview';
import { buildSampleGallerySession } from '../engine/samples';
import { computePsnrDb, computeSplitPreviewMetrics, type SplitPreviewMetrics } from '../engine/slimmer-preview';
import type {
  BurstStack,
  PhotoExif,
  PhotoRecord,
  RawFormat,
  RawImageData,
  SlimmerConfig,
  SlimmerResultItem,
} from '../engine/types';
import {
  buildPickedBatchZip,
  createZipArchive,
  type PickedBatchZipResult,
  type PickedExportFilePayload,
} from '../engine/zip-export';

export interface LoadedMediaStore {
  files: Map<string, File>;
  rawFrames: Map<string, RawImageData>;
  clippingUrls: Map<string, string>;
  objectUrls: string[];
}

export function createMediaStore(): LoadedMediaStore {
  return {
    files: new Map(),
    rawFrames: new Map(),
    clippingUrls: new Map(),
    objectUrls: [],
  };
}

export function revokeMediaStore(store: LoadedMediaStore): void {
  for (const url of store.objectUrls) {
    URL.revokeObjectURL(url);
  }
  store.objectUrls = [];
  store.files.clear();
  store.rawFrames.clear();
  store.clippingUrls.clear();
}

function rawImageToDataUrl(image: RawImageData, quality = 0.93): string {
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  const imgData = ctx.createImageData(image.width, image.height);
  imgData.data.set(image.data);
  ctx.putImageData(imgData, 0, 0);
  return canvas.toDataURL('image/jpeg', quality);
}

/**
 * Loads the built-in 12-photo / 3-burst-stack procedural sample session into browser URLs.
 */
export function loadDemoSessionForBrowser(store: LoadedMediaStore): {
  photos: PhotoRecord[];
  stacks: BurstStack[];
} {
  revokeMediaStore(store);
  const { frames, photos, stacks } = buildSampleGallerySession(720, 480);

  const frameById = new Map(frames.map((f) => [f.id, f]));
  const hydratedPhotos = photos.map((photo) => {
    const frame = frameById.get(photo.id);
    if (!frame) return photo;
    store.rawFrames.set(photo.id, frame.image);
    const dataUrl = rawImageToDataUrl(frame.image, 0.93);
    return {
      ...photo,
      previewUrl: dataUrl,
      fullUrl: dataUrl,
    };
  });

  return { photos: hydratedPhotos, stacks };
}

class WorkerPool {
  private worker: Worker | null = null;
  private pending = new Map<
    string,
    { resolve: (res: WorkerAnalyzeResponse) => void; reject: (err: unknown) => void }
  >();

  constructor() {
    if (typeof Worker !== 'undefined') {
      try {
        this.worker = new Worker(new URL('../worker/analysis.worker.ts', import.meta.url), {
          type: 'module',
        });
        this.worker.onmessage = (event: MessageEvent<WorkerAnalyzeResponse>) => {
          const item = this.pending.get(event.data.id);
          if (item) {
            this.pending.delete(event.data.id);
            item.resolve(event.data);
          }
        };
        this.worker.onerror = () => {
          // Gracefully degrade to main-thread chunked execution
          this.dispose();
        };
      } catch {
        this.worker = null;
      }
    }
  }

  async analyze(id: string, image: RawImageData): Promise<WorkerAnalyzeResponse> {
    if (!this.worker) {
      const { metrics, burst } = analyzeImageBuffer(image);
      return {
        id,
        metrics,
        dHashHex: burst.dHashHex,
        colorHistogram: burst.colorHistogram,
      };
    }

    const copy = new Uint8ClampedArray(image.data);
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker!.postMessage(
        {
          id,
          width: image.width,
          height: image.height,
          buffer: copy.buffer,
        },
        [copy.buffer],
      );
    });
  }

  dispose(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    for (const [, waiter] of this.pending) {
      waiter.reject(new Error('Worker disposed'));
    }
    this.pending.clear();
  }
}

async function rgbaToObjectUrl(image: RawImageData, quality = 0.94): Promise<string> {
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('2D Canvas context unavailable');
  }
  const imgData = ctx.createImageData(image.width, image.height);
  imgData.data.set(image.data);
  ctx.putImageData(imgData, 0, 0);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('HEIC preview canvas encoding failed'))),
      'image/jpeg',
      quality,
    );
  });
  return URL.createObjectURL(blob);
}

async function decodeFileToAnalysisCanvas(
  file: File,
  maxLongEdge = 960,
): Promise<{
  image: RawImageData;
  naturalWidth: number;
  naturalHeight: number;
  objectUrl: string;
  exifBytes: ArrayBuffer;
  extractedExif?: PhotoExif;
  isRaw?: boolean;
  rawFormat?: RawFormat;
}> {
  const probeBuffer = await file.slice(0, 64).arrayBuffer();
  if (isRawFile(file, probeBuffer)) {
    const fullBuffer = await file.arrayBuffer();
    const rawPreview = extractRawPreview(fullBuffer, file.name);
    const jpegCopy = new Uint8Array(rawPreview.jpegBytes.byteLength);
    jpegCopy.set(rawPreview.jpegBytes);
    const previewBlob = new Blob([jpegCopy.buffer], { type: 'image/jpeg' });
    const objectUrl = URL.createObjectURL(previewBlob);

    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = (err) => reject(err);
      el.src = objectUrl;
    });

    const naturalWidth = img.naturalWidth || img.width;
    const naturalHeight = img.naturalHeight || img.height;
    const longEdge = Math.max(naturalWidth, naturalHeight);
    const scale = longEdge > maxLongEdge ? maxLongEdge / longEdge : 1;
    const targetW = Math.max(16, Math.round(naturalWidth * scale));
    const targetH = Math.max(16, Math.round(naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('2D Canvas context unavailable');
    }
    ctx.drawImage(img, 0, 0, targetW, targetH);
    const imgData = ctx.getImageData(0, 0, targetW, targetH);

    return {
      image: { width: targetW, height: targetH, data: imgData.data },
      naturalWidth,
      naturalHeight,
      objectUrl,
      exifBytes: jpegCopy.buffer,
      extractedExif: {
        ...rawPreview.exif,
        width: rawPreview.exif.width || naturalWidth,
        height: rawPreview.exif.height || naturalHeight,
      },
      isRaw: true,
      rawFormat: rawPreview.format,
    };
  }

  if (isHeicFile(file, probeBuffer)) {
    const fullBuffer = await file.arrayBuffer();
    const decoded = await decodeHeicBuffer(fullBuffer, { maxLongEdge });
    const objectUrl = await rgbaToObjectUrl(decoded.fullImage, 0.94);
    return {
      image: decoded.image,
      naturalWidth: decoded.naturalWidth,
      naturalHeight: decoded.naturalHeight,
      objectUrl,
      exifBytes: fullBuffer,
    };
  }

  const headSlice = await file.slice(0, 131072).arrayBuffer();
  const objectUrl = URL.createObjectURL(file);
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = (err) => reject(err);
    el.src = objectUrl;
  });

  const naturalWidth = img.naturalWidth || img.width;
  const naturalHeight = img.naturalHeight || img.height;
  const longEdge = Math.max(naturalWidth, naturalHeight);
  const scale = longEdge > maxLongEdge ? maxLongEdge / longEdge : 1;
  const targetW = Math.max(16, Math.round(naturalWidth * scale));
  const targetH = Math.max(16, Math.round(naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('2D Canvas context unavailable');
  }
  ctx.drawImage(img, 0, 0, targetW, targetH);
  const imgData = ctx.getImageData(0, 0, targetW, targetH);

  return {
    image: { width: targetW, height: targetH, data: imgData.data },
    naturalWidth,
    naturalHeight,
    objectUrl,
    exifBytes: headSlice,
  };
}

const IMAGE_EXT_RE = /\.(jpe?g|png|webp|avif|heic|heif|arw|cr2|cr3|nef|raf|dng|orf|rw2|pef)$/i;

export interface LocalLoadWarning {
  fileName: string;
  reason: 'heic-unsupported' | 'raw-unsupported' | 'decode-failed';
  detail: string;
}

export function filterSupportedImageFiles(files: File[]): File[] {
  return files.filter(
    (f) => f.type.startsWith('image/') || IMAGE_EXT_RE.test(f.name),
  );
}

/**
 * Analyzes local browser files 100% inside local RAM + Web Worker (zero network uploads).
 * Supports JPEG, PNG, WebP, AVIF, Zero-WASM Camera RAW (.ARW/.CR2/.CR3/.NEF/.RAF/.DNG/.ORF/.RW2/.PEF), and local WASM-decoded iPhone HEIC/HEIF.
 */
export async function analyzeLocalFilesInBrowser(
  files: File[],
  store: LoadedMediaStore,
  onProgress?: (done: number, total: number, currentName: string) => void,
): Promise<{ photos: PhotoRecord[]; stacks: BurstStack[]; warnings: LocalLoadWarning[] }> {
  const validFiles = filterSupportedImageFiles(files);
  if (validFiles.length === 0) {
    return { photos: [], stacks: [], warnings: [] };
  }

  revokeMediaStore(store);
  const pool = new WorkerPool();
  const records: PhotoRecord[] = [];
  const warnings: LocalLoadWarning[] = [];

  try {
    for (let i = 0; i < validFiles.length; i++) {
      const file = validFiles[i];
      onProgress?.(i, validFiles.length, file.name);
      const id = `local-${i + 1}-${file.lastModified}`;

      try {
        const {
          image,
          naturalWidth,
          naturalHeight,
          objectUrl,
          exifBytes,
          extractedExif,
          isRaw,
          rawFormat,
        } = await decodeFileToAnalysisCanvas(file, 960);
        store.objectUrls.push(objectUrl);
        store.files.set(id, file);
        store.rawFrames.set(id, image);

        const exif = extractedExif ?? parseImageExif(exifBytes, naturalWidth, naturalHeight);
        if (!exif.width) exif.width = naturalWidth;
        if (!exif.height) exif.height = naturalHeight;

        const analyzed = await pool.analyze(id, image);
        records.push({
          id,
          name: file.name,
          sizeBytes: file.size,
          mimeType: isRaw
            ? `image/x-${(rawFormat ?? 'raw').toLowerCase()}`
            : isHeicFile(file)
              ? 'image/heic'
              : file.type || 'image/jpeg',
          lastModified: file.lastModified,
          exif,
          metrics: analyzed.metrics,
          dHashHex: analyzed.dHashHex,
          colorHistogram: analyzed.colorHistogram,
          stackId: '',
          isCrownPick: false,
          flag: 'unflagged',
          rating: 0,
          previewUrl: objectUrl,
          fullUrl: objectUrl,
          isRaw,
          rawFormat,
        });
      } catch (err) {
        warnings.push({
          fileName: file.name,
          reason:
            err instanceof RawPreviewError || isRawFile(file)
              ? 'raw-unsupported'
              : err instanceof HeicDecodeError || isHeicFile(file)
                ? 'heic-unsupported'
                : 'decode-failed',
          detail: err instanceof Error ? err.message : 'Unable to decode image locally.',
        });
      }
    }
    onProgress?.(validFiles.length, validFiles.length, '');
  } finally {
    pool.dispose();
  }

  const clustered = clusterIntoBursts(records);
  return { ...clustered, warnings };
}

/**
 * Opens local directory via File System Access API (when supported).
 */
export async function pickLocalDirectoryFiles(): Promise<File[] | null> {
  const picker = (window as unknown as {
    showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle>;
  }).showDirectoryPicker;

  if (!picker) return null;

  const dirHandle = await picker();
  const files: File[] = [];

  async function walk(handle: FileSystemDirectoryHandle, depth: number): Promise<void> {
    if (depth > 3) return;
    const iterable = handle as unknown as {
      values: () => AsyncIterable<FileSystemHandle>;
    };
    for await (const entry of iterable.values()) {
      if (entry.name.startsWith('.') || entry.name === '_culldesk_rejects') continue;
      if (entry.kind === 'file') {
        const fileHandle = entry as FileSystemFileHandle;
        const f = await fileHandle.getFile();
        if (f.type.startsWith('image/') || IMAGE_EXT_RE.test(f.name)) {
          files.push(f);
        }
      } else if (entry.kind === 'directory') {
        await walk(entry as FileSystemDirectoryHandle, depth + 1);
      }
    }
  }

  await walk(dirHandle, 0);
  return files;
}

/**
 * Re-encodes a single photo in local browser RAM using Canvas toBlob for Smart Storage Slimmer.
 */
async function reencodePhotoBlob(
  photo: PhotoRecord,
  store: LoadedMediaStore,
  config: SlimmerConfig,
): Promise<{ blob: Blob; outputName: string }> {
  const ext = config.format === 'image/webp' ? '.webp' : '.jpg';
  const stem = photo.name.replace(/\.[^.]+$/, '');
  const outputName = `${stem}${ext}`;

  const canvas = document.createElement('canvas');
  const raw = store.rawFrames.get(photo.id);
  const srcUrl = photo.fullUrl || photo.previewUrl;

  if (raw) {
    const longEdge = Math.max(raw.width, raw.height);
    const scale =
      config.maxLongEdge > 0 && longEdge > config.maxLongEdge
        ? config.maxLongEdge / longEdge
        : 1;
    canvas.width = Math.max(16, Math.round(raw.width * scale));
    canvas.height = Math.max(16, Math.round(raw.height * scale));
    const tmp = document.createElement('canvas');
    tmp.width = raw.width;
    tmp.height = raw.height;
    const tctx = tmp.getContext('2d')!;
    const imgData = tctx.createImageData(raw.width, raw.height);
    imgData.data.set(raw.data);
    tctx.putImageData(imgData, 0, 0);
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(tmp, 0, 0, canvas.width, canvas.height);
  } else if (srcUrl) {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = srcUrl;
    });
    const longEdge = Math.max(img.naturalWidth, img.naturalHeight);
    const scale =
      config.maxLongEdge > 0 && longEdge > config.maxLongEdge
        ? config.maxLongEdge / longEdge
        : 1;
    canvas.width = Math.max(16, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(16, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Canvas encoding failed'))),
      config.format,
      config.quality,
    );
  });

  return { blob, outputName };
}

export async function runLiveSlimmerBenchmark(
  photos: PhotoRecord[],
  store: LoadedMediaStore,
  config: SlimmerConfig,
): Promise<{
  items: SlimmerResultItem[];
  blobs: Array<{ name: string; bytes: Uint8Array }>;
  totalOriginalBytes: number;
  totalSlimmedBytes: number;
  totalSavedBytes: number;
  totalSavedPct: number;
}> {
  const picks = photos.filter((p) => p.flag === 'pick');
  const targets = picks.length > 0 ? picks : photos.filter((p) => p.flag !== 'reject');

  const items: SlimmerResultItem[] = [];
  const blobs: Array<{ name: string; bytes: Uint8Array }> = [];

  for (const photo of targets) {
    const { blob, outputName } = await reencodePhotoBlob(photo, store, config);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    // For local files use true file size; for demo frames compare real encoded output against high-quality JPEG baseline
    let originalBaseline = photo.sizeBytes;
    if (photo.isDemo) {
      const baseRes = await reencodePhotoBlob(photo, store, {
        format: 'image/jpeg',
        quality: 0.98,
        maxLongEdge: 0,
      });
      originalBaseline = Math.max(bytes.byteLength, baseRes.blob.size);
    }
    const slimmedBytes = bytes.byteLength;
    const savedBytes = Math.max(0, originalBaseline - slimmedBytes);
    const savedPct =
      originalBaseline > 0 ? Number(((savedBytes / originalBaseline) * 100).toFixed(1)) : 0;

    items.push({
      photoId: photo.id,
      name: photo.name,
      outputName,
      originalBytes: originalBaseline,
      slimmedBytes,
      savedBytes,
      savedPct,
    });
    blobs.push({ name: outputName, bytes });
  }

  const totalOriginalBytes = items.reduce((a, b) => a + b.originalBytes, 0);
  const totalSlimmedBytes = items.reduce((a, b) => a + b.slimmedBytes, 0);
  const totalSavedBytes = Math.max(0, totalOriginalBytes - totalSlimmedBytes);
  const totalSavedPct =
    totalOriginalBytes > 0
      ? Number(((totalSavedBytes / totalOriginalBytes) * 100).toFixed(1))
      : 0;

  return {
    items,
    blobs,
    totalOriginalBytes,
    totalSlimmedBytes,
    totalSavedBytes,
    totalSavedPct,
  };
}

export function triggerDownloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadFilesAsZip(
  entries: Array<{ name: string; bytes: Uint8Array }>,
  zipName: string,
): void {
  const zipped = createZipArchive(
    entries.map((entry) => ({
      name: entry.name,
      data: entry.bytes,
    })),
  );
  const copy = new Uint8Array(zipped.byteLength);
  copy.set(zipped);
  triggerDownloadBlob(new Blob([copy.buffer], { type: 'application/zip' }), zipName);
}

/**
 * 1-Click "Picked Batch ZIP Export" (Zero-dependency local ZIP generator).
 * Bundles all Picked photos (Original files OR Slimmed WebP/JPEG exports) +
 * Lightroom `.xmp` sidecars + `cull-manifest.json` in a single local `.zip` download.
 */
export async function exportPickedBatchZip(
  photos: PhotoRecord[],
  stacks: BurstStack[],
  store: LoadedMediaStore,
  options: {
    mode: 'original' | 'slimmed';
    slimmerConfig: SlimmerConfig;
    includeXmp?: boolean;
    sidecarFormat?: SidecarFormat;
    includeManifest?: boolean;
  },
): Promise<PickedBatchZipResult | null> {
  const picks = photos.filter((p) => p.flag === 'pick');
  const targets = picks.length > 0 ? picks : photos.filter((p) => p.isCrownPick);
  if (targets.length === 0) return null;

  const items: PickedExportFilePayload[] = [];
  for (const photo of targets) {
    if (options.mode === 'original') {
      const localFile = store.files.get(photo.id);
      if (localFile) {
        items.push({
          photo,
          fileName: photo.name,
          bytes: new Uint8Array(await localFile.arrayBuffer()),
        });
      } else {
        const { blob } = await reencodePhotoBlob(photo, store, {
          format: 'image/jpeg',
          quality: 0.95,
          maxLongEdge: 0,
        });
        items.push({
          photo,
          fileName: photo.name,
          bytes: new Uint8Array(await blob.arrayBuffer()),
        });
      }
    } else {
      const { blob, outputName } = await reencodePhotoBlob(photo, store, options.slimmerConfig);
      items.push({
        photo,
        fileName: outputName,
        bytes: new Uint8Array(await blob.arrayBuffer()),
      });
    }
  }

  const built = buildPickedBatchZip({
    items,
    stacks,
    mode: options.mode,
    includeXmp: options.includeXmp ?? true,
    sidecarFormat: options.sidecarFormat ?? 'lightroom',
    includeManifest: options.includeManifest ?? true,
    slimmerConfig: options.mode === 'slimmed' ? options.slimmerConfig : undefined,
  });

  const copy = new Uint8Array(built.zipBytes.byteLength);
  copy.set(built.zipBytes);
  triggerDownloadBlob(new Blob([copy.buffer], { type: 'application/zip' }), built.fileName);
  return built;
}

export async function exportOriginalPicksZip(
  photos: PhotoRecord[],
  store: LoadedMediaStore,
): Promise<number> {
  const picks = photos.filter((p) => p.flag === 'pick');
  const targets = picks.length > 0 ? picks : photos.filter((p) => p.isCrownPick);
  const entries: Array<{ name: string; bytes: Uint8Array }> = [];

  for (const p of targets) {
    const file = store.files.get(p.id);
    if (file) {
      entries.push({ name: p.name, bytes: new Uint8Array(await file.arrayBuffer()) });
    } else {
      const { blob } = await reencodePhotoBlob(p, store, {
        format: 'image/jpeg',
        quality: 0.95,
        maxLongEdge: 0,
      });
      entries.push({ name: p.name, bytes: new Uint8Array(await blob.arrayBuffer()) });
    }
  }

  if (entries.length > 0) {
    downloadFilesAsZip(entries, 'culldesk-picks.zip');
  }
  return entries.length;
}

export async function savePicksToLocalFolder(
  photos: PhotoRecord[],
  store: LoadedMediaStore,
): Promise<number | null> {
  const picker = (window as unknown as {
    showDirectoryPicker?: (opts?: { mode?: 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
  }).showDirectoryPicker;
  if (!picker) return null;

  const dirHandle = await picker({ mode: 'readwrite' });
  const picks = photos.filter((p) => p.flag === 'pick');
  const targets = picks.length > 0 ? picks : photos.filter((p) => p.isCrownPick);
  let count = 0;

  for (const p of targets) {
    const fileHandle = await dirHandle.getFileHandle(p.name, { create: true });
    const writable = await fileHandle.createWritable();
    const localFile = store.files.get(p.id);
    if (localFile) {
      await writable.write(localFile);
    } else {
      const { blob } = await reencodePhotoBlob(p, store, {
        format: 'image/jpeg',
        quality: 0.95,
        maxLongEdge: 0,
      });
      await writable.write(blob);
    }
    await writable.close();
    count++;
  }

  return count;
}

/**
 * Generates and caches a transparent pixel-exact PNG DataURL marking blown highlights
 * (>=252 vermilion) and crushed shadows (<=3 steel-blue) for the Blinkies overlay.
 */
export async function getOrBuildClippingOverlayUrl(
  photo: PhotoRecord,
  store: LoadedMediaStore,
): Promise<string | null> {
  const existing = store.clippingUrls.get(photo.id);
  if (existing) return existing;

  let raw = store.rawFrames.get(photo.id);
  if (!raw) {
    const srcUrl = photo.fullUrl || photo.previewUrl;
    if (!srcUrl) return null;
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = srcUrl;
    });
    const longEdge = Math.max(img.naturalWidth || 1, img.naturalHeight || 1);
    const scale = longEdge > 960 ? 960 / longEdge : 1;
    const w = Math.max(16, Math.round((img.naturalWidth || 1) * scale));
    const h = Math.max(16, Math.round((img.naturalHeight || 1) * scale));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, w, h);
    raw = { width: w, height: h, data: ctx.getImageData(0, 0, w, h).data };
    store.rawFrames.set(photo.id, raw);
  }

  const mask = computeClippingMask(raw);
  const outCanvas = document.createElement('canvas');
  outCanvas.width = mask.width;
  outCanvas.height = mask.height;
  const ctx = outCanvas.getContext('2d');
  if (!ctx) return null;
  const imgData = ctx.createImageData(mask.width, mask.height);
  imgData.data.set(mask.maskRgba);
  ctx.putImageData(imgData, 0, 0);
  const dataUrl = outCanvas.toDataURL('image/png');
  store.clippingUrls.set(photo.id, dataUrl);
  return dataUrl;
}

async function decodeUrlToRawAtSize(url: string, width: number, height: number): Promise<RawImageData> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = reject;
    el.src = url;
  });
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return { width, height, data: new Uint8ClampedArray(width * height * 4) };
  }
  ctx.drawImage(img, 0, 0, width, height);
  return { width, height, data: ctx.getImageData(0, 0, width, height).data };
}

export interface LiveSplitPreviewResult {
  originalUrl: string;
  compressedUrl: string;
  outputName: string;
  metrics: SplitPreviewMetrics;
}

/**
 * Re-encodes one selected photo in browser RAM for the interactive 200% Before/After
 * Storage Slimmer Split Preview and computes live PSNR (dB) + exact byte savings.
 */
export async function renderSingleSlimPreview(
  photo: PhotoRecord,
  store: LoadedMediaStore,
  config: SlimmerConfig,
): Promise<LiveSplitPreviewResult> {
  const { blob, outputName } = await reencodePhotoBlob(photo, store, config);
  const compressedUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });

  let originalBaseline = photo.sizeBytes;
  if (photo.isDemo) {
    const baseRes = await reencodePhotoBlob(photo, store, {
      format: 'image/jpeg',
      quality: 0.98,
      maxLongEdge: 0,
    });
    originalBaseline = Math.max(blob.size, baseRes.blob.size);
  }

  const originalUrl = photo.fullUrl || photo.previewUrl || compressedUrl;
  const rawOrig = store.rawFrames.get(photo.id);
  let psnrDb = 42.5;
  if (rawOrig) {
    const decodedComp = await decodeUrlToRawAtSize(compressedUrl, rawOrig.width, rawOrig.height);
    psnrDb = computePsnrDb(rawOrig, decodedComp);
  }

  return {
    originalUrl,
    compressedUrl,
    outputName,
    metrics: computeSplitPreviewMetrics(originalBaseline, blob.size, psnrDb),
  };
}
