import { useMemo, useState } from 'react';
import { detectInAppWebView } from '../engine/webview';
import type { Locale, Translations } from '../i18n/translations';

interface WebViewGuardBannerProps {
  locale: Locale;
  t: Translations;
  onCopied?: () => void;
}

async function copyCurrentUrl(): Promise<boolean> {
  const url = typeof window !== 'undefined' ? window.location.href : '';
  if (!url) return false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(url);
      return true;
    }
  } catch {
    // Fallback for restricted in-app WebViews
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = url;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function WebViewGuardBanner({ locale, t, onCopied }: WebViewGuardBannerProps) {
  const status = useMemo(() => detectInAppWebView(), []);
  const [dismissed, setDismissed] = useState(false);
  const [copied, setCopied] = useState(false);

  if (!status.isInAppWebView || dismissed) return null;

  const isZh = locale === 'zh';

  const handleCopy = async () => {
    const ok = await copyCurrentUrl();
    if (ok) {
      setCopied(true);
      onCopied?.();
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div
      role="region"
      aria-label={t.webviewBannerLabel}
      data-testid="webview-guard-banner"
      className="webview-guard-banner"
    >
      <div className="webview-guard-left">
        <span className="webview-guard-dot" aria-hidden="true" />
        <span className="webview-guard-tag mono">
          {isZh ? status.appNameZh : status.appNameEn}
        </span>
        <span className="webview-guard-text">
          {isZh ? (
            <>
              当前环境可能限制选片与离线安装，请点右上角{' '}
              <strong className="mono">···</strong> →{' '}
              <strong className="webview-guard-em">在浏览器打开</strong>
              <span className="webview-guard-alt"> (Open in Browser)</span>
            </>
          ) : (
            <>
              Local folder &amp; offline PWA may be restricted here — tap{' '}
              <strong className="mono">···</strong> →{' '}
              <strong className="webview-guard-em">Open in Browser</strong>
              <span className="webview-guard-alt"> (在浏览器打开)</span>
            </>
          )}
        </span>
      </div>

      <div className="webview-guard-actions">
        <button
          type="button"
          data-testid="webview-copy-link"
          className="btn-amber btn-sm webview-copy-btn"
          onClick={() => void handleCopy()}
        >
          {copied ? t.webviewCopied : t.webviewCopyLink}
        </button>
        <button
          type="button"
          data-testid="webview-dismiss"
          className="btn-icon webview-dismiss-btn"
          onClick={() => setDismissed(true)}
          aria-label={t.webviewDismiss}
        >
          ×
        </button>
      </div>
    </div>
  );
}
