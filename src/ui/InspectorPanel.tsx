import { formatBytes } from '../engine/triage';
import { XMP_COLORS, type FlagStatus, type PhotoRecord, type XmpColor } from '../engine/types';
import { xmpColor } from '../engine/export-formats';
import type { Locale, Translations } from '../i18n/translations';
import { HistogramChart } from './HistogramChart';
import { IconCheck, IconClose, IconCrown } from './icons';

interface InspectorPanelProps {
  photo: PhotoRecord | null;
  locale: Locale;
  theme: 'dark' | 'light';
  t: Translations;
  onSetFlag: (photoId: string, flag: FlagStatus) => void;
  onSetRating: (photoId: string, rating: number) => void;
  onSetColor: (photoId: string, color: XmpColor | undefined) => void;
}

function barTone(value: number): 'high' | 'mid' | 'low' {
  if (value >= 72) return 'high';
  if (value >= 48) return 'mid';
  return 'low';
}

export function InspectorPanel({
  photo,
  locale,
  theme,
  t,
  onSetFlag,
  onSetRating,
  onSetColor,
}: InspectorPanelProps) {
  if (!photo) {
    return <aside className="inspector-rail" aria-label="Optical Inspector" />;
  }

  const { metrics, exif } = photo;
  const note = locale === 'zh' ? photo.demoNoteZh : photo.demoNoteEn;
  const focalLabel =
    metrics.focalPoint.regionType === 'portrait'
      ? t.focalPortrait
      : metrics.focalPoint.regionType === 'subject'
        ? t.focalSubject
        : t.focalCenter;

  const opticsLine = [exif.focalLength, exif.aperture, exif.shutter, exif.iso ? `ISO${exif.iso}` : '']
    .filter(Boolean)
    .join(' · ');

  return (
    <aside className="inspector-rail" aria-label="Optical Telemetry Inspector">
      {/* Composite Crown Pick Score */}
      <div className="insp-section">
        <div className="insp-label-row">
          <span className="insp-eyebrow">{t.inspectorScore}</span>
          {photo.isCrownPick ? (
            <span className="badge-crown">
              <IconCrown className="icon-12" />
              {t.crownPick}
            </span>
          ) : (
            <span className={`flag-pill flag-${photo.flag}`}>
              {photo.flag === 'pick'
                ? t.picked
                : photo.flag === 'reject'
                  ? t.rejected
                  : t.unflagged}
            </span>
          )}
        </div>

        <div className="score-hero-row">
          <div className="score-hero mono">
            <span className={`score-big tone-${barTone(metrics.compositeScore)}`}>
              {metrics.compositeScore}
            </span>
            <span className="score-denom">/100</span>
          </div>

          <div className="score-tags">
            {metrics.issues.length === 0 ? (
              <span className="diag-tag diag-clean">
                {t.exposureLabels[metrics.exposure.status] ?? metrics.exposure.status}
              </span>
            ) : (
              metrics.issues.map((issue) => (
                <span key={issue} className="diag-tag diag-warn">
                  {t.issueLabels[issue] ?? issue}
                </span>
              ))
            )}
          </div>
        </div>

        {note && <p className="insp-note">{note}</p>}
      </div>

      {/* Live 256-bin Histogram */}
      <div className="insp-section">
        <div className="insp-label-row">
          <span className="insp-eyebrow">{t.histogram}</span>
          <span className="mono insp-mini-val">
            {t.meanLuma} {metrics.exposure.meanLuma}
          </span>
        </div>
        <div className="histogram-box">
          <HistogramChart
            histogram={metrics.histogram}
            exposure={metrics.exposure}
            theme={theme}
          />
        </div>
        <div className="exposure-strip mono">
          <span className={metrics.exposure.crushedShadowsPct >= 24 ? 'text-reject' : ''}>
            {t.crushedLabel} {metrics.exposure.crushedShadowsPct}%
          </span>
          <span className={metrics.exposure.blownHighlightsPct >= 14 ? 'text-reject' : metrics.exposure.blownHighlightsPct >= 7 ? 'text-crown' : ''}>
            {t.blownLabel} {metrics.exposure.blownHighlightsPct}%
          </span>
        </div>
      </div>

      {/* Optical Sharpness & Contrast Metrics */}
      <div className="insp-section">
        <span className="insp-eyebrow">{t.opticalMetrics}</span>
        <div className="metric-list">
          {[
            { label: t.subjectSharpness, value: metrics.sharpnessScore, extra: `σ² ${Math.round(metrics.subjectLaplacian)}` },
            { label: t.edgeCrispness, value: metrics.tenengradScore },
            { label: t.microContrast, value: metrics.microContrastScore },
            { label: t.dynamicRange, value: metrics.exposure.dynamicRangeScore },
          ].map((row) => (
            <div key={row.label} className="metric-row">
              <div className="metric-head">
                <span className="metric-name">{row.label}</span>
                <span className="metric-val mono">
                  {row.extra && <em className="metric-extra">{row.extra}</em>}
                  <strong>{row.value}</strong>
                </span>
              </div>
              <div className="metric-track">
                <div
                  className={`metric-fill tone-${barTone(row.value)}`}
                  style={{ width: `${row.value}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* EXIF & Perceptual Hash */}
      <div className="insp-section">
        <div className="insp-label-row">
          <span className="insp-eyebrow">{t.exifTitle}</span>
          {photo.isRaw && (
            <span className="badge-raw mono">
              RAW{photo.rawFormat && photo.rawFormat !== 'RAW' ? ` · ${photo.rawFormat}` : ''}
            </span>
          )}
        </div>
        <dl className="exif-grid">
          {photo.syncedTimeMs !== undefined && (
            <>
              <dt>{locale === 'zh' ? '校正时间' : 'Synced time'}</dt>
              <dd className="mono">{new Date(photo.syncedTimeMs).toISOString().slice(11, 23)}</dd>
            </>
          )}
          {exif.camera && (
            <>
              <dt>{t.camera}</dt>
              <dd>{exif.camera}{exif.bodySerialNumber && ' #' + exif.bodySerialNumber}</dd>
            </>
          )}
          {exif.lens && (
            <>
              <dt>{locale === 'zh' ? '镜头' : 'Lens'}</dt>
              <dd>{exif.lens}</dd>
            </>
          )}
          {opticsLine && (
            <>
              <dt>{t.optics}</dt>
              <dd className="mono">{opticsLine}</dd>
            </>
          )}
          <dt>{t.focalTarget}</dt>
          <dd className="mono">
            {focalLabel} ({Math.round(metrics.focalPoint.x * 100)}%, {Math.round(metrics.focalPoint.y * 100)}%)
          </dd>
          <dt>{t.resolution}</dt>
          <dd className="mono">
            {exif.width} × {exif.height}
          </dd>
          <dt>{t.fileSize}</dt>
          <dd className="mono">{formatBytes(photo.sizeBytes)}</dd>
          <dt>{locale === 'zh' ? 'dHash' : 'dHash64'}</dt>
          <dd className="mono dhash-cell" title={photo.dHashHex}>
            {photo.dHashHex}
          </dd>
        </dl>
      </div>

      {/* Tactile Triage Controls */}
      <div className="insp-section insp-triage-foot">
        <div className="triage-btn-row">
          <button
            type="button"
            className={`triage-btn ${photo.flag === 'pick' ? 'is-pick' : ''}`}
            onClick={() => onSetFlag(photo.id, 'pick')}
          >
            <IconCheck className="icon-14" />
            <span>{t.pickAction}</span>
            <kbd>P</kbd>
          </button>
          <button
            type="button"
            className={`triage-btn ${photo.flag === 'reject' ? 'is-reject' : ''}`}
            onClick={() => onSetFlag(photo.id, 'reject')}
          >
            <IconClose className="icon-14" />
            <span>{t.rejectAction}</span>
            <kbd>X</kbd>
          </button>
          <button
            type="button"
            className="triage-btn triage-btn-clear"
            onClick={() => onSetFlag(photo.id, 'unflagged')}
            title={t.unflagAction}
          >
            <kbd>U</kbd>
          </button>
        </div>

        <div className="star-row" role="group" aria-label="Star rating">
          {[1, 2, 3, 4, 5].map((star) => (
            <button
              key={star}
              type="button"
              className={`star-btn ${photo.rating >= star ? 'is-lit' : ''}`}
              onClick={() => onSetRating(photo.id, photo.rating === star ? 0 : star)}
              aria-label={`${star} stars`}
            >
              ★
            </button>
          ))}
        </div>
        <label className="color-select">
          <span>{locale === 'zh' ? 'XMP 色标' : 'XMP color'}</span>
          <span className="color-swatch" data-color={xmpColor(photo)} />
          <select value={photo.colorLabel ?? 'auto'} onChange={event => {
            const color = event.currentTarget.value;
            onSetColor(photo.id, color === 'auto' ? undefined : color as XmpColor);
          }}>
            <option value="auto">{locale === 'zh' ? '跟随标记' : 'Follow flag'}</option>
            <option value="">{locale === 'zh' ? '无色标' : 'None'}</option>
            {XMP_COLORS.map((color, index) => (
              <option key={color} value={color}>{locale === 'zh' ? ['红', '黄', '绿', '蓝', '紫'][index] : color}</option>
            ))}
          </select>
        </label>
      </div>
    </aside>
  );
}
