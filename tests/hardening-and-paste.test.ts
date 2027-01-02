import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  detectInAppWebView,
  extractImagesFromClipboard,
  isEditableEventTarget,
  registerLaunchQueueConsumer,
  type LaunchParamsLike,
} from '../src/engine/webview';

describe('In-App WebView Guard Detection (WeChat / XHS / QQ / Weibo / Lark)', () => {
  it('detects all target in-app browsers and ?webview=1 override while passing normal browsers', () => {
    expect(detectInAppWebView('Mozilla/5.0 MicroMessenger/8.0.49', '').isInAppWebView).toBe(true);
    expect(detectInAppWebView('Mozilla/5.0 MicroMessenger/8.0.49', '').appId).toBe('wechat');

    expect(detectInAppWebView('Mozilla/5.0 XiaoHongShu/8.40', '').appId).toBe('xhs');
    expect(detectInAppWebView('Mozilla/5.0 xhs/3.0', '').appId).toBe('xhs');
    expect(detectInAppWebView('Mozilla/5.0 QQ/9.0.80', '').appId).toBe('qq');
    expect(detectInAppWebView('Mozilla/5.0 Weibo/14.9', '').appId).toBe('weibo');
    expect(detectInAppWebView('Mozilla/5.0 Lark/7.19', '').appId).toBe('lark');

    const queryForced = detectInAppWebView(
      'Mozilla/5.0 Chrome/130.0.0.0 Safari/537.36',
      '?theme=dark&webview=1',
    );
    expect(queryForced.isInAppWebView).toBe(true);
    expect(queryForced.forcedByQuery).toBe(true);
    expect(queryForced.appId).toBe('generic');

    const safari = detectInAppWebView(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1',
      '',
    );
    expect(safari.isInAppWebView).toBe(false);
    expect(safari.appId).toBeNull();
  });
});

describe('PWA window.launchQueue & Global Ctrl+V / Cmd+V Clipboard Paste', () => {
  it('wires window.launchQueue consumer cleanly and ignores inaccessible handles', async () => {
    let consumer: ((params: LaunchParamsLike) => void | Promise<void>) | null = null;
    const onFiles = vi.fn();

    expect(
      registerLaunchQueueConsumer(onFiles, {
        launchQueue: {
          setConsumer(fn) {
            consumer = fn;
          },
        },
      }),
    ).toBe(true);
    expect(consumer).not.toBeNull();

    const photo = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'DSC01024.JPG', {
      type: 'image/jpeg',
    });
    const heic = new File([new Uint8Array([0x00, 0x00, 0x00, 0x18])], 'IMG_4021.HEIC', {
      type: 'image/heic',
    });

    await consumer!({
      files: [
        { kind: 'file', getFile: async () => photo },
        { kind: 'file', getFile: async () => heic },
        { kind: 'directory' },
      ],
    });

    expect(onFiles).toHaveBeenCalledTimes(1);
    expect(onFiles).toHaveBeenCalledWith([photo, heic]);
    expect(registerLaunchQueueConsumer(onFiles, {})).toBe(false);
  });

  it('extracts image files (including HEIC) from clipboardData, deduplicates screenshot names, and skips editable targets', () => {
    expect(isEditableEventTarget({ tagName: 'INPUT' } as unknown as EventTarget)).toBe(true);
    expect(isEditableEventTarget({ tagName: 'TEXTAREA' } as unknown as EventTarget)).toBe(true);
    expect(isEditableEventTarget({ tagName: 'SELECT' } as unknown as EventTarget)).toBe(true);
    expect(
      isEditableEventTarget({ tagName: 'DIV', isContentEditable: true } as unknown as EventTarget),
    ).toBe(true);
    expect(isEditableEventTarget({ tagName: 'MAIN' } as unknown as EventTarget)).toBe(false);

    const shot1 = new File([new Uint8Array([137, 80, 78, 71])], 'image.png', {
      type: 'image/png',
    });
    const shot2 = new File([new Uint8Array([137, 80, 78, 71])], 'image.png', {
      type: 'image/png',
    });
    const heic = new File([new Uint8Array([0, 0, 0, 24])], 'IMG_001.HEIC', {
      type: '',
    });
    const note = new File(['hello'], 'notes.txt', { type: 'text/plain' });

    const extracted = extractImagesFromClipboard({
      items: [
        { kind: 'file', type: 'image/png', getAsFile: () => shot1 },
        { kind: 'file', type: 'image/png', getAsFile: () => shot2 },
        { kind: 'file', type: '', getAsFile: () => heic },
        { kind: 'file', type: 'text/plain', getAsFile: () => note },
      ],
    });

    expect(extracted).toHaveLength(3);
    expect(new Set(extracted.map((f) => f.name)).size).toBe(3);
    expect(extracted.map((f) => f.name)).toContain('IMG_001.HEIC');
  });
});

describe('PWA Manifest, Safe-Area, 404 & Service Worker Precaching Integrity', () => {
  it('declares file_handlers (image/*, .heic, .heif), viewport-fit=cover, 404.html, and precaches every emitted bundle', () => {
    const root = process.cwd();
    const manifest = JSON.parse(
      readFileSync(resolve(root, 'docs/manifest.webmanifest'), 'utf8'),
    ) as {
      file_handlers?: Array<{ action: string; accept: Record<string, string[]> }>;
    };

    expect(manifest.file_handlers).toBeDefined();
    expect(manifest.file_handlers!.length).toBeGreaterThan(0);
    const accept = manifest.file_handlers![0].accept;
    expect(Object.keys(accept)).toContain('image/*');
    const allExts = Object.values(accept).flat();
    expect(allExts).toEqual(
      expect.arrayContaining(['.heic', '.heif', '.arw', '.cr2', '.cr3', '.nef', '.raf', '.dng', '.orf', '.rw2', '.pef']),
    );

    const html = readFileSync(resolve(root, 'index.html'), 'utf8');
    expect(html).toContain('viewport-fit=cover');

    expect(existsSync(resolve(root, 'docs/404.html'))).toBe(true);
    expect(existsSync(resolve(root, 'CHANGELOG.md'))).toBe(true);

    const sw = readFileSync(resolve(root, 'docs/sw.js'), 'utf8');
    const appDir = resolve(root, 'docs/app');
    if (existsSync(appDir)) {
      const emitted = readdirSync(appDir).filter((f) => /\.(js|css)$/.test(f));
      expect(emitted.length).toBeGreaterThan(0);
      for (const file of emitted) {
        expect(sw).toContain(`./app/${file}`);
      }
    }

    // Verify every asset path listed in CORE_ASSETS exists inside docs/
    const assetMatches = Array.from(sw.matchAll(/'(\.\/[^']+)'/g)).map((m) => m[1]);
    expect(assetMatches.length).toBeGreaterThan(0);
    for (const rel of assetMatches) {
      if (rel === './') continue;
      expect(existsSync(resolve(root, 'docs', rel.slice(2)))).toBe(true);
    }
  });
});
