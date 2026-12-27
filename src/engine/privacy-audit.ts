import type { Locale } from '../i18n/translations';

/**
 * Automatic browser language detection order (P0-2):
 * 1. Explicit URL `?lang=zh|en`
 * 2. Persisted `localStorage` locale
 * 3. Browser `navigator.language` (`zh*` -> `'zh'`, otherwise `'en'`)
 */
export function detectInitialLocale(
  search: string | null | undefined,
  storedLocale: string | null | undefined,
  navigatorLanguage: string | null | undefined,
): Locale {
  if (search) {
    const queryLang = new URLSearchParams(search).get('lang')?.toLowerCase();
    if (queryLang === 'zh' || queryLang === 'en') {
      return queryLang;
    }
  }
  if (storedLocale === 'zh' || storedLocale === 'en') {
    return storedLocale;
  }
  if (navigatorLanguage && navigatorLanguage.toLowerCase().startsWith('zh')) {
    return 'zh';
  }
  return 'en';
}

export interface PrivacyResourceEntryLike {
  name: string;
  initiatorType?: string;
  transferSize?: number;
}

export interface PrivacyAuditSummary {
  uploadedBytes: number;
  externalRequests: number;
  localRequests: number;
  externalHosts: string[];
  lastCheckedAt: number;
}

export function isExternalResourceUrl(entryUrl: string, pageOrigin: string): boolean {
  const trimmed = entryUrl.trim();
  if (!trimmed) return false;
  if (
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('data:') ||
    trimmed.startsWith('file:') ||
    trimmed.startsWith('about:') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('./')
  ) {
    return false;
  }
  try {
    const parsed = new URL(trimmed, pageOrigin || 'http://localhost');
    if (parsed.protocol === 'blob:' || parsed.protocol === 'data:' || parsed.protocol === 'file:') {
      return false;
    }
    if (!pageOrigin || pageOrigin === 'null') {
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    }
    return parsed.origin !== pageOrigin;
  } catch {
    return false;
  }
}

export function summarizePrivacyAudit(
  entries: readonly PrivacyResourceEntryLike[],
  pageOrigin: string,
  extraUploadedBytes = 0,
): PrivacyAuditSummary {
  let externalRequests = 0;
  let localRequests = 0;
  const hosts = new Set<string>();

  for (const entry of entries) {
    if (!entry || !entry.name) continue;
    if (isExternalResourceUrl(entry.name, pageOrigin)) {
      externalRequests += 1;
      try {
        hosts.add(new URL(entry.name).host);
      } catch {
        // ignore malformed host
      }
    } else {
      localRequests += 1;
    }
  }

  return {
    uploadedBytes: Math.max(0, Math.round(extraUploadedBytes)),
    externalRequests,
    localRequests,
    externalHosts: Array.from(hosts),
    lastCheckedAt: Date.now(),
  };
}

export function formatAuditBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Starts a browser resource monitor backed by `PerformanceObserver` (with safe fallback).
 */
export function startLivePrivacyAudit(
  onUpdate: (summary: PrivacyAuditSummary) => void,
): () => void {
  if (typeof window === 'undefined' || typeof performance === 'undefined') {
    onUpdate(summarizePrivacyAudit([], ''));
    return () => {};
  }

  const pageOrigin = window.location.origin;
  const seen = new Map<string, PrivacyResourceEntryLike>();

  const collect = (list: readonly PrivacyResourceEntryLike[]) => {
    for (const item of list) {
      if (!item?.name) continue;
      const key = `${item.name}|${item.initiatorType ?? ''}|${seen.size}`;
      if (!seen.has(item.name)) {
        seen.set(item.name, item);
      } else if (isExternalResourceUrl(item.name, pageOrigin)) {
        seen.set(key, item);
      }
    }
    onUpdate(summarizePrivacyAudit(Array.from(seen.values()), pageOrigin, 0));
  };

  try {
    const existing = performance.getEntriesByType('resource') as PrivacyResourceEntryLike[];
    collect(existing); // The observer below must not replay these entries.
  } catch {
    onUpdate(summarizePrivacyAudit([], pageOrigin, 0));
  }

  let observer: PerformanceObserver | null = null;
  if (typeof PerformanceObserver !== 'undefined') {
    try {
      observer = new PerformanceObserver((entryList) => {
        collect(entryList.getEntries() as unknown as PrivacyResourceEntryLike[]);
      });
      observer.observe({ type: 'resource', buffered: false });
    } catch {
      try {
        observer = new PerformanceObserver((entryList) => {
          collect(entryList.getEntries() as unknown as PrivacyResourceEntryLike[]);
        });
        observer.observe({ entryTypes: ['resource'] });
      } catch {
        observer = null;
      }
    }
  }

  return () => {
    try {
      observer?.disconnect();
    } catch {
      // ignore disconnect errors
    }
  };
}
