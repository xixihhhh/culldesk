# Contributing to CullDesk

Thank you for helping improve **CullDesk**!

## Development Setup

Requirements: **Node.js >= 20** and **npm >= 10**.

```bash
git clone https://github.com/xixihhhh/culldesk.git
cd culldesk
npm install
npm run dev        # Start local offline Web Studio
npm run typecheck  # Strict TypeScript check
npm run build      # Build CLI (dist/) + Web Studio (docs/)
npm test           # Run full Vitest suite
```

## Architecture Overview

- `src/engine/burst.ts` — 64-bit perceptual dHash, RGB color cosine similarity, chronological burst clustering, Crown Pick selection
- `src/engine/quality.ts` — Global + subject/portrait-weighted Laplacian variance, Tenengrad/Sobel sharpness, micro-contrast, 256-bin exposure audit, optical PSF kernels
- `src/engine/exif.ts` — Zero-dependency JPEG APP1 EXIF & PNG IHDR parser
- `src/engine/triage.ts` — Keyboard triage state machine, non-destructive `.sh`/`.bat` generators, Smart Storage Slimmer math
- `src/engine/samples.ts` — Built-in 12-photo / 3-burst-stack realistic sample generator
- `src/worker/analysis.worker.ts` — Off-main-thread browser Web Worker
- `src/ui/` — Leica / Capture One Neutral Darkroom React interface
- `src/cli/` — Local folder scanner & batch triage CLI (`npx -y --package https://github.com/xixihhhh/culldesk/releases/download/v0.4.0/culldesk-0.4.0.tgz culldesk scan`)

## Pull Request Checklist

1. Keep the CV engine deterministic, pure TypeScript, and 100% local-first (no cloud API calls or telemetry).
2. Add or update unit tests in `tests/` for any algorithm, EXIF parser, triage reducer, or CLI change.
3. Preserve the neutral darkroom visual aesthetic (`#0B0B0C` dark / `#F7F6F2` light) and bilingual (`en` / `zh`) UI copy.
4. Confirm `npm run typecheck`, `npm run build`, and `npm test` all pass cleanly.
