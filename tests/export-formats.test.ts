import { describe, expect, it } from 'vitest';
import { clusterIntoBursts } from '../src/engine/burst';
import {
  ENGINE_PRESETS,
  generateAuditCsv,
  generateAuditJson,
  generateLightroomXmp,
  getXmpSidecarName,
} from '../src/engine/export-formats';
import { buildSampleGallerySession } from '../src/engine/samples';
import { createInitialTriageState, triageReducer } from '../src/engine/triage';

describe('Professional Export Formats (Lightroom XMP, CSV, JSON) & Live Re-Clustering', () => {
  const sample = buildSampleGallerySession(240, 160);

  it('generates valid Adobe Lightroom / Bridge XMP sidecars for Picks, Rejects, and Crown Picks', () => {
    const crown = sample.photos.find((p) => p.isCrownPick)!;
    const reject = sample.photos.find((p) => p.flag === 'reject')!;

    const xmpPick = generateLightroomXmp(crown);
    expect(xmpPick).toContain('<?xpacket begin=');
    expect(xmpPick).toContain('xmp:Rating="5"');
    expect(xmpPick).toContain('xmp:Label="Green"');
    expect(xmpPick).toContain('culldesk:crown-pick');
    expect(xmpPick).toContain(`score=${crown.metrics.compositeScore}`);

    const xmpReject = generateLightroomXmp(reject);
    expect(xmpReject).toContain('xmp:Rating="-1"');
    expect(xmpReject).toContain('xmp:Label="Red"');
    expect(xmpReject).toContain('culldesk:flag-reject');
  });

  it('derives clean .xmp sidecar filenames across photo extensions', () => {
    expect(getXmpSidecarName('SHIBUYA_0412.JPG')).toBe('SHIBUYA_0412.xmp');
    expect(getXmpSidecarName('DSC09912.png')).toBe('DSC09912.xmp');
    expect(getXmpSidecarName('trip.01.webp')).toBe('trip.01.xmp');
  });

  it('exports UTF-8 BOM RFC-4180 CSV audit sheet containing all 12 frames and headers', () => {
    const csv = generateAuditCsv(sample.photos, sample.stacks);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    const lines = csv.trim().split('\r\n');
    expect(lines).toHaveLength(13); // 1 header + 12 rows
    expect(lines[0]).toContain('Filename,BurstStack,StackLabel,CrownPick');
    expect(csv).toContain('SHIBUYA_0412.JPG');
    expect(csv).toContain('GINZA_0882.JPG');
    expect(csv).toContain('DOLOMITES_1203.JPG');
  });

  it('exports valid structured JSON audit report with summary telemetry', () => {
    const raw = generateAuditJson(sample.photos, sample.stacks);
    const parsed = JSON.parse(raw) as {
      tool: string;
      summary: { totalPhotos: number; totalStacks: number; picksCount: number };
      photos: Array<{ name: string; metrics: { compositeScore: number } }>;
    };
    expect(parsed.tool).toBe('CullDesk');
    expect(parsed.summary.totalPhotos).toBe(12);
    expect(parsed.summary.totalStacks).toBe(3);
    expect(parsed.summary.picksCount).toBe(3);
    expect(parsed.photos).toHaveLength(12);
  });

  it('exposes calibrated portrait, street, and landscape engine tuning presets', () => {
    expect(ENGINE_PRESETS.landscape.maxHamming).toBeLessThan(ENGINE_PRESETS.street.maxHamming);
    expect(ENGINE_PRESETS.landscape.blurThreshold).toBeGreaterThan(
      ENGINE_PRESETS.street.blurThreshold,
    );
  });

  it('supports live RECLUSTER reducer action while keeping selectedPhotoId intact', () => {
    const init = createInitialTriageState(sample.photos, sample.stacks);
    const strict = clusterIntoBursts(sample.photos, { maxHamming: 2, timeWindowMs: 100 });
    const updated = triageReducer(init, {
      type: 'RECLUSTER',
      photos: strict.photos,
      stacks: strict.stacks,
    });
    expect(updated.stacks.length).toBeGreaterThan(init.stacks.length);
    expect(updated.selectedPhotoId).toBe(init.selectedPhotoId);
  });
});
