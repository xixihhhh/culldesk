<div align="center">

<h1>CullDesk 挑片台</h1>
<p><strong>100% 本地离线 AI 连拍挑片器 · 200% 多图同步眼部放大镜 · 无损存储瘦身工具</strong></p>

<p>
  <a href="https://xixihhhh.github.io/culldesk/?lang=zh"><strong>立即打开在线离线版（零上传）</strong></a> ·
  <a href="./README.md"><strong>English Docs</strong></a> ·
  <a href="#命令行用法-cli"><strong>CLI 批量扫描</strong></a> ·
  <a href="#本地计算机视觉引擎"><strong>算法原理</strong></a>
</p>

<p>
  <a href="https://github.com/xixihhhh/culldesk/actions/workflows/ci.yml"><img src="https://github.com/xixihhhh/culldesk/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-22C55E.svg" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/privacy-100%25%20本地内存%20·%20零云端上传-18181B.svg" alt="Zero Upload" />
  <img src="https://img.shields.io/badge/node-%3E%3D20-18181B.svg" alt="Node 20+" />
</p>

</div>

---

**CullDesk（挑片台）** 是一款完全免费、开源、**可安装为本地离线桌面应用（PWA）**且**绝不上传任何私密照片到云端**的连拍挑片工具，定位为 **AfterShoot（$120/年）** 与 **Narrative Select（$180/年）** 的零成本开源平替。

直接将旅行/人像照片文件夹（含 **相机 RAW `.ARW`/`.CR2`/`.CR3`/`.NEF`/`.RAF`/`.DNG`/`.ORF`/`.RW2`/`.PEF`** 零 WASM 秒解、**iPhone `.HEIC` / `.HEIF`** 本地 WASM 解码，以及 JPEG、PNG、WebP、AVIF）拖入浏览器（全部运算均在浏览器内存 + Web Worker 完成），或在终端运行 `npx -y --package https://github.com/xixihhhh/culldesk/releases/download/v0.6.0/culldesk-0.6.0.tgz culldesk scan ./trip-photos/`，即可自动将连拍照片折叠为**连拍分组（Burst Stacks）**、通过光学锐度算法自动评选每组**最佳精选（Crown Pick #1）**、使用 **200% / 400% 多图同步眼部放大镜** 与 **实时曝光溢出斑马纹（`H`）** 0.5 秒揪出闭眼、跑焦与过曝，点击顶栏查看浏览器观测到的外部请求次数，按 **EXIF 机身/镜头/光圈/锐度** 精准筛选，并一键将全部入选照片（原图/RAW 或无损瘦身 WebP/JPEG）+ **Lightroom Classic `.xmp` / Darktable `.xmp` / Capture One `.cos`** 旁车文件 + `cull-manifest.json` 打包为单个 `.zip` 下载。

## v0.6.0 佳能 `.CR3` RAW 预览与多图库旁车导出

- **纯 TypeScript 相机 RAW 内嵌预览解析引擎升级（`src/engine/raw-preview.ts`）**：零外部运行依赖、零 WASM，新增 **佳能 `.CR3` ISOBMFF** 容器递归解析（`ftyp` `crx ` / `moov` / `uuid` / `PRVW` / `THMB` / `CMT1` / `CMT2` / `trak` 偏移表 + 安全 `mdat` 扫描），并同步支持 **奥林巴斯 `.ORF` / 松下 `.RW2` / 宾得 `.PEF`** 与 **`.ARW` / `.CR2` / `.NEF` / `.RAF` / `.DNG`**。严格校验 JPEG SOI（`0xFFD8`）与 EOI（`0xFFD9`）边界，自动挑选最大有效内嵌预览，保留原 RAW 文件名 1:1 对应导出旁车与清理脚本。
- **多图库旁车导出（Lightroom Classic `.xmp` · Darktable `.xmp` · Capture One `.cos`）**：在「导出与瘦身」界面支持切换三种图库旁车格式并实时预览输出 XML/COS，同时 CLI 支持 `--sidecar-format lightroom|darktable|captureone`，自动映射保留/淘汰、星级与色标。

```sh
# 批量扫描 RAW 文件夹并按目标图库导出 Darktable .xmp 或 Capture One .cos 旁车
npx -y --package https://github.com/xixihhhh/culldesk/releases/download/v0.6.0/culldesk-0.6.0.tgz culldesk scan ./raw-shoot --sidecar-format darktable --xmp-dir ./darktable-sidecars
npx -y --package https://github.com/xixihhhh/culldesk/releases/download/v0.6.0/culldesk-0.6.0.tgz culldesk scan ./raw-shoot --sidecar-format captureone --xmp-dir ./captureone-cos
```

## v0.5.0 多机位校时与星级色标

在连拍分组的「参数」里为每台相机设置校时秒数，快 30 秒填 `-30`，再点「校时分组」。同型号机身有 EXIF 序列号时可分别调整。不同机位的照片校正后相差 1 秒以内，即使视角不同也可以合并挑片。时间支持毫秒与 EXIF 时区，缺少拍摄时间的图片保留文件时间。校时不会改写照片。

在检查面板点星级、选色标。可让色标跟随标记，或指定红、黄、绿、蓝、紫、无色标。到「导出」下载所有照片的 XMP 压缩包。按 [Adobe XMP 规范](https://developer.adobe.com/xmp/docs/xmp-namespaces/xmp/)，淘汰片的星级值为 `-1`。同名文件分目录保留，请先备份现有编辑，再将同名 XMP 与对应原片放在一起，在应用内读取元数据。[Capture One 的元数据设置](https://support.captureone.com/hc/en-us/articles/360002544898-Metadata-in-XMP-sidecar-files) 和色标名称会影响读取结果。

```sh
# 先从 JSON 查看机位名，再按各自偏差导出。已有同名 XMP 时停止写入。
culldesk scan ./photos --format json
culldesk scan ./photos --camera-offset "Demo Lab#CAM1=0" --camera-offset "Demo Lab#CAM2=-30" \
  --sync-window 1 --pick-rating 4 --pick-color Blue --xmp-dir ./sidecars
```

## v0.4.0 核心升级亮点

- **零 WASM 相机 RAW 内嵌预览解析引擎（`src/engine/raw-preview.ts`）**：纯 TypeScript 二进制解析器，无需加载庞大 WASM，`<10ms` 极速提取 **Sony `.ARW` / Canon `.CR2` / Nikon `.NEF` / Adobe·Leica `.DNG`**（TIFF IFD/SubIFD + `0xFFD8..0xFFD9` 最大帧回退扫描）及 **富士 `.RAF`**（文件头 84..91 字节偏移）的最大全尺寸内嵌 JPEG 预览与完整 EXIF（机身/镜头/焦段/光圈/快门/ISO/方向）。卡片自动展示清晰 **`RAW`** 徽章，完整支持连拍聚类、锐度评分、200% 同步眼部放大镜与 EXIF 筛选。
- **一键打包入选照片 `.zip`（`src/engine/zip-export.ts`）**：零依赖纯本地 PKWARE ZIP 生成器，支持自由选择 **保留原文件（含 RAW）** 或 **无损瘦身 WebP/JPEG**，同步自动打包 **Adobe Lightroom `.xmp` 附属文件** 与 **`cull-manifest.json`** 清单。
- **PWA 系统文件关联、剪贴板粘贴与内置浏览器提示**：`manifest.webmanifest` 已注册 `.arw`/`.cr2`/`.nef`/`.raf`/`.dng`/`.heic` 文件处理与 `window.launchQueue`，支持全局 `Ctrl+V / Cmd+V` 贴图及微信/小红书内置浏览器引导条。

### 实机演示 — 200% 同步眼部放大镜、曝光斑马纹（`H`）与 `P/X` 极速挑片

![CullDesk v0.2.0 实机交互演示](docs/assets/demo.gif)

### 200% 多图同步眼部放大镜、曝光斑马纹与 EXIF 筛选栏

![CullDesk 200% 同步眼部放大对比](docs/assets/culldesk-compare-loupe.png)

### 连拍分组视图、AF 焦点框与 256 级直方图

![CullDesk 连拍分组与光学遥测](docs/assets/culldesk-stacks-darkroom.png)

### 简体中文界面与画廊浅色模式（`#F7F6F2`）

![CullDesk 简体中文与画廊浅色主题](docs/assets/culldesk-zh-light.png)

---

## 核心特性

### 1. 本地计算机视觉引擎（纯 TypeScript + Web Worker）
- **64 位感知哈希连拍聚类（`src/engine/burst.ts`）**：融合 64 位差值感知哈希（`dHash`）、48 维 RGB 颜色直方图余弦相似度以及 EXIF 拍摄时间 / 文件修改时间邻近度，自动将连续连拍（如几秒内连拍 4–12 张）折叠为可展开的 **Burst Stacks 连拍组**。
- **多维度光学锐度与曝光评分（`src/engine/quality.ts`）**：
  - **全局 + 人像/主体加权拉普拉斯方差（Laplacian Variance）**，结合方向性运动模糊阻尼算法，数学级精准区分合焦锐利片、手持机震拖影与浅景深跑焦片。
  - **Tenengrad（Sobel 梯度）边缘清晰度 + 微反差**：结合肤色与三分构图上移眼部加权区域，优先保障人像眼睛清晰。
  - **256 级直方图与动态范围审计**：精确统计高光溢出占比（`%`）、暗部死黑占比（`%`）与均值亮度，自动拦截过曝/欠曝废片。
  - **综合挑片评分（0–100）**：为每个连拍组自动戴上 **Crown Pick #1** 皇冠标记。
- **零依赖 EXIF 解析与 iPhone `.HEIC`/`.HEIF` 本地解码（`src/engine/exif.ts`、`src/engine/heic.ts`）**：原生解析 JPEG APP1 TIFF、PNG `IHDR` 与 iPhone HEIC/HEIF 内嵌 `Exif` 机身/镜头/参数，并通过本地打包、按需懒加载的纯本地 WASM `libheif-js` 解码 `.HEIC`/`.HEIF`（零外部 CDN），遇到不兼容变体自动给出清晰本地转换提示。

### 2. 200% 同步眼部放大镜、曝光斑马纹（`H`）与 EXIF 筛选栏
- 同屏并排对比 2–4 张同组连拍；在任意一张图上拖动或点击，所有对比画面以 **60fps 亚像素级同步平移/缩放** 到完全一致的坐标位置。
- **实时曝光溢出斑马纹（Blinkies，快捷键 `H`）**：像素级朱红高亮溢出（`>=252`）与钢蓝死黑警示（`<=3`），在单图视图与 200% 多图同步放大镜下像素级锁同步。
- **EXIF 筛选与搜索栏**：按文件名/问题关键词、相机机身、镜头、光圈、标记状态（精选/淘汰/待定/最佳）、星级（`1–5★`）与最低锐度阈值秒速筛选大片库。
- **可安装离线桌面版（PWA）**：内置 Cache-First Service Worker（`sw.js`），点击顶栏「安装离线桌面版」即可断网独立运行。
- 严格遵循 **Leica / Capture One 中性暗房** 色彩规范（默认纯中性炭黑 `#0B0B0C`，支持画廊纸白 `#F7F6F2` 切换），绝无偏蓝/偏紫干扰色污染照片判断。

### 3. 60fps 键盘极速挑片 & 无损安全导出
完整兼容 Lightroom / Photo Mechanic 挑片快捷键：

| 快捷键 | 功能 |
| --- | --- |
| `P` | 标记 **保留 / Pick**（翠绿 `#22C55E`） |
| `X` | 标记 **淘汰 / Reject**（朱红 `#EF4444`） |
| `U` | 清除标记 |
| `J` / `→` | 下一张 |
| `K` / `←` | 上一张 |
| `C` | 切换当前连拍组 **200% 同步放大镜对比** |
| `H` | 开关 **曝光溢出斑马纹**（`>=252` 朱红高光 / `<=3` 钢蓝死黑） |
| `Space` | 单图 200% 放大镜开关 |
| `1` – `5` | 打 1–5 星级（`0` 清除） |
| `G` / `E` | 切换 **连拍组视图** / **导出与瘦身面板** |

- **绝不删原图 · 多格式专业导出**：支持打包精选 `.zip`、通过 File System Access API 直写本地文件夹、导出 **Adobe Lightroom / Capture One 兼容 `.xmp` 附属文件包**、导出 **Excel 兼容 CSV / 结构化 JSON 审计报告**，或一键生成 `move-rejects.sh`（macOS/Linux）/ `move-rejects.bat`（Windows）安全移出脚本（仅移动到 `./_culldesk_rejects/`）。
- **实时聚类调参 & 快捷键速查**：内置「人像/宠物 · 街拍抓拍 · 风光建筑」预设及实时 `dHash` 容差 / 时间窗 / 自动淘汰阈值滑块，`?` 一键呼出快捷键速查面板，偏好自动保存在本地 `localStorage`。
- **200% 交互式前后分屏智能瘦身**：在本地浏览器内存中将超大 JPEG 重编码为视觉无损 WebP/JPEG，批量导出前支持拖动分屏线 **200% 实机对比原图与压缩图细节 + PSNR (dB)**，精确测算节省的 **MB 与百分比**。

---

## 命令行用法（CLI）

需要 Node.js >= 20：

```bash
# 扫描本地照片文件夹（支持 JPEG / PNG / 相机 RAW 含 .CR3），自动聚类连拍、计算锐度曝光并输出中文报告
npx -y --package https://github.com/xixihhhh/culldesk/releases/download/v0.6.0/culldesk-0.6.0.tgz culldesk scan ./trip-photos/ --lang zh

# 一键生成 12 张 3 组连拍示例 JPEG 并立即体验 CLI 扫描
npx -y --package https://github.com/xixihhhh/culldesk/releases/download/v0.6.0/culldesk-0.6.0.tgz culldesk demo ./sample-trip
npx -y --package https://github.com/xixihhhh/culldesk/releases/download/v0.6.0/culldesk-0.6.0.tgz culldesk scan ./sample-trip --lang zh

# 导出 Lightroom Classic .xmp / Darktable .xmp / Capture One .cos 旁车文件
npx -y --package https://github.com/xixihhhh/culldesk/releases/download/v0.6.0/culldesk-0.6.0.tgz culldesk scan ./trip-photos/ --sidecar-format lightroom --xmp-dir ./sidecars-lr
npx -y --package https://github.com/xixihhhh/culldesk/releases/download/v0.6.0/culldesk-0.6.0.tgz culldesk scan ./trip-photos/ --sidecar-format darktable --xmp-dir ./sidecars-dt
npx -y --package https://github.com/xixihhhh/culldesk/releases/download/v0.6.0/culldesk-0.6.0.tgz culldesk scan ./trip-photos/ --sidecar-format captureone --xmp-dir ./sidecars-c1

# 导出结构化 JSON 报告并生成安全移出废片脚本
npx -y --package https://github.com/xixihhhh/culldesk/releases/download/v0.6.0/culldesk-0.6.0.tgz culldesk scan ./trip-photos/ --json ./audit.json --generate-script ./move-rejects.sh

# 预览模式（dry-run）：查看将移入淘汰回收目录的文件清单但不改动磁盘
npx -y --package https://github.com/xixihhhh/culldesk/releases/download/v0.6.0/culldesk-0.6.0.tgz culldesk scan ./trip-photos/ --move-rejects ./trip-photos/_culldesk_rejects --dry-run

# 执行非破坏性安全移出（所有组内最佳精选保留在原目录）
npx -y --package https://github.com/xixihhhh/culldesk/releases/download/v0.6.0/culldesk-0.6.0.tgz culldesk scan ./trip-photos/ --move-rejects ./trip-photos/_culldesk_rejects
```

---

## 本地开发与验证

```bash
git clone https://github.com/xixihhhh/culldesk.git
cd culldesk
npm install

npm run dev        # 启动本地暗房开发服务器
npm run typecheck  # 严格 TypeScript 类型检查
npm run build      # 构建 CLI (dist/) + 静态离线 Web 应用 (docs/)
npm test           # 运行全部 108 项 Vitest 单元测试与 CLI 集成测试
```

## 开源协议

[MIT](./LICENSE) © 2026 xixihhhh
