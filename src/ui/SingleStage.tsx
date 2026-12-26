import { useState } from 'react';
import type { BurstStack, FlagStatus, PhotoRecord } from '../engine/types';
import type { Locale, Translations } from '../i18n/translations';
import {
  IconBlinkies,
  IconCheck,
  IconClose,
  IconCompare,
  IconCrosshair,
  IconCrown,
  IconLoupe,
} from './icons';

interface SingleStageProps {
  stack: BurstStack | null;
  selectedPhoto: PhotoRecord | null;
  filmstripPhotos: PhotoRecord[];
  loupeOpen: boolean;
  loupeCenter: { x: number; y: number };
  blinkiesEnabled: boolean;
  clippingUrl: string | null;
  locale: Locale;
  t: Translations;
  onSelectPhoto: (photoId: string) => void;
  onSetFlag: (photoId: string, flag: FlagStatus) => void;
  onOpenCompare: () => void;
  onToggleLoupe: () => void;
  onToggleBlinkies: () => void;
  onSetLoupeCenter: (x: number, y: number) => void;
  onResetFilter: () => void;
}

export function SingleStage({
  stack,
  selectedPhoto,
  filmstripPhotos,
  loupeOpen,
  loupeCenter,
  blinkiesEnabled,
  clippingUrl,
  locale,
  t,
  onSelectPhoto,
  onSetFlag,
  onOpenCompare,
  onToggleLoupe,
  onToggleBlinkies,
  onSetLoupeCenter,
  onResetFilter,
}: SingleStageProps) {
  const [showAfZone, setShowAfZone] = useState(true);

  if (!selectedPhoto) {
    return (
      <section className="stage-shell stage-empty">
        <p>{t.noPhotosInFilter}</p>
        <button type="button" className="btn-primary" onClick={onResetFilter}>
          {t.resetFilter}
        </button>
      </section>
    );
  }

  const stackTitle = stack
    ? locale === 'zh'
      ? stack.labelZh
      : stack.labelEn
    : selectedPhoto.name;
  const primaryIssue = selectedPhoto.metrics.issues[0];
  const fp = selectedPhoto.metrics.focalPoint;

  const handleStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const rx = (e.clientX - rect.left) / Math.max(1, rect.width);
    const ry = (e.clientY - rect.top) / Math.max(1, rect.height);
    onSetLoupeCenter(rx, ry);
    if (!loupeOpen) {
      onToggleLoupe();
    }
  };

  return (
    <section className="stage-shell" aria-label={t.viewGrid}>
      {/* Sub-header */}
      <div className="stage-subheader">
        <div className="stage-sub-left">
          <span className="sub-title">{stackTitle}</span>
          {stack && (
            <span className="sub-meta mono">
              {stack.photoIds.length} {t.framesUnit} · {t.similarity} {stack.avgSimilarity}%
            </span>
          )}
          {selectedPhoto.isRaw && (
            <span className="badge-raw mono" data-testid="stage-raw-badge">
              RAW{selectedPhoto.rawFormat && selectedPhoto.rawFormat !== 'RAW' ? ` · ${selectedPhoto.rawFormat}` : ''}
            </span>
          )}
          {selectedPhoto.isCrownPick && (
            <span className="badge-crown">
              <IconCrown className="icon-12" />
              {t.crownPick}
            </span>
          )}
          {!selectedPhoto.isCrownPick && primaryIssue && (
            <span className="badge-issue">{t.issueLabels[primaryIssue] ?? primaryIssue}</span>
          )}
        </div>

        <div className="stage-sub-right">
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
            className={`btn-ghost btn-sm ${showAfZone ? 'is-active' : ''}`}
            onClick={() => setShowAfZone((v) => !v)}
          >
            <IconCrosshair className="icon-14" />
            <span>{t.afBoxToggle}</span>
          </button>

          <button
            type="button"
            className={`btn-ghost btn-sm ${loupeOpen ? 'is-active' : ''}`}
            onClick={onToggleLoupe}
          >
            <IconLoupe className="icon-14" />
            <span>{t.loupeToggle}</span>
          </button>

          {stack && stack.photoIds.length > 1 && (
            <button type="button" className="btn-amber btn-sm" onClick={onOpenCompare}>
              <IconCompare className="icon-14" />
              <span>{t.compareAll4}</span>
              <kbd className="kbd-inline">C</kbd>
            </button>
          )}
        </div>
      </div>

      {/* Color-neutral main matte viewport */}
      <div className="single-canvas-wrap">
        <div
          className={[
            'single-frame',
            selectedPhoto.flag === 'pick' ? 'flag-pick' : '',
            selectedPhoto.flag === 'reject' ? 'flag-reject' : '',
            loupeOpen ? 'is-loupe-zoomed' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          onClick={handleStageClick}
          title={t.loupeToggle}
        >
          {selectedPhoto.fullUrl && (
            <img
              src={selectedPhoto.fullUrl}
              alt={selectedPhoto.name}
              draggable={false}
              className="single-photo-img"
              style={
                loupeOpen
                  ? {
                      position: 'absolute',
                      left: '50%',
                      top: '50%',
                      width: '235%',
                      height: 'auto',
                      maxWidth: 'none',
                      maxHeight: 'none',
                      transform: `translate(${-loupeCenter.x * 100}%, ${-loupeCenter.y * 100}%)`,
                    }
                  : undefined
              }
            />
          )}

          {/* Pixel-Exact Exposure Clipping Overlay ("Blinkies") */}
          {blinkiesEnabled && clippingUrl && (
            <img
              src={clippingUrl}
              alt=""
              aria-hidden="true"
              draggable={false}
              className="single-photo-img clipping-overlay-img"
              style={
                loupeOpen
                  ? {
                      position: 'absolute',
                      left: '50%',
                      top: '50%',
                      width: '235%',
                      height: 'auto',
                      maxWidth: 'none',
                      maxHeight: 'none',
                      transform: `translate(${-loupeCenter.x * 100}%, ${-loupeCenter.y * 100}%)`,
                    }
                  : {
                      position: 'absolute',
                      inset: 0,
                      width: '100%',
                      height: '100%',
                      objectFit: 'contain',
                    }
              }
            />
          )}

          {/* Detected Subject / Portrait Eye AF Box */}
          {!loupeOpen && showAfZone && (
            <div
              className="af-zone-box"
              style={{
                left: `${fp.box.x * 100}%`,
                top: `${fp.box.y * 100}%`,
                width: `${fp.box.w * 100}%`,
                height: `${fp.box.h * 100}%`,
              }}
              aria-hidden="true"
            >
              <span className="af-corner tl" />
              <span className="af-corner tr" />
              <span className="af-corner bl" />
              <span className="af-corner br" />
              <span
                className="af-focal-pip"
                style={{
                  left: `${((fp.x - fp.box.x) / Math.max(0.01, fp.box.w)) * 100}%`,
                  top: `${((fp.y - fp.box.y) / Math.max(0.01, fp.box.h)) * 100}%`,
                }}
              />
            </div>
          )}

          {/* Subtle status overlay corner */}
          <div className="single-corner-hud">
            <span className="mono">{selectedPhoto.name}</span>
            {selectedPhoto.isRaw && (
              <span className="badge-raw mono">{selectedPhoto.rawFormat ?? 'RAW'}</span>
            )}
            {selectedPhoto.flag === 'pick' && (
              <span className="status-tag tag-pick">
                <IconCheck className="icon-12" />
                {t.picked}
              </span>
            )}
            {selectedPhoto.flag === 'reject' && (
              <span className="status-tag tag-reject">
                <IconClose className="icon-12" />
                {t.rejected}
              </span>
            )}
            {loupeOpen && <span className="status-tag tag-loupe mono">200% LOUPE</span>}
            {blinkiesEnabled && <span className="status-tag tag-blinkies mono">{t.blinkiesLegend}</span>}
          </div>

          {selectedPhoto.rating > 0 && (
            <div className="single-stars-hud" aria-label={`${selectedPhoto.rating} stars`}>
              {'★'.repeat(selectedPhoto.rating)}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Filmstrip */}
      <div className="filmstrip" role="listbox" aria-label="Burst filmstrip">
        {filmstripPhotos.map((photo) => {
          const active = photo.id === selectedPhoto.id;
          return (
            <button
              key={photo.id}
              type="button"
              role="option"
              aria-selected={active}
              className={[
                'film-card',
                active ? 'is-active' : '',
                photo.flag === 'pick' ? 'flag-pick' : '',
                photo.flag === 'reject' ? 'flag-reject' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              onClick={() => onSelectPhoto(photo.id)}
              onDoubleClick={() => {
                onSelectPhoto(photo.id);
                onOpenCompare();
              }}
            >
              <div className="film-thumb-wrap">
                {photo.previewUrl && <img src={photo.previewUrl} alt={photo.name} draggable={false} />}
                {photo.isRaw && (
                  <span className="film-raw-badge mono" title={photo.rawFormat ?? 'RAW'}>
                    RAW
                  </span>
                )}
                {photo.isCrownPick && (
                  <span className="film-crown" title={t.crownWinner}>
                    <IconCrown className="icon-10" />
                  </span>
                )}
                <span
                  className={`film-score mono ${
                    photo.metrics.issues.length === 0 && photo.metrics.compositeScore >= 72
                      ? 'tone-high'
                      : photo.metrics.compositeScore < 50
                        ? 'tone-low'
                        : 'tone-mid'
                  }`}
                >
                  {photo.metrics.compositeScore}
                </span>
              </div>
              <div className="film-meta">
                <span className="film-name mono">{photo.name.replace(/\.[^.]+$/, '')}</span>
                <span
                  className="film-flag-dot"
                  onClick={(e) => {
                    e.stopPropagation();
                    const next: FlagStatus =
                      photo.flag === 'pick'
                        ? 'reject'
                        : photo.flag === 'reject'
                          ? 'unflagged'
                          : 'pick';
                    onSetFlag(photo.id, next);
                  }}
                />
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
