import { analyzeImageBuffer } from '../engine/analyzer';
import type { WorkerAnalyzeRequest, WorkerAnalyzeResponse } from '../engine/analyzer';

self.onmessage = (event: MessageEvent<WorkerAnalyzeRequest>) => {
  const { id, width, height, buffer } = event.data;
  const data = new Uint8ClampedArray(buffer);
  const { metrics, burst } = analyzeImageBuffer({ width, height, data });

  const response: WorkerAnalyzeResponse = {
    id,
    metrics,
    dHashHex: burst.dHashHex,
    colorHistogram: burst.colorHistogram,
  };
  self.postMessage(response);
};
