import type {
  BurstStack,
  FilterMode,
  FlagStatus,
  LoupeZoom,
  PhotoRecord,
  SlimmerConfig,
  ViewMode,
} from './types';

export interface TriageState {
  photos: PhotoRecord[];
  stacks: BurstStack[];
  selectedPhotoId: string | null;
  activeStackId: string | null;
  viewMode: ViewMode;
  filterMode: FilterMode;
  loupeOpen: boolean;
  loupeZoom: LoupeZoom;
  loupeCenter: { x: number; y: number };
  blinkiesEnabled: boolean;
}

export type TriageAction =
  | { type: 'LOAD_SESSION'; photos: PhotoRecord[]; stacks: BurstStack[] }
  | { type: 'SELECT_PHOTO'; photoId: string }
  | { type: 'SELECT_STACK'; stackId: string; openCompare?: boolean }
  | { type: 'TOGGLE_STACK_COLLAPSE'; stackId: string }
  | { type: 'SET_FLAG'; photoId: string; flag: FlagStatus }
  | { type: 'SET_RATING'; photoId: string; rating: number }
  | { type: 'SET_COLOR'; photoId: string; color: PhotoRecord['colorLabel'] }
  | { type: 'STEP_PHOTO'; delta: 1 | -1 }
  | { type: 'SET_VIEW'; viewMode: ViewMode }
  | { type: 'TOGGLE_COMPARE' }
  | { type: 'TOGGLE_LOUPE' }
  | { type: 'TOGGLE_BLINKIES' }
  | { type: 'SET_BLINKIES'; enabled: boolean }
  | { type: 'SET_LOUPE_ZOOM'; zoom: LoupeZoom }
  | { type: 'SET_LOUPE_CENTER'; x: number; y: number }
  | { type: 'SNAP_TO_SUBJECT' }
  | { type: 'SET_FILTER'; filterMode: FilterMode }
  | { type: 'AUTO_CULL'; rejectBelowScore?: number }
  | { type: 'RECLUSTER'; photos: PhotoRecord[]; stacks: BurstStack[] }
  | { type: 'RESET_FLAGS' };

export function createInitialTriageState(
  photos: PhotoRecord[] = [],
  stacks: BurstStack[] = [],
): TriageState {
  const firstStack = stacks[0] ?? null;
  const firstPhoto =
    (firstStack && photos.find((p) => p.id === firstStack.crownPhotoId)) ??
    photos[0] ??
    null;

  return {
    photos,
    stacks,
    selectedPhotoId: firstPhoto?.id ?? null,
    activeStackId: firstStack?.id ?? firstPhoto?.stackId ?? null,
    viewMode: 'grid',
    filterMode: 'all',
    loupeOpen: false,
    loupeZoom: 2,
    loupeCenter: firstPhoto
      ? { x: firstPhoto.metrics.focalPoint.x, y: firstPhoto.metrics.focalPoint.y }
      : { x: 0.5, y: 0.42 },
    blinkiesEnabled: false,
  };
}

export function getFilteredPhotos(photos: PhotoRecord[], filterMode: FilterMode): PhotoRecord[] {
  switch (filterMode) {
    case 'picks':
      return photos.filter((p) => p.flag === 'pick');
    case 'rejects':
      return photos.filter((p) => p.flag === 'reject');
    case 'unflagged':
      return photos.filter((p) => p.flag === 'unflagged');
    case 'crowns':
      return photos.filter((p) => p.isCrownPick);
    case 'all':
    default:
      return photos;
  }
}

export function triageReducer(state: TriageState, action: TriageAction): TriageState {
  switch (action.type) {
    case 'LOAD_SESSION':
      return createInitialTriageState(action.photos, action.stacks);

    case 'SELECT_PHOTO': {
      const target = state.photos.find((p) => p.id === action.photoId);
      if (!target) return state;
      const stackChanged = target.stackId !== state.activeStackId;
      return {
        ...state,
        selectedPhotoId: target.id,
        activeStackId: target.stackId,
        loupeCenter: stackChanged
          ? { x: target.metrics.focalPoint.x, y: target.metrics.focalPoint.y }
          : state.loupeCenter,
      };
    }

    case 'SELECT_STACK': {
      const stack = state.stacks.find((s) => s.id === action.stackId);
      if (!stack) return state;
      const crown =
        state.photos.find((p) => p.id === stack.crownPhotoId) ??
        state.photos.find((p) => p.stackId === stack.id);
      return {
        ...state,
        activeStackId: stack.id,
        selectedPhotoId: crown?.id ?? state.selectedPhotoId,
        viewMode: action.openCompare ? 'compare' : state.viewMode,
        loupeCenter: crown
          ? { x: crown.metrics.focalPoint.x, y: crown.metrics.focalPoint.y }
          : state.loupeCenter,
      };
    }

    case 'TOGGLE_STACK_COLLAPSE':
      return {
        ...state,
        stacks: state.stacks.map((s) =>
          s.id === action.stackId ? { ...s, collapsed: !s.collapsed } : s,
        ),
      };

    case 'SET_FLAG':
      return {
        ...state,
        photos: state.photos.map((p) =>
          p.id === action.photoId ? { ...p, flag: action.flag } : p,
        ),
      };

    case 'SET_COLOR':
      return {
        ...state,
        photos: state.photos.map(p => p.id === action.photoId ? { ...p, colorLabel: action.color } : p),
      };

    case 'SET_RATING': {
      const clamped = Math.max(0, Math.min(5, Math.round(action.rating)));
      return {
        ...state,
        photos: state.photos.map((p) =>
          p.id === action.photoId ? { ...p, rating: clamped } : p,
        ),
      };
    }

    case 'STEP_PHOTO': {
      const pool =
        state.viewMode === 'compare' && state.activeStackId
          ? state.photos.filter((p) => p.stackId === state.activeStackId)
          : getFilteredPhotos(state.photos, state.filterMode);
      if (pool.length === 0) return state;
      const idx = pool.findIndex((p) => p.id === state.selectedPhotoId);
      const nextIdx =
        idx < 0
          ? 0
          : (idx + action.delta + pool.length) % pool.length;
      const next = pool[nextIdx];
      const stackChanged = next.stackId !== state.activeStackId;
      return {
        ...state,
        selectedPhotoId: next.id,
        activeStackId: next.stackId,
        loupeCenter: stackChanged
          ? { x: next.metrics.focalPoint.x, y: next.metrics.focalPoint.y }
          : state.loupeCenter,
      };
    }

    case 'SET_VIEW': {
      const selected = state.photos.find((p) => p.id === state.selectedPhotoId);
      const activeStack =
        state.stacks.find((s) => s.id === state.activeStackId) ?? state.stacks[0];
      const anchor =
        (activeStack && state.photos.find((p) => p.id === activeStack.crownPhotoId)) ??
        selected;
      return {
        ...state,
        viewMode: action.viewMode,
        loupeCenter:
          action.viewMode === 'compare' && anchor
            ? { x: anchor.metrics.focalPoint.x, y: anchor.metrics.focalPoint.y }
            : state.loupeCenter,
      };
    }

    case 'TOGGLE_COMPARE': {
      const nextMode: ViewMode = state.viewMode === 'compare' ? 'grid' : 'compare';
      const activeStack =
        state.stacks.find((s) => s.id === state.activeStackId) ?? state.stacks[0];
      const anchor =
        (activeStack && state.photos.find((p) => p.id === activeStack.crownPhotoId)) ??
        state.photos.find((p) => p.id === state.selectedPhotoId);
      return {
        ...state,
        viewMode: nextMode,
        loupeCenter:
          nextMode === 'compare' && anchor
            ? { x: anchor.metrics.focalPoint.x, y: anchor.metrics.focalPoint.y }
            : state.loupeCenter,
      };
    }

    case 'TOGGLE_LOUPE':
      return {
        ...state,
        loupeOpen: !state.loupeOpen,
      };

    case 'TOGGLE_BLINKIES':
      return {
        ...state,
        blinkiesEnabled: !state.blinkiesEnabled,
      };

    case 'SET_BLINKIES':
      return {
        ...state,
        blinkiesEnabled: action.enabled,
      };

    case 'SET_LOUPE_ZOOM':
      return {
        ...state,
        loupeZoom: action.zoom,
      };

    case 'SET_LOUPE_CENTER':
      return {
        ...state,
        loupeCenter: {
          x: Math.max(0.05, Math.min(0.95, action.x)),
          y: Math.max(0.05, Math.min(0.95, action.y)),
        },
      };

    case 'SNAP_TO_SUBJECT': {
      const activeStack = state.stacks.find((s) => s.id === state.activeStackId);
      const anchor =
        (activeStack && state.photos.find((p) => p.id === activeStack.crownPhotoId)) ??
        state.photos.find((p) => p.id === state.selectedPhotoId);
      if (!anchor) return state;
      return {
        ...state,
        loupeCenter: {
          x: anchor.metrics.focalPoint.x,
          y: anchor.metrics.focalPoint.y,
        },
      };
    }

    case 'SET_FILTER': {
      const filtered = getFilteredPhotos(state.photos, action.filterMode);
      const keepSelected = filtered.some((p) => p.id === state.selectedPhotoId);
      const fallback = filtered[0] ?? null;
      return {
        ...state,
        filterMode: action.filterMode,
        selectedPhotoId: keepSelected ? state.selectedPhotoId : fallback?.id ?? state.selectedPhotoId,
        activeStackId: keepSelected
          ? state.activeStackId
          : fallback?.stackId ?? state.activeStackId,
      };
    }

    case 'AUTO_CULL': {
      const threshold = action.rejectBelowScore ?? 58;
      return {
        ...state,
        photos: state.photos.map((p) => {
          if (p.isCrownPick) {
            return {
              ...p,
              flag: 'pick',
              rating: Math.max(p.rating, p.metrics.compositeScore >= 80 ? 5 : 4),
            };
          }
          const hasOpticalDefect = p.metrics.issues.length > 0;
          if (p.metrics.compositeScore < threshold || hasOpticalDefect) {
            return { ...p, flag: 'reject' };
          }
          return { ...p, flag: 'reject' };
        }),
      };
    }

    case 'RECLUSTER': {
      const keepSelected = action.photos.find((p) => p.id === state.selectedPhotoId);
      const nextSelected = keepSelected ?? action.photos[0] ?? null;
      return {
        ...state,
        photos: action.photos,
        stacks: action.stacks,
        selectedPhotoId: nextSelected?.id ?? null,
        activeStackId: nextSelected?.stackId ?? action.stacks[0]?.id ?? null,
      };
    }

    case 'RESET_FLAGS':
      return {
        ...state,
        photos: state.photos.map((p) => ({ ...p, flag: 'unflagged', rating: 0, colorLabel: undefined })),
      };

    default:
      return state;
  }
}

/**
 * Pure keyboard shortcut mapper (Lightroom / Photo Mechanic ergonomics).
 * Returns null if the key is unrelated.
 */
export function mapKeyboardShortcutToAction(
  key: string,
  selectedPhotoId: string | null,
): TriageAction | null {
  const lower = key.toLowerCase();
  if (lower === 'j' || key === 'ArrowRight') {
    return { type: 'STEP_PHOTO', delta: 1 };
  }
  if (lower === 'k' || key === 'ArrowLeft') {
    return { type: 'STEP_PHOTO', delta: -1 };
  }
  if (lower === 'c') {
    return { type: 'TOGGLE_COMPARE' };
  }
  if (lower === 'g') {
    return { type: 'SET_VIEW', viewMode: 'grid' };
  }
  if (lower === 'e') {
    return { type: 'SET_VIEW', viewMode: 'export' };
  }
  if (lower === 'h') {
    return { type: 'TOGGLE_BLINKIES' };
  }
  if (key === ' ') {
    return { type: 'TOGGLE_LOUPE' };
  }

  if (!selectedPhotoId) return null;

  if (lower === 'p') {
    return { type: 'SET_FLAG', photoId: selectedPhotoId, flag: 'pick' };
  }
  if (lower === 'x') {
    return { type: 'SET_FLAG', photoId: selectedPhotoId, flag: 'reject' };
  }
  if (lower === 'u') {
    return { type: 'SET_FLAG', photoId: selectedPhotoId, flag: 'unflagged' };
  }
  if (key >= '0' && key <= '5') {
    return { type: 'SET_RATING', photoId: selectedPhotoId, rating: Number(key) };
  }

  return null;
}

function quotePosix(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function sanitizeBatchName(value: string): string {
  return value.replace(/["<>|&^%]/g, '_');
}

/**
 * Generates safe, NON-DESTRUCTIVE OS cleanup scripts that MOVE rejected frames into
 * `_culldesk_rejects/` instead of permanently deleting files.
 */
export function generateCleanupScript(
  rejectedNames: string[],
  format: 'sh' | 'bat',
  rejectDirName = '_culldesk_rejects',
): string {
  if (format === 'sh') {
    const lines = [
      '#!/usr/bin/env bash',
      '# CullDesk Safe Non-Destructive Triage Script (macOS / Linux)',
      '# Moves rejected photos into ./_culldesk_rejects/ — NEVER deletes originals.',
      'set -euo pipefail',
      '',
      `REJECT_DIR=${quotePosix(rejectDirName)}`,
      'mkdir -p "$REJECT_DIR"',
      '',
    ];
    if (rejectedNames.length === 0) {
      lines.push('echo "No rejected photos queued."');
    } else {
      for (const name of rejectedNames) {
        lines.push(`if [ -f ${quotePosix(name)} ]; then mv -n ${quotePosix(name)} "$REJECT_DIR/"; fi`);
      }
      lines.push('');
      lines.push(`echo "Safely moved up to ${rejectedNames.length} rejected photo(s) to $REJECT_DIR/"`);
    }
    return `${lines.join('\n')}\n`;
  }

  const lines = [
    '@echo off',
    'REM CullDesk Safe Non-Destructive Triage Script (Windows)',
    'REM Moves rejected photos into _culldesk_rejects\\ - NEVER deletes originals.',
    `set "REJECT_DIR=${sanitizeBatchName(rejectDirName)}"`,
    'if not exist "%REJECT_DIR%" mkdir "%REJECT_DIR%"',
    '',
  ];
  if (rejectedNames.length === 0) {
    lines.push('echo No rejected photos queued.');
  } else {
    for (const name of rejectedNames) {
      const safe = sanitizeBatchName(name);
      lines.push(`if exist "${safe}" move /-Y "${safe}" "%REJECT_DIR%\\" >nul`);
    }
    lines.push('');
    lines.push(`echo Safely moved up to ${rejectedNames.length} rejected photo(s) to %REJECT_DIR%\\`);
  }
  return `${lines.join('\r\n')}\r\n`;
}

/**
 * Deterministic storage savings estimator for the Smart Storage Slimmer panel.
 */
export function estimateSlimmedStorage(
  photos: PhotoRecord[],
  config: SlimmerConfig,
): {
  totalOriginalBytes: number;
  picksOriginalBytes: number;
  rejectsReclaimedBytes: number;
  slimmedPicksBytes: number;
  totalSavedBytes: number;
  totalSavedPct: number;
} {
  const totalOriginalBytes = photos.reduce((acc, p) => acc + p.sizeBytes, 0);
  const picks = photos.filter((p) => p.flag === 'pick');
  const activeSet = picks.length > 0 ? picks : photos.filter((p) => p.flag !== 'reject');
  const picksOriginalBytes = activeSet.reduce((acc, p) => acc + p.sizeBytes, 0);
  const rejectsReclaimedBytes = Math.max(0, totalOriginalBytes - picksOriginalBytes);

  // Calibrated visual-lossless re-encode factor for WebP vs JPEG + maxLongEdge scaling
  const formatFactor = config.format === 'image/webp' ? 0.44 : 0.64;
  const qualityFactor = 0.55 + Math.max(0, Math.min(1, (config.quality - 0.65) / 0.35)) * 0.52;

  let slimmedPicksBytes = 0;
  for (const p of activeSet) {
    const longEdge = Math.max(p.exif.width || 4000, p.exif.height || 3000);
    const resizeRatio =
      config.maxLongEdge > 0 && longEdge > config.maxLongEdge
        ? Math.pow(config.maxLongEdge / longEdge, 1.45)
        : 1;
    const est = Math.round(p.sizeBytes * Math.min(0.95, formatFactor * qualityFactor * resizeRatio));
    slimmedPicksBytes += Math.max(Math.round(p.sizeBytes * 0.12), est);
  }

  const totalSavedBytes = Math.max(0, totalOriginalBytes - slimmedPicksBytes);
  const totalSavedPct =
    totalOriginalBytes > 0 ? Number(((totalSavedBytes / totalOriginalBytes) * 100).toFixed(1)) : 0;

  return {
    totalOriginalBytes,
    picksOriginalBytes,
    rejectsReclaimedBytes,
    slimmedPicksBytes,
    totalSavedBytes,
    totalSavedPct,
  };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
