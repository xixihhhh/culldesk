import { extractBurstFeatures } from './burst';
import { analyzePhotoQuality } from './quality';
import type { BurstFeatures, QualityMetrics, RawImageData } from './types';

export interface WorkerAnalyzeRequest {
  id: string;
  width: number;
  height: number;
  buffer: ArrayBuffer;
}

export interface WorkerAnalyzeResponse {
  id: string;
  metrics: QualityMetrics;
  dHashHex: string;
  colorHistogram: number[];
}

export function analyzeImageBuffer(image: RawImageData): {
  metrics: QualityMetrics;
  burst: BurstFeatures;
} {
  const metrics = analyzePhotoQuality(image);
  const burst = extractBurstFeatures(image);
  return { metrics, burst };
}
