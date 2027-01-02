# Changelog

All notable changes to **CullDesk (挑片台)** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.6.0] - 2027-01-02

### Added
- **Pure-TS Canon `.CR3` ISOBMFF & Expanded Camera RAW Embedded JPEG Preview Extractor (`src/engine/raw-preview.ts`)**: Added Canon `.CR3` ISOBMFF container parsing (`ftyp` `crx `, recursive `moov` / `uuid` `85c0b687-...` & `eaf42b5e-...` / `PRVW` / `THMB` / `CMT1` / `CMT2` / `trak` `stco`/`co64`/`stsz` + bounded `mdat` fallback), Olympus `.ORF`, Panasonic `.RW2`, and Pentax `.PEF` support alongside `.ARW`, `.CR2`, `.NEF`, `.RAF`, and `.DNG`, with strict JPEG SOI (`0xFFD8`) & EOI (`0xFFD9`) validation, non-throwing `tryExtractRawPreview` structured outcomes, and 1:1 original RAW filename preservation across Web Studio, PWA `file_handlers`, and CLI.
- **Multi-Catalog Sidecar Exporter (`Lightroom Classic .xmp` | `Darktable .xmp` | `Capture One .cos`)**: Extended `src/engine/export-formats.ts` and `src/engine/zip-export.ts` with `SidecarFormat = 'lightroom' | 'darktable' | 'captureone'`, emitting Darktable `darktable:xmp_version="5"` RDF/XML with `<darktable:colorlabels>` sequences and Capture One `<SL Engine="1300">` `.cos` XML with `<E K="Rating"/>` & `<E K="ColorTagIndex"/>`. Wired `--sidecar-format lightroom|darktable|captureone` into `culldesk scan` and added a bilingual Sidecar Catalog Format Selector with live sidecar preview in the Web Studio Export tab.

## [0.5.0] - 2026-12-27

- Align EXIF capture times across cameras by model and body serial number, preserving subsecond timing and timezone offsets. Group alternate angles locally without editing originals.
- Choose independent XMP color labels and star ratings, export sidecars for all frames from the browser or CLI, and keep same-name files separate.

## [0.4.0] - 2026-12-26

### Added
- **Zero-WASM Camera RAW Embedded Preview Engine (`src/engine/raw-preview.ts`)**: Pure TypeScript binary parser extracting the largest full-size embedded JPEG preview and EXIF metadata (camera make/model, lens, focal length, aperture, shutter speed, ISO, orientation) in `<10ms` from Sony `.ARW`, Canon `.CR2`, Nikon `.NEF`, Adobe/Leica `.DNG` (via TIFF IFD/SubIFD pointers + robust `0xFFD8..0xFFD9` largest-frame scanner fallback), and Fujifilm `.RAF` (header bytes `84..91`). Wired into drop/picker/manifest `file_handlers`, CLI scanner, and crisp `RAW` badges across burst stacks, filmstrip, stage, compare loupe, and inspector.
- **1-Click "Picked Batch ZIP Export" (`src/engine/zip-export.ts`)**: Zero-dependency pure TypeScript PKWARE ZIP generator (UTF-8 bit 11 + IEEE 802.3 CRC-32) packaging all Picked photos (choice of Original files/RAW or Slimmed WebP/JPEG) + Adobe Lightroom `.xmp` sidecars + structured `cull-manifest.json` in a single local `.zip` download.
- **In-App WebView Guard Banner**: Detects WeChat (`MicroMessenger`), Xiaohongshu (`XiaoHongShu`/`xhs`), QQ, Weibo, and Lark in-app browsers (or `?webview=1`), rendering a dismissible darkroom bilingual top bar with `··· → Open in Browser / 在浏览器打开` guidance and a 1-click Copy Link button.
- **PWA File Handling API (`file_handlers` + `window.launchQueue`)**: Registered `image/*`, `.heic`, `.heif`, `.arw`, `.cr2`, `.nef`, `.raf`, and `.dng` file handlers in `manifest.webmanifest` and wired `window.launchQueue` so installed PWA users can launch photos directly into CullDesk.
- **Global `Ctrl+V / Cmd+V` Clipboard Image Paste**: Paste screenshots or copied images anywhere outside text inputs to load and analyze them directly in the culling light-table with toast feedback.
- **Security & Packaging Hardening**: Aligned `@types/react-dom` (`^18.3.x`) with `@types/react` (`^18.3.x`), upgraded `vitest` to `^5.1.2` (0 critical/high `npm audit` findings), added `.github/workflows/security.yml`, updated `docs/sw.js` (`culldesk-pwa-v0.4.0`) to precache every emitted bundle, added `viewport-fit=cover`, and added branded `docs/404.html`.

## [0.3.0] - 2026-12-26

### Added
- **Local WASM iPhone `.HEIC` / `.HEIF` Decoder**: Lazy-loaded bundled `libheif-js` WASM decoder (zero external CDN) preserving iPhone EXIF metadata with actionable fallback tips for unsupported variants.
- **Live Zero-Upload Privacy Audit Popover**: Interactive `PerformanceObserver`-backed badge reporting live `Uploaded Bytes: 0 B · External Requests: 0` with an Airplane Mode verification tip.
- **Automatic Browser Language Detection**: Follows `URL ?lang → localStorage → navigator.language` precedence.
- **390px Mobile Darkroom Workspace**: Responsive `<900px` single-pane layout with touch-safe 5-tab bottom navigation bar.

## [0.2.0] - 2026-12-26

### Added
- **Installable Offline PWA**: Cache-first Service Worker (`docs/sw.js`), Web App Manifest, icons, and install guide popover.
- **Real-Time Exposure Clipping Overlay ("Blinkies", `H`)**: Pixel-exact blown-highlight vermilion (`>=252`) and crushed-shadow steel-blue (`<=3`) overlay synchronized across single view and 200% Sync Eye Loupe.
- **EXIF Filter & Search Bar**: Filter local galleries by filename/notes, Camera body, Lens, Aperture, Flag, Star Rating, and Sharpness threshold.
- **Interactive 200% Before/After Storage Slimmer Split Preview**: Drag-compare Original vs live RAM-encoded WebP/JPEG with PSNR (dB) and exact byte savings before exporting ZIPs.

## [0.1.0] - 2026-12-26

### Added
- **Local-First Burst Photo Culler & 200% Synchronized Eye Loupe**: 64-bit perceptual dHash + 48-bin RGB color histogram + EXIF timestamp burst clustering with Laplacian/Tenengrad optical Crown Pick scoring.
- **Leica / Capture One Neutral Darkroom UI**: 60fps keyboard triage (`P`/`X`/`U`/`1-5`/`J`/`K`/`C`/`Space`), 256-bin RGB+Luminance histogram inspector, and Darkroom / Gallery Light themes.
- **Non-Destructive Exporters & Batch CLI**: Export Picks ZIP, Adobe Lightroom `.xmp` sidecars, safe `move-rejects.sh` / `move-rejects.bat` cleanup scripts, lossless WebP storage slimmer, and Node.js CLI (`culldesk demo` / `culldesk scan`).
