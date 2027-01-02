import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Command, InvalidArgumentError } from 'commander';
import { APP_VERSION, parseSidecarFormat } from '../engine/export-formats';
import {
  formatScanReportText,
  scanPhotoDirectory,
  writeDemoBurstDirectory,
} from './scanner';

const program = new Command();

program
  .name('culldesk')
  .description(
    '100% local-first offline AI burst photo culler, Zero-WASM Camera RAW previewer (.ARW/.CR2/.CR3/.NEF/.RAF/.DNG/.ORF/.RW2/.PEF), multi-catalog sidecar exporter (Lightroom/Darktable/Capture One), sharpness analyzer, and safe reject-bin triage CLI.',
  )
  .version(APP_VERSION);

program
  .command('scan <dir>')
  .description('Scan a local photo folder, cluster burst stacks, score sharpness & exposure, and optionally triage rejects.')
  .option('-r, --recursive', 'Recursively scan subdirectories', false)
  .option('--burst-threshold <hamming>', 'Max 64-bit dHash Hamming distance within a burst (default: 12)', '12')
  .option('--time-window <seconds>', 'Max seconds between consecutive burst shots (default: 15)', '15')
  .option('--blur-threshold <score>', 'Composite score threshold below which non-crown frames are flagged reject (default: 52)', '52')
  .option('--camera-offset <camera=seconds>', 'Adjust one EXIF camera clock, repeat for other bodies', (value: string, prior: Record<string, number> | undefined) => {
    const i = value.lastIndexOf('=');
    const name = value.slice(0, i).trim();
    const raw = value.slice(i + 1).trim();
    const seconds = Number(raw);
    if (i < 1 || !name || !raw || !Number.isFinite(seconds) || Math.abs(seconds) > 86400) {
      throw new InvalidArgumentError('Expected --camera-offset "Camera#serial=-2.5" within ±86400 seconds');
    }
    return { ...prior, [name]: seconds };
  })
  .option('--sync-window <seconds>', 'Group different camera angles by time alone (default 1 with offsets)', Number)
  .option('--xmp-dir <dir>', 'Write catalog sidecars (.xmp or .cos) for all photos into a separate directory')
  .option('--sidecar-dir <dir>', 'Alias of --xmp-dir: directory to write catalog sidecars into')
  .option('--sidecar-format <format>', 'Catalog sidecar format: lightroom, darktable, or captureone (default: lightroom)', (value: string) => {
    try {
      return parseSidecarFormat(value);
    } catch (err) {
      throw new InvalidArgumentError(err instanceof Error ? err.message : String(err));
    }
  }, 'lightroom')
  .option('--pick-rating <stars>', 'Star rating for crown picks (0 to 5, default 5)', Number)
  .option('--pick-color <name>', 'XMP color for crown picks (Red, Yellow, Green, Blue or Purple)')
  .option('--format <type>', 'Output format: table or json', 'table')
  .option('--json <file>', 'Write structured JSON audit report to a file')
  .option('--move-rejects <dir>', 'Non-destructively move rejected photos into a safe reject directory')
  .option('--dry-run', 'Preview --move-rejects and --xmp-dir without moving files or writing sidecars', false)
  .option('--generate-script <file>', 'Write OS-native safe cleanup script (.sh or .bat)')
  .option('--lang <locale>', 'Output language: en or zh', 'en')
  .action((dir: string, opts) => {
    try {
      const report = scanPhotoDirectory(dir, {
        recursive: Boolean(opts.recursive),
        cameraOffsetsSec: opts.cameraOffset,
        syncWindowSec: opts.syncWindow,
        xmpDir: opts.xmpDir,
        sidecarDir: opts.sidecarDir,
        sidecarFormat: opts.sidecarFormat,
        pickRating: opts.pickRating,
        pickColor: opts.pickColor,
        maxHamming: Number(opts.burstThreshold) || 12,
        timeWindowSec: Number(opts.timeWindow) || 15,
        blurThreshold: Number(opts.blurThreshold) || 52,
        moveRejectsDir: opts.moveRejects,
        dryRun: Boolean(opts.dryRun),
        generateScriptPath: opts.generateScript,
      });

      if (opts.json) {
        const outPath = resolve(String(opts.json));
        writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
      }

      if (opts.format === 'json') {
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
      } else {
        const lang = opts.lang === 'zh' ? 'zh' : 'en';
        process.stdout.write(`${formatScanReportText(report, lang)}\n`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      process.stderr.write(`Error: ${message}\n`);
      process.exitCode = 1;
    }
  });

program
  .command('demo <outDir>')
  .description('Generate a realistic 12-photo / 3-burst-stack JPEG sample folder for testing `culldesk scan`.')
  .action((outDir: string) => {
    try {
      const files = writeDemoBurstDirectory(outDir);
      process.stdout.write(
        `Generated ${files.length} realistic multi-burst JPEG samples in ${resolve(outDir)}\nRun: npx -y --package https://github.com/xixihhhh/culldesk/releases/download/v${APP_VERSION}/culldesk-${APP_VERSION}.tgz culldesk scan ${outDir}\n`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      process.stderr.write(`Error: ${message}\n`);
      process.exitCode = 1;
    }
  });

program.parse();
