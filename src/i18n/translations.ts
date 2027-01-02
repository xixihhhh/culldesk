export type Locale = 'en' | 'zh';

export interface Translations {
  brandName: string;
  brandSub: string;
  localBadge: string;
  viewGrid: string;
  viewCompare: string;
  viewExport: string;
  filterAll: string;
  filterPicks: string;
  filterRejects: string;
  filterCrowns: string;
  autoCull: string;
  openFolder: string;
  loadSamples: string;
  stacksTitle: string;
  compareStack: string;
  compareAll4: string;
  framesUnit: string;
  similarity: string;
  crownPick: string;
  crownWinner: string;
  pickAction: string;
  rejectAction: string;
  unflagAction: string;
  picked: string;
  rejected: string;
  unflagged: string;
  loupeToggle: string;
  afBoxToggle: string;
  syncLocked: string;
  snapSubject: string;
  zoomFit: string;
  inspectorScore: string;
  histogram: string;
  blownLabel: string;
  crushedLabel: string;
  meanLuma: string;
  opticalMetrics: string;
  subjectSharpness: string;
  edgeCrispness: string;
  microContrast: string;
  dynamicRange: string;
  exifTitle: string;
  camera: string;
  optics: string;
  resolution: string;
  fileSize: string;
  perceptualHash: string;
  focalTarget: string;
  focalPortrait: string;
  focalSubject: string;
  focalCenter: string;
  storageSummary: string;
  estSavings: string;
  dropHintTitle: string;
  dropHintSub: string;
  analyzingTitle: string;
  analyzingSub: string;
  exportTitle: string;
  exportSubtitle: string;
  safeTriageCard: string;
  safeTriageDesc: string;
  downloadSh: string;
  downloadBat: string;
  exportOriginalZip: string;
  saveToFolder: string;
  slimmerCard: string;
  slimmerDesc: string;
  outputFormat: string;
  qualityLabel: string;
  maxDimension: string;
  originalDim: string;
  runBenchmark: string;
  benchmarkRunning: string;
  downloadSlimZip: string;
  exportingZip: string;
  origSize: string;
  slimSize: string;
  savedLabel: string;
  reclaimedRejects: string;
  shortcutBar: string;
  issueLabels: Record<string, string>;
  exposureLabels: Record<string, string>;
  compareHint: string;
  noPhotosInFilter: string;
  resetFilter: string;
  demoNotice: string;
  installApp: string;
  installedApp: string;
  installGuideTitle: string;
  installGuideBody: string;
  blinkiesToggle: string;
  blinkiesLegend: string;
  exifSearchPlaceholder: string;
  allCameras: string;
  allLenses: string;
  allApertures: string;
  minRatingLabel: string;
  minSharpnessLabel: string;
  clearFilters: string;
  splitPreviewTitle: string;
  splitPreviewSub: string;
  splitOriginal: string;
  splitCompressed: string;
  splitDragHint: string;
  privacyPopoverTitle: string;
  privacyNoUpload: string;
  privacyExternalReqs: string;
  privacyObserverStatus: string;
  privacyObserverActive: string;
  privacyLocalAssets: string;
  privacyAirplaneTip: string;
  mobileNavStacks: string;
  mobileNavStage: string;
  mobileNavCompare: string;
  mobileNavInfo: string;
  mobileNavExport: string;
  webviewBannerLabel: string;
  webviewCopyLink: string;
  webviewCopied: string;
  webviewDismiss: string;
  webviewLinkCopiedToast: string;
  pasteLoadedToast: (count: number) => string;
  launchQueueLoadedToast: (count: number) => string;
  batchZipTitle: string;
  batchZipSubtitle: string;
  batchZipModeOriginal: string;
  batchZipModeSlimmed: string;
  batchZipIncludeXmp: string;
  batchZipIncludeManifest: string;
  batchZipAction: (count: number) => string;
  batchZipPacking: string;
  batchZipZeroDepTag: string;
  rawContainerLabel: string;
  sidecarCatalogTitle: string;
  sidecarCatalogDesc: string;
  sidecarLightroomLabel: string;
  sidecarDarktableLabel: string;
  sidecarCaptureOneLabel: string;
  sidecarExportAllAction: (count: number, label: string) => string;
  sidecarPreviewCaption: string;
  sidecarExportedStatus: (count: number, label: string) => string;
  batchZipIncludeSidecar: (ext: string) => string;
}

export const TRANSLATIONS: Record<Locale, Translations> = {
  en: {
    brandName: 'CullDesk',
    brandSub: 'LOCAL DARKROOM',
    localBadge: 'Local processing',
    viewGrid: 'Stacks',
    viewCompare: 'Compare Loupe',
    viewExport: 'Export & Slim',
    filterAll: 'All',
    filterPicks: 'Picks',
    filterRejects: 'Rejects',
    filterCrowns: 'Crowns',
    autoCull: 'Auto-Cull',
    openFolder: 'Open Folder',
    loadSamples: 'Demo Bursts',
    stacksTitle: 'BURST STACKS',
    compareStack: 'Compare',
    compareAll4: '200% Compare',
    framesUnit: 'shots',
    similarity: 'sim',
    crownPick: 'CROWN #1',
    crownWinner: 'Best Sharpness & Exposure in Stack',
    pickAction: 'Pick',
    rejectAction: 'Reject',
    unflagAction: 'Clear',
    picked: 'PICKED',
    rejected: 'REJECT',
    unflagged: 'UNFLAGGED',
    loupeToggle: 'Loupe',
    afBoxToggle: 'AF Zone',
    syncLocked: 'SYNC PAN LOCKED',
    snapSubject: 'Snap Eye',
    zoomFit: '100%',
    inspectorScore: 'CROWN PICK SCORE',
    histogram: 'HISTOGRAM · 256-BIN',
    blownLabel: 'Blown',
    crushedLabel: 'Crushed',
    meanLuma: 'Mean',
    opticalMetrics: 'OPTICAL TELEMETRY',
    subjectSharpness: 'Subject Sharpness (Laplacian)',
    edgeCrispness: 'Edge Crispness (Tenengrad)',
    microContrast: 'Micro-Contrast',
    dynamicRange: 'Exposure & Dynamic Range',
    exifTitle: 'EXIF & PERCEPTUAL HASH',
    camera: 'Camera',
    optics: 'Optics',
    resolution: 'Resolution',
    fileSize: 'File Size',
    perceptualHash: '64-bit dHash',
    focalTarget: 'AF Target',
    focalPortrait: 'Portrait Eye Zone',
    focalSubject: 'High-Detail Subject',
    focalCenter: 'Center Frame',
    storageSummary: 'SESSION TELEMETRY',
    estSavings: 'Est. Reclaimable',
    dropHintTitle: 'Drop Local Photo Folder — JPEG / PNG / WebP / HEIC / RAW (.ARW .CR2 .CR3 .NEF .RAF .DNG)',
    dropHintSub: 'Zero-WASM Camera RAW preview parser (TIFF + Canon CR3 ISOBMFF + Fuji RAF) + local WASM HEIC decoder + Web Worker sharpness engine — 100% RAM, zero cloud upload.',
    analyzingTitle: 'Analyzing Burst Stacks & Optical Sharpness…',
    analyzingSub: 'Computing 64-bit dHash, Laplacian variance, Tenengrad edges & exposure histograms locally',
    exportTitle: 'Non-Destructive Export & Smart Storage Slimmer',
    exportSubtitle: 'Never deletes original files. Export Picks as ZIP/folder, move rejects safely with an OS script, or slim oversized JPEGs to visually-lossless WebP.',
    safeTriageCard: 'Safe Reject-Bin Cleanup Scripts',
    safeTriageDesc: 'Moves rejected frames into ./_culldesk_rejects/ instead of permanent deletion. Run inside your photo folder.',
    downloadSh: 'Download move-rejects.sh (macOS/Linux)',
    downloadBat: 'Download move-rejects.bat (Windows)',
    exportOriginalZip: 'Export Picks (.zip)',
    saveToFolder: 'Save Picks to Local Folder',
    slimmerCard: 'Smart Storage Slimmer',
    slimmerDesc: 'Re-encodes Picked frames in local browser RAM using visually-lossless WebP/JPEG and reports exact bytes saved.',
    outputFormat: 'Format',
    qualityLabel: 'Visual Quality',
    maxDimension: 'Max Long Edge',
    originalDim: 'Original',
    runBenchmark: 'Measure Exact Local Compression',
    benchmarkRunning: 'Re-encoding in RAM…',
    downloadSlimZip: 'Export Slimmed Picks (.zip)',
    exportingZip: 'Packing ZIP…',
    origSize: 'Original Session',
    slimSize: 'Slimmed Picks',
    savedLabel: 'Total Saved',
    reclaimedRejects: 'From Rejects',
    shortcutBar: 'P Pick · X Reject · U Clear · H Blinkies · J/K or ←/→ Step · C Sync Loupe · Space 200% Loupe · 1–5 Stars',
    issueLabels: {
      'motion-blur': 'Motion Blur',
      'soft-focus': 'Soft Focus',
      overexposed: 'Overexposed',
      underexposed: 'Underexposed',
      'flat-contrast': 'Flat Contrast',
    },
    exposureLabels: {
      balanced: 'Balanced',
      overexposed: 'Overexposed',
      underexposed: 'Underexposed',
      clipped: 'Clipped',
    },
    compareHint: 'Drag any frame to pan all shots synchronously · Click focus point to lock eye alignment',
    noPhotosInFilter: 'No photos match this filter.',
    resetFilter: 'Show All Photos',
    demoNotice: 'Built-in 12-Shot Sample Gallery · Drop your own folder anytime',
    installApp: 'Install Offline App',
    installedApp: 'Offline Ready',
    installGuideTitle: 'Install CullDesk Offline Desktop App',
    installGuideBody: 'Service Worker cache is active. In Chrome/Edge click the install icon in the address bar; in Safari choose File → Add to Dock (or Share → Add to Home Screen) to launch 100% offline anytime.',
    blinkiesToggle: 'Blinkies',
    blinkiesLegend: 'CLIPPING · ≥252 HI · ≤3 SH',
    exifSearchPlaceholder: 'Search filename, camera, lens, issue…',
    allCameras: 'All Cameras',
    allLenses: 'All Lenses',
    allApertures: 'All f/',
    minRatingLabel: 'Min ★',
    minSharpnessLabel: 'Sharp ≥',
    clearFilters: 'Clear',
    splitPreviewTitle: 'Interactive 200% Before / After Slimmer Preview',
    splitPreviewSub: 'Drag the hairline split bar to inspect live RAM-encoded WebP/JPEG fidelity at 200% before batch exporting.',
    splitOriginal: 'ORIGINAL',
    splitCompressed: 'SLIMMED',
    splitDragHint: 'Drag divider to compare',
    privacyPopoverTitle: 'Browser network activity',
    privacyNoUpload: 'No online upload observed',
    privacyExternalReqs: 'External requests observed: ',
    privacyObserverStatus: 'Source',
    privacyObserverActive: 'Browser resources',
    privacyLocalAssets: 'Same-Origin Local Loads',
    privacyAirplaneTip:
      'Files are processed locally. This count covers cross-origin resources reported by the browser. It cannot measure upload traffic. Try going offline after loading the app.',
    mobileNavStacks: 'Stacks',
    mobileNavStage: 'Stage',
    mobileNavCompare: 'Loupe',
    mobileNavInfo: 'Info',
    mobileNavExport: 'Export',
    webviewBannerLabel: 'In-App Browser Notice',
    webviewCopyLink: 'Copy Link',
    webviewCopied: 'Copied',
    webviewDismiss: 'Dismiss browser notice',
    webviewLinkCopiedToast: 'Link copied — paste into your system browser',
    pasteLoadedToast: (count: number) =>
      `Pasted ${count} clipboard image${count === 1 ? '' : 's'} into light-table (RAM only)`,
    launchQueueLoadedToast: (count: number) =>
      `Opened ${count} photo${count === 1 ? '' : 's'} via PWA File Handler (RAM only)`,
    batchZipTitle: '1-Click Picked Batch ZIP Export',
    batchZipSubtitle:
      'Zero-dependency local ZIP packager bundling all Picked photos (Original files or Slimmed WebP/JPEG) + Lightroom / Darktable .xmp or Capture One .cos sidecars + cull-manifest.json.',
    batchZipModeOriginal: 'Original Files',
    batchZipModeSlimmed: 'Slimmed WebP / JPEG',
    batchZipIncludeXmp: 'Catalog sidecars (.xmp / .cos)',
    batchZipIncludeManifest: 'cull-manifest.json',
    batchZipAction: (count: number) => `Export Picked Batch ZIP (${count})`,
    batchZipPacking: 'Packing Picked ZIP in RAM…',
    batchZipZeroDepTag: 'ZERO-DEP LOCAL ZIP',
    rawContainerLabel: 'Camera RAW',
    sidecarCatalogTitle: 'Catalog Sidecar Format',
    sidecarCatalogDesc:
      'Export star ratings, Picks/Rejects, and color labels with 1:1 original RAW filenames for Lightroom Classic, Darktable, or Capture One.',
    sidecarLightroomLabel: 'Lightroom Classic .xmp',
    sidecarDarktableLabel: 'Darktable .xmp',
    sidecarCaptureOneLabel: 'Capture One .cos',
    sidecarExportAllAction: (count: number, label: string) => `Export All ${count} (${label})`,
    sidecarPreviewCaption: 'Live sidecar preview',
    sidecarExportedStatus: (count: number, label: string) =>
      `Exported ${count} ${label} sidecar files.`,
    batchZipIncludeSidecar: (ext: string) => `Catalog sidecars (${ext})`,
  },
  zh: {
    brandName: 'CullDesk 挑片台',
    brandSub: '本地暗房',
    localBadge: '本地处理',
    viewGrid: '连拍组',
    viewCompare: '同步放大镜',
    viewExport: '导出与瘦身',
    filterAll: '全部',
    filterPicks: '精选',
    filterRejects: '淘汰',
    filterCrowns: '最佳',
    autoCull: '一键自动挑片',
    openFolder: '打开本地目录',
    loadSamples: '示例连拍',
    stacksTitle: '连拍分组',
    compareStack: '对比',
    compareAll4: '200% 同步对比',
    framesUnit: '张',
    similarity: '相似',
    crownPick: '组内最佳',
    crownWinner: '本组锐度与曝光综合第一',
    pickAction: '保留',
    rejectAction: '淘汰',
    unflagAction: '取消',
    picked: '已保留',
    rejected: '已淘汰',
    unflagged: '待定',
    loupeToggle: '放大镜',
    afBoxToggle: '对焦区',
    syncLocked: '多图同步锁定',
    snapSubject: '定位眼部',
    zoomFit: '100%',
    inspectorScore: '综合挑片评分',
    histogram: '直方图 · 256 级亮度',
    blownLabel: '高光溢出',
    crushedLabel: '暗部死黑',
    meanLuma: '均值',
    opticalMetrics: '光学锐度遥测',
    subjectSharpness: '主体锐度 (Laplacian)',
    edgeCrispness: '边缘清晰度 (Tenengrad)',
    microContrast: '微反差质感',
    dynamicRange: '曝光与动态范围',
    exifTitle: 'EXIF 与感知指纹',
    camera: '机身',
    optics: '参数',
    resolution: '分辨率',
    fileSize: '体积',
    perceptualHash: '64位 dHash',
    focalTarget: '检测焦点',
    focalPortrait: '人像眼部区域',
    focalSubject: '高细节主体区',
    focalCenter: '画面中心区',
    storageSummary: '本次挑片统计',
    estSavings: '预计可释放',
    dropHintTitle: '拖入本地照片文件夹 · JPEG / PNG / WebP / HEIC / 相机 RAW (.ARW .CR2 .CR3 .NEF .RAF .DNG)',
    dropHintSub: '零 WASM 极速相机 RAW 内嵌预览解析（TIFF + 佳能 CR3 ISOBMFF + 富士 RAF）+ 本地 HEIC 解码 + Web Worker 锐度评估，100% 本地内存运行，绝不上传原图。',
    analyzingTitle: '正在本地聚类连拍与计算光学锐度…',
    analyzingSub: '正在计算 64 位 dHash、拉普拉斯方差、Sobel 边缘清晰度与直方图',
    exportTitle: '无损安全导出与智能体积瘦身',
    exportSubtitle: '绝不直接删除原图。支持打包精选 ZIP、生成系统安全移出废片脚本，或将大体积照片无损瘦身为 WebP。',
    safeTriageCard: '安全淘汰回收脚本（不删除原图）',
    safeTriageDesc: '将标记淘汰的照片安全移动到 ./_culldesk_rejects/ 目录，复查无误后再手动清理。',
    downloadSh: '下载 move-rejects.sh (macOS / Linux)',
    downloadBat: '下载 move-rejects.bat (Windows)',
    exportOriginalZip: '打包精选原图 (.zip)',
    saveToFolder: '直接写入本地文件夹',
    slimmerCard: '智能无损存储瘦身',
    slimmerDesc: '在本地浏览器内存将精选照片重编码为视觉无损 WebP/JPEG，精确计算释放的 MB 与压缩比。',
    outputFormat: '输出格式',
    qualityLabel: '视觉画质',
    maxDimension: '长边限制',
    originalDim: '保持原尺寸',
    runBenchmark: '实测本地压缩节省体积',
    benchmarkRunning: '正在本地重编码…',
    downloadSlimZip: '导出瘦身精选包 (.zip)',
    exportingZip: '正在打包 ZIP…',
    origSize: '原始总占用',
    slimSize: '瘦身后精选',
    savedLabel: '总计节省',
    reclaimedRejects: '淘汰释放',
    shortcutBar: 'P 保留 · X 淘汰 · U 取消 · H 曝光斑马纹 · J/K 或 ←/→ 切换 · C 同步对比 · Space 放大镜 · 1–5 星级',
    issueLabels: {
      'motion-blur': '运动模糊',
      'soft-focus': '跑焦发虚',
      overexposed: '高光过曝',
      underexposed: '严重欠曝',
      'flat-contrast': '反差偏灰',
    },
    exposureLabels: {
      balanced: '曝光均衡',
      overexposed: '高光过曝',
      underexposed: '暗部欠曝',
      clipped: '局部溢出',
    },
    compareHint: '拖动任意画面即可 60fps 同步平移所有连拍 · 点击任意处锁定对焦点',
    noPhotosInFilter: '当前筛选条件下暂无照片。',
    resetFilter: '查看全部照片',
    demoNotice: '内置 12 张多场景连拍示例 · 随时拖入你的本地文件夹',
    installApp: '安装离线桌面版',
    installedApp: '已离线就绪',
    installGuideTitle: '安装 CullDesk 离线桌面版',
    installGuideBody: '离线缓存引擎（Service Worker）已启用。Chrome / Edge 点击地址栏右侧安装图标即可安装；Safari 点击「文件 → 添加到程序坞」或「分享 → 添加到主屏幕」，断网也可秒开。',
    blinkiesToggle: '溢出斑马纹',
    blinkiesLegend: '溢出警示 · ≥252 高光 · ≤3 死黑',
    exifSearchPlaceholder: '搜索文件名、机身、镜头、问题标签…',
    allCameras: '全部机身',
    allLenses: '全部镜头',
    allApertures: '全部光圈',
    minRatingLabel: '星级',
    minSharpnessLabel: '锐度 ≥',
    clearFilters: '重置',
    splitPreviewTitle: '200% 无损压缩前后实时分屏对比',
    splitPreviewSub: '拖动中线实时放大 200% 检查本地内存重编码后的 WebP/JPEG 细节保真度与体积节省。',
    splitOriginal: '原图',
    splitCompressed: '瘦身后',
    splitDragHint: '拖动分屏线对比画质',
    privacyPopoverTitle: '浏览器网络记录',
    privacyNoUpload: '未观测到联网上传',
    privacyExternalReqs: '浏览器观测到的外部请求：',
    privacyObserverStatus: '数据来源',
    privacyObserverActive: '浏览器资源记录',
    privacyLocalAssets: '同源本地资源加载',
    privacyAirplaneTip:
      '文件在本机处理。这里仅统计浏览器记录的外部资源请求，无法测量上传流量。可在页面加载后断网试用。',
    mobileNavStacks: '连拍组',
    mobileNavStage: '挑片台',
    mobileNavCompare: '对比',
    mobileNavInfo: '指标',
    mobileNavExport: '导出',
    webviewBannerLabel: '内置浏览器提示',
    webviewCopyLink: '复制链接',
    webviewCopied: '已复制',
    webviewDismiss: '关闭提示',
    webviewLinkCopiedToast: '链接已复制，请粘贴到系统浏览器打开',
    pasteLoadedToast: (count: number) =>
      `已从剪贴板导入 ${count} 张图片到挑片台（仅本地内存）`,
    launchQueueLoadedToast: (count: number) =>
      `已通过系统文件关联打开 ${count} 张本地照片（零上传）`,
    batchZipTitle: '一键打包入选照片 (.zip)',
    batchZipSubtitle:
      '零依赖纯本地 ZIP 打包引擎：一键将全部入选照片（支持保留原图/RAW 或导出无损瘦身 WebP/JPEG）+ Lightroom / Darktable .xmp 或 Capture One .cos 附属文件 + cull-manifest.json 清单打成单个压缩包下载。',
    batchZipModeOriginal: '保留原文件 (含 RAW)',
    batchZipModeSlimmed: '无损瘦身 WebP / JPEG',
    batchZipIncludeXmp: '附带图库旁车 (.xmp / .cos)',
    batchZipIncludeManifest: '附带 cull-manifest.json',
    batchZipAction: (count: number) => `一键打包入选照片 (${count} 张) .zip`,
    batchZipPacking: '正在本地内存打包 ZIP…',
    batchZipZeroDepTag: '零依赖本地 ZIP',
    rawContainerLabel: '相机 RAW',
    sidecarCatalogTitle: '图库旁车导出格式',
    sidecarCatalogDesc:
      '按原片文件名 1:1 对应导出星级、保留/淘汰与色标，支持 Lightroom Classic、Darktable 与 Capture One。',
    sidecarLightroomLabel: 'Lightroom Classic .xmp',
    sidecarDarktableLabel: 'Darktable .xmp',
    sidecarCaptureOneLabel: 'Capture One .cos',
    sidecarExportAllAction: (count: number, label: string) => `导出全部 ${count} 份 (${label})`,
    sidecarPreviewCaption: '实时旁车预览',
    sidecarExportedStatus: (count: number, label: string) =>
      `已导出 ${count} 份 ${label} 旁车文件包。`,
    batchZipIncludeSidecar: (ext: string) => `附带旁车文件 (${ext})`,
  },
};
