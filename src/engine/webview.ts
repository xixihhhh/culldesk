export const IN_APP_WEBVIEW_PATTERN = /MicroMessenger|XiaoHongShu|xhs|QQ\/|Weibo|Lark/i;

export interface InAppWebViewStatus {
  isInAppWebView: boolean;
  forcedByQuery: boolean;
  appId: 'wechat' | 'xhs' | 'qq' | 'weibo' | 'lark' | 'generic' | null;
  appNameEn: string;
  appNameZh: string;
}

export function detectInAppWebView(
  userAgent?: string,
  search?: string,
): InAppWebViewStatus {
  const ua =
    userAgent !== undefined
      ? userAgent
      : typeof navigator !== 'undefined'
        ? navigator.userAgent || ''
        : '';
  const query =
    search !== undefined
      ? search
      : typeof window !== 'undefined'
        ? window.location.search || ''
        : '';

  const forcedByQuery = new URLSearchParams(query).get('webview') === '1';
  const matchedUa = IN_APP_WEBVIEW_PATTERN.test(ua);

  if (!matchedUa && !forcedByQuery) {
    return {
      isInAppWebView: false,
      forcedByQuery: false,
      appId: null,
      appNameEn: '',
      appNameZh: '',
    };
  }

  if (/MicroMessenger/i.test(ua)) {
    return { isInAppWebView: true, forcedByQuery, appId: 'wechat', appNameEn: 'WeChat', appNameZh: '微信' };
  }
  if (/XiaoHongShu|xhs/i.test(ua)) {
    return { isInAppWebView: true, forcedByQuery, appId: 'xhs', appNameEn: 'Xiaohongshu', appNameZh: '小红书' };
  }
  if (/QQ\//i.test(ua)) {
    return { isInAppWebView: true, forcedByQuery, appId: 'qq', appNameEn: 'QQ', appNameZh: 'QQ' };
  }
  if (/Weibo/i.test(ua)) {
    return { isInAppWebView: true, forcedByQuery, appId: 'weibo', appNameEn: 'Weibo', appNameZh: '微博' };
  }
  if (/Lark/i.test(ua)) {
    return { isInAppWebView: true, forcedByQuery, appId: 'lark', appNameEn: 'Lark', appNameZh: '飞书' };
  }

  return {
    isInAppWebView: true,
    forcedByQuery,
    appId: 'generic',
    appNameEn: 'In-App Browser',
    appNameZh: '内置浏览器',
  };
}

export interface LaunchQueueFileHandleLike {
  kind?: string;
  getFile?: () => Promise<File>;
}

export interface LaunchParamsLike {
  files?: ReadonlyArray<LaunchQueueFileHandleLike>;
}

export interface LaunchQueueLike {
  setConsumer: (consumer: (launchParams: LaunchParamsLike) => void | Promise<void>) => void;
}

export function registerLaunchQueueConsumer(
  onFiles: (files: File[]) => void | Promise<void>,
  win?: { launchQueue?: LaunchQueueLike },
): boolean {
  const target =
    win ??
    (typeof window !== 'undefined'
      ? (window as unknown as { launchQueue?: LaunchQueueLike })
      : undefined);

  if (!target?.launchQueue?.setConsumer) {
    return false;
  }

  target.launchQueue.setConsumer(async (launchParams) => {
    const handles = launchParams?.files;
    if (!handles || handles.length === 0) return;

    const loaded: File[] = [];
    for (const handle of handles) {
      if (
        handle &&
        (handle.kind === undefined || handle.kind === 'file') &&
        typeof handle.getFile === 'function'
      ) {
        try {
          loaded.push(await handle.getFile());
        } catch {
          // Ignore inaccessible handle gracefully
        }
      }
    }

    if (loaded.length > 0) {
      await onFiles(loaded);
    }
  });

  return true;
}

export interface ClipboardItemLike {
  kind: string;
  type?: string;
  getAsFile?: () => File | null;
}

export interface ClipboardDataLike {
  items?: ArrayLike<ClipboardItemLike> | null;
  files?: ArrayLike<File> | null;
}

const IMAGE_EXT_RE = /\.(jpe?g|png|webp|avif|gif|bmp|heic|heif|arw|cr2|cr3|nef|raf|dng|orf|rw2|pef)$/i;

export function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as {
    tagName?: string;
    isContentEditable?: boolean;
    closest?: (selector: string) => unknown;
  };
  const tag = (el.tagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  if (el.isContentEditable) {
    return true;
  }
  if (typeof el.closest === 'function' && el.closest('[contenteditable="true"]')) {
    return true;
  }
  return false;
}

export function extractImagesFromClipboard(clipboardData: ClipboardDataLike | null): File[] {
  if (!clipboardData) return [];

  const raw: File[] = [];
  if (clipboardData.items && clipboardData.items.length > 0) {
    for (let i = 0; i < clipboardData.items.length; i++) {
      const item = clipboardData.items[i];
      if (item && item.kind === 'file' && typeof item.getAsFile === 'function') {
        const file = item.getAsFile();
        if (file) raw.push(file);
      }
    }
  }

  if (raw.length === 0 && clipboardData.files && clipboardData.files.length > 0) {
    for (let i = 0; i < clipboardData.files.length; i++) {
      const file = clipboardData.files[i];
      if (file) raw.push(file);
    }
  }

  const images = raw.filter(
    (f) => (f.type || '').startsWith('image/') || IMAGE_EXT_RE.test(f.name || ''),
  );

  // Give unnamed or duplicate clipboard screenshots clean distinct filenames
  const seenNames = new Set<string>();
  return images.map((file, idx) => {
    const ext =
      file.type === 'image/jpeg'
        ? 'jpg'
        : file.type === 'image/webp'
          ? 'webp'
          : file.type === 'image/heic'
            ? 'heic'
            : file.type === 'image/heif'
              ? 'heif'
              : 'png';
    const baseName = file.name && file.name.trim() ? file.name.trim() : `pasted-image-${idx + 1}.${ext}`;
    if (!seenNames.has(baseName)) {
      seenNames.add(baseName);
      if (file.name === baseName) return file;
      try {
        return new File([file], baseName, { type: file.type || 'image/png', lastModified: file.lastModified || Date.now() });
      } catch {
        return file;
      }
    }
    const dedupName = `pasted-${idx + 1}-${baseName}`;
    seenNames.add(dedupName);
    try {
      return new File([file], dedupName, { type: file.type || 'image/png', lastModified: file.lastModified || Date.now() });
    } catch {
      return file;
    }
  });
}
