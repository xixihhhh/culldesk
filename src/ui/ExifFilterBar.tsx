import type { ExifFilterFacets, GalleryFilterCriteria } from '../engine/filter';
import { hasActiveExifFilters } from '../engine/filter';
import type { FilterMode } from '../engine/types';
import type { Locale, Translations } from '../i18n/translations';
import { IconClose, IconSearch } from './icons';

interface ExifFilterBarProps {
  criteria: GalleryFilterCriteria;
  facets: ExifFilterFacets;
  matchedCount: number;
  totalCount: number;
  locale: Locale;
  t: Translations;
  onChange: (next: GalleryFilterCriteria) => void;
  onReset: () => void;
}

export function ExifFilterBar({
  criteria,
  facets,
  matchedCount,
  totalCount,
  locale,
  t,
  onChange,
  onReset,
}: ExifFilterBarProps) {
  const active = hasActiveExifFilters(criteria);

  return (
    <div className="exif-filter-bar" role="search" aria-label="EXIF Filter & Search">
      <div className="exif-search-wrap">
        <IconSearch className="icon-12 exif-search-icon" />
        <input
          type="text"
          className="exif-search-input"
          value={criteria.query}
          placeholder={t.exifSearchPlaceholder}
          onChange={(e) => onChange({ ...criteria, query: e.target.value })}
          aria-label={t.exifSearchPlaceholder}
        />
        {criteria.query && (
          <button
            type="button"
            className="exif-search-clear"
            onClick={() => onChange({ ...criteria, query: '' })}
            aria-label="Clear search"
          >
            <IconClose className="icon-10" />
          </button>
        )}
      </div>

      <select
        className="exif-select"
        value={criteria.camera}
        onChange={(e) => onChange({ ...criteria, camera: e.target.value })}
        aria-label={t.camera}
      >
        <option value="all">{t.allCameras}</option>
        {facets.cameras.map((cam) => (
          <option key={cam} value={cam}>
            {cam}
          </option>
        ))}
      </select>

      <select
        className="exif-select exif-select-lens"
        value={criteria.lens}
        onChange={(e) => onChange({ ...criteria, lens: e.target.value })}
        aria-label="Lens"
      >
        <option value="all">{t.allLenses}</option>
        {facets.lenses.map((lens) => (
          <option key={lens} value={lens}>
            {lens}
          </option>
        ))}
      </select>

      <select
        className="exif-select exif-select-sm mono"
        value={criteria.aperture}
        onChange={(e) => onChange({ ...criteria, aperture: e.target.value })}
        aria-label="Aperture"
      >
        <option value="all">{t.allApertures}</option>
        {facets.apertures.map((ap) => (
          <option key={ap} value={ap}>
            {ap}
          </option>
        ))}
      </select>

      <select
        className="exif-select exif-select-sm"
        value={criteria.flag}
        onChange={(e) => onChange({ ...criteria, flag: e.target.value as FilterMode })}
        aria-label="Flag filter"
      >
        <option value="all">{t.filterAll}</option>
        <option value="picks">{t.filterPicks}</option>
        <option value="rejects">{t.filterRejects}</option>
        <option value="unflagged">{t.unflagged}</option>
        <option value="crowns">{t.filterCrowns}</option>
      </select>

      <div className="exif-rating-group" role="group" aria-label={t.minRatingLabel}>
        {[0, 1, 2, 3, 4, 5].map((r) => (
          <button
            key={r}
            type="button"
            className={`exif-rating-btn mono ${criteria.minRating === r ? 'active' : ''}`}
            onClick={() => onChange({ ...criteria, minRating: r })}
            title={r === 0 ? (locale === 'zh' ? '不限星级' : 'Any rating') : `${r}★+`}
          >
            {r === 0 ? '★' : `${r}★`}
          </button>
        ))}
      </div>

      <label className="exif-sharp-control mono">
        <span>{t.minSharpnessLabel}</span>
        <input
          type="range"
          min={0}
          max={90}
          step={5}
          value={criteria.minSharpness}
          onChange={(e) => onChange({ ...criteria, minSharpness: Number(e.target.value) })}
        />
        <strong>{criteria.minSharpness}</strong>
      </label>

      <div className="exif-filter-right">
        <span className={`exif-match-pill mono ${active ? 'is-filtered' : ''}`}>
          {matchedCount}/{totalCount}
        </span>
        {active && (
          <button type="button" className="exif-reset-btn" onClick={onReset}>
            {t.clearFilters}
          </button>
        )}
      </div>
    </div>
  );
}
