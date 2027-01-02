import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import { scanPhotoDirectory, writeDemoBurstDirectory } from '../src/cli/scanner';
import {
  buildSidecars,
  CAPTURE_ONE_COLOR_INDEX,
  captureOneColorTagIndex,
  captureOneRating,
  DARKTABLE_COLOR_INDEX,
  darktableColorLabelIndex,
  generateCaptureOneCos,
  generateDarktableXmp,
  generateLightroomXmp,
  generateSidecarContent,
  getSidecarExtension,
  getSidecarFileName,
  parseSidecarFormat,
  SIDECAR_FORMATS,
  type SidecarFormat,
} from '../src/engine/export-formats';
import { buildSampleGallerySession } from '../src/engine/samples';
import { XMP_COLORS, type PhotoRecord } from '../src/engine/types';
import { buildPickedBatchZip } from '../src/engine/zip-export';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

/**
 * Lightweight strict XML well-formedness checker (zero external dependencies):
 * verifies balanced opening/closing tags, properly quoted attributes, no unescaped
 * `<` or raw `&` in text/attributes, and exactly one root element.
 */
function assertWellFormedXml(xml: string): void {
  const stripped = xml
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim();

  expect(stripped.length).toBeGreaterThan(0);

  const stack: string[] = [];
  let rootCount = 0;
  let pos = 0;

  while (pos < stripped.length) {
    const lt = stripped.indexOf('<', pos);
    if (lt === -1) {
      const trailing = stripped.slice(pos).trim();
      expect(trailing).toBe('');
      break;
    }

    // Validate text node between tags
    const text = stripped.slice(pos, lt);
    if (text.length > 0) {
      expect(text).not.toContain('>');
      expect(text).not.toMatch(/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-fA-F]+;)/);
    }

    const gt = stripped.indexOf('>', lt + 1);
    expect(gt).toBeGreaterThan(lt);
    const rawTag = stripped.slice(lt + 1, gt).trim();
    expect(rawTag.length).toBeGreaterThan(0);

    if (rawTag.startsWith('/')) {
      const closeName = rawTag.slice(1).trim();
      const expected = stack.pop();
      expect(closeName).toBe(expected);
    } else {
      const selfClosing = rawTag.endsWith('/');
      const body = selfClosing ? rawTag.slice(0, -1).trim() : rawTag;
      const spaceIdx = body.search(/\s/);
      const tagName = spaceIdx === -1 ? body : body.slice(0, spaceIdx);
      expect(tagName).toMatch(/^[A-Za-z_][\w:.-]*$/);

      const attrsStr = spaceIdx === -1 ? '' : body.slice(spaceIdx).trim();
      if (attrsStr.length > 0) {
        const attrRe = /([A-Za-z_][\w:.-]*)\s*=\s*"([^"]*)"/g;
        let consumed = '';
        let match: RegExpExecArray | null;
        while ((match = attrRe.exec(attrsStr)) !== null) {
          const attrVal = match[2];
          expect(attrVal).not.toContain('<');
          expect(attrVal).not.toMatch(/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-fA-F]+;)/);
          consumed += match[0];
        }
        expect(attrsStr.replace(/\s+/g, '')).toBe(consumed.replace(/\s+/g, ''));
      }

      if (stack.length === 0) {
        rootCount++;
      }
      if (!selfClosing) {
        stack.push(tagName);
      }
    }

    pos = gt + 1;
  }

  expect(stack).toEqual([]);
  expect(rootCount).toBe(1);
}

describe('Issue #10: Multi-Catalog Sidecar Exporter (Lightroom .xmp | Darktable .xmp | Capture One .cos)', () => {
  const sample = buildSampleGallerySession(180, 120);
  const pickPhoto: PhotoRecord = {
    ...sample.photos.find((p) => p.isCrownPick)!,
    name: 'DSC01234.ARW',
    flag: 'pick',
    rating: 5,
    colorLabel: undefined,
  };
  const rejectPhoto: PhotoRecord = {
    ...sample.photos.find((p) => p.flag === 'reject')!,
    name: 'IMG_0099.CR3',
    flag: 'reject',
    rating: 2,
    colorLabel: undefined,
  };
  const unflaggedPhoto: PhotoRecord = {
    ...sample.photos[0],
    name: 'DSCF0512.RAF',
    isCrownPick: false,
    flag: 'unflagged',
    rating: 3,
    colorLabel: '',
  };

  it('parses and validates sidecar formats and derives exact filenames', () => {
    expect(SIDECAR_FORMATS).toEqual(['lightroom', 'darktable', 'captureone']);
    expect(parseSidecarFormat()).toBe('lightroom');
    expect(parseSidecarFormat('LIGHTROOM')).toBe('lightroom');
    expect(parseSidecarFormat('Darktable')).toBe('darktable');
    expect(parseSidecarFormat('captureone')).toBe('captureone');
    expect(() => parseSidecarFormat('aperture')).toThrow(/Unsupported sidecar format/i);

    expect(getSidecarExtension('lightroom')).toBe('.xmp');
    expect(getSidecarExtension('darktable')).toBe('.xmp');
    expect(getSidecarExtension('captureone')).toBe('.cos');

    expect(getSidecarFileName('DSC01234.ARW', 'lightroom')).toBe('DSC01234.xmp');
    expect(getSidecarFileName('DSC01234.ARW', 'darktable')).toBe('DSC01234.xmp');
    expect(getSidecarFileName('DSC01234.ARW', 'captureone')).toBe('DSC01234.cos');
  });

  it('emits well-formed Darktable .xmp with darktable:xmp_version="5", xmp:Rating, and darktable:colorlabels', () => {
    const pickXml = generateDarktableXmp(pickPhoto);
    assertWellFormedXml(pickXml);
    expect(pickXml).toContain('xmlns:darktable="http://darktable.sf.net/"');
    expect(pickXml).toContain('darktable:xmp_version="5"');
    expect(pickXml).toContain('xmp:Rating="5"');
    expect(pickXml).toContain('xmpMM:DerivedFrom="DSC01234.ARW"');
    expect(pickXml).toContain('<darktable:colorlabels>');
    expect(pickXml).toMatch(/<darktable:colorlabels>\s*<rdf:Seq>\s*<rdf:li>2<\/rdf:li>\s*<\/rdf:Seq>\s*<\/darktable:colorlabels>/);

    const rejectXml = generateDarktableXmp(rejectPhoto);
    assertWellFormedXml(rejectXml);
    expect(rejectXml).toContain('xmp:Rating="-1"');
    expect(rejectXml).toMatch(/<darktable:colorlabels>\s*<rdf:Seq>\s*<rdf:li>0<\/rdf:li>\s*<\/rdf:Seq>\s*<\/darktable:colorlabels>/);

    const clearedXml = generateDarktableXmp(unflaggedPhoto);
    assertWellFormedXml(clearedXml);
    expect(clearedXml).toContain('xmp:Rating="3"');
    expect(clearedXml).toMatch(/<darktable:colorlabels>\s*<rdf:Seq \/>\s*<\/darktable:colorlabels>/);

    // Verify all 5 manual XMP colors map cleanly to Darktable indices 0..4
    for (const color of XMP_COLORS) {
      const p: PhotoRecord = { ...pickPhoto, colorLabel: color };
      expect(darktableColorLabelIndex(p)).toBe(DARKTABLE_COLOR_INDEX[color]);
      const xml = generateDarktableXmp(p);
      assertWellFormedXml(xml);
      expect(xml).toContain(`<rdf:li>${DARKTABLE_COLOR_INDEX[color]}</rdf:li>`);
    }
  });

  it('emits well-formed Capture One .cos (<SL Engine="1300">) with exact Rating & ColorTagIndex mapping', () => {
    const pickCos = generateCaptureOneCos(pickPhoto);
    assertWellFormedXml(pickCos);
    expect(pickCos).toContain('<SL Engine="1300">');
    expect(pickCos).toContain('<E K="Rating" V="5" />');
    expect(pickCos).toContain('<E K="ColorTagIndex" V="4" />');
    expect(pickCos).toContain('<E K="CullDeskSource" V="DSC01234.ARW" />');
    expect(pickCos).toContain('<E K="CullDeskFlag" V="pick" />');

    const rejectCos = generateCaptureOneCos(rejectPhoto);
    assertWellFormedXml(rejectCos);
    expect(rejectCos).toContain('<E K="Rating" V="0" />');
    expect(rejectCos).toContain('<E K="ColorTagIndex" V="1" />');
    expect(rejectCos).toContain('<E K="CullDeskFlag" V="reject" />');

    const clearedCos = generateCaptureOneCos(unflaggedPhoto);
    assertWellFormedXml(clearedCos);
    expect(clearedCos).toContain('<E K="Rating" V="3" />');
    expect(clearedCos).toContain('<E K="ColorTagIndex" V="0" />');

    // Verify all 5 manual colors map to exact Capture One ColorTagIndex values
    for (const color of XMP_COLORS) {
      const p: PhotoRecord = { ...pickPhoto, rating: 4, colorLabel: color };
      expect(captureOneRating(p)).toBe(4);
      expect(captureOneColorTagIndex(p)).toBe(CAPTURE_ONE_COLOR_INDEX[color]);
      const cos = generateCaptureOneCos(p);
      assertWellFormedXml(cos);
      expect(cos).toContain(`<E K="ColorTagIndex" V="${CAPTURE_ONE_COLOR_INDEX[color]}" />`);
    }
  });

  it('escapes XML special characters & control chars safely across all 3 catalog formats', () => {
    const adversarial: PhotoRecord = {
      ...pickPhoto,
      name: `shoot <A&B> "raw's"\u0007.ARW`,
      stackId: 'stack-<1>&"quote"',
    };

    for (const format of SIDECAR_FORMATS) {
      const content = generateSidecarContent(adversarial, format);
      assertWellFormedXml(content);
      expect(content).toContain('&lt;1&gt;&amp;&quot;quote&quot;');
      expect(content).not.toContain('\u0007');
    }

    // Also verify Lightroom Classic XML well-formedness for Pick/Reject/Unflagged
    for (const photo of [pickPhoto, rejectPhoto, unflaggedPhoto]) {
      assertWellFormedXml(generateLightroomXmp(photo));
    }
  });

  it('builds duplicate-safe batch sidecars and Picked Batch ZIPs for all 3 sidecar formats', () => {
    const entriesCos = buildSidecars(
      [pickPhoto, { ...rejectPhoto, name: 'dsc01234.jpg' }],
      'captureone',
    );
    expect(entriesCos.map((e) => e.name)).toEqual(['DSC01234.cos', 'duplicate-2/dsc01234.cos']);

    for (const format of ['lightroom', 'darktable', 'captureone'] as SidecarFormat[]) {
      const zip = buildPickedBatchZip({
        mode: 'original',
        sidecarFormat: format,
        items: [{ photo: pickPhoto, fileName: 'DSC01234.ARW', bytes: new Uint8Array([1, 2, 3]) }],
      });
      expect(zip.manifest.sidecarFormat).toBe(format);
      const unpacked = unzipSync(zip.zipBytes);
      const expectedSidecar = format === 'captureone' ? 'DSC01234.cos' : 'DSC01234.xmp';
      expect(unpacked[expectedSidecar]).toBeDefined();
      const text = new TextDecoder().decode(unpacked[expectedSidecar]);
      assertWellFormedXml(text);
      if (format === 'darktable') {
        expect(text).toContain('darktable:xmp_version="5"');
      } else if (format === 'captureone') {
        expect(text).toContain('<SL Engine="1300">');
      } else {
        expect(text).toContain('xmp:Label="Green"');
      }
    }
  });

  it('supports CLI --sidecar-format lightroom|darktable|captureone via scanner and built dist/cli.js binary', () => {
    const dir = createTempDir('culldesk-sidecar-cli-');
    const photosDir = join(dir, 'photos');
    writeDemoBurstDirectory(photosDir, 240, 160);

    for (const format of SIDECAR_FORMATS) {
      const outDir = join(dir, `out-${format}`);
      const report = scanPhotoDirectory(photosDir, {
        xmpDir: outDir,
        sidecarFormat: format,
      });
      expect(report.sidecarFormat).toBe(format);
      const crown = report.photos.find((p) => p.isCrownPick)!;
      const expectedExt = format === 'captureone' ? '.cos' : '.xmp';
      expect(crown.sidecarPath?.endsWith(expectedExt)).toBe(true);
      const text = readFileSync(crown.sidecarPath!, 'utf8');
      assertWellFormedXml(text);
      if (format === 'darktable') expect(text).toContain('darktable:colorlabels');
      if (format === 'captureone') expect(text).toContain('<SL Engine="1300">');
      if (format === 'lightroom') expect(text).toContain('xmp:Label="Green"');
    }

    // End-to-end binary check if dist/cli.js has been built
    const cliPath = join(process.cwd(), 'dist', 'cli.js');
    if (existsSync(cliPath)) {
      const binCosDir = join(dir, 'bin-cos');
      const stdout = execFileSync(
        process.execPath,
        [cliPath, 'scan', photosDir, '--sidecar-format', 'captureone', '--xmp-dir', binCosDir, '--format', 'json'],
        { encoding: 'utf8' },
      );
      const parsed = JSON.parse(stdout) as { sidecarFormat: string; photos: Array<{ sidecarPath?: string }> };
      expect(parsed.sidecarFormat).toBe('captureone');
      expect(parsed.photos.every((p) => p.sidecarPath?.endsWith('.cos'))).toBe(true);
      assertWellFormedXml(readFileSync(parsed.photos[0].sidecarPath!, 'utf8'));

      // Invalid format must exit non-zero
      expect(() =>
        execFileSync(process.execPath, [cliPath, 'scan', photosDir, '--sidecar-format', 'invalid'], {
          stdio: 'pipe',
        }),
      ).toThrow();
    }
  });
});
