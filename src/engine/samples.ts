import { clusterIntoBursts, extractBurstFeatures } from './burst';
import {
  analyzePhotoQuality,
  applyExposureShift,
  applyGaussianBlur,
  applyMotionBlur,
} from './quality';
import type { BurstStack, PhotoExif, PhotoRecord, RawImageData } from './types';

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

// Fast deterministic 2D value noise + fBm for natural organic micro-textures
function hash2(ix: number, iy: number, seed: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function noise2D(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  return mix(mix(a, b, ux), mix(c, d, ux), uy);
}

function fbm(x: number, y: number, seed: number, octaves = 4): number {
  let val = 0;
  let amp = 0.5;
  let freq = 1;
  for (let o = 0; o < octaves; o++) {
    val += amp * noise2D(x * freq, y * freq, seed + o * 17);
    freq *= 2.02;
    amp *= 0.5;
  }
  return val;
}

function setPixelBlend(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  x: number,
  y: number,
  r: number,
  g: number,
  b: number,
  alpha: number,
): void {
  if (x < 0 || x >= width || y < 0 || y >= height || alpha <= 0) return;
  const idx = (y * width + x) * 4;
  const a = Math.min(1, alpha);
  const inv = 1 - a;
  data[idx] = clampByte(data[idx] * inv + r * a);
  data[idx + 1] = clampByte(data[idx + 1] * inv + g * a);
  data[idx + 2] = clampByte(data[idx + 2] * inv + b * a);
  data[idx + 3] = 255;
}

function shiftImage(image: RawImageData, dx: number, dy: number): RawImageData {
  if (dx === 0 && dy === 0) return image;
  const { width, height, data } = image;
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const sy = Math.max(0, Math.min(height - 1, y - dy));
    for (let x = 0; x < width; x++) {
      const sx = Math.max(0, Math.min(width - 1, x - dx));
      const src = (sy * width + sx) * 4;
      const dst = (y * width + x) * 4;
      out[dst] = data[src];
      out[dst + 1] = data[src + 1];
      out[dst + 2] = data[src + 2];
      out[dst + 3] = 255;
    }
  }
  return { width, height, data: out };
}

/**
 * Scene 1: Shibuya Night Street Feline Portrait (Leica SL3 · APO-Summicron 50mm f/1.4).
 * High-craft shallow-DOF night portrait with layered directional tabby fur micro-texture,
 * luminous golden-amber feline eyes (radial iris striations, sharp vertical slit pupils,
 * crisp dual tungsten catchlights), dark rim-lit ears, and delicate radiating white whiskers
 * — designed to showcase razor-sharp vs blurred eye focus at 200% / 400% synchronized zoom.
 */
function renderStreetPortraitBase(width: number, height: number): RawImageData {
  const data = new Uint8ClampedArray(width * height * 4);

  // Warm tungsten Tokyo alley bokeh orbs in shallow-DOF background
  const bokehs = [
    { x: 0.12, y: 0.20, r: 0.088, c: [232, 166, 82], a: 0.34 },
    { x: 0.23, y: 0.38, r: 0.052, c: [246, 200, 130], a: 0.25 },
    { x: 0.86, y: 0.23, r: 0.095, c: [224, 152, 76], a: 0.32 },
    { x: 0.79, y: 0.46, r: 0.058, c: [198, 136, 86], a: 0.22 },
    { x: 0.09, y: 0.65, r: 0.068, c: [176, 120, 74], a: 0.18 },
    { x: 0.90, y: 0.66, r: 0.074, c: [238, 182, 114], a: 0.20 },
    { x: 0.32, y: 0.13, r: 0.044, c: [252, 220, 168], a: 0.22 },
    { x: 0.71, y: 0.14, r: 0.050, c: [216, 146, 82], a: 0.20 },
  ];

  const headCx = 0.50;
  const headCy = 0.455;
  const headRx = 0.205;
  const headRy = 0.235;

  const leftEyeX = headCx - 0.072;
  const rightEyeX = headCx + 0.072;
  const eyeY = headCy - 0.032;

  const pointInTriangle = (
    px: number,
    py: number,
    ax: number,
    ay: number,
    bx: number,
    by: number,
    cx: number,
    cy: number,
  ): number => {
    const v0x = cx - ax;
    const v0y = cy - ay;
    const v1x = bx - ax;
    const v1y = by - ay;
    const v2x = px - ax;
    const v2y = py - ay;
    const dot00 = v0x * v0x + v0y * v0y;
    const dot01 = v0x * v1x + v0y * v1y;
    const dot02 = v0x * v2x + v0y * v2y;
    const dot11 = v1x * v1x + v1y * v1y;
    const dot12 = v1x * v2x + v1y * v2y;
    const invDenom = 1 / (dot00 * dot11 - dot01 * dot01 + 1e-6);
    const u = (dot11 * dot02 - dot01 * dot12) * invDenom;
    const v = (dot00 * dot12 - dot01 * dot02) * invDenom;
    if (u >= 0 && v >= 0 && u + v <= 1) {
      return Math.min(u, v, 1 - u - v);
    }
    return -1;
  };

  for (let y = 0; y < height; y++) {
    const ny = y / height;
    for (let x = 0; x < width; x++) {
      const nx = x / width;

      // Deep neutral-warm charcoal twilight urban backdrop
      let r = mix(14, 24, smoothstep(0, 1, ny)) + (1 - Math.abs(nx - 0.5) * 1.4) * 9;
      let g = mix(13, 21, smoothstep(0, 1, ny)) + (1 - Math.abs(nx - 0.5) * 1.4) * 6;
      let b = mix(15, 22, smoothstep(0, 1, ny)) + (1 - Math.abs(nx - 0.5) * 1.4) * 4;

      // Soft warm wooden ledge foreground at bottom
      if (ny > 0.80) {
        const ledgeT = smoothstep(0.80, 0.84, ny);
        const woodGrain = Math.sin(ny * 190 + fbm(nx * 14, ny * 8, 22, 2) * 5) * 6;
        r = mix(r, 42 + woodGrain, ledgeT);
        g = mix(g, 33 + woodGrain * 0.8, ledgeT);
        b = mix(b, 27 + woodGrain * 0.6, ledgeT);
      }

      // Shallow-DOF circular bokeh discs
      for (let i = 0; i < bokehs.length; i++) {
        const bk = bokehs[i];
        const dx = (nx - bk.x) * (width / height);
        const dy = ny - bk.y;
        const dist = Math.hypot(dx, dy);
        if (dist < bk.r * 1.15) {
          const core = 1 - smoothstep(bk.r * 0.7, bk.r * 1.05, dist);
          const rim =
            smoothstep(bk.r * 0.65, bk.r * 0.92, dist) *
            (1 - smoothstep(bk.r * 0.92, bk.r * 1.08, dist));
          const energy = bk.a * (core * 0.72 + rim * 1.35);
          r = mix(r, bk.c[0], energy);
          g = mix(g, bk.c[1], energy);
          b = mix(b, bk.c[2], energy);
        }
      }

      // Fur chest & shoulders silhouette
      const chestField = Math.hypot((nx - headCx) / 0.28, (ny - 0.84) / 0.31);
      const furEdgeNoise = (fbm(nx * 44, ny * 44, 15, 3) - 0.5) * 0.08;
      const chestMask = 1 - smoothstep(0.88, 1.03, chestField + furEdgeNoise);
      if (chestMask > 0) {
        const furFlow = fbm(nx * 52, ny * 115, 71, 3);
        const furHair = Math.sin((nx - headCx) * 320 + furFlow * 16) * 0.5 + 0.5;
        const chestBib = Math.exp(-Math.pow((nx - headCx) / 0.09, 2)) * smoothstep(0.95, 0.62, ny);
        const keyLight = smoothstep(0.78, 0.25, nx) * 0.45 + 0.55;
        const cr = mix(94, 212, chestBib) * keyLight + (furHair - 0.5) * 28;
        const cg = mix(68, 184, chestBib) * keyLight + (furHair - 0.5) * 22;
        const cb = mix(50, 156, chestBib) * keyLight + (furHair - 0.5) * 16;
        r = mix(r, cr, chestMask);
        g = mix(g, cg, chestMask);
        b = mix(b, cb, chestMask);
      }

      // Pointed feline ears (left & right triangles with warm pink-tan inner ear tufts)
      const leftEarDepth = pointInTriangle(
        nx,
        ny,
        headCx - 0.175,
        headCy - 0.095,
        headCx - 0.145,
        headCy - 0.325,
        headCx - 0.035,
        headCy - 0.185,
      );
      const rightEarDepth = pointInTriangle(
        nx,
        ny,
        headCx + 0.175,
        headCy - 0.095,
        headCx + 0.145,
        headCy - 0.325,
        headCx + 0.035,
        headCy - 0.185,
      );
      const earDepth = Math.max(leftEarDepth, rightEarDepth);
      if (earDepth >= 0) {
        const earMask = smoothstep(0, 0.06, earDepth);
        const innerEar = smoothstep(0.11, 0.24, earDepth);
        const earFur = (noise2D(x * 0.85, y * 0.85, 93) - 0.5) * 22;
        const rimHighlight = (1 - smoothstep(0.0, 0.09, earDepth)) * smoothstep(0.65, 0.3, nx) * 58;
        const er = mix(82, 184, innerEar) + earFur + rimHighlight;
        const eg = mix(60, 134, innerEar) + earFur * 0.8 + rimHighlight * 0.78;
        const eb = mix(46, 110, innerEar) + earFur * 0.65 + rimHighlight * 0.52;
        r = mix(r, er, earMask);
        g = mix(g, eg, earMask);
        b = mix(b, eb, earMask);
      }

      // Sculpted feline head silhouette (broader cheeks, tapered chin)
      const cheekSwell = 1 + Math.exp(-Math.pow((ny - (headCy + 0.035)) / 0.09, 2)) * 0.12;
      const chinTaper = ny > headCy + 0.06 ? 1 - (ny - headCy - 0.06) * 1.45 : 1;
      const hx = (nx - headCx) / (headRx * cheekSwell * Math.max(0.55, chinTaper));
      const hy = (ny - headCy) / headRy;
      const headRad = Math.hypot(hx, hy);
      // Radially aligned fine fur fringe around outer cheek silhouette!
      const angHead = Math.atan2(hy, hx);
      const radialFurEdge = (Math.sin(angHead * 96 + fbm(nx * 30, ny * 30, 12, 2) * 6) - 0.2) * 0.025;
      const headMask = 1 - smoothstep(0.95, 1.03, headRad + radialFurEdge);

      if (headMask > 0) {
        // 3D studio tungsten key lighting from top-left + subtle warm rim light on right cheek
        const nz = Math.sqrt(Math.max(0.04, 1 - Math.min(0.96, hx * hx * 0.74 + hy * hy * 0.72)));
        const keyDot = Math.max(0, -0.36 * hx - 0.24 * hy + 0.90 * nz);
        const rimDot = Math.pow(Math.max(0, 1 - nz), 2.3) * 0.48;

        // Crisp radial directional tabby fur micro-strands (razor-sharp high-frequency detail!)
        const radialDist = Math.hypot(nx - headCx, ny - (headCy + 0.03));
        const strandAngle = Math.atan2(ny - (headCy + 0.03), nx - headCx);
        const furFiber =
          Math.sin(strandAngle * 145 + radialDist * 110 + fbm(nx * 24, ny * 24, 51, 3) * 7) * 0.5 +
          0.5;
        const fineGrain = (noise2D(x * 1.15, y * 1.15, 157) - 0.5) * 24;

        // Classic warm mackerel tabby forehead "M" & cheek striping
        const foreheadBand = smoothstep(headCy + 0.02, headCy - 0.14, ny);
        const tabbyWave =
          Math.cos((nx - headCx) * 68 + Math.sin(ny * 36) * 1.1) * 0.5 + 0.5;
        const cheekStripe =
          smoothstep(0.07, 0.17, Math.abs(nx - headCx)) *
          Math.pow(Math.sin((ny - headCy) * 74) * 0.5 + 0.5, 2.2);
        const stripeDark =
          (foreheadBand * smoothstep(0.55, 0.88, tabbyWave) * 0.52 + cheekStripe * 0.42) *
          smoothstep(0.03, 0.08, Math.hypot(nx - headCx, ny - (headCy + 0.075)));

        // Creamy sunlit muzzle pads & chin highlight
        const muzzleL = Math.exp(
          -(Math.pow((nx - (headCx - 0.042)) / 0.046, 2) + Math.pow((ny - (headCy + 0.095)) / 0.038, 2)),
        );
        const muzzleR = Math.exp(
          -(Math.pow((nx - (headCx + 0.042)) / 0.046, 2) + Math.pow((ny - (headCy + 0.095)) / 0.038, 2)),
        );
        const chinWhite = Math.exp(
          -(Math.pow((nx - headCx) / 0.042, 2) + Math.pow((ny - (headCy + 0.155)) / 0.034, 2)),
        );
        const cream = Math.min(1, muzzleL * 0.85 + muzzleR * 0.85 + chinWhite * 0.9);

        // Warm golden-ginger / amber tabby coat palette
        const light = 0.46 + keyDot * 0.64 + rimDot * 0.55;
        let fr = mix(196, 232, cream) * (1 - stripeDark * 0.62) * light + (furFiber - 0.5) * 34 + fineGrain;
        let fg = mix(142, 206, cream) * (1 - stripeDark * 0.66) * light + (furFiber - 0.5) * 26 + fineGrain * 0.85;
        let fb = mix(98, 178, cream) * (1 - stripeDark * 0.68) * light + (furFiber - 0.5) * 18 + fineGrain * 0.72;

        // Subtle dark whisker-follicle dots on muzzle pads
        for (const side of [-1, 1]) {
          for (let row = 0; row < 2; row++) {
            for (let col = 0; col < 3; col++) {
              const wx = headCx + side * (0.03 + col * 0.015);
              const wy = headCy + 0.085 + row * 0.016;
              const wd = Math.hypot((nx - wx) * (width / height), ny - wy);
              if (wd < 0.0045) {
                const dm = 1 - wd / 0.0045;
                fr = mix(fr, 74, dm * 0.65);
                fg = mix(fg, 54, dm * 0.65);
                fb = mix(fb, 42, dm * 0.65);
              }
            }
          }
        }

        // Sculpted terracotta-rose nose leather + philtrum line
        const noseX = (nx - headCx) / 0.029;
        const noseY = (ny - (headCy + 0.058)) / 0.018;
        const noseShape = Math.hypot(noseX / Math.max(0.45, 1 - noseY * 0.42), noseY);
        const noseMask = 1 - smoothstep(0.84, 1.05, noseShape);
        if (noseMask > 0) {
          const noseGrain = (noise2D(x * 1.4, y * 1.4, 233) - 0.5) * 14;
          const noseHighlight = Math.exp(-Math.pow(noseX + 0.25, 2) - Math.pow(noseY + 0.35, 2)) * 45;
          fr = mix(fr, 168 + noseHighlight + noseGrain, noseMask);
          fg = mix(fg, 96 + noseHighlight * 0.7 + noseGrain, noseMask);
          fb = mix(fb, 86 + noseHighlight * 0.6 + noseGrain, noseMask);
        }

        // Delicate dark mouth Y-line beneath nose
        const philtrum = Math.abs(nx - headCx) < 0.0032 && ny > headCy + 0.074 && ny < headCy + 0.114;
        if (philtrum) {
          fr = mix(fr, 44, 0.75);
          fg = mix(fg, 32, 0.75);
          fb = mix(fb, 26, 0.75);
        }

        // HERO LUMINOUS GOLDEN-AMBER FELINE EYES (Razor-sharp radial iris fibers, slit pupil, dual catchlights!)
        for (const side of [-1, 1]) {
          const eyeCx = side < 0 ? leftEyeX : rightEyeX;
          const tilt = side * -0.14;
          const relX = (nx - eyeCx) * Math.cos(tilt) - (ny - eyeY) * Math.sin(tilt);
          const relY = (nx - eyeCx) * Math.sin(tilt) + (ny - eyeY) * Math.cos(tilt);
          const ex = relX / 0.044;
          const ey = relY / 0.032;
          const eyeAlmond = ex * ex + (ey * ey) / Math.max(0.16, 1 - 0.45 * ex * ex);

          // Crisp dark kohl-like eyelid rim framing each eye
          const rimMask =
            smoothstep(0.76, 0.96, eyeAlmond) * (1 - smoothstep(1.06, 1.32, eyeAlmond));
          if (rimMask > 0) {
            fr = mix(fr, 20, rimMask * 0.92);
            fg = mix(fg, 16, rimMask * 0.92);
            fb = mix(fb, 14, rimMask * 0.92);
          }

          const eyeOpen = 1 - smoothstep(0.92, 1.05, eyeAlmond);
          if (eyeOpen > 0) {
            const idx = (nx - eyeCx) * (width / height);
            const idy = ny - eyeY;
            const irisR = 0.046;
            const iDist = Math.hypot(idx, idy);
            const iAng = Math.atan2(idy, idx);

            // Ultra-crisp radial iris fibers & crypts — unmistakably sharp at 200% & 400% zoom!
            const fibers =
              Math.sin(iAng * 44) * 0.45 +
              Math.sin(iAng * 78 + iDist * 420) * 0.35 +
              Math.cos(iAng * 23 - iDist * 260) * 0.20;
            const upperLidShadow = smoothstep(-0.032, 0.008, idy);
            const outerLimbal = smoothstep(irisR * 0.72, irisR * 1.0, iDist);
            const innerGoldRing = Math.exp(-Math.pow((iDist - irisR * 0.44) / (irisR * 0.24), 2));

            let ir = (188 + fibers * 42 + innerGoldRing * 48 - outerLimbal * 110) * (0.52 + 0.54 * upperLidShadow);
            let ig = (146 + fibers * 34 + innerGoldRing * 36 - outerLimbal * 90) * (0.52 + 0.54 * upperLidShadow);
            let ib = (44 + fibers * 14 + innerGoldRing * 10 - outerLimbal * 36) * (0.52 + 0.54 * upperLidShadow);

            // Sharp vertical feline slit pupil
            const px = idx / (irisR * 0.22);
            const py = idy / (irisR * 0.76);
            const pupilShape = px * px + py * py;
            const pupilMask = 1 - smoothstep(0.82, 1.05, pupilShape);
            ir = mix(ir, 10, pupilMask);
            ig = mix(ig, 10, pupilMask);
            ib = mix(ib, 12, pupilMask);

            // Razor-sharp dual warm tungsten window & streetlamp catchlights!
            const c1 = Math.hypot(idx + irisR * 0.28, idy + irisR * 0.30);
            const c2 = Math.hypot(idx - irisR * 0.32, idy - irisR * 0.24);
            const catch1 = 1 - smoothstep(irisR * 0.14, irisR * 0.21, c1);
            const catch2 = (1 - smoothstep(irisR * 0.06, irisR * 0.11, c2)) * 0.8;
            const catchVal = Math.min(1, catch1 + catch2);

            ir = mix(ir, 255, catchVal);
            ig = mix(ig, 248, catchVal);
            ib = mix(ib, 232, catchVal);

            fr = mix(fr, ir, eyeOpen);
            fg = mix(fg, ig, eyeOpen);
            fb = mix(fb, ib, eyeOpen);
          }
        }

        r = mix(r, fr, headMask);
        g = mix(g, fg, headMask);
        b = mix(b, fb, headMask);
      }

      // Subtle authentic Leica CMOS micro-grain
      const grain = (hash2(x, y, 777) - 0.5) * 6;
      const idx = (y * width + x) * 4;
      data[idx] = clampByte(r + grain);
      data[idx + 1] = clampByte(g + grain);
      data[idx + 2] = clampByte(b + grain);
      data[idx + 3] = 255;
    }
  }

  // Paint razor-sharp radiating white whiskers & supraorbital brow whiskers (instant sharpness indicator at 200%!)
  for (const side of [-1, 1]) {
    const whiskerConfigs = [
      { ox: 0.042, oy: 0.088, len: 0.24, slope: -0.05, droop: 0.18 },
      { ox: 0.048, oy: 0.098, len: 0.27, slope: 0.03, droop: 0.22 },
      { ox: 0.044, oy: 0.109, len: 0.25, slope: 0.11, droop: 0.25 },
      { ox: 0.038, oy: 0.118, len: 0.20, slope: 0.18, droop: 0.28 },
      // Brow whiskers above each eye
      { ox: 0.052, oy: -0.088, len: 0.11, slope: -0.45, droop: 0.35 },
      { ox: 0.064, oy: -0.082, len: 0.10, slope: -0.35, droop: 0.30 },
    ];
    for (const w of whiskerConfigs) {
      const steps = Math.round(w.len * width * 1.4);
      for (let s = 0; s < steps; s++) {
        const t = s / steps;
        const wx = headCx + side * (w.ox + t * w.len);
        const wy = headCy + w.oy + t * w.slope * w.len + t * t * w.droop * w.len;
        const px = Math.round(wx * width);
        const py = Math.round(wy * height);
        const alpha = (1 - t * 0.65) * 0.82;
        setPixelBlend(data, width, height, px, py, 246, 238, 224, alpha);
        setPixelBlend(data, width, height, px, py + 1, 226, 212, 194, alpha * 0.35);
      }
    }
  }

  return { width, height, data };
}

/**
 * Scene 2: Tokyo Night Architectural Facade (Fujifilm GFX100 II · 35mm f/2.8).
 * Crisp modernist steel mullions, varied illuminated warm interior grids,
 * rain-slick plaza reflections, and fine architectural detail.
 */
function renderTokyoNightBase(width: number, height: number): RawImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  const horizonY = 0.72;

  for (let y = 0; y < height; y++) {
    const ny = y / height;
    for (let x = 0; x < width; x++) {
      const nx = x / width;

      // Deep neutral obsidian dusk sky with warm city horizon glow
      let r = mix(10, 32, smoothstep(0.0, horizonY, ny));
      let g = mix(11, 28, smoothstep(0.0, horizonY, ny));
      let b = mix(14, 29, smoothstep(0.0, horizonY, ny));

      if (ny < horizonY) {
        // Left background tower
        if (nx > 0.06 && nx < 0.29 && ny > 0.24) {
          const bx = (nx - 0.06) / 0.23;
          const by = (ny - 0.24) / (horizonY - 0.24);
          const col = Math.floor(bx * 8);
          const row = Math.floor(by * 14);
          const fx = (bx * 8) - col;
          const fy = (by * 14) - row;
          const lit = hash2(col, row, 52) > 0.56;
          const inWin = fx > 0.18 && fx < 0.84 && fy > 0.22 && fy < 0.78;
          if (inWin && lit) {
            const warm = 0.6 + hash2(col, row, 91) * 0.4;
            r = 165 * warm;
            g = 128 * warm;
            b = 88 * warm;
          } else {
            r = 22;
            g = 23;
            b = 26;
          }
        }

        // Right background tower
        if (nx > 0.73 && nx < 0.94 && ny > 0.19) {
          const bx = (nx - 0.73) / 0.21;
          const by = (ny - 0.19) / (horizonY - 0.19);
          const col = Math.floor(bx * 7);
          const row = Math.floor(by * 16);
          const fx = (bx * 7) - col;
          const fy = (by * 16) - row;
          const lit = hash2(col + 20, row, 73) > 0.5;
          const inWin = fx > 0.16 && fx < 0.84 && fy > 0.2 && fy < 0.8;
          if (inWin && lit) {
            const tone = hash2(col, row + 7, 13);
            r = tone > 0.3 ? 195 : 155;
            g = tone > 0.3 ? 156 : 162;
            b = tone > 0.3 ? 104 : 168;
          } else {
            r = 20;
            g = 21;
            b = 24;
          }
        }

        // HERO central Ginza glass & dark steel architectural tower
        if (nx >= 0.26 && nx <= 0.74 && ny >= 0.08) {
          const tx = (nx - 0.26) / 0.48;
          const ty = (ny - 0.08) / (horizonY - 0.08);
          const cols = 12;
          const rows = 15;
          const col = Math.floor(tx * cols);
          const row = Math.floor(ty * rows);
          const cellX = tx * cols - col;
          const cellY = ty * rows - row;

          // Brushed architectural steel spandrel + mullions
          const isMullion = cellX < 0.11 || cellX > 0.91 || cellY < 0.16 || cellY > 0.88;
          const isMajorPier = (col % 4 === 0 && cellX < 0.22);

          if (isMullion || isMajorPier) {
            const metalSheen = 34 + (1 - Math.abs(tx - 0.5)) * 18 + (cellX < 0.05 ? 20 : 0);
            r = metalSheen;
            g = metalSheen + 1;
            b = metalSheen + 4;
          } else {
            const cellSeed = hash2(col, row, 303);
            const lit = cellSeed > 0.34;
            if (lit) {
              const warmth = hash2(col, row, 404);
              // Crisp interior ceiling light strip + venetian blind texture!
              const blindLine = Math.sin(cellY * Math.PI * 10) * 14;
              const topGlow = (1 - smoothstep(0.16, 0.5, cellY)) * 42;
              const baseR = warmth > 0.25 ? 228 : 196;
              const baseG = warmth > 0.25 ? 178 : 198;
              const baseB = warmth > 0.25 ? 114 : 204;
              const brightness = 0.58 + (cellSeed - 0.34) * 0.65;
              r = baseR * brightness + topGlow + blindLine;
              g = baseG * brightness + topGlow * 0.9 + blindLine;
              b = baseB * brightness + topGlow * 0.7 + blindLine;
            } else {
              // Dark reflective glass with faint diagonal reflection band
              const refl = Math.sin((tx + ty) * 18) * 6;
              r = 22 + refl;
              g = 24 + refl;
              b = 29 + refl;
            }
          }

          // Crisp architectural roof parapet & amber aviation/crown sign band
          if (ty < 0.045) {
            const signBand = tx > 0.34 && tx < 0.66 && ty > 0.012 && ty < 0.036;
            if (signBand && Math.floor(tx * 90) % 2 === 0) {
              r = 245;
              g = 176;
              b = 66;
            } else {
              r = 38;
              g = 39;
              b = 43;
            }
          }
        }
      } else {
        // Wet rain-slick asphalt & stone plaza reflecting warm tower lights
        const reflY = (ny - horizonY) / (1 - horizonY);
        const ripple = Math.sin(y * 1.85 + noise2D(nx * 28, ny * 20, 88) * 7) * 0.5 + 0.5;
        const grain = (noise2D(x * 0.6, y * 0.9, 144) - 0.5) * 18;
        const underTower = nx > 0.26 && nx < 0.74;
        const colGlow = underTower ? (0.45 + 0.55 * Math.sin(nx * 54) * Math.sin(nx * 54)) : 0.14;
        const fade = 1 - reflY * 0.58;
        r = 18 + colGlow * 96 * fade * (0.65 + ripple * 0.45) + grain;
        g = 18 + colGlow * 74 * fade * (0.65 + ripple * 0.45) + grain;
        b = 20 + colGlow * 48 * fade * (0.65 + ripple * 0.45) + grain;

        // Crisp white architectural crosswalk lines in foreground
        if (ny > 0.84 && ny < 0.92) {
          const stripe = Math.floor((nx - 0.12) * 11);
          const frac = (nx - 0.12) * 11 - stripe;
          if (stripe >= 0 && stripe < 8 && frac > 0.18 && frac < 0.74) {
            r = mix(r, 188, 0.52);
            g = mix(g, 186, 0.52);
            b = mix(b, 182, 0.52);
          }
        }
      }

      const idx = (y * width + x) * 4;
      data[idx] = clampByte(r);
      data[idx + 1] = clampByte(g);
      data[idx + 2] = clampByte(b);
      data[idx + 3] = 255;
    }
  }

  return { width, height, data };
}

/**
 * Scene 3: Golden Hour Alpine Ridge & Tarn (Sony A7R V · 24mm f/8).
 * Sunlit faceted Dolomite limestone peaks, shadowed cliff crags, pine ridge,
 * and calm alpine water reflection with fine horizontal micro-ripples.
 */
function renderGoldenAlpineBase(width: number, height: number): RawImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  const lakeLine = 0.68;

  // Precompute dramatic jagged alpine ridge profile
  const ridgeProfile = new Float32Array(width);
  const forestProfile = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    const nx = x / width;
    const peak1 = Math.exp(-Math.pow((nx - 0.36) / 0.14, 2)) * 0.34;
    const peak2 = Math.exp(-Math.pow((nx - 0.56) / 0.11, 2)) * 0.42;
    const peak3 = Math.exp(-Math.pow((nx - 0.76) / 0.16, 2)) * 0.27;
    const crags = (fbm(nx * 14, 1.3, 61, 4) - 0.45) * 0.13;
    ridgeProfile[x] = lakeLine - 0.08 - Math.max(peak1, peak2, peak3) - crags;

    const trees = Math.sin(x * 0.85) * 0.008 + (fbm(nx * 36, 3.2, 82, 3) - 0.5) * 0.045;
    forestProfile[x] = lakeLine - 0.055 - Math.exp(-Math.pow((nx - 0.18) / 0.28, 2)) * 0.065 + trees;
  }

  for (let y = 0; y < height; y++) {
    const ny = y / height;
    for (let x = 0; x < width; x++) {
      const nx = x / width;
      let r = 0;
      let g = 0;
      let b = 0;

      const sampleUpper = (sx: number, sy: number): [number, number, number] => {
        const snx = sx / width;
        const sny = sy / height;
        const ridgeY = ridgeProfile[Math.max(0, Math.min(width - 1, sx))];
        const forestY = forestProfile[Math.max(0, Math.min(width - 1, sx))];

        if (sny < ridgeY) {
          // Warm golden-hour dusk sky gradient (neutral charcoal-slate zenith -> warm amber horizon)
          const t = smoothstep(0.0, lakeLine, sny);
          let sr = mix(42, 232, Math.pow(t, 1.35));
          let sg = mix(44, 158, Math.pow(t, 1.55));
          let sb = mix(54, 96, Math.pow(t, 1.7));

          // Backlit wispy golden cirrus clouds
          const cloud = fbm(snx * 6.5, sny * 16 + 0.8, 19, 4);
          const cloudBand = smoothstep(0.46, 0.74, cloud) * smoothstep(0.06, 0.24, sny) * smoothstep(0.54, 0.25, sny);
          sr = mix(sr, 244, cloudBand * 0.52);
          sg = mix(sg, 186, cloudBand * 0.45);
          sb = mix(sb, 128, cloudBand * 0.35);
          return [sr, sg, sb];
        }

        if (sny < forestY) {
          // Faceted Dolomite limestone cliff face: sunlit golden left slopes vs cool slate shadowed right slopes
          const dxSlope = ridgeProfile[Math.min(width - 1, sx + 2)] - ridgeProfile[Math.max(0, sx - 2)];
          const facetNoise = fbm(snx * 34, sny * 34, 121, 4);
          const strata = Math.sin(sny * 190 + facetNoise * 14) * 0.5 + 0.5;
          const fineRock = (noise2D(sx * 0.9, sy * 0.9, 177) - 0.5) * 32;
          const sunFacing = smoothstep(-0.008, 0.011, dxSlope + (facetNoise - 0.48) * 0.025);

          // Snow couloirs caught in high gullies
          const snow = smoothstep(0.68, 0.82, facetNoise) * smoothstep(lakeLine - 0.14, ridgeY + 0.05, sny);

          let mr = mix(52, 214, sunFacing) + strata * 16 + fineRock;
          let mg = mix(50, 148, sunFacing) + strata * 12 + fineRock * 0.85;
          let mb = mix(54, 102, sunFacing) + strata * 9 + fineRock * 0.75;

          mr = mix(mr, 238, snow * 0.65);
          mg = mix(mg, 224, snow * 0.65);
          mb = mix(mb, 206, snow * 0.65);
          return [mr, mg, mb];
        }

        // Crisp dark alpine conifer ridge silhouette
        const needle = (noise2D(sx * 1.4, sy * 1.4, 241) - 0.5) * 18;
        const rim = smoothstep(forestY + 0.02, forestY, sny) * 28;
        return [28 + rim + needle, 32 + rim * 0.7 + needle, 29 + rim * 0.4 + needle];
      };

      if (ny < lakeLine) {
        [r, g, b] = sampleUpper(x, y);
      } else {
        // Mirror reflection in calm alpine tarn with crisp horizontal wind micro-ripples
        const distFromShore = (ny - lakeLine) / (1 - lakeLine);
        const rippleX = Math.round(Math.sin(y * 1.45 + noise2D(nx * 20, ny * 35, 311) * 5) * (1 + distFromShore * 3.5));
        const mirrorY = Math.max(0, Math.min(Math.floor(lakeLine * height) - 1, Math.round((lakeLine - (ny - lakeLine) * 1.25) * height)));
        const [mr, mg, mb] = sampleUpper(Math.max(0, Math.min(width - 1, x + rippleX)), mirrorY);
        const rippleHighlight = Math.sin(y * 2.6 + nx * 12) * 10 * (0.4 + distFromShore * 0.6);
        const waterDarken = 0.78 - distFromShore * 0.24;
        r = mr * waterDarken + rippleHighlight;
        g = mg * waterDarken + rippleHighlight * 0.85;
        b = mb * waterDarken + 8 + rippleHighlight * 0.65;
      }

      const idx = (y * width + x) * 4;
      data[idx] = clampByte(r);
      data[idx + 1] = clampByte(g);
      data[idx + 2] = clampByte(b);
      data[idx + 3] = 255;
    }
  }

  return { width, height, data };
}

export interface GeneratedSampleFrame {
  id: string;
  name: string;
  sizeBytes: number;
  exif: PhotoExif;
  lastModified: number;
  image: RawImageData;
  demoStackKey: string;
  demoNoteEn: string;
  demoNoteZh: string;
}

/**
 * Deterministically builds 12 realistic editorial demo photos across 3 Burst Stacks
 * using real optical PSF transforms (motion blur, Gaussian defocus, EV exposure clipping).
 */
export function generateSampleBurstFrames(width = 720, height = 480): GeneratedSampleFrame[] {
  const baseTime = Date.UTC(2026, 9, 18, 18, 42, 10);

  const portraitBase = renderStreetPortraitBase(width, height);
  const tokyoBase = renderTokyoNightBase(width, height);
  const alpineBase = renderGoldenAlpineBase(width, height);

  const portraitExif: PhotoExif = {
    camera: 'Leica SL3',
    lens: 'APO-Summicron-SL 50mm f/1.4',
    focalLength: '50mm',
    aperture: 'f/1.4',
    shutter: '1/500s',
    iso: 200,
    width,
    height,
  };

  const tokyoExif: PhotoExif = {
    camera: 'Fujifilm GFX100 II',
    lens: 'GF 35mm f/2.8 R WR',
    focalLength: '35mm',
    aperture: 'f/2.8',
    shutter: '1/40s',
    iso: 1600,
    width,
    height,
  };

  const alpineExif: PhotoExif = {
    camera: 'Sony A7R V',
    lens: 'FE 24mm f/1.4 GM',
    focalLength: '24mm',
    aperture: 'f/8.0',
    shutter: '1/250s',
    iso: 100,
    width,
    height,
  };

  return [
    // Stack 1: Street Portrait Burst (4 shots, 0.3s apart)
    {
      id: 'demo-p-1',
      name: 'SHIBUYA_0412.JPG',
      sizeBytes: 6_420_000,
      lastModified: baseTime,
      exif: { ...portraitExif, takenAt: baseTime },
      image: portraitBase,
      demoStackKey: 'street-portrait',
      demoNoteEn: 'Tack-sharp eye catchlight & balanced tungsten exposure',
      demoNoteZh: '眼部高光锐利合焦，暖调曝光均衡',
    },
    {
      id: 'demo-p-2',
      name: 'SHIBUYA_0413.JPG',
      sizeBytes: 5_980_000,
      lastModified: baseTime + 320,
      exif: { ...portraitExif, takenAt: baseTime + 320, shutter: '1/60s' },
      image: applyMotionBlur(shiftImage(portraitBase, 2, 0), 13, 5),
      demoStackKey: 'street-portrait',
      demoNoteEn: 'Horizontal camera/subject motion blur across eyes',
      demoNoteZh: '横向运动拖影，眼部睫毛出现明显抖动',
    },
    {
      id: 'demo-p-3',
      name: 'SHIBUYA_0414.JPG',
      sizeBytes: 5_810_000,
      lastModified: baseTime + 640,
      exif: { ...portraitExif, takenAt: baseTime + 640 },
      image: applyGaussianBlur(shiftImage(portraitBase, -1, 1), 4),
      demoStackKey: 'street-portrait',
      demoNoteEn: 'Front-focused soft blur at f/1.4 shallow depth',
      demoNoteZh: 'f/1.4 浅景深跑焦，虹膜与发丝发虚',
    },
    {
      id: 'demo-p-4',
      name: 'SHIBUYA_0415.JPG',
      sizeBytes: 6_140_000,
      lastModified: baseTime + 960,
      exif: { ...portraitExif, takenAt: baseTime + 960, iso: 800 },
      image: applyExposureShift(shiftImage(portraitBase, 1, -1), 2.3),
      demoStackKey: 'street-portrait',
      demoNoteEn: 'Overexposed +2.3 EV — forehead & cheek highlights clipped',
      demoNoteZh: '过曝 +2.3 EV，面部高光区域大面积溢出',
    },

    // Stack 2: Tokyo Night Architecture Burst (4 shots, 25 mins later)
    {
      id: 'demo-t-1',
      name: 'GINZA_0881.JPG',
      sizeBytes: 7_340_000,
      lastModified: baseTime + 1_500_000,
      exif: { ...tokyoExif, takenAt: baseTime + 1_500_000, shutter: '1/15s' },
      image: applyMotionBlur(shiftImage(tokyoBase, -2, 1), 13, 14),
      demoStackKey: 'tokyo-night',
      demoNoteEn: 'Handheld night shutter shake — smeared window mullions',
      demoNoteZh: '1/15s 手持慢门机震，建筑窗框拖影',
    },
    {
      id: 'demo-t-2',
      name: 'GINZA_0882.JPG',
      sizeBytes: 7_890_000,
      lastModified: baseTime + 1_500_420,
      exif: { ...tokyoExif, takenAt: baseTime + 1_500_420 },
      image: tokyoBase,
      demoStackKey: 'tokyo-night',
      demoNoteEn: 'Razor-sharp architectural grid & clean wet reflections',
      demoNoteZh: '钢结构窗格锐利清晰，雨夜倒影层次完整',
    },
    {
      id: 'demo-t-3',
      name: 'GINZA_0883.JPG',
      sizeBytes: 6_720_000,
      lastModified: baseTime + 1_500_850,
      exif: { ...tokyoExif, takenAt: baseTime + 1_500_850, shutter: '1/160s' },
      image: applyExposureShift(shiftImage(tokyoBase, 1, 0), -2.0),
      demoStackKey: 'tokyo-night',
      demoNoteEn: 'Severely underexposed -2.0 EV with crushed plaza shadows',
      demoNoteZh: '严重欠曝 -2.0 EV，暗部死黑丢失细节',
    },
    {
      id: 'demo-t-4',
      name: 'GINZA_0884.JPG',
      sizeBytes: 7_110_000,
      lastModified: baseTime + 1_501_260,
      exif: { ...tokyoExif, takenAt: baseTime + 1_501_260 },
      image: applyGaussianBlur(shiftImage(tokyoBase, -1, -1), 4),
      demoStackKey: 'tokyo-night',
      demoNoteEn: 'Soft infinity focus — blurred signage & mullions',
      demoNoteZh: '无穷远对焦偏软，建筑边缘模糊',
    },

    // Stack 3: Golden Hour Alpine Burst (4 shots, 95 mins later)
    {
      id: 'demo-a-1',
      name: 'DOLOMITES_1201.JPG',
      sizeBytes: 8_420_000,
      lastModified: baseTime + 5_700_000,
      exif: { ...alpineExif, takenAt: baseTime + 5_700_000 },
      image: applyGaussianBlur(shiftImage(alpineBase, 1, 0), 4),
      demoStackKey: 'golden-alpine',
      demoNoteEn: 'Missed hyperfocal focus — softened limestone crags',
      demoNoteZh: '超焦距未合焦，山脊岩壁纹理偏软',
    },
    {
      id: 'demo-a-2',
      name: 'DOLOMITES_1202.JPG',
      sizeBytes: 8_160_000,
      lastModified: baseTime + 5_700_500,
      exif: { ...alpineExif, takenAt: baseTime + 5_700_500, shutter: '1/60s' },
      image: applyExposureShift(shiftImage(alpineBase, -1, 1), 2.1),
      demoStackKey: 'golden-alpine',
      demoNoteEn: 'Blown golden-hour sky highlights (+2.1 EV)',
      demoNoteZh: '天空云层高光过曝溢出（+2.1 EV）',
    },
    {
      id: 'demo-a-3',
      name: 'DOLOMITES_1203.JPG',
      sizeBytes: 8_910_000,
      lastModified: baseTime + 5_700_980,
      exif: { ...alpineExif, takenAt: baseTime + 5_700_980 },
      image: alpineBase,
      demoStackKey: 'golden-alpine',
      demoNoteEn: 'Crisp sunlit granite strata & rich golden dynamic range',
      demoNoteZh: '日照金山岩层锐利，湖面波纹与动态范围俱佳',
    },
    {
      id: 'demo-a-4',
      name: 'DOLOMITES_1204.JPG',
      sizeBytes: 8_050_000,
      lastModified: baseTime + 5_701_450,
      exif: { ...alpineExif, takenAt: baseTime + 5_701_450, shutter: '1/30s' },
      image: applyMotionBlur(shiftImage(alpineBase, 2, -1), 11, 4),
      demoStackKey: 'golden-alpine',
      demoNoteEn: 'Tripod wind vibration smear across peak ridge',
      demoNoteZh: '强风引起三脚架抖动，山脊边缘拉丝模糊',
    },
  ];
}

/**
 * Generates and analyzes the complete 12-photo / 3-burst-stack sample session
 * through the exact same CV engine used for user photos.
 */
export function buildSampleGallerySession(
  width = 720,
  height = 480,
): {
  frames: GeneratedSampleFrame[];
  photos: PhotoRecord[];
  stacks: BurstStack[];
} {
  const frames = generateSampleBurstFrames(width, height);
  const rawRecords: PhotoRecord[] = frames.map((frame) => {
    const metrics = analyzePhotoQuality(frame.image);
    const burst = extractBurstFeatures(frame.image);
    return {
      id: frame.id,
      name: frame.name,
      sizeBytes: frame.sizeBytes,
      mimeType: 'image/jpeg',
      lastModified: frame.lastModified,
      exif: frame.exif,
      metrics,
      dHashHex: burst.dHashHex,
      colorHistogram: burst.colorHistogram,
      stackId: '',
      isCrownPick: false,
      flag: 'unflagged',
      rating: 0,
      isDemo: true,
      demoStackKey: frame.demoStackKey,
      demoNoteEn: frame.demoNoteEn,
      demoNoteZh: frame.demoNoteZh,
    };
  });

  const { photos, stacks } = clusterIntoBursts(rawRecords);
  // Pre-flag Crown Picks as Pick and defective frames as Reject in demo?
  // Better: crown picks start Picked (or keep clean unflagged except crown badge — wait:
  // pre-picking the 3 Crown Picks & rejecting obvious blur/clipped frames in Stack 1 OR leaving
  // Stack 1 partially triaged makes the UI immediately showcase Keep Emerald + Reject Vermilion + Crown Amber!).
  const hydrated = photos.map((p) => {
    if (p.isCrownPick) {
      return { ...p, flag: 'pick' as const, rating: 5 };
    }
    if (p.metrics.issues.includes('motion-blur') || p.metrics.issues.includes('overexposed') || p.metrics.issues.includes('underexposed')) {
      return { ...p, flag: 'reject' as const, rating: 1 };
    }
    return { ...p, flag: 'unflagged' as const, rating: 3 };
  });

  return { frames, photos: hydrated, stacks };
}
