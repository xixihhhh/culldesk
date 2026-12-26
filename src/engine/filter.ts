import type { FilterMode, PhotoRecord } from './types';

export interface GalleryFilterCriteria {
  query: string;
  camera: string; // 'all' or exact EXIF camera
  lens: string; // 'all' or exact EXIF lens
  aperture: string; // 'all' or exact EXIF aperture
  flag: FilterMode;
  minRating: number; // 0..5
  minSharpness: number; // 0..100
}

export interface ExifFilterFacets {
  cameras: string[];
  lenses: string[];
  apertures: string[];
}

export function createDefaultFilterCriteria(): GalleryFilterCriteria {
  return {
    query: '',
    camera: 'all',
    lens: 'all',
    aperture: 'all',
    flag: 'all',
    minRating: 0,
    minSharpness: 0,
  };
}

function parseApertureNumeric(ap: string): number {
  const m = ap.match(/([\d.]+)/);
  return m ? Number(m[1]) : Number.POSITIVE_INFINITY;
}

export function extractExifFilterFacets(photos: PhotoRecord[]): ExifFilterFacets {
  const camSet = new Set<string>();
  const lensSet = new Set<string>();
  const apSet = new Set<string>();

  for (const p of photos) {
    if (p.exif.camera?.trim()) camSet.add(p.exif.camera.trim());
    if (p.exif.lens?.trim()) lensSet.add(p.exif.lens.trim());
    if (p.exif.aperture?.trim()) apSet.add(p.exif.aperture.trim());
  }

  return {
    cameras: Array.from(camSet).sort((a, b) => a.localeCompare(b)),
    lenses: Array.from(lensSet).sort((a, b) => a.localeCompare(b)),
    apertures: Array.from(apSet).sort(
      (a, b) => parseApertureNumeric(a) - parseApertureNumeric(b) || a.localeCompare(b),
    ),
  };
}

export function hasActiveExifFilters(criteria: GalleryFilterCriteria): boolean {
  return (
    criteria.query.trim().length > 0 ||
    criteria.camera !== 'all' ||
    criteria.lens !== 'all' ||
    criteria.aperture !== 'all' ||
    criteria.flag !== 'all' ||
    criteria.minRating > 0 ||
    criteria.minSharpness > 0
  );
}

export function filterPhotosByCriteria(
  photos: PhotoRecord[],
  criteria: GalleryFilterCriteria,
): PhotoRecord[] {
  const needle = criteria.query.trim().toLowerCase();

  return photos.filter((photo) => {
    if (criteria.flag === 'picks' && photo.flag !== 'pick') return false;
    if (criteria.flag === 'rejects' && photo.flag !== 'reject') return false;
    if (criteria.flag === 'unflagged' && photo.flag !== 'unflagged') return false;
    if (criteria.flag === 'crowns' && !photo.isCrownPick) return false;

    if (criteria.camera !== 'all' && (photo.exif.camera ?? '').trim() !== criteria.camera) {
      return false;
    }
    if (criteria.lens !== 'all' && (photo.exif.lens ?? '').trim() !== criteria.lens) {
      return false;
    }
    if (criteria.aperture !== 'all' && (photo.exif.aperture ?? '').trim() !== criteria.aperture) {
      return false;
    }

    if (criteria.minRating > 0 && photo.rating < criteria.minRating) {
      return false;
    }

    if (criteria.minSharpness > 0 && photo.metrics.sharpnessScore < criteria.minSharpness) {
      return false;
    }

    if (needle.length > 0) {
      const haystack = [
        photo.name,
        photo.exif.camera ?? '',
        photo.exif.lens ?? '',
        photo.exif.aperture ?? '',
        photo.exif.focalLength ?? '',
        photo.demoNoteEn ?? '',
        photo.demoNoteZh ?? '',
        photo.metrics.issues.join(' '),
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(needle)) {
        return false;
      }
    }

    return true;
  });
}
