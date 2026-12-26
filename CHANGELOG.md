# Changelog

All notable changes to **CullDesk (挑片台)** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- **In-App WebView Guard Banner**: Detects WeChat (`MicroMessenger`), Xiaohongshu (`XiaoHongShu`/`xhs`), QQ, Weibo, and Lark in-app browsers (or `?webview=1`), rendering a dismissible darkroom bilingual top bar with `··· → Open in Browser / 在浏览器打开` guidance and a 1-click Copy Link button.
- **PWA File Handling API (`file_handlers` + `window.launchQueue`)**: Registered `image/*`, `.heic`, and `.heif` file handlers in `manifest.webmanifest` and wired `window.launchQueue` so installed PWA users can launch photos directly into CullDesk.
- **Global `Ctrl+V / Cmd+V` Clipboard Image Paste**: Paste screenshots or copied images anywhere outside text inputs to load and analyze them directly in the culling light-table with toast feedback.
- **Security & Packaging Hardening**: Aligned `@types/react-dom` (`^18.3.x`) with `@types/react` (`^18.3.x`), upgraded `vitest` to `^5.1.2` (0 critical/high `npm audit` findings), added `.github/workflows/security.yml`, updated `docs/sw.js` to precache every emitted bundle (including `app/libheif-bundle.js`), added `viewport-fit=cover`, added branded `docs/404.html`, and added this `CHANGELOG.md`.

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
