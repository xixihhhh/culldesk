import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { cameraKey, clusterIntoBursts } from './engine/burst';
import { ENGINE_PRESETS, type EngineTuningConfig } from './engine/export-formats';
import {
  createDefaultFilterCriteria,
  extractExifFilterFacets,
  filterPhotosByCriteria,
  hasActiveExifFilters,
  type GalleryFilterCriteria,
} from './engine/filter';
import { getHeicFallbackTip } from './engine/heic';
import { getRawFallbackTip, RAW_ACCEPT_ATTR } from './engine/raw-preview';
import { detectInitialLocale } from './engine/privacy-audit';
import {
  createInitialTriageState,
  estimateSlimmedStorage,
  formatBytes,
  mapKeyboardShortcutToAction,
  triageReducer,
} from './engine/triage';
import {
  extractImagesFromClipboard,
  isEditableEventTarget,
  registerLaunchQueueConsumer,
} from './engine/webview';
import type { LoupeZoom, ViewMode } from './engine/types';
import { TRANSLATIONS, type Locale } from './i18n/translations';
import {
  analyzeLocalFilesInBrowser,
  createMediaStore,
  getOrBuildClippingOverlayUrl,
  loadDemoSessionForBrowser,
  pickLocalDirectoryFiles,
  revokeMediaStore,
} from './ui/browser-loader';
import { CompareLoupe } from './ui/CompareLoupe';
import { ExifFilterBar } from './ui/ExifFilterBar';
import { ExportSlimmerPanel } from './ui/ExportSlimmerPanel';
import {
  CullDeskMark,
  IconCompare,
  IconCrown,
  IconDownload,
  IconFolder,
  IconInstallApp,
  IconLayers,
  IconMoon,
  IconSun,
} from './ui/icons';
import { InspectorPanel } from './ui/InspectorPanel';
import { PrivacyAuditPill } from './ui/PrivacyAuditPill';
import { usePwaInstall } from './ui/pwa';
import { ShortcutsModal } from './ui/ShortcutsModal';
import { SingleStage } from './ui/SingleStage';
import { WebViewGuardBanner } from './ui/WebViewGuardBanner';

const PREFS_KEY = 'culldesk_prefs_v1';

interface StoredPrefs {
  locale?: Locale;
  theme?: 'dark' | 'light';
  tuning?: EngineTuningConfig;
}

function loadStoredPrefs(): StoredPrefs {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as StoredPrefs;
  } catch {
    return {};
  }
}

function readUrlParam(key: string): string | null {
  if (typeof window === 'undefined') return null;
  return new URLSearchParams(window.location.search).get(key);
}

export function App() {
  const mediaStoreRef = useRef(createMediaStore());
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const initialPrefs = useMemo(() => loadStoredPrefs(), []);

  const [locale, setLocale] = useState<Locale>(() =>
    detectInitialLocale(
      typeof window !== 'undefined' ? window.location.search : '',
      initialPrefs.locale,
      typeof navigator !== 'undefined' ? navigator.language : '',
    ),
  );

  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    const q = readUrlParam('theme');
    if (q === 'light' || q === 'dark') return q;
    return initialPrefs.theme === 'light' ? 'light' : 'dark';
  });

  const [tuning, setTuning] = useState<EngineTuningConfig>(() => ({
    preset: initialPrefs.tuning?.preset ?? 'portrait',
    maxHamming: initialPrefs.tuning?.maxHamming ?? ENGINE_PRESETS.portrait.maxHamming,
    timeWindowSec: initialPrefs.tuning?.timeWindowSec ?? ENGINE_PRESETS.portrait.timeWindowSec,
    blurThreshold: initialPrefs.tuning?.blurThreshold ?? ENGINE_PRESETS.portrait.blurThreshold,
  }));
  const [showTuning, setShowTuning] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [exifFilter, setExifFilter] = useState<GalleryFilterCriteria>(() =>
    createDefaultFilterCriteria(),
  );
  const [clippingUrls, setClippingUrls] = useState<Record<string, string>>({});
  const pwa = usePwaInstall();

  const [state, dispatch] = useReducer(triageReducer, undefined, () => createInitialTriageState());
  const [cameraOffsets, setCameraOffsets] = useState<Record<string, number> | undefined>();
  const cameras = useMemo(() => [...new Set(state.photos
    .filter(p => p.exif.takenAt !== undefined)
    .map(p => cameraKey(p.exif)).filter(Boolean))].sort(), [state.photos]);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [progress, setProgress] = useState<{ active: boolean; done: number; total: number; name: string }>({
    active: false,
    done: 0,
    total: 0,
    name: '',
  });
  const [isDemoMode, setIsDemoMode] = useState(true);
  const [loadWarningMsg, setLoadWarningMsg] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [mobilePane, setMobilePane] = useState<'stacks' | 'stage' | 'inspector'>('stage');

  const t = TRANSLATIONS[locale];

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2800);
  }, []);

  // Sync HTML data-theme attribute & persist darkroom preferences locally
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
    try {
      window.localStorage.setItem(PREFS_KEY, JSON.stringify({ locale, theme, tuning }));
    } catch {
      // ignore storage quota restrictions
    }
  }, [locale, theme, tuning]);

  const applyTuningChange = useCallback(
    (next: EngineTuningConfig, offsets: Record<string, number> | undefined = cameraOffsets) => {
      setTuning(next);
      if (state.photos.length > 0) {
        const { photos, stacks } = clusterIntoBursts(state.photos, {
          maxHamming: next.maxHamming,
          timeWindowMs: next.timeWindowSec * 1000,
          cameraOffsetsSec: offsets,
        });
        dispatch({ type: 'RECLUSTER', photos, stacks });
      }
    },
    [state.photos, cameraOffsets],
  );

  // Load built-in 12-photo / 3-burst-stack realistic sample gallery on first mount
  useEffect(() => {
    const { photos, stacks } = loadDemoSessionForBrowser(mediaStoreRef.current);
    dispatch({ type: 'LOAD_SESSION', photos, stacks });
    setIsDemoMode(true);

    // Optional URL deep-link params (?view=compare&stack=1&zoom=2)
    const stackParam = Number(readUrlParam('stack'));
    if (stackParam >= 1 && stackParam <= stacks.length) {
      dispatch({ type: 'SELECT_STACK', stackId: stacks[stackParam - 1].id });
    }
    const viewParam = readUrlParam('view') as ViewMode | null;
    if (viewParam === 'compare' || viewParam === 'grid' || viewParam === 'export') {
      dispatch({ type: 'SET_VIEW', viewMode: viewParam });
    }
    const zoomParam = Number(readUrlParam('zoom')) as LoupeZoom;
    if (zoomParam === 1 || zoomParam === 2 || zoomParam === 4) {
      dispatch({ type: 'SET_LOUPE_ZOOM', zoom: zoomParam });
    }
    if (readUrlParam('blinkies') === '1') {
      dispatch({ type: 'SET_BLINKIES', enabled: true });
    }

    const store = mediaStoreRef.current;
    return () => {
      revokeMediaStore(store);
    };
  }, []);

  // Global 60fps Lightroom/Photo-Mechanic keyboard triage handler
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;

      if (event.key === '?' || (event.key === '/' && event.shiftKey)) {
        event.preventDefault();
        setShowShortcuts((v) => !v);
        return;
      }
      if (event.key === 'Escape') {
        setShowShortcuts(false);
        setShowTuning(false);
        pwa.dismissGuide();
        return;
      }

      const action = mapKeyboardShortcutToAction(event.key, state.selectedPhotoId);
      if (action) {
        event.preventDefault();
        dispatch(action);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [state.selectedPhotoId]);

  const handleLoadFiles = useCallback(async (files: File[], successToast?: string) => {
    if (files.length === 0) return;
    setLoadWarningMsg(null);
    setProgress({ active: true, done: 0, total: files.length, name: files[0].name });
    try {
      const result = await analyzeLocalFilesInBrowser(
        files,
        mediaStoreRef.current,
        (done, total, name) => setProgress({ active: true, done, total, name }),
      );
      if (result.warnings.length > 0) {
        const heicNames = result.warnings
          .filter((w) => w.reason === 'heic-unsupported')
          .map((w) => w.fileName);
        const rawNames = result.warnings
          .filter((w) => w.reason === 'raw-unsupported')
          .map((w) => w.fileName);
        if (rawNames.length > 0) {
          setLoadWarningMsg(getRawFallbackTip(locale, rawNames));
        } else if (heicNames.length > 0) {
          setLoadWarningMsg(getHeicFallbackTip(locale, heicNames));
        } else {
          setLoadWarningMsg(
            locale === 'zh'
              ? `部分图片无法本地解码（${result.warnings.map((w) => w.fileName).slice(0, 3).join(', ')}），已跳过。`
              : `Skipped unreadable files (${result.warnings.map((w) => w.fileName).slice(0, 3).join(', ')}).`,
          );
        }
      }
      if (result.photos.length > 0) {
        setCameraOffsets(undefined);
        dispatch({ type: 'LOAD_SESSION', ...clusterIntoBursts(result.photos, {
          timeWindowMs: tuning.timeWindowSec * 1000,
          maxHamming: tuning.maxHamming,
        }) });
        setIsDemoMode(false);
        setMobilePane('stage');
        if (successToast) {
          showToast(successToast);
        }
      }
    } finally {
      setProgress({ active: false, done: 0, total: 0, name: '' });
    }
  }, [locale, showToast, tuning]);

  // PWA File Handling API (`window.launchQueue`) consumer for image/*, .heic, .heif
  const launchLoadRef = useRef(handleLoadFiles);
  useEffect(() => {
    launchLoadRef.current = handleLoadFiles;
  }, [handleLoadFiles]);

  useEffect(() => {
    registerLaunchQueueConsumer(async (launchedFiles) => {
      await launchLoadRef.current(launchedFiles, t.launchQueueLoadedToast(launchedFiles.length));
    });
  }, [t]);

  // Global Ctrl+V / Cmd+V paste support for clipboard images (skipping focused text inputs)
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (isEditableEventTarget(event.target)) return;
      const pastedImages = extractImagesFromClipboard(event.clipboardData);
      if (pastedImages.length === 0) return;
      event.preventDefault();
      void handleLoadFiles(pastedImages, t.pasteLoadedToast(pastedImages.length));
    };

    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [handleLoadFiles, t]);

  const handleOpenFolder = async () => {
    try {
      const picked = await pickLocalDirectoryFiles();
      if (picked && picked.length > 0) {
        await handleLoadFiles(picked);
        return;
      }
      if (picked === null) {
        fileInputRef.current?.click();
      }
    } catch {
      // User cancelled or picker blocked; fallback quietly
    }
  };

  const handleReloadDemo = () => {
    setCameraOffsets(undefined);
    const { photos, stacks } = loadDemoSessionForBrowser(mediaStoreRef.current);
    dispatch({ type: 'LOAD_SESSION', photos, stacks });
    setIsDemoMode(true);
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFiles(false);

    const droppedFiles: File[] = [];
    const items = Array.from(e.dataTransfer.items || []);

    const readEntry = async (entry: FileSystemEntry): Promise<void> => {
      if (entry.isFile) {
        const file = await new Promise<File>((resolve, reject) =>
          (entry as FileSystemFileEntry).file(resolve, reject),
        );
        droppedFiles.push(file);
      } else if (entry.isDirectory) {
        const reader = (entry as FileSystemDirectoryEntry).createReader();
        const children = await new Promise<FileSystemEntry[]>((resolve, reject) =>
          reader.readEntries(resolve, reject),
        );
        for (const child of children) {
          await readEntry(child);
        }
      }
    };

    let usedEntries = false;
    for (const item of items) {
      const webkitEntry = (
        item as DataTransferItem & { webkitGetAsEntry?: () => FileSystemEntry | null }
      ).webkitGetAsEntry?.();
      if (webkitEntry) {
        usedEntries = true;
        await readEntry(webkitEntry);
      }
    }

    if (!usedEntries) {
      droppedFiles.push(...Array.from(e.dataTransfer.files || []));
    }

    if (droppedFiles.length > 0) {
      await handleLoadFiles(droppedFiles);
    }
  };

  const selectedPhoto = useMemo(
    () => state.photos.find((p) => p.id === state.selectedPhotoId) ?? null,
    [state.photos, state.selectedPhotoId],
  );

  const exifFacets = useMemo(() => extractExifFilterFacets(state.photos), [state.photos]);
  const filteredAllPhotos = useMemo(
    () => filterPhotosByCriteria(state.photos, exifFilter),
    [state.photos, exifFilter],
  );
  const filteredPhotoIds = useMemo(
    () => new Set(filteredAllPhotos.map((p) => p.id)),
    [filteredAllPhotos],
  );
  const isAdvancedFiltered = useMemo(() => hasActiveExifFilters(exifFilter), [exifFilter]);

  const activeStack = useMemo(
    () => state.stacks.find((s) => s.id === state.activeStackId) ?? state.stacks[0] ?? null,
    [state.stacks, state.activeStackId],
  );

  const activeStackPhotos = useMemo(() => {
    if (!activeStack) return filteredAllPhotos;
    const inStack = state.photos.filter((p) => p.stackId === activeStack.id);
    return isAdvancedFiltered ? inStack.filter((p) => filteredPhotoIds.has(p.id)) : inStack;
  }, [state.photos, activeStack, filteredAllPhotos, filteredPhotoIds, isAdvancedFiltered]);

  const filmstripPhotos = useMemo(() => {
    if (!isAdvancedFiltered && activeStack) {
      return activeStackPhotos;
    }
    return filteredAllPhotos;
  }, [isAdvancedFiltered, activeStack, activeStackPhotos, filteredAllPhotos]);

  const visibleSelectedPhoto = useMemo(() => {
    if (!isAdvancedFiltered) return selectedPhoto;
    if (selectedPhoto && filteredPhotoIds.has(selectedPhoto.id)) return selectedPhoto;
    return filteredAllPhotos[0] ?? null;
  }, [isAdvancedFiltered, selectedPhoto, filteredPhotoIds, filteredAllPhotos]);

  // Compute pixel-exact clipping overlays lazily when Blinkies (H) is toggled on
  useEffect(() => {
    if (!state.blinkiesEnabled) return;
    const targets =
      state.viewMode === 'compare'
        ? activeStackPhotos.slice(0, 4)
        : visibleSelectedPhoto
          ? [visibleSelectedPhoto]
          : [];
    const missing = targets.filter((p) => !clippingUrls[p.id]);
    if (missing.length === 0) return;

    let cancelled = false;
    void Promise.all(
      missing.map(async (p) => {
        const url = await getOrBuildClippingOverlayUrl(p, mediaStoreRef.current);
        return [p.id, url] as const;
      }),
    ).then((pairs) => {
      if (cancelled) return;
      setClippingUrls((prev) => {
        const next = { ...prev };
        for (const [id, url] of pairs) {
          if (url) next[id] = url;
        }
        return next;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [state.blinkiesEnabled, state.viewMode, activeStackPhotos, visibleSelectedPhoto, clippingUrls]);

  const counts = useMemo(() => {
    let picks = 0;
    let rejects = 0;
    let crowns = 0;
    for (const p of state.photos) {
      if (p.flag === 'pick') picks++;
      if (p.flag === 'reject') rejects++;
      if (p.isCrownPick) crowns++;
    }
    return { all: state.photos.length, picks, rejects, crowns };
  }, [state.photos]);

  const storageEst = useMemo(
    () =>
      estimateSlimmedStorage(state.photos, {
        format: 'image/webp',
        quality: 0.88,
        maxLongEdge: 0,
      }),
    [state.photos],
  );

  return (
    <div
      className="app-shell"
      onDragOver={(e) => {
        e.preventDefault();
        if (!isDraggingFiles) setIsDraggingFiles(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingFiles(false);
      }}
      onDrop={handleDrop}
    >
      {/* Hidden fallback file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept={`image/*,.heic,.heif,${RAW_ACCEPT_ATTR}`}
        multiple
        style={{ display: 'none' }}
        onChange={(e) => {
          const files = Array.from(e.target.files || []);
          e.target.value = '';
          void handleLoadFiles(files);
        }}
      />

      {/* In-App WebView Guard Banner (WeChat / XHS / QQ / Weibo / Lark) */}
      <WebViewGuardBanner
        locale={locale}
        t={t}
        onCopied={() => showToast(t.webviewLinkCopiedToast)}
      />

      {/* Top Darkroom Precision Toolbar */}
      <header className="topbar">
        <div className="topbar-left">
          <div className="brand-lockup">
            <CullDeskMark className="brand-mark" />
            <div className="brand-text">
              <span className="brand-title">
                <span className="brand-title-full">{t.brandName}</span>
                <span className="brand-title-short">CullDesk</span>
              </span>
              <span className="brand-sub mono">{t.brandSub}</span>
            </div>
          </div>

          <PrivacyAuditPill locale={locale} t={t} />
        </div>

        <nav className="topbar-center" aria-label="Workspace mode">
          <div className="seg-group seg-primary">
            <button
              type="button"
              className={`seg-btn ${state.viewMode === 'grid' ? 'active' : ''}`}
              onClick={() => dispatch({ type: 'SET_VIEW', viewMode: 'grid' })}
            >
              <IconLayers className="icon-14" />
              <span>{t.viewGrid}</span>
              <kbd className="kbd-dim">G</kbd>
            </button>
            <button
              type="button"
              className={`seg-btn ${state.viewMode === 'compare' ? 'active' : ''}`}
              onClick={() => dispatch({ type: 'SET_VIEW', viewMode: 'compare' })}
            >
              <IconCompare className="icon-14" />
              <span>{t.viewCompare}</span>
              <kbd className="kbd-dim">C</kbd>
            </button>
            <button
              type="button"
              className={`seg-btn ${state.viewMode === 'export' ? 'active' : ''}`}
              onClick={() => dispatch({ type: 'SET_VIEW', viewMode: 'export' })}
            >
              <IconDownload className="icon-14" />
              <span>{t.viewExport}</span>
              <kbd className="kbd-dim">E</kbd>
            </button>
          </div>
        </nav>

        <div className="topbar-right">
          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={() => dispatch({ type: 'AUTO_CULL', rejectBelowScore: tuning.blurThreshold })}
          >
            <IconCrown className="icon-14 text-crown" />
            <span>{t.autoCull}</span>
          </button>

          <button type="button" className="btn-primary btn-sm" onClick={handleOpenFolder}>
            <IconFolder className="icon-14" />
            <span>{t.openFolder}</span>
          </button>

          {!isDemoMode && (
            <button type="button" className="btn-ghost btn-sm" onClick={handleReloadDemo}>
              {t.loadSamples}
            </button>
          )}

          {!pwa.isStandalone && (
            <div className="pwa-install-anchor">
              <button
                type="button"
                className={`btn-ghost btn-sm pwa-install-btn ${pwa.installed ? 'is-installed' : ''}`}
                onClick={() => void pwa.triggerInstall()}
                title={t.installApp}
              >
                <IconInstallApp className="icon-14" />
                <span>{pwa.installed ? t.installedApp : t.installApp}</span>
              </button>
              {pwa.showGuide && (
                <div className="pwa-guide-popover" role="dialog" aria-label={t.installGuideTitle}>
                  <div className="pwa-guide-head">
                    <strong>{t.installGuideTitle}</strong>
                    <button
                      type="button"
                      className="exif-search-clear"
                      onClick={pwa.dismissGuide}
                      aria-label="Close"
                    >
                      ×
                    </button>
                  </div>
                  <p>{t.installGuideBody}</p>
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            className="btn-icon mono"
            onClick={() => setShowShortcuts(true)}
            title={locale === 'zh' ? '快捷键 (?)' : 'Keyboard Shortcuts (?)'}
          >
            ?
          </button>

          <button
            type="button"
            className="btn-icon mono"
            onClick={() => setLocale((l) => (l === 'en' ? 'zh' : 'en'))}
            title="Switch Language / 切换语言"
          >
            {locale === 'en' ? '中文' : 'EN'}
          </button>

          <button
            type="button"
            className="btn-icon"
            onClick={() => setTheme((th) => (th === 'dark' ? 'light' : 'dark'))}
            aria-label="Toggle Darkroom / Gallery Light theme"
          >
            {theme === 'dark' ? <IconSun className="icon-15" /> : <IconMoon className="icon-15" />}
          </button>
        </div>
      </header>

      {/* Compact EXIF Filter & Search Bar */}
      <ExifFilterBar
        criteria={exifFilter}
        facets={exifFacets}
        matchedCount={filteredAllPhotos.length}
        totalCount={state.photos.length}
        locale={locale}
        t={t}
        onChange={(next) => {
          setExifFilter(next);
          if (next.flag !== state.filterMode) {
            dispatch({ type: 'SET_FILTER', filterMode: next.flag });
          }
        }}
        onReset={() => {
          setExifFilter(createDefaultFilterCriteria());
          dispatch({ type: 'SET_FILTER', filterMode: 'all' });
        }}
      />

      {/* Graceful Actionable HEIC / Decode Fallback Banner */}
      {loadWarningMsg && (
        <div className="load-warning-banner" role="alert">
          <span>{loadWarningMsg}</span>
          <button
            type="button"
            className="exif-reset-btn"
            onClick={() => setLoadWarningMsg(null)}
          >
            ×
          </button>
        </div>
      )}

      {/* Main 3-Pane Workspace */}
      <div
        className="workspace"
        data-mobile-pane={state.viewMode === 'export' ? 'stage' : mobilePane}
      >
        {/* Left Burst Stacks Navigator */}
        <aside className="stacks-rail" aria-label={t.stacksTitle}>
          <div className="rail-head">
            <span className="insp-eyebrow">{t.stacksTitle}</span>
            <div className="rail-head-right">
              <button
                type="button"
                className={`rail-tune-btn mono ${showTuning ? 'is-active' : ''}`}
                onClick={() => setShowTuning((v) => !v)}
              >
                {locale === 'zh' ? '参数' : 'Tune'}
              </button>
              <span className="mono rail-count">
                {state.stacks.length} · {counts.all}
              </span>
            </div>
          </div>

          {showTuning && (
            <div className="tuning-drawer">
              <div className="tuning-presets">
                {(['portrait', 'street', 'landscape'] as const).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className={`tuning-preset-btn ${tuning.preset === preset ? 'active' : ''}`}
                    onClick={() =>
                      applyTuningChange({
                        preset,
                        ...ENGINE_PRESETS[preset],
                      })
                    }
                  >
                    {locale === 'zh'
                      ? preset === 'portrait'
                        ? '人像/宠物'
                        : preset === 'street'
                          ? '街拍抓拍'
                          : '风光建筑'
                      : preset === 'portrait'
                        ? 'Portrait'
                        : preset === 'street'
                          ? 'Street'
                          : 'Landscape'}
                  </button>
                ))}
              </div>
              <label className="tuning-slider-row">
                <span>{locale === 'zh' ? '连拍 dHash 容差' : 'Burst dHash'}</span>
                <em className="mono">≤ {tuning.maxHamming}</em>
                <input
                  type="range"
                  min={4}
                  max={20}
                  value={tuning.maxHamming}
                  onChange={(e) =>
                    applyTuningChange({
                      ...tuning,
                      preset: 'custom',
                      maxHamming: Number(e.target.value),
                    })
                  }
                />
              </label>
              <label className="tuning-slider-row">
                <span>{locale === 'zh' ? '连拍时间窗' : 'Burst Window'}</span>
                <em className="mono">{tuning.timeWindowSec}s</em>
                <input
                  type="range"
                  min={3}
                  max={60}
                  value={tuning.timeWindowSec}
                  onChange={(e) =>
                    applyTuningChange({
                      ...tuning,
                      preset: 'custom',
                      timeWindowSec: Number(e.target.value),
                    })
                  }
                />
              </label>
              <label className="tuning-slider-row">
                <span>{locale === 'zh' ? '自动淘汰阈值' : 'Auto-Cull Min'}</span>
                <em className="mono">{tuning.blurThreshold}</em>
                <input
                  type="range"
                  min={35}
                  max={80}
                  value={tuning.blurThreshold}
                  onChange={(e) =>
                    setTuning({
                      ...tuning,
                      preset: 'custom',
                      blurThreshold: Number(e.target.value),
                    })
                  }
                />
              </label>
              {cameras.length > 0 && (
                <form className="sync-clocks" key={JSON.stringify([cameras, cameraOffsets])} onSubmit={event => {
                  event.preventDefault();
                  const form = new FormData(event.currentTarget);
                  const offsets = Object.fromEntries(cameras.map((camera, i) => [camera, Number(form.get('camera-' + i))]));
                  setCameraOffsets(offsets);
                  applyTuningChange(tuning, offsets);
                }}>
                  <strong>{locale === 'zh' ? '机位校时 · 秒' : 'Camera clocks · seconds'}</strong>
                  {cameras.map((camera, i) => (
                    <label key={camera}>
                      <span>{camera}</span>
                      <input name={'camera-' + i} aria-label={camera} type="number" required
                        min="-86400" max="86400" step="0.001" defaultValue={cameraOffsets?.[camera] ?? 0} />
                    </label>
                  ))}
                  <span>{locale === 'zh' ? '相机快 3 秒就填 −3。不同机位相差 1 秒内合并。' : 'Fast by 3 s? Use −3. Angles within 1 s group together.'}</span>
                  <div>
                    <button type="submit" className="tuning-preset-btn is-active">{locale === 'zh' ? '校时分组' : 'Sync bursts'}</button>
                    <button type="button" className="tuning-preset-btn" onClick={event => {
                      event.currentTarget.form?.reset();
                      setCameraOffsets(undefined);
                      dispatch({ type: 'RECLUSTER', ...clusterIntoBursts(state.photos, {
                        maxHamming: tuning.maxHamming, timeWindowMs: tuning.timeWindowSec * 1000,
                      }) });
                    }}>{locale === 'zh' ? '重置' : 'Reset'}</button>
                  </div>
                </form>
              )}
            </div>
          )}

          {/* Quick filter strip */}
          <div className="filter-strip">
            {(
              [
                { id: 'all', label: t.filterAll, count: counts.all },
                { id: 'picks', label: t.filterPicks, count: counts.picks },
                { id: 'rejects', label: t.filterRejects, count: counts.rejects },
                { id: 'crowns', label: t.filterCrowns, count: counts.crowns },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                className={`filter-pill ${exifFilter.flag === f.id ? 'active' : ''}`}
                onClick={() => {
                  setExifFilter((prev) => ({ ...prev, flag: f.id }));
                  dispatch({ type: 'SET_FILTER', filterMode: f.id });
                }}
              >
                <span>{f.label}</span>
                <em className="mono">{f.count}</em>
              </button>
            ))}
          </div>

          <div className="stacks-list">
            {state.stacks.map((stack) => {
              const stackPhotos = state.photos.filter((p) => p.stackId === stack.id);
              const crown = stackPhotos.find((p) => p.id === stack.crownPhotoId) ?? stackPhotos[0];
              const isActive = stack.id === activeStack?.id;
              const stackPicks = stackPhotos.filter((p) => p.flag === 'pick').length;
              const stackRejs = stackPhotos.filter((p) => p.flag === 'reject').length;
              const label = locale === 'zh' ? stack.labelZh : stack.labelEn;

              return (
                <div
                  key={stack.id}
                  className={`stack-card ${isActive ? 'is-active' : ''}`}
                  onClick={() => {
                    dispatch({ type: 'SELECT_STACK', stackId: stack.id });
                    setMobilePane('stage');
                  }}
                >
                  <div className="stack-card-head">
                    <div className="stack-title-col">
                      <span className="stack-index mono">
                        {String(stack.index + 1).padStart(2, '0')}
                      </span>
                      <span className="stack-name">{label}</span>
                    </div>
                    {crown && (
                      <span className="stack-crown-score mono" title={t.crownWinner}>
                        <IconCrown className="icon-10" />
                        {crown.metrics.compositeScore}
                      </span>
                    )}
                  </div>

                  {/* Mini 4-up burst preview strip */}
                  <div className="stack-thumbs">
                    {stackPhotos.slice(0, 4).map((p) => (
                      <div
                        key={p.id}
                        className={[
                          'stack-mini-thumb',
                          p.id === state.selectedPhotoId ? 'is-current' : '',
                          p.flag === 'pick' ? 'flag-pick' : '',
                          p.flag === 'reject' ? 'flag-reject' : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                        onClick={(e) => {
                          e.stopPropagation();
                          dispatch({ type: 'SELECT_PHOTO', photoId: p.id });
                        }}
                      >
                        {p.previewUrl && <img src={p.previewUrl} alt={p.name} draggable={false} />}
                        {p.isRaw && (
                          <span className="mini-raw-badge mono" title={p.rawFormat ?? 'RAW'}>
                            RAW
                          </span>
                        )}
                        {p.isCrownPick && <span className="mini-crown-pip" />}
                      </div>
                    ))}
                  </div>

                  <div className="stack-card-foot">
                    <span className="mono stack-stats">
                      {stackPhotos.length} {t.framesUnit} ·{' '}
                      <em className="text-keep">{stackPicks}P</em> /{' '}
                      <em className="text-reject">{stackRejs}X</em>
                    </span>
                    <button
                      type="button"
                      className="stack-compare-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        dispatch({ type: 'SELECT_STACK', stackId: stack.id, openCompare: true });
                        setMobilePane('stage');
                      }}
                    >
                      <IconCompare className="icon-12" />
                      <span>{t.compareStack}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Bottom Session Storage Telemetry */}
          <div className="rail-footer">
            <div className="insp-label-row">
              <span className="insp-eyebrow">{t.storageSummary}</span>
              <span className="mono text-crown">-{storageEst.totalSavedPct}%</span>
            </div>
            <div className="rail-telemetry-row mono">
              <span>{formatBytes(storageEst.totalOriginalBytes)}</span>
              <span>→</span>
              <strong className="text-keep">{formatBytes(storageEst.slimmedPicksBytes)}</strong>
            </div>
            {isDemoMode && <p className="rail-demo-hint">{t.demoNotice}</p>}
          </div>
        </aside>

        {/* Center Main Stage */}
        <main className="center-stage">
          {state.viewMode === 'compare' && (
            <CompareLoupe
              stack={activeStack}
              photos={activeStackPhotos.length > 0 ? activeStackPhotos : filteredAllPhotos.slice(0, 4)}
              selectedPhotoId={visibleSelectedPhoto?.id ?? state.selectedPhotoId}
              loupeZoom={state.loupeZoom}
              loupeCenter={state.loupeCenter}
              blinkiesEnabled={state.blinkiesEnabled}
              clippingUrls={clippingUrls}
              locale={locale}
              t={t}
              onSelectPhoto={(photoId) => dispatch({ type: 'SELECT_PHOTO', photoId })}
              onSetFlag={(photoId, flag) => dispatch({ type: 'SET_FLAG', photoId, flag })}
              onSetZoom={(zoom) => dispatch({ type: 'SET_LOUPE_ZOOM', zoom })}
              onSetCenter={(x, y) => dispatch({ type: 'SET_LOUPE_CENTER', x, y })}
              onSnapToSubject={() => dispatch({ type: 'SNAP_TO_SUBJECT' })}
              onToggleBlinkies={() => dispatch({ type: 'TOGGLE_BLINKIES' })}
            />
          )}

          {state.viewMode === 'grid' && (
            <SingleStage
              stack={activeStack}
              selectedPhoto={visibleSelectedPhoto}
              filmstripPhotos={filmstripPhotos}
              loupeOpen={state.loupeOpen}
              loupeCenter={state.loupeCenter}
              blinkiesEnabled={state.blinkiesEnabled}
              clippingUrl={visibleSelectedPhoto ? clippingUrls[visibleSelectedPhoto.id] ?? null : null}
              locale={locale}
              t={t}
              onSelectPhoto={(photoId) => dispatch({ type: 'SELECT_PHOTO', photoId })}
              onSetFlag={(photoId, flag) => dispatch({ type: 'SET_FLAG', photoId, flag })}
              onOpenCompare={() => dispatch({ type: 'SET_VIEW', viewMode: 'compare' })}
              onToggleLoupe={() => dispatch({ type: 'TOGGLE_LOUPE' })}
              onToggleBlinkies={() => dispatch({ type: 'TOGGLE_BLINKIES' })}
              onSetLoupeCenter={(x, y) => dispatch({ type: 'SET_LOUPE_CENTER', x, y })}
              onResetFilter={() => {
                setExifFilter(createDefaultFilterCriteria());
                dispatch({ type: 'SET_FILTER', filterMode: 'all' });
              }}
            />
          )}

          {state.viewMode === 'export' && (
            <ExportSlimmerPanel
              photos={state.photos}
              stacks={state.stacks}
              mediaStore={mediaStoreRef.current}
              locale={locale}
              t={t}
            />
          )}
        </main>

        {/* Right Optical Telemetry & Histogram Inspector */}
        {state.viewMode !== 'export' && (
          <InspectorPanel
            photo={visibleSelectedPhoto}
            locale={locale}
            theme={theme}
            t={t}
            onSetFlag={(photoId, flag) => dispatch({ type: 'SET_FLAG', photoId, flag })}
            onSetRating={(photoId, rating) => dispatch({ type: 'SET_RATING', photoId, rating })}
            onSetColor={(photoId, color) => dispatch({ type: 'SET_COLOR', photoId, color })}
          />
        )}
      </div>

      {/* Mobile (<900px) Touch-Safe Bottom Navigation Switcher */}
      <nav className="mobile-bottom-nav" aria-label="Mobile workspace navigation">
        <button
          type="button"
          className={`mobile-nav-btn ${state.viewMode !== 'export' && mobilePane === 'stacks' ? 'active' : ''}`}
          onClick={() => {
            if (state.viewMode === 'export') dispatch({ type: 'SET_VIEW', viewMode: 'grid' });
            setMobilePane('stacks');
          }}
        >
          <IconLayers className="icon-14" />
          <span>{t.mobileNavStacks}</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-btn ${state.viewMode === 'grid' && mobilePane === 'stage' ? 'active' : ''}`}
          onClick={() => {
            dispatch({ type: 'SET_VIEW', viewMode: 'grid' });
            setMobilePane('stage');
          }}
        >
          <IconCrown className="icon-14" />
          <span>{t.mobileNavStage}</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-btn ${state.viewMode === 'compare' && mobilePane === 'stage' ? 'active' : ''}`}
          onClick={() => {
            dispatch({ type: 'SET_VIEW', viewMode: 'compare' });
            setMobilePane('stage');
          }}
        >
          <IconCompare className="icon-14" />
          <span>{t.mobileNavCompare}</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-btn ${state.viewMode !== 'export' && mobilePane === 'inspector' ? 'active' : ''}`}
          onClick={() => {
            if (state.viewMode === 'export') dispatch({ type: 'SET_VIEW', viewMode: 'grid' });
            setMobilePane('inspector');
          }}
        >
          <span className="mono" style={{ fontSize: 12, fontWeight: 700 }}>
            {visibleSelectedPhoto?.metrics.compositeScore ?? '—'}
          </span>
          <span>{t.mobileNavInfo}</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-btn ${state.viewMode === 'export' ? 'active' : ''}`}
          onClick={() => {
            dispatch({ type: 'SET_VIEW', viewMode: 'export' });
            setMobilePane('stage');
          }}
        >
          <IconDownload className="icon-14" />
          <span>{t.mobileNavExport}</span>
        </button>
      </nav>

      {/* Slim Keyboard Shortcut Telemetry Footer */}
      <footer className="shortcut-bar mono">
        <span>{t.shortcutBar}</span>
        <span>
          {counts.picks} {t.filterPicks} · {counts.rejects} {t.filterRejects} · {state.stacks.length}{' '}
          {locale === 'zh' ? '组连拍' : 'Stacks'}
        </span>
      </footer>

      <ShortcutsModal
        open={showShortcuts}
        locale={locale}
        onClose={() => setShowShortcuts(false)}
      />

      {/* Drag & Drop Folder Overlay */}
      {isDraggingFiles && (
        <div className="overlay-modal" role="dialog" aria-label="Drop photos">
          <div className="overlay-box">
            <CullDeskMark className="overlay-mark" />
            <h3>{t.dropHintTitle}</h3>
            <p>{t.dropHintSub}</p>
          </div>
        </div>
      )}

      {/* Web Worker Local Analysis Progress Overlay */}
      {progress.active && (
        <div className="overlay-modal" role="status" aria-live="polite">
          <div className="overlay-box">
            <CullDeskMark className="overlay-mark" />
            <h3>{t.analyzingTitle}</h3>
            <p>{t.analyzingSub}</p>
            <div className="progress-track">
              <div
                className="progress-fill"
                style={{
                  width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%`,
                }}
              />
            </div>
            <span className="mono progress-meta">
              {progress.done} / {progress.total} · {progress.name}
            </span>
          </div>
        </div>
      )}
      {/* Darkroom Floating Toast */}
      {toast && (
        <div className="darkroom-toast mono" role="status" aria-live="polite" data-testid="culldesk-toast">
          {toast}
        </div>
      )}
    </div>
  );
}
