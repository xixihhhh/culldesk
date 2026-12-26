import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Command } from 'commander';
import {
  formatScanReportText,
  scanPhotoDirectory,
  writeDemoBurstDirectory,
} from './scanner';

const program = new Command();

program
  .name('culldesk')
  .description(
    '100% local-first offline AI burst photo culler, Zero-WASM Camera RAW previewer (.ARW/.CR2/.NEF/.RAF/.DNG), sharpness analyzer, and safe reject-bin triage CLI.',
  )
  .version('0.4.0');

program
  .command('scan <dir>')
  .description('Scan a local photo folder, cluster burst stacks, score sharpness & exposure, and optionally triage rejects.')
  .option('-r, --recursive', 'Recursively scan subdirectories', false)
  .option('--burst-threshold <hamming>', 'Max 64-bit dHash Hamming distance within a burst (default: 12)', '12')
  .option('--time-window <seconds>', 'Max seconds between consecutive burst shots (default: 15)', '15')
  .option('--blur-threshold <score>', 'Composite score threshold below which non-crown frames are flagged reject (default: 52)', '52')
  .option('--format <type>', 'Output format: table or json', 'table')
  .option('--json <file>', 'Write structured JSON audit report to a file')
  .option('--move-rejects <dir>', 'Non-destructively move rejected photos into a safe reject directory')
  .option('--dry-run', 'Preview --move-rejects actions without moving files', false)
  .option('--generate-script <file>', 'Write OS-native safe cleanup script (.sh or .bat)')
  .option('--lang <locale>', 'Output language: en or zh', 'en')
  .action((dir: string, opts) => {
    try {
      const report = scanPhotoDirectory(dir, {
        recursive: Boolean(opts.recursive),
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
        `Generated ${files.length} realistic multi-burst JPEG samples in ${resolve(outDir)}\nRun: npx -y --package https://github.com/xixihhhh/culldesk/releases/download/v0.4.0/culldesk-0.4.0.tgz culldesk scan ${outDir}\n`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      process.stderr.write(`Error: ${message}\n`);
      process.exitCode = 1;
    }
  });

program.parse();
