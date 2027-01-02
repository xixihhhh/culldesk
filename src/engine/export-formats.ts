import { XMP_COLORS, type BurstStack, type PhotoRecord, type XmpColor } from './types';

export const APP_VERSION = '0.6.0' as const;

export const SIDECAR_FORMATS = ['lightroom', 'darktable', 'captureone'] as const;
export type SidecarFormat = (typeof SIDECAR_FORMATS)[number];

/**
 * Darktable official `dt_colorlabels_enum` mapping:
 * 0 = Red (Reject), 1 = Yellow (Crown), 2 = Green (Pick), 3 = Blue, 4 = Purple.
 */
export const DARKTABLE_COLOR_INDEX: Record<Exclude<XmpColor, ''>, number> = {
  Red: 0,
  Yellow: 1,
  Green: 2,
  Blue: 3,
  Purple: 4,
};

/**
 * Capture One official `ColorTagIndex` mapping:
 * 0 = None, 1 = Red (Reject), 3 = Yellow (Crown), 4 = Green (Pick), 5 = Blue, 7 = Purple.
 */
export const CAPTURE_ONE_COLOR_INDEX: Record<Exclude<XmpColor, ''>, number> = {
  Red: 1,
  Yellow: 3,
  Green: 4,
  Blue: 5,
  Purple: 7,
};

export interface EngineTuningConfig {
  preset: 'portrait' | 'street' | 'landscape' | 'custom';
  maxHamming: number;
  timeWindowSec: number;
  blurThreshold: number;
}

export const ENGINE_PRESETS: Record<
  Exclude<EngineTuningConfig['preset'], 'custom'>,
  Omit<EngineTuningConfig, 'preset'>
> = {
  portrait: {
    maxHamming: 12,
    timeWindowSec: 15,
    blurThreshold: 58,
  },
  street: {
    maxHamming: 15,
    timeWindowSec: 22,
    blurThreshold: 50,
  },
  landscape: {
    maxHamming: 9,
    timeWindowSec: 12,
    blurThreshold: 64,
  },
};

function escapeXml(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function parseSidecarFormat(raw?: string): SidecarFormat {
  if (raw === undefined || raw === '') return 'lightroom';
  const normalized = raw.trim().toLowerCase();
  if ((SIDECAR_FORMATS as readonly string[]).includes(normalized)) {
    return normalized as SidecarFormat;
  }
  throw new Error(
    `Unsupported sidecar format "${raw}". Expected one of: lightroom, darktable, captureone.`,
  );
}

export function getSidecarExtension(format: SidecarFormat): '.xmp' | '.cos' {
  return format === 'captureone' ? '.cos' : '.xmp';
}

export function xmpColor(photo: PhotoRecord): XmpColor {
  if (photo.colorLabel === '' || (photo.colorLabel && XMP_COLORS.includes(photo.colorLabel))) {
    return photo.colorLabel;
  }
  if (photo.flag === 'pick') return 'Green';
  if (photo.flag === 'reject') return 'Red';
  return photo.isCrownPick ? 'Yellow' : '';
}

export function xmpRating(photo: PhotoRecord): number {
  if (photo.flag === 'reject') return -1;
  return Number.isFinite(photo.rating) ? Math.max(0, Math.min(5, Math.round(photo.rating))) : 0;
}

export function darktableColorLabelIndex(photo: PhotoRecord): number | null {
  const color = xmpColor(photo);
  return color ? DARKTABLE_COLOR_INDEX[color] : null;
}

export function captureOneRating(photo: PhotoRecord): number {
  if (photo.flag === 'reject') return 0;
  return Number.isFinite(photo.rating) ? Math.max(0, Math.min(5, Math.round(photo.rating))) : 0;
}

export function captureOneColorTagIndex(photo: PhotoRecord): number {
  const color = xmpColor(photo);
  return color ? CAPTURE_ONE_COLOR_INDEX[color] : 0;
}

function buildPhotoTelemetrySummary(photo: PhotoRecord): string {
  return `CullDesk score=${photo.metrics.compositeScore} sharp=${photo.metrics.sharpnessScore} lap=${photo.metrics.subjectLaplacian} blown=${photo.metrics.exposure.blownHighlightsPct}% stack=${photo.stackId}${photo.isCrownPick ? ' crown=true' : ''}`;
}

function getLeafPhotoName(photo: PhotoRecord): string {
  return photo.name.split(/[\\/]/).pop() || photo.id;
}

/**
 * Generates an Adobe Lightroom Classic / Bridge compatible XMP sidecar XML file
 * encoding Pick/Reject status, Star Rating (-1 or 0-5), Color Label, and CullDesk telemetry.
 */
export function generateLightroomXmp(photo: PhotoRecord): string {
  const rating = xmpRating(photo);
  const label = xmpColor(photo);
  const summary = buildPhotoTelemetrySummary(photo);

  return [
    '<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>',
    `<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="CullDesk ${APP_VERSION}">`,
    '  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
    '    <rdf:Description rdf:about=""',
    '      xmlns:xmp="http://ns.adobe.com/xap/1.0/"',
    '      xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/"',
    '      xmlns:dc="http://purl.org/dc/elements/1.1/"',
    `      xmp:CreatorTool="CullDesk Local Darkroom ${APP_VERSION}"`,
    `      xmp:Rating="${rating}"`,
    `      xmp:Label="${label}"`,
    `      photoshop:Instructions="${escapeXml(summary)}">`,
    '      <dc:subject>',
    '        <rdf:Bag>',
    `          <rdf:li>${escapeXml(`culldesk:${photo.stackId}`)}</rdf:li>`,
    photo.isCrownPick ? '          <rdf:li>culldesk:crown-pick</rdf:li>' : '',
    `          <rdf:li>${escapeXml(`culldesk:flag-${photo.flag}`)}</rdf:li>`,
    ...photo.metrics.issues.map(
      (issue) => `          <rdf:li>${escapeXml(`culldesk:issue-${issue}`)}</rdf:li>`,
    ),
    '        </rdf:Bag>',
    '      </dc:subject>',
    '    </rdf:Description>',
    '  </rdf:RDF>',
    '</x:xmpmeta>',
    '<?xpacket end="w"?>',
    '',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Generates a Darktable-native XMP sidecar (`darktable:xmp_version="5"`) with `xmp:Rating`
 * (`-1` for Rejected, `0..5` for stars) and `<darktable:colorlabels>` RDF sequence.
 */
export function generateDarktableXmp(photo: PhotoRecord): string {
  const rating = xmpRating(photo);
  const colorIdx = darktableColorLabelIndex(photo);
  const summary = buildPhotoTelemetrySummary(photo);
  const leafName = getLeafPhotoName(photo);

  const colorLabelsBlock =
    colorIdx !== null
      ? [
          '      <darktable:colorlabels>',
          '        <rdf:Seq>',
          `          <rdf:li>${colorIdx}</rdf:li>`,
          '        </rdf:Seq>',
          '      </darktable:colorlabels>',
        ]
      : ['      <darktable:colorlabels>', '        <rdf:Seq />', '      </darktable:colorlabels>'];

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="CullDesk ${APP_VERSION}">`,
    '  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
    '    <rdf:Description rdf:about=""',
    '      xmlns:exif="http://ns.adobe.com/exif/1.0/"',
    '      xmlns:xmp="http://ns.adobe.com/xap/1.0/"',
    '      xmlns:xmpMM="http://ns.adobe.com/xap/1.0/mm/"',
    '      xmlns:darktable="http://darktable.sf.net/"',
    '      xmlns:dc="http://purl.org/dc/elements/1.1/"',
    `      xmp:CreatorTool="CullDesk Local Darkroom ${APP_VERSION}"`,
    `      xmp:Rating="${rating}"`,
    `      xmpMM:DerivedFrom="${escapeXml(leafName)}"`,
    '      darktable:xmp_version="5"',
    '      darktable:raw_params="0"',
    '      darktable:auto_presets_applied="0"',
    '      darktable:history_end="0">',
    ...colorLabelsBlock,
    '      <dc:subject>',
    '        <rdf:Bag>',
    `          <rdf:li>${escapeXml(`culldesk:${photo.stackId}`)}</rdf:li>`,
    photo.isCrownPick ? '          <rdf:li>culldesk:crown-pick</rdf:li>' : '',
    `          <rdf:li>${escapeXml(`culldesk:flag-${photo.flag}`)}</rdf:li>`,
    ...photo.metrics.issues.map(
      (issue) => `          <rdf:li>${escapeXml(`culldesk:issue-${issue}`)}</rdf:li>`,
    ),
    '        </rdf:Bag>',
    '      </dc:subject>',
    '      <dc:description>',
    '        <rdf:Alt>',
    `          <rdf:li xml:lang="x-default">${escapeXml(summary)}</rdf:li>`,
    '        </rdf:Alt>',
    '      </dc:description>',
    '    </rdf:Description>',
    '  </rdf:RDF>',
    '</x:xmpmeta>',
    '',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Generates a Capture One `.cos` XML settings sidecar (`<SL Engine="1300">`) with
 * `<E K="Rating" V="..."/>` and `<E K="ColorTagIndex" V="..."/>` plus escaped metadata.
 */
export function generateCaptureOneCos(photo: PhotoRecord): string {
  const rating = captureOneRating(photo);
  const colorTagIndex = captureOneColorTagIndex(photo);
  const summary = buildPhotoTelemetrySummary(photo);
  const leafName = getLeafPhotoName(photo);

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<SL Engine="1300">',
    `  <E K="Rating" V="${rating}" />`,
    `  <E K="ColorTagIndex" V="${colorTagIndex}" />`,
    `  <E K="CullDeskSource" V="${escapeXml(leafName)}" />`,
    `  <E K="CullDeskFlag" V="${escapeXml(photo.flag)}" />`,
    `  <E K="CullDeskStack" V="${escapeXml(photo.stackId)}" />`,
    `  <E K="CullDeskCrownPick" V="${photo.isCrownPick ? '1' : '0'}" />`,
    `  <E K="CullDeskVersion" V="${APP_VERSION}" />`,
    `  <E K="CullDeskSummary" V="${escapeXml(summary)}" />`,
    '</SL>',
    '',
  ].join('\n');
}

export function generateSidecarContent(
  photo: PhotoRecord,
  format: SidecarFormat = 'lightroom',
): string {
  switch (format) {
    case 'darktable':
      return generateDarktableXmp(photo);
    case 'captureone':
      return generateCaptureOneCos(photo);
    case 'lightroom':
    default:
      return generateLightroomXmp(photo);
  }
}

export function getSidecarFileName(
  photoName: string,
  format: SidecarFormat = 'lightroom',
): string {
  const ext = getSidecarExtension(format);
  const stem = photoName.replace(/\.[^.]+$/, '');
  return `${stem}${ext}`;
}

export function getXmpSidecarName(photoName: string): string {
  return getSidecarFileName(photoName, 'lightroom');
}

export interface BuiltSidecarEntry {
  name: string;
  photoId: string;
  format: SidecarFormat;
  bytes: Uint8Array;
}

/**
 * Generates catalog sidecars (Lightroom Classic `.xmp`, Darktable `.xmp`, or Capture One `.cos`)
 * while preserving exact 1:1 RAW stems and keeping colliding stems separated into `duplicate-N/`.
 */
export function buildSidecars(
  photos: PhotoRecord[],
  format: SidecarFormat = 'lightroom',
): BuiltSidecarEntry[] {
  const seen = new Map<string, number>();
  const encoder = new TextEncoder();
  return photos.map((photo) => {
    const leaf = getLeafPhotoName(photo);
    const sidecar = getSidecarFileName(leaf, format).replace(/[\x00-\x1f:*?"<>|]/g, '_');
    const key = sidecar.normalize('NFC').toLowerCase();
    const index = (seen.get(key) ?? 0) + 1;
    seen.set(key, index);
    const name = index === 1 ? sidecar : `duplicate-${index}/${sidecar}`;
    return {
      name,
      photoId: photo.id,
      format,
      bytes: encoder.encode(generateSidecarContent(photo, format)),
    };
  });
}

/** Keep matching stems even if multiple camera cards reuse the same frame number. */
export function buildXmpSidecars(photos: PhotoRecord[]) {
  return buildSidecars(photos, 'lightroom');
}

function escapeCsvCell(value: string | number | boolean): string {
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Generates an RFC-4180 CSV spreadsheet with UTF-8 BOM for Excel / Numbers / Google Sheets.
 */
export function generateAuditCsv(photos: PhotoRecord[], stacks: BurstStack[]): string {
  const stackMap = new Map(stacks.map((s) => [s.id, s]));
  const headers = [
    'Filename',
    'BurstStack',
    'StackLabel',
    'CrownPick',
    'Flag',
    'Rating',
    'CompositeScore',
    'SharpnessScore',
    'TenengradScore',
    'MicroContrast',
    'SubjectLaplacian',
    'BlownHighlightsPct',
    'CrushedShadowsPct',
    'ExposureStatus',
    'Issues',
    'Camera',
    'Dimensions',
    'SizeBytes',
    'dHash64',
    'XmpRating',
    'XmpLabel',
    'CameraOffsetSec',
    'SyncedTimeMs',
  ];

  const rows = photos.map((p) => {
    const stack = stackMap.get(p.stackId);
    return [
      p.name,
      p.stackId,
      stack?.labelEn ?? p.stackId,
      p.isCrownPick ? 'YES' : 'NO',
      p.flag,
      p.rating,
      p.metrics.compositeScore,
      p.metrics.sharpnessScore,
      p.metrics.tenengradScore,
      p.metrics.microContrastScore,
      p.metrics.subjectLaplacian,
      p.metrics.exposure.blownHighlightsPct,
      p.metrics.exposure.crushedShadowsPct,
      p.metrics.exposure.status,
      p.metrics.issues.join(';'),
      p.exif.camera ?? '',
      `${p.exif.width}x${p.exif.height}`,
      p.sizeBytes,
      p.dHashHex,
      xmpRating(p),
      xmpColor(p),
      p.cameraOffsetSec ?? 0,
      p.syncedTimeMs ?? '',
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  return `\uFEFF${[headers.join(','), ...rows].join('\r\n')}\r\n`;
}

/**
 * Generates a compact structured JSON session report suitable for archival or scripting.
 */
export function generateAuditJson(photos: PhotoRecord[], stacks: BurstStack[]): string {
  const picks = photos.filter((p) => p.flag === 'pick');
  const rejects = photos.filter((p) => p.flag === 'reject');
  const totalBytes = photos.reduce((a, b) => a + b.sizeBytes, 0);
  const reclaimableBytes = rejects.reduce((a, b) => a + b.sizeBytes, 0);

  return `${JSON.stringify(
    {
      tool: 'CullDesk',
      version: APP_VERSION,
      generatedAt: new Date().toISOString(),
      summary: {
        totalPhotos: photos.length,
        totalStacks: stacks.length,
        picksCount: picks.length,
        rejectsCount: rejects.length,
        totalBytes,
        reclaimableBytes,
      },
      stacks,
      photos: photos.map((p) => ({
        id: p.id,
        name: p.name,
        stackId: p.stackId,
        isCrownPick: p.isCrownPick,
        flag: p.flag,
        rating: p.rating,
        xmpRating: xmpRating(p),
        colorLabel: xmpColor(p),
        cameraOffsetSec: p.cameraOffsetSec ?? 0,
        syncedTimeMs: p.syncedTimeMs,
        sizeBytes: p.sizeBytes,
        dHashHex: p.dHashHex,
        exif: p.exif,
        metrics: {
          compositeScore: p.metrics.compositeScore,
          sharpnessScore: p.metrics.sharpnessScore,
          tenengradScore: p.metrics.tenengradScore,
          microContrastScore: p.metrics.microContrastScore,
          subjectLaplacian: p.metrics.subjectLaplacian,
          globalLaplacian: p.metrics.globalLaplacian,
          exposure: p.metrics.exposure,
          focalPoint: p.metrics.focalPoint,
          issues: p.metrics.issues,
        },
      })),
    },
    null,
    2,
  )}\n`;
}
