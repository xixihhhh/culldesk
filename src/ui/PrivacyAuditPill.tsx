import { useEffect, useRef, useState } from 'react';
import {
  formatAuditBytes,
  startLivePrivacyAudit,
  type PrivacyAuditSummary,
} from '../engine/privacy-audit';
import type { Locale, Translations } from '../i18n/translations';

interface PrivacyAuditPillProps {
  locale: Locale;
  t: Translations;
}

export function PrivacyAuditPill({ locale, t }: PrivacyAuditPillProps) {
  const [open, setOpen] = useState(false);
  const [audit, setAudit] = useState<PrivacyAuditSummary>({
    uploadedBytes: 0,
    externalRequests: 0,
    localRequests: 0,
    externalHosts: [],
    lastCheckedAt: Date.now(),
  });
  const anchorRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    return startLivePrivacyAudit((summary) => {
      setAudit(summary);
    });
  }, []);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (anchorRef.current && !anchorRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const isZeroUpload = audit.uploadedBytes === 0 && audit.externalRequests === 0;

  return (
    <div className="privacy-audit-anchor" ref={anchorRef}>
      <button
        type="button"
        className={`local-pill local-pill-btn mono ${open ? 'is-open' : ''}`}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={t.privacyPopoverTitle}
      >
        <span className={`local-dot ${isZeroUpload ? '' : 'local-dot-warn'}`} />
        <span className="local-pill-label-full">{t.localBadge}</span>
        <span className="local-pill-label-short">
          {locale === 'zh' ? '0 B 零上传' : '0 B Local'}
        </span>
      </button>

      {open && (
        <div
          className="privacy-popover"
          role="dialog"
          aria-label={t.privacyPopoverTitle}
        >
          <div className="privacy-popover-head">
            <div className="privacy-popover-title-row">
              <span className="local-dot" />
              <strong>{t.privacyPopoverTitle}</strong>
            </div>
            <button
              type="button"
              className="exif-search-clear"
              onClick={() => setOpen(false)}
              aria-label="Close"
            >
              ×
            </button>
          </div>

          <div className="privacy-metric-line mono">
            <span>{t.privacyUploadedBytes}</span>
            <strong className="text-keep">{formatAuditBytes(audit.uploadedBytes)}</strong>
            <span className="privacy-sep">·</span>
            <span>{t.privacyExternalReqs}</span>
            <strong className={audit.externalRequests === 0 ? 'text-keep' : 'text-crown'}>
              {audit.externalRequests}
            </strong>
          </div>

          <div className="privacy-telemetry-grid mono">
            <div>
              <span className="privacy-k">{t.privacyObserverStatus}</span>
              <span className="privacy-v text-keep">{t.privacyObserverActive}</span>
            </div>
            <div>
              <span className="privacy-k">{t.privacyLocalAssets}</span>
              <span className="privacy-v">{audit.localRequests}</span>
            </div>
          </div>

          <p className="privacy-tip">{t.privacyAirplaneTip}</p>
        </div>
      )}
    </div>
  );
}
