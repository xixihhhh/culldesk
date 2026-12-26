import { useRef, useState } from 'react';
import type { BurstStack, FlagStatus, LoupeZoom, PhotoRecord } from '../engine/types';
import type { Locale, Translations } from '../i18n/translations';
import { IconBlinkies, IconCheck, IconClose, IconCrosshair, IconCrown } from './icons';

interface CompareLoupeProps {
  stack: BurstStack | null;
  photos: PhotoRecord[];
  selectedPhotoId: string | null;
  loupeZoom: LoupeZoom;
  loupeCenter: { x: number; y: number };
  blinkiesEnabled: boolean;
  clippingUrls: Record<string, string>;
  locale: Locale;
  t: Translations;
  onSelectPhoto: (photoId: string) => void;
  onSetFlag: (photoId: string, flag: FlagStatus) => void;
  onSetZoom: (zoom: LoupeZoom) => void;
  onSetCenter: (x: number, y: number) => void;
  onSnapToSubject: () => void;
  onToggleBlinkies: () => void;
}

function getScoreTone(score: number, hasCriticalIssue: boolean): 'high' | 'mid' | 'low' {
  if (!hasCriticalIssue && score >= 74) return 'high';
  if (score >= 48) return 'mid';
  return 'low';
}

export function CompareLoupe({
  stack,
  photos,
  selectedPhotoId,
  loupeZoom,
  loupeCenter,
  blinkiesEnabled,
  clippingUrls,
  locale,
  t,
  onSelectPhoto,
  onSetFlag,
  onSetZoom,
  onSetCenter,
  onSnapToSubject,
  onToggleBlinkies,
}: CompareLoupeProps) {
  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    origCx: number;
    origCy: number;
    paneW: number;
    paneH: number;
  } | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  // Compare up to 4 frames from the current Burst Stack (Crown Pick first or chronological order)
  const compareFrames = photos.slice(0, 4);
  const stackTitle = stack
    ? locale === 'zh'
      ? stack.labelZh
      : stack.labelEn
    : locale === 'zh'
      ? '同步对比'
      : 'Sync Compare';

  // Optical magnification factor for the synchronized viewport
  const renderScale = loupeZoom === 1 ? 1.15 : loupeZoom === 2 ? 2.45 : 4.2;

  const handlePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    photoId: string,
  ) => {
    if ((e.target as HTMLElement).closest('button')) return;
    onSelectPhoto(photoId);
    const rect = e.currentTarget.getBoundingClientRect();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      active: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      origCx: loupeCenter.x,
      origCy: loupeCenter.y,
      paneW: Math.max(1, rect.width),
      paneH: Math.max(1, rect.height),
    };
    setIsDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || !drag.active) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
      drag.moved = true;
    }
    const nextX = drag.origCx - dx / (drag.paneW * renderScale);
    const nextY = drag.origCy - dy / (drag.paneH * renderScale);
    onSetCenter(nextX, nextY);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    if (!drag.moved && loupeZoom === 1) {
      // Single click at 100% snaps directly to clicked focus point and magnifies to 200%
      const rect = e.currentTarget.getBoundingClientRect();
      const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
      const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
      onSetCenter(relX, relY);
      onSetZoom(2);
    }
    dragRef.current = null;
    setIsDragging(false);
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (e.deltaY < 0) {
      onSetZoom(loupeZoom === 1 ? 2 : 4);
    } else if (e.deltaY > 0) {
      onSetZoom(loupeZoom === 4 ? 2 : 1);
    }
  };

  const handleMiniMapClick = (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const rx = (e.clientX - rect.left) / Math.max(1, rect.width);
    const ry = (e.clientY - rect.top) / Math.max(1, rect.height);
    onSetCenter(rx, ry);
  };

  const gridClass =
    compareFrames.length <= 2 ? 'compare-grid compare-grid-2' : 'compare-grid compare-grid-4';

  const navBoxW = Math.min(96, Math.round(100 / renderScale));
  const navBoxH = Math.min(96, Math.round(100 / renderScale));

  return (
    <section className="stage-shell" aria-label={t.viewCompare}>
      <div className="stage-subheader">
        <div className="stage-sub-left">
          <span className="sync-pill">
            <span className="sync-dot" />
            {t.syncLocked}
          </span>
          <span className="sub-title">{stackTitle}</span>
          <span className="sub-meta mono">
            {compareFrames.length} · {Math.round(loupeCenter.x * 100)}%,{Math.round(loupeCenter.y * 100)}%
          </span>
        </div>

        <div className="stage-sub-right">
          {blinkiesEnabled && (
            <span className="blinkies-legend-pill mono" aria-live="polite">
              <span className="blinkies-dot-hi" />≥252
              <span className="blinkies-dot-sh" />≤3
            </span>
          )}

          <button
            type="button"
            className={`btn-ghost btn-sm ${blinkiesEnabled ? 'is-blinkies' : ''}`}
            onClick={onToggleBlinkies}
            title={t.blinkiesLegend}
          >
            <IconBlinkies className="icon-14" />
            <span>{t.blinkiesToggle}</span>
            <kbd className="kbd-dim">H</kbd>
          </button>

          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={onSnapToSubject}
            title={t.snapSubject}
          >
            <IconCrosshair className="icon-14" />
            <span>{t.snapSubject}</span>
          </button>

          <div className="seg-group" role="group" aria-label="Loupe zoom">
            {([1, 2, 4] as LoupeZoom[]).map((z) => (
              <button
                key={z}
                type="button"
                className={`seg-btn mono ${loupeZoom === z ? 'active' : ''}`}
                onClick={() => onSetZoom(z)}
              >
                {z * 100}%
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className={gridClass}>
        {compareFrames.map((photo) => {
          const isSelected = photo.id === selectedPhotoId;
          const primaryIssue = photo.metrics.issues[0];
          const tone = getScoreTone(photo.metrics.compositeScore, photo.metrics.issues.length > 0);
          const isPortraitAspect = (photo.exif.height || 1) > (photo.exif.width || 1);

          return (
            <div
              key={photo.id}
              className={[
                'compare-pane',
                isSelected ? 'is-selected' : '',
                photo.flag === 'pick' ? 'flag-pick' : '',
                photo.flag === 'reject' ? 'flag-reject' : '',
                photo.isCrownPick ? 'is-crown' : '',
                isDragging ? 'is-dragging' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              onPointerDown={(e) => handlePointerDown(e, photo.id)}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onWheel={handleWheel}
              onDoubleClick={() => onSetZoom(loupeZoom === 2 ? 1 : 2)}
            >
              {/* Synchronized magnified viewport */}
              <div className="compare-viewport">
                {photo.fullUrl && (
                  <img
                    src={photo.fullUrl}
                    alt={photo.name}
                    draggable={false}
                    className="compare-img"
                    style={
                      loupeZoom === 1
                        ? {
                            width: '100%',
                            height: '100%',
                            objectFit: 'contain',
                            position: 'static',
                            transform: 'none',
                          }
                        : {
                            width: isPortraitAspect ? 'auto' : `${renderScale * 100}%`,
                            height: isPortraitAspect ? `${renderScale * 100}%` : 'auto',
                            transform: `translate(${-loupeCenter.x * 100}%, ${-loupeCenter.y * 100}%)`,
                          }
                    }
                  />
                )}

                {/* Pixel-locked Blinkies Clipping Overlay synchronized with zoom & pan */}
                {blinkiesEnabled && clippingUrls[photo.id] && (
                  <img
                    src={clippingUrls[photo.id]}
                    alt=""
                    aria-hidden="true"
                    draggable={false}
                    className="compare-img clipping-overlay-img"
                    style={
                      loupeZoom === 1
                        ? {
                            width: '100%',
                            height: '100%',
                            objectFit: 'contain',
                            left: 0,
                            top: 0,
                            transform: 'none',
                          }
                        : {
                            width: isPortraitAspect ? 'auto' : `${renderScale * 100}%`,
                            height: isPortraitAspect ? `${renderScale * 100}%` : 'auto',
                            transform: `translate(${-loupeCenter.x * 100}%, ${-loupeCenter.y * 100}%)`,
                          }
                    }
                  />
                )}

                {/* Precision subtle center reticle when zoomed */}
                {loupeZoom > 1 && (
                  <div className="loupe-reticle" aria-hidden="true">
                    <span className="reticle-h" />
                    <span className="reticle-v" />
                  </div>
                )}

                {/* Top HUD overlay */}
                <div className="pane-hud-top">
                  <div className="pane-badges">
                    <span className="pane-filename mono">{photo.name}</span>
                    {photo.isRaw && (
                      <span className="badge-raw mono">{photo.rawFormat ?? 'RAW'}</span>
                    )}
                    {photo.isCrownPick && (
                      <span className="badge-crown">
                        <IconCrown className="icon-12" />
                        {t.crownPick}
                      </span>
                    )}
                    {!photo.isCrownPick && primaryIssue && (
                      <span className="badge-issue">
                        {t.issueLabels[primaryIssue] ?? primaryIssue}
                      </span>
                    )}
                  </div>

                  <div className={`score-chip mono tone-${tone}`}>
                    <span className="score-chip-k">SHARP</span>
                    <strong>{photo.metrics.sharpnessScore}</strong>
                    <span className="score-chip-sep">/</span>
                    <span className="score-chip-sub">{photo.metrics.compositeScore}</span>
                  </div>
                </div>

                {/* Mini Navigator inset (click anywhere to jump all 4 panes!) */}
                {loupeZoom > 1 && photo.previewUrl && (
                  <div
                    className="pane-minimap"
                    onClick={handleMiniMapClick}
                    onPointerDown={(e) => e.stopPropagation()}
                    title={t.compareHint}
                  >
                    <img src={photo.previewUrl} alt="" draggable={false} />
                    <div
                      className="minimap-rect"
                      style={{
                        width: `${navBoxW}%`,
                        height: `${navBoxH}%`,
                        left: `${Math.max(0, Math.min(100 - navBoxW, loupeCenter.x * 100 - navBoxW / 2))}%`,
                        top: `${Math.max(0, Math.min(100 - navBoxH, loupeCenter.y * 100 - navBoxH / 2))}%`,
                      }}
                    />
                  </div>
                )}

                {/* Bottom triage overlay */}
                <div className="pane-hud-bottom">
                  <span className="pane-telemetry mono">
                    Lap {Math.round(photo.metrics.subjectLaplacian)} · Blown{' '}
                    {photo.metrics.exposure.blownHighlightsPct}%
                  </span>
                  <div className="pane-actions">
                    <button
                      type="button"
                      className={`triage-mini ${photo.flag === 'pick' ? 'is-pick' : ''}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSetFlag(photo.id, photo.flag === 'pick' ? 'unflagged' : 'pick');
                      }}
                    >
                      <IconCheck className="icon-12" />
                      <span>P</span>
                    </button>
                    <button
                      type="button"
                      className={`triage-mini ${photo.flag === 'reject' ? 'is-reject' : ''}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSetFlag(photo.id, photo.flag === 'reject' ? 'unflagged' : 'reject');
                      }}
                    >
                      <IconClose className="icon-12" />
                      <span>X</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
