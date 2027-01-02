import {
  APP_VERSION,
  generateSidecarContent,
  getSidecarFileName,
  xmpColor,
  xmpRating,
  type SidecarFormat,
} from './export-formats';
import type { BurstStack, PhotoRecord, SlimmerConfig } from './types';

export interface ZipEntryInput {
  name: string;
  data: Uint8Array;
  date?: Date;
}

export interface PickedExportFilePayload {
  photo: PhotoRecord;
  fileName: string;
  bytes: Uint8Array;
}

export interface CullManifestEntry {
  id: string;
  originalName: string;
  exportedName: string;
  xmpSidecar?: string;
  stackId: string;
  stackLabelEn: string;
  isCrownPick: boolean;
  flag: PhotoRecord['flag'];
  rating: number;
  xmpRating: number;
  colorLabel: PhotoRecord['colorLabel'];
  isRaw: boolean;
  rawFormat?: PhotoRecord['rawFormat'];
  originalBytes: number;
  exportedBytes: number;
  savedBytes: number;
  exif: PhotoRecord['exif'];
  scores: {
    compositeScore: number;
    sharpnessScore: number;
    tenengradScore: number;
    microContrastScore: number;
    blownHighlightsPct: number;
    crushedShadowsPct: number;
  };
}

export interface CullZipManifest {
  tool: 'CullDesk';
  version: '0.6.0';
  mode: 'original' | 'slimmed';
  generatedAt: string;
  includeXmp: boolean;
  sidecarFormat: SidecarFormat;
  slimmerConfig?: SlimmerConfig;
  summary: {
    pickedCount: number;
    rawCount: number;
    xmpCount: number;
    totalOriginalBytes: number;
    totalExportedBytes: number;
    totalSavedBytes: number;
    totalSavedPct: number;
  };
  entries: CullManifestEntry[];
}

export interface PickedBatchZipOptions {
  items: PickedExportFilePayload[];
  stacks?: BurstStack[];
  mode: 'original' | 'slimmed';
  includeXmp?: boolean;
  sidecarFormat?: SidecarFormat;
  includeManifest?: boolean;
  slimmerConfig?: SlimmerConfig;
  generatedAt?: string;
  zipFileName?: string;
}

export interface PickedBatchZipResult {
  zipBytes: Uint8Array;
  fileName: string;
  manifest: CullZipManifest;
  entryNames: string[];
  entryCount: number;
  totalBytes: number;
}

// Precomputed standard IEEE 802.3 CRC-32 table (zero external dependencies)
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

/**
 * Computes standard IEEE 802.3 CRC-32 checksum over a byte buffer.
 */
export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.byteLength; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function encodeDosTimeDate(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, Math.min(2107, date.getUTCFullYear()));
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  const hours = date.getUTCHours();
  const minutes = date.getUTCMinutes();
  const seconds = Math.floor(date.getUTCSeconds() / 2);

  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

function sanitizeZipPath(rawName: string): string {
  const normalized = rawName
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .split('/')
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .join('/');
  return normalized || 'file.bin';
}

function makeUniqueEntryName(
  name: string,
  used: Set<string>,
  reserveSidecarFormat?: SidecarFormat,
): string {
  const clean = sanitizeZipPath(name);
  const key = (value: string) => value.normalize('NFC').toLowerCase();
  const conflicts = (value: string) =>
    used.has(key(value)) ||
    (reserveSidecarFormat !== undefined && used.has(key(getSidecarFileName(value, reserveSidecarFormat))));
  if (!conflicts(clean)) {
    used.add(key(clean));
    return clean;
  }
  const dotIdx = clean.lastIndexOf('.');
  const slashIdx = clean.lastIndexOf('/');
  const hasExt = dotIdx > slashIdx + 1;
  const stem = hasExt ? clean.slice(0, dotIdx) : clean;
  const ext = hasExt ? clean.slice(dotIdx) : '';
  let counter = 2;
  let candidate = `${stem}_${counter}${ext}`;
  while (conflicts(candidate)) {
    counter++;
    candidate = `${stem}_${counter}${ext}`;
  }
  used.add(key(candidate));
  return candidate;
}

/**
 * Zero-dependency pure TypeScript PKWARE ZIP (Store / Method 0, UTF-8 bit 11) archive generator.
 * Ideal for local photo bundles (JPEG/WebP/RAW are already compressed) with instant RAM packing.
 */
export function createZipArchive(entries: ZipEntryInput[]): Uint8Array {
  const encoder = new TextEncoder();
  const usedNames = new Set<string>();
  const defaultDate = new Date();

  const prepared = entries.map((entry) => {
    const safeName = makeUniqueEntryName(entry.name, usedNames);
    const nameBytes = encoder.encode(safeName);
    const checksum = crc32(entry.data);
    const { dosTime, dosDate } = encodeDosTimeDate(entry.date ?? defaultDate);
    return {
      name: safeName,
      nameBytes,
      data: entry.data,
      crc: checksum,
      size: entry.data.byteLength,
      dosTime,
      dosDate,
      localHeaderOffset: 0,
    };
  });

  let localSectionBytes = 0;
  let centralDirBytes = 0;
  for (const item of prepared) {
    item.localHeaderOffset = localSectionBytes;
    localSectionBytes += 30 + item.nameBytes.byteLength + item.size;
    centralDirBytes += 46 + item.nameBytes.byteLength;
  }

  const totalSize = localSectionBytes + centralDirBytes + 22;
  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);

  // 1. Write Local File Headers + File Data
  let cursor = 0;
  for (const item of prepared) {
    view.setUint32(cursor, 0x04034b50, true); // Local file header signature
    view.setUint16(cursor + 4, 20, true); // Version needed to extract (2.0)
    view.setUint16(cursor + 6, 0x0800, true); // General purpose bit flag: UTF-8 filename (bit 11)
    view.setUint16(cursor + 8, 0, true); // Compression method: 0 (STORE)
    view.setUint16(cursor + 10, item.dosTime, true);
    view.setUint16(cursor + 12, item.dosDate, true);
    view.setUint32(cursor + 14, item.crc, true);
    view.setUint32(cursor + 18, item.size, true); // Compressed size
    view.setUint32(cursor + 22, item.size, true); // Uncompressed size
    view.setUint16(cursor + 26, item.nameBytes.byteLength, true);
    view.setUint16(cursor + 28, 0, true); // Extra field length
    cursor += 30;

    out.set(item.nameBytes, cursor);
    cursor += item.nameBytes.byteLength;

    out.set(item.data, cursor);
    cursor += item.size;
  }

  // 2. Write Central Directory Headers
  const centralDirOffset = cursor;
  for (const item of prepared) {
    view.setUint32(cursor, 0x02014b50, true); // Central directory file header signature
    view.setUint16(cursor + 4, 20, true); // Version made by
    view.setUint16(cursor + 6, 20, true); // Version needed to extract
    view.setUint16(cursor + 8, 0x0800, true); // UTF-8 filename bit 11
    view.setUint16(cursor + 10, 0, true); // Compression method: STORE
    view.setUint16(cursor + 12, item.dosTime, true);
    view.setUint16(cursor + 14, item.dosDate, true);
    view.setUint32(cursor + 16, item.crc, true);
    view.setUint32(cursor + 20, item.size, true);
    view.setUint32(cursor + 24, item.size, true);
    view.setUint16(cursor + 28, item.nameBytes.byteLength, true);
    view.setUint16(cursor + 30, 0, true); // Extra field length
    view.setUint16(cursor + 32, 0, true); // Comment length
    view.setUint16(cursor + 34, 0, true); // Disk number start
    view.setUint16(cursor + 36, 0, true); // Internal file attributes
    view.setUint32(cursor + 38, 0, true); // External file attributes
    view.setUint32(cursor + 42, item.localHeaderOffset, true);
    cursor += 46;

    out.set(item.nameBytes, cursor);
    cursor += item.nameBytes.byteLength;
  }

  // 3. Write End of Central Directory Record (EOCD)
  view.setUint32(cursor, 0x06054b50, true); // EOCD signature
  view.setUint16(cursor + 4, 0, true); // Disk number
  view.setUint16(cursor + 6, 0, true); // Disk with central dir
  view.setUint16(cursor + 8, prepared.length, true); // Entries on this disk
  view.setUint16(cursor + 10, prepared.length, true); // Total entries
  view.setUint32(cursor + 12, centralDirBytes, true); // Size of central directory
  view.setUint32(cursor + 16, centralDirOffset, true); // Offset of central directory
  view.setUint16(cursor + 20, 0, true); // Comment length

  return out;
}

/**
 * Packages all Picked photos (Original or Slimmed WebP/JPEG) together with matching
 * Adobe Lightroom `.xmp` sidecars and a structured `cull-manifest.json` in one local `.zip`.
 */
export function buildPickedBatchZip(options: PickedBatchZipOptions): PickedBatchZipResult {
  const includeXmp = options.includeXmp ?? true;
  const sidecarFormat: SidecarFormat = options.sidecarFormat ?? 'lightroom';
  const includeManifest = options.includeManifest ?? true;
  const generatedAt = options.generatedAt ?? new Date().toISOString();
  const encoder = new TextEncoder();
  const stackMap = new Map((options.stacks ?? []).map((s) => [s.id, s]));

  const zipEntries: ZipEntryInput[] = [];
  const manifestEntries: CullManifestEntry[] = [];
  const usedNames = new Set<string>();
  let xmpCount = 0;

  for (const item of options.items) {
    // RAW and JPEG may have the same stem. Rename the photo together with its sidecar.
    const exportedName = makeUniqueEntryName(
      item.fileName,
      usedNames,
      includeXmp ? sidecarFormat : undefined,
    );
    const mtime = item.photo.lastModified > 0 ? new Date(item.photo.lastModified) : new Date(generatedAt);

    zipEntries.push({
      name: exportedName,
      data: item.bytes,
      date: mtime,
    });

    let xmpName: string | undefined;
    if (includeXmp) {
      xmpName = makeUniqueEntryName(getSidecarFileName(exportedName, sidecarFormat), usedNames);
      const sidecarXml = generateSidecarContent(item.photo, sidecarFormat);
      zipEntries.push({
        name: xmpName,
        data: encoder.encode(sidecarXml),
        date: mtime,
      });
      xmpCount++;
    }

    const originalBytes = item.photo.sizeBytes;
    const exportedBytes = item.bytes.byteLength;
    const savedBytes = Math.max(0, originalBytes - exportedBytes);
    const stack = stackMap.get(item.photo.stackId);

    manifestEntries.push({
      id: item.photo.id,
      originalName: item.photo.name,
      exportedName,
      xmpSidecar: xmpName,
      stackId: item.photo.stackId,
      stackLabelEn: stack?.labelEn ?? item.photo.stackId,
      isCrownPick: item.photo.isCrownPick,
      flag: item.photo.flag,
      rating: item.photo.rating,
      xmpRating: xmpRating(item.photo),
      colorLabel: xmpColor(item.photo),
      isRaw: Boolean(item.photo.isRaw),
      rawFormat: item.photo.rawFormat,
      originalBytes,
      exportedBytes,
      savedBytes,
      exif: item.photo.exif,
      scores: {
        compositeScore: item.photo.metrics.compositeScore,
        sharpnessScore: item.photo.metrics.sharpnessScore,
        tenengradScore: item.photo.metrics.tenengradScore,
        microContrastScore: item.photo.metrics.microContrastScore,
        blownHighlightsPct: item.photo.metrics.exposure.blownHighlightsPct,
        crushedShadowsPct: item.photo.metrics.exposure.crushedShadowsPct,
      },
    });
  }

  const totalOriginalBytes = manifestEntries.reduce((acc, e) => acc + e.originalBytes, 0);
  const totalExportedBytes = manifestEntries.reduce((acc, e) => acc + e.exportedBytes, 0);
  const totalSavedBytes = Math.max(0, totalOriginalBytes - totalExportedBytes);
  const totalSavedPct =
    totalOriginalBytes > 0
      ? Number(((totalSavedBytes / totalOriginalBytes) * 100).toFixed(1))
      : 0;

  const manifest: CullZipManifest = {
    tool: 'CullDesk',
    version: APP_VERSION,
    mode: options.mode,
    generatedAt,
    includeXmp,
    sidecarFormat,
    slimmerConfig: options.mode === 'slimmed' ? options.slimmerConfig : undefined,
    summary: {
      pickedCount: manifestEntries.length,
      rawCount: manifestEntries.filter((e) => e.isRaw).length,
      xmpCount,
      totalOriginalBytes,
      totalExportedBytes,
      totalSavedBytes,
      totalSavedPct,
    },
    entries: manifestEntries,
  };

  if (includeManifest) {
    zipEntries.push({
      name: 'cull-manifest.json',
      data: encoder.encode(`${JSON.stringify(manifest, null, 2)}\n`),
      date: new Date(generatedAt),
    });
  }

  const zipBytes = createZipArchive(zipEntries);
  const defaultZipName =
    options.mode === 'slimmed'
      ? 'culldesk-picked-slimmed-batch.zip'
      : 'culldesk-picked-originals-batch.zip';

  return {
    zipBytes,
    fileName: options.zipFileName ?? defaultZipName,
    manifest,
    entryNames: zipEntries.map((e) => e.name),
    entryCount: zipEntries.length,
    totalBytes: zipBytes.byteLength,
  };
}
