import type { BurstStack, PhotoRecord } from './types';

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
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Generates an Adobe Lightroom / Bridge / Darktable compatible XMP sidecar XML file
 * encoding Pick/Reject status, Star Rating (0-5), and CullDesk optical telemetry.
 */
export function generateLightroomXmp(photo: PhotoRecord): string {
  const rating = photo.flag === 'reject' ? -1 : Math.max(0, Math.min(5, photo.rating));
  const label =
    photo.flag === 'pick'
      ? 'Green'
      : photo.flag === 'reject'
        ? 'Red'
        : photo.isCrownPick
          ? 'Yellow'
          : '';
  const summary = `CullDesk score=${photo.metrics.compositeScore} sharp=${photo.metrics.sharpnessScore} lap=${photo.metrics.subjectLaplacian} blown=${photo.metrics.exposure.blownHighlightsPct}% stack=${photo.stackId}${photo.isCrownPick ? ' crown=true' : ''}`;

  return [
    '<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>',
    '<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="CullDesk 0.4.0">',
    '  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
    '    <rdf:Description rdf:about=""',
    '      xmlns:xmp="http://ns.adobe.com/xap/1.0/"',
    '      xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/"',
    '      xmlns:dc="http://purl.org/dc/elements/1.1/"',
    `      xmp:CreatorTool="CullDesk Local Darkroom 0.4.0"`,
    `      xmp:Rating="${rating}"`,
    label ? `      xmp:Label="${label}"` : '',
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

export function getXmpSidecarName(photoName: string): string {
  const stem = photoName.replace(/\.[^.]+$/, '');
  return `${stem}.xmp`;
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
      version: '0.4.0',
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
