export interface RawImageData {
  width: number;
  height: number;
  data: Uint8ClampedArray | Uint8Array;
}

export type FlagStatus = 'pick' | 'reject' | 'unflagged';

export type RawFormat = 'ARW' | 'CR2' | 'CR3' | 'NEF' | 'RAF' | 'DNG' | 'ORF' | 'RW2' | 'PEF' | 'RAW';

export type QualityIssue =
  | 'motion-blur'
  | 'soft-focus'
  | 'overexposed'
  | 'underexposed'
  | 'flat-contrast';

export type ExposureStatus = 'balanced' | 'overexposed' | 'underexposed' | 'clipped';

export interface PhotoExif {
  takenAt?: number;
  camera?: string;
  bodySerialNumber?: string;
  lens?: string;
  aperture?: string;
  shutter?: string;
  iso?: number;
  focalLength?: string;
  orientation?: number;
  width: number;
  height: number;
}

export interface HistogramSummary {
  luma: number[]; // 256 bins (normalized 0..1 for display)
  red: number[]; // 256 bins
  green: number[]; // 256 bins
  blue: number[]; // 256 bins
}

export interface ExposureAudit {
  meanLuma: number; // 0..255
  blownHighlightsPct: number; // 0..100
  crushedShadowsPct: number; // 0..100
  dynamicRangeScore: number; // 0..100
  status: ExposureStatus;
}

export interface FocalPoint {
  x: number; // 0..1 normalized
  y: number; // 0..1 normalized
  confidence: number; // 0..1
  regionType: 'portrait' | 'subject' | 'center';
  box: {
    x: number; // 0..1
    y: number; // 0..1
    w: number; // 0..1
    h: number; // 0..1
  };
}

export interface QualityMetrics {
  globalLaplacian: number;
  subjectLaplacian: number;
  sharpnessScore: number; // 0..100
  tenengradScore: number; // 0..100
  microContrastScore: number; // 0..100
  directionalRatio: number; // >1 indicates directional smear
  exposure: ExposureAudit;
  focalPoint: FocalPoint;
  compositeScore: number; // 0..100 Crown Pick score
  issues: QualityIssue[];
  histogram: HistogramSummary;
}

export interface BurstFeatures {
  dHash: bigint;
  dHashHex: string;
  colorHistogram: number[]; // 48-bin L2-normalized RGB histogram
}

export const XMP_COLORS = ['Red', 'Yellow', 'Green', 'Blue', 'Purple'] as const;
export type XmpColor = typeof XMP_COLORS[number] | '';

export interface PhotoRecord {
  id: string;
  name: string;
  filePath?: string;
  sizeBytes: number;
  mimeType: string;
  lastModified: number;
  exif: PhotoExif;
  metrics: QualityMetrics;
  dHashHex: string;
  colorHistogram: number[];
  stackId: string;
  isCrownPick: boolean;
  flag: FlagStatus;
  rating: number; // 0..5
  /** Undefined follows pick/reject status. Empty string explicitly clears the label. */
  colorLabel?: XmpColor;
  cameraOffsetSec?: number;
  syncedTimeMs?: number;
  previewUrl?: string;
  fullUrl?: string;
  isRaw?: boolean;
  rawFormat?: RawFormat;
  isDemo?: boolean;
  demoStackKey?: string;
  demoNoteEn?: string;
  demoNoteZh?: string;
}

export interface BurstStack {
  id: string;
  index: number;
  labelEn: string;
  labelZh: string;
  photoIds: string[];
  crownPhotoId: string;
  collapsed: boolean;
  avgSimilarity: number; // 0..100
  timeSpanMs: number;
}

export interface BurstClusterOptions {
  maxHamming?: number;
  timeWindowMs?: number;
  minColorSimilarity?: number;
  /** Signed corrections added to EXIF times, keyed by model and body serial. */
  cameraOffsetsSec?: Readonly<Record<string, number>>;
  /** Optional time-only matching for different camera angles. */
  syncWindowMs?: number;
}

export type ViewMode = 'grid' | 'compare' | 'export';
export type FilterMode = 'all' | 'picks' | 'rejects' | 'unflagged' | 'crowns';
export type LoupeZoom = 1 | 2 | 4;

export interface SlimmerConfig {
  format: 'image/webp' | 'image/jpeg';
  quality: number; // 0.70..0.96
  maxLongEdge: number; // 0 = original, else px
}

export interface SlimmerResultItem {
  photoId: string;
  name: string;
  outputName: string;
  originalBytes: number;
  slimmedBytes: number;
  savedBytes: number;
  savedPct: number;
}
