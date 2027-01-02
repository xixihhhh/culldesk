import { useEffect, useMemo, useRef, useState } from 'react';
import {
  buildSidecars,
  generateAuditCsv,
  generateAuditJson,
  generateSidecarContent,
  getSidecarExtension,
  getSidecarFileName,
  type SidecarFormat,
} from '../engine/export-formats';
import { clampSplitPosition } from '../engine/slimmer-preview';
import {
  estimateSlimmedStorage,
  formatBytes,
  generateCleanupScript,
} from '../engine/triage';
import type { BurstStack, PhotoRecord, SlimmerConfig, SlimmerResultItem } from '../engine/types';
import type { Locale, Translations } from '../i18n/translations';
import {
  downloadFilesAsZip,
  exportOriginalPicksZip,
  exportPickedBatchZip,
  renderSingleSlimPreview,
  runLiveSlimmerBenchmark,
  savePicksToLocalFolder,
  triggerDownloadBlob,
  type LiveSplitPreviewResult,
  type LoadedMediaStore,
} from './browser-loader';
import { IconDownload, IconFolder } from './icons';

interface ExportSlimmerPanelProps {
  photos: PhotoRecord[];
  stacks: BurstStack[];
  mediaStore: LoadedMediaStore;
  locale: Locale;
  t: Translations;
}

export function ExportSlimmerPanel({ photos, stacks, mediaStore, locale, t }: ExportSlimmerPanelProps) {
  const [scriptFormat, setScriptFormat] = useState<'sh' | 'bat'>('sh');
  const [sidecarFormat, setSidecarFormat] = useState<SidecarFormat>('lightroom');
  const [config, setConfig] = useState<SlimmerConfig>({
    format: 'image/webp',
    quality: 0.88,
    maxLongEdge: 0,
  });
  const [busy, setBusy] = useState<'idle' | 'bench' | 'zip' | 'origZip' | 'folder' | 'batchZip'>('idle');
  const [batchZipMode, setBatchZipMode] = useState<'original' | 'slimmed'>('original');
  const [batchIncludeXmp, setBatchIncludeXmp] = useState(true);
  const [batchIncludeManifest, setBatchIncludeManifest] = useState(true);
  const [batchZipSummary, setBatchZipSummary] = useState<string>('');
  const [liveResult, setLiveResult] = useState<{
    items: SlimmerResultItem[];
    totalOriginalBytes: number;
    totalSlimmedBytes: number;
    totalSavedBytes: number;
    totalSavedPct: number;
  } | null>(null);
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [previewPhotoId, setPreviewPhotoId] = useState<string>('');
  const [splitPct, setSplitPct] = useState<number>(50);
  const [previewZoom, setPreviewZoom] = useState<1 | 2>(2);
  const [splitData, setSplitData] = useState<LiveSplitPreviewResult | null>(null);
  const [splitLoading, setSplitLoading] = useState(false);
  const splitBoxRef = useRef<HTMLDivElement | null>(null);
  const draggingSplitRef = useRef(false);

  const rejectedPhotos = useMemo(() => photos.filter((p) => p.flag === 'reject'), [photos]);
  const pickedPhotos = useMemo(() => photos.filter((p) => p.flag === 'pick'), [photos]);
  const batchTargetCount = useMemo(() => {
    if (pickedPhotos.length > 0) return pickedPhotos.length;
    return photos.filter((p) => p.isCrownPick).length;
  }, [pickedPhotos, photos]);

  const previewPhoto = useMemo(() => {
    const byId = photos.find((p) => p.id === previewPhotoId);
    if (byId) return byId;
    return pickedPhotos[0] ?? photos.find((p) => p.isCrownPick) ?? photos[0] ?? null;
  }, [photos, pickedPhotos, previewPhotoId]);

  useEffect(() => {
    if (!previewPhoto) {
      setSplitData(null);
      return;
    }
    let cancelled = false;
    setSplitLoading(true);
    void renderSingleSlimPreview(previewPhoto, mediaStore, config)
      .then((res) => {
        if (!cancelled) setSplitData(res);
      })
      .catch(() => {
        if (!cancelled) setSplitData(null);
      })
      .finally(() => {
        if (!cancelled) setSplitLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [previewPhoto, mediaStore, config]);

  const updateSplitFromClientX = (clientX: number) => {
    const el = splitBoxRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pct = ((clientX - rect.left) / Math.max(1, rect.width)) * 100;
    setSplitPct(clampSplitPosition(pct));
  };

  const cleanupScript = useMemo(
    () =>
      generateCleanupScript(
        rejectedPhotos.map((p) => p.name),
        scriptFormat,
      ),
    [rejectedPhotos, scriptFormat],
  );

  const estimate = useMemo(() => estimateSlimmedStorage(photos, config), [photos, config]);

  const handleDownloadScript = (fmt: 'sh' | 'bat') => {
    const content = generateCleanupScript(
      rejectedPhotos.map((p) => p.name),
      fmt,
    );
    triggerDownloadBlob(
      new Blob([content], { type: 'text/plain;charset=utf-8' }),
      fmt === 'sh' ? 'move-rejects.sh' : 'move-rejects.bat',
    );
  };

  const handleBenchmark = async () => {
    setBusy('bench');
    setStatusMessage('');
    try {
      const res = await runLiveSlimmerBenchmark(photos, mediaStore, config);
      setLiveResult({
        items: res.items,
        totalOriginalBytes: res.totalOriginalBytes,
        totalSlimmedBytes: res.totalSlimmedBytes,
        totalSavedBytes: res.totalSavedBytes,
        totalSavedPct: res.totalSavedPct,
      });
    } finally {
      setBusy('idle');
    }
  };

  const handleDownloadSlimZip = async () => {
    setBusy('zip');
    setStatusMessage('');
    try {
      const res = await runLiveSlimmerBenchmark(photos, mediaStore, config);
      setLiveResult({
        items: res.items,
        totalOriginalBytes: res.totalOriginalBytes,
        totalSlimmedBytes: res.totalSlimmedBytes,
        totalSavedBytes: res.totalSavedBytes,
        totalSavedPct: res.totalSavedPct,
      });
      if (res.blobs.length > 0) {
        downloadFilesAsZip(res.blobs, 'culldesk-slimmed-picks.zip');
        setStatusMessage(`Exported ${res.blobs.length} slimmed picks (${res.totalSavedPct}% saved).`);
      }
    } finally {
      setBusy('idle');
    }
  };

  const sidecarFormatLabel = useMemo(() => {
    if (sidecarFormat === 'darktable') return t.sidecarDarktableLabel;
    if (sidecarFormat === 'captureone') return t.sidecarCaptureOneLabel;
    return t.sidecarLightroomLabel;
  }, [sidecarFormat, t]);

  const sidecarExt = getSidecarExtension(sidecarFormat);

  const sidecarPreview = useMemo(() => {
    if (!previewPhoto) return null;
    return {
      fileName: getSidecarFileName(previewPhoto.name, sidecarFormat),
      content: generateSidecarContent(previewPhoto, sidecarFormat),
    };
  }, [previewPhoto, sidecarFormat]);

  const handleDownloadXmpZip = () => {
    const entries = buildSidecars(photos, sidecarFormat);
    if (entries.length > 0) {
      const zipName =
        sidecarFormat === 'captureone'
          ? 'culldesk-captureone-cos.zip'
          : sidecarFormat === 'darktable'
            ? 'culldesk-darktable-xmp.zip'
            : 'culldesk-lightroom-xmp.zip';
      downloadFilesAsZip(entries, zipName);
      setStatusMessage(t.sidecarExportedStatus(entries.length, sidecarFormatLabel));
    }
  };

  const handleDownloadCsv = () => {
    const csv = generateAuditCsv(photos, stacks);
    triggerDownloadBlob(
      new Blob([csv], { type: 'text/csv;charset=utf-8' }),
      'culldesk-audit.csv',
    );
    setStatusMessage(
      locale === 'zh' ? '已下载 Excel 兼容 CSV 挑片清单。' : 'Downloaded CSV optical audit report.',
    );
  };

  const handleDownloadJson = () => {
    const json = generateAuditJson(photos, stacks);
    triggerDownloadBlob(
      new Blob([json], { type: 'application/json;charset=utf-8' }),
      'culldesk-audit.json',
    );
    setStatusMessage(
      locale === 'zh' ? '已下载结构化 JSON 挑片报告。' : 'Downloaded structured JSON audit report.',
    );
  };

  const handlePickedBatchZip = async () => {
    setBusy('batchZip');
    setStatusMessage('');
    setBatchZipSummary('');
    try {
      const built = await exportPickedBatchZip(photos, stacks, mediaStore, {
        mode: batchZipMode,
        slimmerConfig: config,
        includeXmp: batchIncludeXmp,
        sidecarFormat,
        includeManifest: batchIncludeManifest,
      });
      if (built) {
        const msg =
          locale === 'zh'
            ? `已打包 ${built.fileName}：${built.manifest.summary.pickedCount} 张照片${batchIncludeXmp ? ` + ${built.manifest.summary.xmpCount} 个 ${sidecarExt}` : ''}${batchIncludeManifest ? ' + cull-manifest.json' : ''}（${formatBytes(built.totalBytes)}）`
            : `Packed ${built.fileName}: ${built.manifest.summary.pickedCount} picks${batchIncludeXmp ? ` + ${built.manifest.summary.xmpCount} ${sidecarExt}` : ''}${batchIncludeManifest ? ' + cull-manifest.json' : ''} (${formatBytes(built.totalBytes)})`;
        setBatchZipSummary(msg);
        setStatusMessage(msg);
      }
    } finally {
      setBusy('idle');
    }
  };

  const handleOriginalZip = async () => {
    setBusy('origZip');
    try {
      const count = await exportOriginalPicksZip(photos, mediaStore);
      setStatusMessage(`Exported ${count} original picks into culldesk-picks.zip.`);
    } finally {
      setBusy('idle');
    }
  };

  const handleSaveToFolder = async () => {
    setBusy('folder');
    try {
      const count = await savePicksToLocalFolder(photos, mediaStore);
      if (count === null) {
        setStatusMessage('File System Access API not supported in this browser — use ZIP export instead.');
      } else {
        setStatusMessage(`Saved ${count} picked files directly to local directory.`);
      }
    } catch {
      // User cancelled picker
    } finally {
      setBusy('idle');
    }
  };

  return (
    <section className="export-shell" aria-label={t.exportTitle}>
      <div className="export-header">
        <div>
          <h2 className="export-title">{t.exportTitle}</h2>
          <p className="export-sub">{t.exportSubtitle}</p>
        </div>
        <div className="export-kpi-row mono">
          <div className="kpi-pill">
            <span className="kpi-k">{t.filterPicks}</span>
            <strong className="text-keep">{pickedPhotos.length}</strong>
          </div>
          <div className="kpi-pill">
            <span className="kpi-k">{t.filterRejects}</span>
            <strong className="text-reject">{rejectedPhotos.length}</strong>
          </div>
          <div className="kpi-pill">
            <span className="kpi-k">{t.savedLabel}</span>
            <strong className="text-crown">{estimate.totalSavedPct}%</strong>
          </div>
        </div>
      </div>

      {/* 1-Click Picked Batch ZIP Export (Zero-Dependency Local ZIP Generator) */}
      <div className="darkroom-card batch-zip-card" data-testid="picked-batch-zip-card">
        <div className="card-head">
          <div>
            <h3>{t.batchZipTitle}</h3>
            <p className="card-desc">{t.batchZipSubtitle}</p>
          </div>
          <span className="badge-raw mono">{t.batchZipZeroDepTag}</span>
        </div>

        <div className="batch-zip-controls">
          <div className="seg-group" role="group" aria-label={t.batchZipTitle}>
            <button
              type="button"
              className={`seg-btn ${batchZipMode === 'original' ? 'active' : ''}`}
              onClick={() => setBatchZipMode('original')}
            >
              {t.batchZipModeOriginal}
            </button>
            <button
              type="button"
              className={`seg-btn ${batchZipMode === 'slimmed' ? 'active' : ''}`}
              onClick={() => setBatchZipMode('slimmed')}
            >
              {t.batchZipModeSlimmed}
            </button>
          </div>

          <div className="batch-zip-checks">
            <label className="batch-zip-check">
              <input
                type="checkbox"
                checked={batchIncludeXmp}
                onChange={(e) => setBatchIncludeXmp(e.target.checked)}
              />
              <span className="mono">{t.batchZipIncludeSidecar(sidecarExt)}</span>
            </label>
            <label className="batch-zip-check">
              <input
                type="checkbox"
                checked={batchIncludeManifest}
                onChange={(e) => setBatchIncludeManifest(e.target.checked)}
              />
              <span className="mono">{t.batchZipIncludeManifest}</span>
            </label>
          </div>

          <button
            type="button"
            className="btn-amber batch-zip-cta"
            disabled={busy !== 'idle' || batchTargetCount === 0}
            onClick={() => void handlePickedBatchZip()}
            data-testid="picked-batch-zip-btn"
          >
            <IconDownload className="icon-14" />
            <span>
              {busy === 'batchZip' ? t.batchZipPacking : t.batchZipAction(batchTargetCount)}
            </span>
          </button>
        </div>

        {batchZipSummary && <p className="export-status mono">{batchZipSummary}</p>}
      </div>

      {/* Interactive 200% Before / After Storage Slimmer Split Preview */}
      {previewPhoto && (
        <div className="darkroom-card split-preview-card">
          <div className="card-head">
            <div>
              <h3>{t.splitPreviewTitle}</h3>
              <p className="card-desc">{t.splitPreviewSub}</p>
            </div>
            <div className="split-preview-controls">
              <select
                className="exif-select mono"
                value={previewPhoto.id}
                onChange={(e) => setPreviewPhotoId(e.target.value)}
                aria-label="Preview photo"
              >
                {photos.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.isCrownPick ? '★ ' : ''}
                    {p.name}
                  </option>
                ))}
              </select>
              <div className="seg-group" role="group" aria-label="Split preview zoom">
                {([1, 2] as const).map((z) => (
                  <button
                    key={z}
                    type="button"
                    className={`seg-btn mono ${previewZoom === z ? 'active' : ''}`}
                    onClick={() => setPreviewZoom(z)}
                  >
                    {z * 100}%
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div
            ref={splitBoxRef}
            className="split-stage"
            onPointerDown={(e) => {
              draggingSplitRef.current = true;
              e.currentTarget.setPointerCapture(e.pointerId);
              updateSplitFromClientX(e.clientX);
            }}
            onPointerMove={(e) => {
              if (!draggingSplitRef.current) return;
              updateSplitFromClientX(e.clientX);
            }}
            onPointerUp={() => {
              draggingSplitRef.current = false;
            }}
            title={t.splitDragHint}
          >
            {splitData && (
              <>
                {/* Right layer: Live Re-Encoded WebP/JPEG */}
                <img
                  src={splitData.compressedUrl}
                  alt={splitData.outputName}
                  draggable={false}
                  className="split-img"
                  style={
                    previewZoom === 2
                      ? {
                          width: '220%',
                          height: 'auto',
                          transform: `translate(${-previewPhoto.metrics.focalPoint.x * 100}%, ${-previewPhoto.metrics.focalPoint.y * 100}%)`,
                        }
                      : {
                          width: '100%',
                          height: '100%',
                          objectFit: 'contain',
                          left: 0,
                          top: 0,
                          transform: 'none',
                        }
                  }
                />

                {/* Left clipped layer: Uncompressed Original */}
                <img
                  src={splitData.originalUrl}
                  alt={previewPhoto.name}
                  draggable={false}
                  className="split-img"
                  style={{
                    ...(previewZoom === 2
                      ? {
                          width: '220%',
                          height: 'auto',
                          transform: `translate(${-previewPhoto.metrics.focalPoint.x * 100}%, ${-previewPhoto.metrics.focalPoint.y * 100}%)`,
                        }
                      : {
                          width: '100%',
                          height: '100%',
                          objectFit: 'contain',
                          left: 0,
                          top: 0,
                          transform: 'none',
                        }),
                    clipPath: `inset(0 ${100 - splitPct}% 0 0)`,
                  }}
                />
              </>
            )}

            {/* Vertical Hairline Split Handle */}
            <div className="split-divider" style={{ left: `${splitPct}%` }} aria-hidden="true">
              <div className="split-handle mono">⇄</div>
            </div>

            {/* Corner HUD Badges */}
            <div className="split-hud-left mono">
              <span>{t.splitOriginal}</span>
              <strong>{splitData ? formatBytes(splitData.metrics.originalBytes) : '…'}</strong>
            </div>
            <div className="split-hud-right mono">
              <span>
                {config.format === 'image/webp' ? 'WEBP' : 'JPEG'} Q{Math.round(config.quality * 100)}
              </span>
              <strong className="text-keep">
                {splitLoading || !splitData
                  ? '…'
                  : `${formatBytes(splitData.metrics.compressedBytes)} (-${splitData.metrics.savedPct}%)`}
              </strong>
              {splitData && <em className="split-psnr">PSNR {splitData.metrics.psnrDb} dB</em>}
            </div>
          </div>

          <div className="split-range-row mono">
            <span>{t.splitOriginal} (0%)</span>
            <input
              type="range"
              min={5}
              max={95}
              step={1}
              value={Math.round(splitPct)}
              onChange={(e) => setSplitPct(clampSplitPosition(Number(e.target.value)))}
              aria-label={t.splitDragHint}
            />
            <span>
              {t.splitCompressed} ({Math.round(splitPct)}%)
            </span>
          </div>
        </div>
      )}

      <div className="export-grid">
        {/* Left: Non-Destructive Cleanup Scripts & Direct Pick Export */}
        <div className="darkroom-card">
          <div className="card-head">
            <h3>{t.safeTriageCard}</h3>
            <div className="seg-group">
              <button
                type="button"
                className={`seg-btn mono ${scriptFormat === 'sh' ? 'active' : ''}`}
                onClick={() => setScriptFormat('sh')}
              >
                .sh
              </button>
              <button
                type="button"
                className={`seg-btn mono ${scriptFormat === 'bat' ? 'active' : ''}`}
                onClick={() => setScriptFormat('bat')}
              >
                .bat
              </button>
            </div>
          </div>
          <p className="card-desc">{t.safeTriageDesc}</p>

          <pre className="script-preview mono">{cleanupScript}</pre>

          <div className="card-actions">
            <button type="button" className="btn-ghost" onClick={() => handleDownloadScript('sh')}>
              <IconDownload className="icon-14" />
              <span>{t.downloadSh}</span>
            </button>
            <button type="button" className="btn-ghost" onClick={() => handleDownloadScript('bat')}>
              <IconDownload className="icon-14" />
              <span>{t.downloadBat}</span>
            </button>
          </div>

          <div className="card-divider" />

          <div className="card-actions">
            <button
              type="button"
              className="btn-ghost"
              disabled={busy !== 'idle'}
              onClick={handleOriginalZip}
            >
              <IconDownload className="icon-14" />
              <span>{t.exportOriginalZip}</span>
            </button>
            <button
              type="button"
              className="btn-ghost"
              disabled={busy !== 'idle'}
              onClick={handleSaveToFolder}
            >
              <IconFolder className="icon-14" />
              <span>{t.saveToFolder}</span>
            </button>
          </div>

          <div className="card-divider" />

          <div className="sidecar-catalog-block" data-testid="sidecar-catalog-block">
            <div className="sidecar-catalog-head">
              <div>
                <h4 className="sidecar-catalog-title">{t.sidecarCatalogTitle}</h4>
                <p className="card-desc">{t.sidecarCatalogDesc}</p>
              </div>
            </div>

            <div
              className="seg-group sidecar-format-group"
              role="group"
              aria-label={t.sidecarCatalogTitle}
              data-testid="sidecar-format-selector"
            >
              {(
                [
                  { id: 'lightroom', label: t.sidecarLightroomLabel },
                  { id: 'darktable', label: t.sidecarDarktableLabel },
                  { id: 'captureone', label: t.sidecarCaptureOneLabel },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`seg-btn mono ${sidecarFormat === opt.id ? 'active' : ''}`}
                  aria-pressed={sidecarFormat === opt.id}
                  data-testid={`sidecar-format-${opt.id}`}
                  onClick={() => setSidecarFormat(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {sidecarPreview && (
              <div className="sidecar-preview-wrap">
                <div className="sidecar-preview-bar mono">
                  <span>{t.sidecarPreviewCaption}</span>
                  <strong data-testid="sidecar-filename">{sidecarPreview.fileName}</strong>
                </div>
                <pre className="script-preview sidecar-preview mono" data-testid="sidecar-preview">
                  {sidecarPreview.content}
                </pre>
              </div>
            )}
          </div>

          <div className="card-actions">
            <button type="button" className="btn-ghost" data-testid="export-all-xmp" onClick={handleDownloadXmpZip}>
              <IconDownload className="icon-14" />
              <span>{t.sidecarExportAllAction(photos.length, sidecarFormatLabel)}</span>
            </button>
            <button type="button" className="btn-ghost" onClick={handleDownloadCsv}>
              <IconDownload className="icon-14" />
              <span>CSV</span>
            </button>
            <button type="button" className="btn-ghost" onClick={handleDownloadJson}>
              <IconDownload className="icon-14" />
              <span>JSON</span>
            </button>
          </div>
        </div>

        {/* Right: Smart Storage Slimmer */}
        <div className="darkroom-card">
          <div className="card-head">
            <h3>{t.slimmerCard}</h3>
            <span className="badge-crown mono">
              -{formatBytes(estimate.totalSavedBytes)} ({estimate.totalSavedPct}%)
            </span>
          </div>
          <p className="card-desc">{t.slimmerDesc}</p>

          <div className="slimmer-controls">
            <div className="ctrl-row">
              <label>{t.outputFormat}</label>
              <div className="seg-group">
                <button
                  type="button"
                  className={`seg-btn mono ${config.format === 'image/webp' ? 'active' : ''}`}
                  onClick={() => {
                    setConfig((c) => ({ ...c, format: 'image/webp' }));
                    setLiveResult(null);
                  }}
                >
                  WebP
                </button>
                <button
                  type="button"
                  className={`seg-btn mono ${config.format === 'image/jpeg' ? 'active' : ''}`}
                  onClick={() => {
                    setConfig((c) => ({ ...c, format: 'image/jpeg' }));
                    setLiveResult(null);
                  }}
                >
                  JPEG
                </button>
              </div>
            </div>

            <div className="ctrl-row">
              <label>
                {t.qualityLabel} <span className="mono">{Math.round(config.quality * 100)}%</span>
              </label>
              <input
                type="range"
                min={75}
                max={95}
                step={1}
                value={Math.round(config.quality * 100)}
                onChange={(e) => {
                  setConfig((c) => ({ ...c, quality: Number(e.target.value) / 100 }));
                  setLiveResult(null);
                }}
              />
            </div>

            <div className="ctrl-row">
              <label>{t.maxDimension}</label>
              <div className="seg-group">
                {[0, 4096, 2400].map((dim) => (
                  <button
                    key={dim}
                    type="button"
                    className={`seg-btn mono ${config.maxLongEdge === dim ? 'active' : ''}`}
                    onClick={() => {
                      setConfig((c) => ({ ...c, maxLongEdge: dim }));
                      setLiveResult(null);
                    }}
                  >
                    {dim === 0 ? t.originalDim : `${dim}px`}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Storage Audit Readout */}
          <div className="storage-audit-grid mono">
            <div className="audit-cell">
              <span>{t.origSize}</span>
              <strong>{formatBytes(estimate.totalOriginalBytes)}</strong>
            </div>
            <div className="audit-cell">
              <span>{t.reclaimedRejects}</span>
              <strong className="text-reject">-{formatBytes(estimate.rejectsReclaimedBytes)}</strong>
            </div>
            <div className="audit-cell">
              <span>{t.slimSize}</span>
              <strong className="text-keep">{formatBytes(estimate.slimmedPicksBytes)}</strong>
            </div>
            <div className="audit-cell">
              <span>{t.savedLabel}</span>
              <strong className="text-crown">
                {formatBytes(estimate.totalSavedBytes)} ({estimate.totalSavedPct}%)
              </strong>
            </div>
          </div>

          {liveResult && (
            <div className="live-bench-box mono">
              <div className="live-bench-head">
                <span>LIVE RAM RE-ENCODE VERIFIED</span>
                <strong className="text-keep">
                  {formatBytes(liveResult.totalOriginalBytes)} → {formatBytes(liveResult.totalSlimmedBytes)} (-
                  {liveResult.totalSavedPct}%)
                </strong>
              </div>
              {liveResult.items.slice(0, 4).map((item) => (
                <div key={item.photoId} className="live-bench-row">
                  <span>{item.outputName}</span>
                  <span>
                    {formatBytes(item.originalBytes)} → {formatBytes(item.slimmedBytes)} (-{item.savedPct}%)
                  </span>
                </div>
              ))}
            </div>
          )}

          <div className="card-actions">
            <button
              type="button"
              className="btn-ghost"
              disabled={busy !== 'idle'}
              onClick={handleBenchmark}
            >
              <span>{busy === 'bench' ? t.benchmarkRunning : t.runBenchmark}</span>
            </button>
            <button
              type="button"
              className="btn-amber"
              disabled={busy !== 'idle'}
              onClick={handleDownloadSlimZip}
            >
              <IconDownload className="icon-14" />
              <span>{busy === 'zip' ? t.exportingZip : t.downloadSlimZip}</span>
            </button>
          </div>

          {statusMessage && <p className="export-status mono">{statusMessage}</p>}
        </div>
      </div>
    </section>
  );
}
