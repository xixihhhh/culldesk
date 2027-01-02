<div align="center">

<h1>CullDesk</h1>
<p><strong>100% Local-First Offline AI Burst Photo Culler, Synchronized 200% Eye Loupe &amp; Lossless Storage Slimmer</strong></p>

<p>
  <a href="https://xixihhhh.github.io/culldesk/"><strong>Launch Offline Web Studio</strong></a> ·
  <a href="./README.zh-CN.md"><strong>简体中文文档</strong></a> ·
  <a href="#cli-usage"><strong>CLI Quickstart</strong></a> ·
  <a href="#core-features"><strong>How It Works</strong></a>
</p>

<p>
  <a href="https://github.com/xixihhhh/culldesk/actions/workflows/ci.yml"><img src="https://github.com/xixihhhh/culldesk/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-22C55E.svg" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/privacy-100%25%20local%20RAM%20%C2%B7%20zero%20upload-18181B.svg" alt="Zero Upload" />
  <img src="https://img.shields.io/badge/node-%3E%3D20-18181B.svg" alt="Node 20+" />
</p>

</div>

---

**CullDesk** is a free, open-source, **installable offline PWA** and zero-upload alternative to **AfterShoot ($120/yr)** and **Narrative Select ($180/yr)**. Drop a local trip or portrait folder (**Camera RAW `.ARW`/`.CR2`/`.CR3`/`.NEF`/`.RAF`/`.DNG`/`.ORF`/`.RW2`/`.PEF`** parsed locally with zero WASM, **iPhone `.HEIC`/`.HEIF`** decoded via local bundled WASM, plus JPEG, PNG, WebP, AVIF) into the browser — or run `npx -y --package https://github.com/xixihhhh/culldesk/releases/download/v0.6.0/culldesk-0.6.0.tgz culldesk scan ./trip-photos/` from your terminal — to automatically fold continuous burst shots into stacks, mathematically crown the razor-sharp winner in every burst, inspect eyes side-by-side at **200% / 400% synchronized zoom** with **real-time exposure clipping blinkies (`H`)**, filter by **EXIF camera/lens/aperture/sharpness**, view cross-origin resource requests in the **Browser network activity** panel, and export all Picked photos (Original/RAW or Slimmed WebP/JPEG) + **Lightroom Classic `.xmp` / Darktable `.xmp` / Capture One `.cos`** sidecars + `cull-manifest.json` in a **1-click Picked Batch ZIP** locally without ever uploading private photos to the cloud.

## What's New in v0.6.0

- **Pure-TS Canon `.CR3` ISOBMFF & Expanded Camera RAW Embedded Preview Engine (`src/engine/raw-preview.ts`)**: Pure TypeScript `DataView` binary parser with zero external runtime dependencies — now supporting **Canon `.CR3`** ISOBMFF containers (`ftyp` `crx `, recursive `moov` / `uuid` / `PRVW` / `THMB` / `CMT1` / `CMT2` / `trak` boxes + bounded `mdat` fallback), plus **Olympus `.ORF`**, **Panasonic `.RW2`**, and **Pentax `.PEF`** alongside **`.ARW`**, **`.CR2`**, **`.NEF`**, **`.RAF`**, and **`.DNG`**. Validates JPEG SOI (`0xFFD8`) & EOI (`0xFFD9`) bounds, selects the largest valid embedded preview, provides non-throwing `tryExtractRawPreview` structured error outcomes, and preserves exact 1:1 original RAW filenames across sidecars and cleanup scripts.
- **Multi-Catalog Sidecar Exporter (`Lightroom Classic .xmp` | `Darktable .xmp` | `Capture One .cos`)**: Select your target photo catalog in the **Export & Slim** tab (with live XML/COS preview) or via `--sidecar-format lightroom|darktable|captureone` in the CLI. Emits Darktable-native `darktable:xmp_version="5"` RDF/XML with `<darktable:colorlabels>` sequences and Capture One `<SL Engine="1300">` `.cos` XML with `<E K="Rating"/>` and `<E K="ColorTagIndex"/>`.

```sh
# Export Darktable .xmp or Capture One .cos sidecars alongside RAW scans
npx -y --package https://github.com/xixihhhh/culldesk/releases/download/v0.6.0/culldesk-0.6.0.tgz culldesk scan ./raw-shoot --sidecar-format darktable --xmp-dir ./darktable-sidecars
npx -y --package https://github.com/xixihhhh/culldesk/releases/download/v0.6.0/culldesk-0.6.0.tgz culldesk scan ./raw-shoot --sidecar-format captureone --xmp-dir ./captureone-cos
```

## What's new in v0.5.0

Open **Stacks → Tune**. Enter a signed correction in seconds for each EXIF camera and choose **Sync bursts**. A clock running 30 seconds fast needs `-30`. CullDesk distinguishes camera bodies by model and serial number when present. It accounts for subsecond capture times and EXIF timezone offsets. Other angles within one second can join the same burst even when the images differ. A reset restores the original grouping. Files without an EXIF date keep their file time.

Set 0–5 stars and a color in the inspector. The **Export** tab can download sidecars for every frame, including rejects. A manual label overrides automatic pick colors. Rejected photos use the [Adobe XMP rating](https://developer.adobe.com/xmp/docs/xmp-namespaces/xmp/) of `-1`. Match each XMP stem to its original before loading metadata. Repeated stems are separated into duplicate folders. Back up existing edits first. [Capture One metadata settings](https://support.captureone.com/hc/en-us/articles/360002544898-Metadata-in-XMP-sidecar-files) and the catalog's color label set affect how sidecars are interpreted.

```sh
# Use the camera strings in the first report. Sidecars never overwrite existing files.
culldesk scan ./photos --format json
culldesk scan ./photos --camera-offset "Demo Lab#CAM1=0" --camera-offset "Demo Lab#CAM2=-30" \
  --sync-window 1 --pick-rating 4 --pick-color Blue --xmp-dir ./sidecars
```

## What's New in v0.4.0

- **Zero-WASM Camera RAW Embedded Preview Engine (`src/engine/raw-preview.ts`)**: Pure TypeScript binary parser that extracts the largest full-size embedded JPEG preview and full EXIF metadata (camera make/model, lens, focal length, aperture, shutter speed, ISO, orientation) in **`<10ms`** from **Sony `.ARW`**, **Canon `.CR2`**, **Nikon `.NEF`**, **Adobe/Leica `.DNG`** (TIFF IFD/SubIFD + robust `0xFFD8..0xFFD9` largest-frame scanner fallback), and **Fujifilm `.RAF`** (header bytes `84..91`). Displays crisp **`RAW`** badges on burst/light-table cards while running full dHash stacking, sharpness scoring, 200% eye loupe, and EXIF filters.
- **1-Click "Picked Batch ZIP Export" (`src/engine/zip-export.ts`)**: Zero-dependency local PKWARE ZIP generator bundling all **Picked** photos (Original/RAW files OR Slimmed WebP/JPEG resized exports) + **Adobe Lightroom `.xmp` sidecars** + structured **`cull-manifest.json`** in a single `.zip` download.
- **PWA File Handling, Clipboard Paste & WebView Guard**: Registered `.arw`/`.cr2`/`.nef`/`.raf`/`.dng`/`.heic` in `manifest.webmanifest` `file_handlers` + `window.launchQueue`, global `Ctrl+V / Cmd+V` image paste, and an in-app browser WebView guard banner.

### Interactive Demo — 200% Sync Eye Loupe, Blinkies (`H`) & 60fps `P/X` Culling

![CullDesk v0.2.0 Live Interactive Demo](docs/assets/demo.gif)

### Synchronized 200% Multi-Photo Eye Loupe, Blinkies & EXIF Filter

![CullDesk Synchronized 200% Eye Loupe & Burst Culling Darkroom](docs/assets/culldesk-compare-loupe.png)

### Neutral Darkroom Burst Stage & Optical Telemetry

![CullDesk Burst Stacks & Optical Telemetry Darkroom](docs/assets/culldesk-stacks-darkroom.png)

### Bilingual (`EN` / `简体中文`) & Gallery Light (`#F7F6F2`) Mode

![CullDesk Gallery Light Mode & Chinese UI](docs/assets/culldesk-zh-light.png)

---

## Why CullDesk?

| Capability | CullDesk (MIT) | AfterShoot ($120/yr) | Narrative Select ($180/yr) |
| --- | :---: | :---: | :---: |
| **Price** | **Free forever** | $120 / yr | $180 / yr |
| **Zero-Install Offline Web Studio (PWA)** | **Yes** (Installable Offline PWA + `sw.js`) | Desktop only | Desktop only |
| **Zero Cloud Upload (100% Local RAM)** | **Yes** (Browser RAM + Web Worker) | Local app | Account + cloud sync |
| **Auto Burst Stacking & Crown Pick** | **64-bit dHash + Laplacian + Tenengrad** | Yes | Yes |
| **Synchronized 200% / 400% Eye Loupe** | **2–4 frames locked sub-pixel pan** | Limited | Face zoom |
| **Real-Time Exposure Clipping Blinkies (`H`)** | **Pixel-exact `>=252` vermilion / `<=3` steel-blue** | No | No |
| **EXIF Search & Sharpness Filter Bar** | **Camera / Lens / f-stop / Flag / ★ / Sharpness** | Limited | Limited |
| **Smart Storage Slimmer + 200% Split Preview** | **Live RAM WebP/JPEG split + PSNR (dB)** | No | No |
| **Safe Non-Destructive Cleanup Scripts** | **`.sh` / `.bat` + `_culldesk_rejects/`** | Catalog flags | Catalog flags |
| **Cross-Platform Batch CLI** | **`npx -y --package https://github.com/xixihhhh/culldesk/releases/download/v0.6.0/culldesk-0.6.0.tgz culldesk scan ./photos/`** | No | No |
| **Zero-WASM Camera RAW Previews** | **`.ARW` / `.CR2` / `.CR3` / `.NEF` / `.RAF` / `.DNG` / `.ORF` / `.RW2` / `.PEF`** | Desktop only | Desktop only |
| **1-Click Picked Batch ZIP Export** | **Zero-dep ZIP (Originals/Slimmed + Lightroom/Darktable `.xmp` or Capture One `.cos`)** | Catalog only | Catalog only |
| **iPhone `.HEIC` / `.HEIF` Client Decoding** | **Pure-local lazy-loaded WASM + EXIF preserved** | Desktop only | Desktop only |
| **Browser network activity** | **Observed external resource count** | No | No |

---

## Core Features

### 1. Deterministic Local Computer-Vision Engine (`src/engine/`)
- **Perceptual 64-bit dHash Burst Clustering (`src/engine/burst.ts`)**: Combines area-averaged 64-bit difference hashing (`dHash`), 48-bin L2-normalized RGB color-histogram cosine similarity, and EXIF `DateTimeOriginal` / file `mtime` proximity to collapse continuous burst shots into clean **Burst Stacks**.
- **Multi-Metric Optical Sharpness & Focus Scorer (`src/engine/quality.ts`)**:
  - **Global & Subject/Eye-Weighted Laplacian Variance** with geometric-axis motion-blur damping — mathematically ranks tack-sharp shots strictly above motion-blurred and front/back-focused frames.
  - **Tenengrad (Sobel) Edge Crispness & Micro-Contrast** inside automatically detected portrait skin-tone / upper-third eye zones and salient high-detail regions.
  - **256-Bin Exposure & Dynamic Range Audit**: Flags blown highlights (`%`), crushed shadows (`%`), and severe over/under-exposure so clipped frames never steal the Crown Pick.
  - **Composite Crown Pick Score (0–100)**: Automatically crowns `#1` in every burst stack.
- **Zero-Dependency EXIF Parser & iPhone `.HEIC`/`.HEIF` Local Decoder (`src/engine/exif.ts`, `src/engine/heic.ts`)**: Extracts Camera Make/Model, `DateTimeOriginal`, Aperture, Shutter Speed, ISO, Focal Length, and dimensions directly from JPEG APP1 TIFF headers (little-endian & big-endian), PNG `IHDR`, and iPhone HEIC/HEIF `ftyp`/`ispe`/embedded `Exif` boxes. Decodes `.HEIC`/`.HEIF` 100% locally via a lazy-loaded bundled WASM `libheif-js` chunk (zero external CDN) with graceful fallback tips for unsupported HDR variants.

### 2. Synchronized 200% Eye Loupe, Blinkies (`H`) & EXIF Filter Bar
- Inspect 2–4 shots from any burst stack side-by-side in a color-neutral Leica/Capture One darkroom (`#0B0B0C` Obsidian default + `#F7F6F2` Gallery Light toggle).
- Dragging or clicking **any pane** pans **every pane synchronously** at 60fps onto identical coordinates — with **1-click Auto-Snap to Eye / Subject** and interactive mini-map navigator insets.
- **Real-Time Exposure Clipping Overlay ("Blinkies", shortcut `H`)**: Pixel-exact blown-highlight vermilion (`>=252`) and crushed-shadow steel-blue (`<=3`) mask synchronized across both single view and 200% Compare Loupe.
- **EXIF Filter & Search Bar**: Instantly filter large shoots by filename/issue search, Camera body, Lens, Aperture, Flag (`Pick/Reject/Unflagged/Crowns`), Star Rating (`1–5★`), and minimum Sharpness threshold.
- **Installable Offline PWA**: Click **Install Offline App** in the header to install CullDesk locally with a cache-first Service Worker (`sw.js`) for 100% airplane-mode culling.

### 3. 60fps Keyboard Triage & Safe Storage Recovery
- Instant Lightroom / Photo Mechanic muscle memory:

| Key | Action |
| --- | --- |
| `P` | **Pick / Keep** (Emerald `#22C55E`) |
| `X` | **Reject** (Vermilion `#EF4444`) |
| `U` | **Unflag / Clear** |
| `J` / `→` | Next photo |
| `K` / `←` | Previous photo |
| `C` | Toggle **Synchronized Compare Loupe** for current Burst Stack |
| `H` | Toggle **Exposure Clipping Blinkies** (`>=252` vermilion / `<=3` steel-blue) |
| `Space` | Toggle **200% Single-Frame Loupe** |
| `1` – `5` | Assign 1–5 Star rating (`0` clears) |
| `G` / `E` | Switch between **Stacks** and **Export & Slim** |

- **Non-Destructive Safe Triage & Multi-Format Export**: Never deletes originals. Export Picks as `.zip` or directly into a local folder via File System Access API, export **Adobe Lightroom / Capture One `.xmp` sidecars**, download **CSV / JSON optical audit reports**, or generate OS-native `move-rejects.sh` (macOS/Linux) / `move-rejects.bat` (Windows) scripts that move rejects into `./_culldesk_rejects/`.
- **Live Engine Tuning & Local Persistence**: Fine-tune 64-bit `dHash` burst tolerance, burst time window, and auto-cull score thresholds in real time with `Portrait` / `Street` / `Landscape` presets, `?` keyboard shortcuts modal, and automatic `localStorage` preference persistence.
- **Interactive 200% Before/After Smart Storage Slimmer**: Re-encode oversized camera JPEGs to visually-lossless WebP/JPEG in local browser RAM, drag-inspect compressed pixels at 200% next to the original with live **PSNR (dB)** telemetry, and verify exact **MB & % Storage Saved** before batch exporting.

### 4. Built-in 12-Shot Multi-Burst Sample Gallery
Open the [Live Offline Web Studio](https://xixihhhh.github.io/culldesk/) with zero setup: 12 procedurally rendered high-detail editorial samples across 3 burst stacks (**Street Portrait**, **Tokyo Night Architecture**, **Golden Hour Alpine**) showcase real optical motion blur, Gaussian defocus, and highlight clipping immediately.

---

## CLI Usage

Run locally on any folder of JPEG/PNG/Camera RAW (`.ARW`/`.CR2`/`.CR3`/`.NEF`/`.RAF`/`.DNG`/`.ORF`/`.RW2`/`.PEF`) photos (Node.js >= 20):

```bash
# Scan a trip folder, cluster bursts, score sharpness & exposure, print summary table
npx -y --package https://github.com/xixihhhh/culldesk/releases/download/v0.6.0/culldesk-0.6.0.tgz culldesk scan ./trip-photos/

# Generate a realistic 12-photo / 3-burst sample folder and scan it immediately
npx -y --package https://github.com/xixihhhh/culldesk/releases/download/v0.6.0/culldesk-0.6.0.tgz culldesk demo ./sample-trip
npx -y --package https://github.com/xixihhhh/culldesk/releases/download/v0.6.0/culldesk-0.6.0.tgz culldesk scan ./sample-trip

# Export Lightroom Classic .xmp, Darktable .xmp, or Capture One .cos sidecars
npx -y --package https://github.com/xixihhhh/culldesk/releases/download/v0.6.0/culldesk-0.6.0.tgz culldesk scan ./trip-photos/ --sidecar-format lightroom --xmp-dir ./sidecars-lr
npx -y --package https://github.com/xixihhhh/culldesk/releases/download/v0.6.0/culldesk-0.6.0.tgz culldesk scan ./trip-photos/ --sidecar-format darktable --xmp-dir ./sidecars-dt
npx -y --package https://github.com/xixihhhh/culldesk/releases/download/v0.6.0/culldesk-0.6.0.tgz culldesk scan ./trip-photos/ --sidecar-format captureone --xmp-dir ./sidecars-c1

# Output structured JSON report + safe non-destructive cleanup script
npx -y --package https://github.com/xixihhhh/culldesk/releases/download/v0.6.0/culldesk-0.6.0.tgz culldesk scan ./trip-photos/ --json ./audit.json --generate-script ./move-rejects.sh

# Preview safe reject triage without modifying files
npx -y --package https://github.com/xixihhhh/culldesk/releases/download/v0.6.0/culldesk-0.6.0.tgz culldesk scan ./trip-photos/ --move-rejects ./trip-photos/_culldesk_rejects --dry-run

# Move rejected frames safely into _culldesk_rejects/ (Crown Picks remain untouched)
npx -y --package https://github.com/xixihhhh/culldesk/releases/download/v0.6.0/culldesk-0.6.0.tgz culldesk scan ./trip-photos/ --move-rejects ./trip-photos/_culldesk_rejects

# Chinese terminal output
npx -y --package https://github.com/xixihhhh/culldesk/releases/download/v0.6.0/culldesk-0.6.0.tgz culldesk scan ./trip-photos/ --lang zh
```

---

## Development & Verification

```bash
git clone https://github.com/xixihhhh/culldesk.git
cd culldesk
npm install

npm run dev        # Start Vite dev server
npm run typecheck  # Strict TypeScript check
npm run build      # Build CLI (dist/) + Offline Web Studio (docs/)
npm test           # Run 108 Vitest unit & CLI integration tests
```

## License

[MIT](./LICENSE) © 2026 xixihhhh
