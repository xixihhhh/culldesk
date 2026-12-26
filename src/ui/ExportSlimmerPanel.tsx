import { useMemo, useState } from 'react';
import {
  generateAuditCsv,
  generateAuditJson,
  generateLightroomXmp,
  getXmpSidecarName,
} from '../engine/export-formats';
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
  runLiveSlimmerBenchmark,
  savePicksToLocalFolder,
  triggerDownloadBlob,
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
  const [config, setConfig] = useState<SlimmerConfig>({
    format: 'image/webp',
    quality: 0.88,
    maxLongEdge: 0,
  });
  const [busy, setBusy] = useState<'idle' | 'bench' | 'zip' | 'origZip' | 'folder'>('idle');
  const [liveResult, setLiveResult] = useState<{
    items: SlimmerResultItem[];
    totalOriginalBytes: number;
    totalSlimmedBytes: number;
    totalSavedBytes: number;
    totalSavedPct: number;
  } | null>(null);
  const [statusMessage, setStatusMessage] = useState<string>('');

  const rejectedPhotos = useMemo(() => photos.filter((p) => p.flag === 'reject'), [photos]);
  const pickedPhotos = useMemo(() => photos.filter((p) => p.flag === 'pick'), [photos]);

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

  const handleDownloadXmpZip = () => {
    const encoder = new TextEncoder();
    const entries = photos.map((p) => ({
      name: getXmpSidecarName(p.name),
      bytes: encoder.encode(generateLightroomXmp(p)),
    }));
    if (entries.length > 0) {
      downloadFilesAsZip(entries, 'culldesk-lightroom-xmp.zip');
      setStatusMessage(
        locale === 'zh'
          ? `已导出 ${entries.length} 个 Lightroom / Capture One 兼容 .xmp 附属文件包。`
          : `Exported ${entries.length} Lightroom / Bridge .xmp sidecars.`,
      );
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

          <div className="card-actions">
            <button type="button" className="btn-ghost" onClick={handleDownloadXmpZip}>
              <IconDownload className="icon-14" />
              <span>{locale === 'zh' ? '导出 Lightroom .xmp 附属包' : 'Lightroom .xmp Sidecars (.zip)'}</span>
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
