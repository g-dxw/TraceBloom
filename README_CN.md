<h1 align="center">TraceBloom · 最美轨迹</h1>

<p align="center">
  <strong>把走过的路，留成一张海报。</strong>
</p>

<p align="center">
  徒步 · 骑行 · 城市漫游 · 旅行纪念
</p>

<p align="center">
  <a href="README.md">English</a> · <strong>简体中文</strong>
</p>

<p align="center">
  <a href="https://trace-bloom.cqaiclub.online">在线体验</a> ·
  <a href="#导出案例">导出案例</a> ·
  <a href="#功能">功能</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#本地开发">本地开发</a> ·
  <a href="#部署">部署</a>
</p>

TraceBloom 是一个在浏览器中制作轨迹海报与立体相框的工具。导入自己的 GPX、TCX、KML 或 KMZ 文件，搭配地图、照片、等高线和主题配色，把一次活动变成可以分享、打印和收藏的作品。

无需注册账号。内置鼓浪屿示例轨迹，打开编辑器就能开始尝试。

## 导出案例

以下均为实际导出作品，点击图片可查看大图。

| 重庆 · 渝中区17门9开8闭 | 江津 · 红岩硐寨群环线 | 江津 · 红岩硐寨群环线 | 南川 · 金山湖环线 |
| :---: | :---: | :---: | :---: |
| <a href="docs/assets/examples/chongqing-yuzhong-dark.webp"><img src="docs/assets/examples/chongqing-yuzhong-dark.webp" alt="重庆渝中区17门9开8闭，深色矢量地图与橙色路线平面海报" width="190" /></a> | <a href="docs/assets/examples/jiangjin-hongyandongzhai-photo.webp"><img src="docs/assets/examples/jiangjin-hongyandongzhai-photo.webp" alt="江津红岩硐寨群环线，照片背景与橙色路线海报" width="190" /></a> | <a href="docs/assets/examples/jiangjin-hongyandongzhai-contours.webp"><img src="docs/assets/examples/jiangjin-hongyandongzhai-contours.webp" alt="江津红岩硐寨群环线，橙色等高线与地形阴影海报" width="190" /></a> | <a href="docs/assets/examples/nanchuan-jinshan-lake.webp"><img src="docs/assets/examples/nanchuan-jinshan-lake.webp" alt="南川金山湖环线，浅色地图与橙色路线海报" width="190" /></a> |
| 深色矢量地图 · 橙色路线 | 照片背景 · 橙色路线 | 橙色等高线 · 地形阴影 | 浅色地图 · 橙色路线 |

| 厦门 · 鼓浪屿 | 厦门 · 鼓浪屿 | 厦门 · 鼓浪屿 | 重庆 · 渝中区 |
| :---: | :---: | :---: | :---: |
| <a href="docs/assets/examples/gulangyu-dark.webp"><img src="docs/assets/examples/gulangyu-dark.webp" alt="厦门鼓浪屿，深色矢量地图与白色路线海报" width="190" /></a> | <a href="docs/assets/examples/xiamen-gulangyu-satellite.webp"><img src="docs/assets/examples/xiamen-gulangyu-satellite.webp" alt="厦门鼓浪屿，卫星底图与白色路线海报" width="190" /></a> | <a href="docs/assets/examples/gulangyu-lavender.webp"><img src="docs/assets/examples/gulangyu-lavender.webp" alt="厦门鼓浪屿，浅紫配色轨迹海报" width="190" /></a> | <a href="docs/assets/examples/chongqing-yuzhong-frame.webp"><img src="docs/assets/examples/chongqing-yuzhong-frame.webp" alt="重庆渝中区，深色地图与黑色立体相框" width="190" /></a> |
| 深色矢量地图 · 白色路线 | 卫星底图 · 白色路线 | 浅紫配色 | 立体相框 |

仓库内使用压缩后的 WebP 预览，保留原图比例与完整画面。打印请使用编辑器导出的原始 PNG。

## 功能

- **导入自己的轨迹**：支持 GPX / TCX / KML / KMZ，可选择文件或拖放导入。
- **两步路链接导入**：粘贴公开轨迹链接或整段分享文字，直接获取轨迹。
- **28 种主题配色**：从浅色极简到深色地图、暖色山野，切换主题即可预览效果。
- **地图与照片背景**：调整矢量地图清晰度，或加入本地 JPEG / PNG / WebP 照片并调整饱和度与透明度。卫星影像入口暂时隐藏。
- **等高线与地形**：分别开关等高线与地形叠加；在相框模式中预览真实高程构建的 3D 地形。
- **自由编辑文字**：修改标题、副标题，调整文字区渐变遮罩；自动生成的副标题经手动修改后，会保留你的输入。
- **活动统计与海拔曲线**：展示距离、运动时长、配速与累计爬升，也可隐藏统计区。
- **平面海报与立体相框**：海报支持自定义分辨率与 PNG 下载；相框可预览效果，通过微信联系作者订购实物、人工安排发货。
- **关于作者**：语言切换旁可查看 GitHub 项目介绍，并通过微信收款码自愿打赏支持。
- **中英文界面与移动端布局**：在桌面浏览器或手机上编辑和预览。

### 输出规格

| | 平面海报 | 立体相框 |
| --- | --- | --- |
| 画面 | 轨迹、地图、照片、等高线与统计排版 | 带边框、立体轨迹和可选 3D 地形的效果图 |
| 比例 / 尺寸 | 3:4、4:3、16:9、9:16、1:1、2:3、3:2、4:5、5:4 | A4 / A3 相框布局 |
| 调整 | 默认 2:3、1200 × 1800 px；宽高按比例联动，长边可设为 600–6000 px | 黑色 / 橡木 / 白色边框，正面 / 透视 / 侧面视角，可拖动调整 |
| 下载 / 订购 | PNG，写入 300 DPI 元数据 | 点击购买查看作者微信好友码；在线订购功能建设中，先加好友沟通并人工安排发货 |

## 快速开始

1. **导入轨迹**：粘贴两步路公开轨迹链接、打开轨迹文件，也可先使用内置鼓浪屿示例。
2. **选择风格**：切换主题与背景，按需开启等高线、地形或添加照片。
3. **调整作品**：编辑标题和副标题，选择海报比例、分辨率，或切换到相框视角。
4. **下载或订购**：海报可直接下载，用于分享或打印；需要实物相框时，点击购买并添加作者微信，沟通设计与发货。

单个轨迹文件最大 20 MB，最多支持 50,000 个轨迹点。KMZ 会读取其中的 KML 轨迹，不加载外部链接资源。

## 数据与隐私

轨迹和照片在浏览器中解析、处理与渲染，原始文件不会上传到服务端。

使用两步路链接导入时，服务端通过临时 Python requests 会话获取公开轨迹，将 GPX 数据返回浏览器，不保存轨迹、Cookie 或登录会话。需要账号权限的轨迹无法通过此方式获取。

使用地图、地形、自动地点名称或卫星影像时，仍会按需请求外部数据：矢量地图来自 OpenFreeMap；内置示例区域复用随项目提供的地形；中国附近区域优先通过本站接口获取已配置的天地图高程，海外区域使用 MapTiler Terrain RGB v2，失败时自动降级并保留实际来源署名；文件缺失海拔仍单独使用 Terrarium 数据补充，也通过本站接口请求。服务端使用有容量上限的内存缓存，并合并重复请求。地点反查通过服务端向 Nominatim 发送一个保留三位小数的代表坐标；保留的卫星瓦片接口通过服务端代理获取。地图和高程请求也会涉及轨迹所在区域。

统计与绘图分别处理：优先采用文件自带运动时长，缺失时才估算；保留文件海拔，缺失点再补充地形数据。路线的显示简化和平滑不会改变活动统计。

## 本地开发

需要 **Node.js 22.12.0 或更高版本**及 npm。在项目目录中运行：

```sh
npm ci
npm run dev
```

打开 [http://127.0.0.1:5180/](http://127.0.0.1:5180/)。兼容路径 `/tools/route-frame` 会跳转到首页。

### 启用两步路链接导入

安装 Python 3.10+ 后，在项目目录运行一次：

```sh
npm run setup:2bulu
npm run test:2bulu
```

可选获取端采用 **SafeLine-WAF-Bypass 协议思路 + Python requests** 独立实现，通过网站自身 WASM 完成接口签名和解码，不启动浏览器、不导入浏览器 Cookie，也不依赖相邻的轨迹导出项目。详见[获取端说明](scripts/2bulu/README.md)。请求次数、验证耗时、轨迹大小与并发量均有限制。若两步路接口变化、要求交互验证或登录，页面会提示失败，仍可导入本地轨迹文件。

部署时需将获取端脚本与 `build/` 一起发布，并将 `TRACEBLOOM_2BULU_PYTHON` 设为生产虚拟环境中 Python 的绝对路径，参见[部署说明](docs/deployment.md)。不安装 Python 获取端也能正常使用文件导入。

### 常用命令

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 启动开发服务，端口 5180 |
| `npm run check` | Svelte 与 TypeScript 检查 |
| `npm test` | 运行单元测试 |
| `npm run build` | 构建生产版本 |
| `npm run preview` | 预览已构建版本，端口 5181 |
| `npm start` | 启动生产 Node 服务 |
| `npm run test:e2e` | 运行 Playwright 浏览器测试 |

浏览器测试需要先启动应用，默认访问端口 5180。首次运行可安装 Chromium，也可指定预览服务地址：

```sh
npx playwright install chromium
TRACEBLOOM_TEST_BASE_URL=http://127.0.0.1:5181 npm run test:e2e
```

### 环境变量

基础地图、默认示例、海报制作和 EOX 卫星备用图源无需配置 API Key。需要自定义服务或增加卫星图源时，复制配置示例：

```sh
cp .env.example .env
```

| 变量 | 说明 |
| --- | --- |
| `NOMINATIM_URL` | 可选，地点反查服务地址；默认使用公开 Nominatim |
| `TRACEBLOOM_2BULU_PYTHON` | 可选，两步路获取端的 Python 可执行文件；优先使用 `.venv-2bulu/bin/python3`，其次为 `python3` |
| `TRACEBLOOM_2BULU_PROXY` | 可选，两步路请求使用的 HTTP(S) 代理；也支持标准 `HTTPS_PROXY` |
| `MAPTILER_KEY` | 可选，用于服务端获取 MapTiler Terrain RGB v2；兼容原有 `PUBLIC_MAPTILER_KEY`，私有 Key 优先 |
| `TIANDITU_KEY` | 可选，中国附近区域优先使用的天地图高程与卫星影像密钥；需开通三维地形服务并配置服务器出口公网 IP 白名单，仅在服务端使用 |
| `ARCGIS_API_KEY` | 可选，用于更高清的全球 Esri World Imagery；需具有底图瓦片访问权限的 ArcGIS API Key，仅在服务端使用 |
| `ORIGIN` | 生产环境的公开访问地址，例如 `https://your-domain.example` |
| `HOST` | Node 服务监听地址 |
| `PORT` | Node 服务监听端口 |

地形叠加可独立于等高线开关。除内置示例区域外，浏览器通过 `/tools/route-frame/terrain/` 同源接口获取地形。配置 `TIANDITU_KEY` 后，中国附近范围优先使用天地图真实高程：服务端解压并验证 150×150 个高程样本，浏览器将地理瓦片重采样到海报的墨卡托网格，供等高线、阴影、层叠地形和相框 3D 沙盘共用。目前保守以实测可用的第 12 级为请求上限；局部失败先尝试低一级天地图，再尝试全球来源。海外范围及未配置天地图时，使用已配置的 MapTiler Terrain RGB v2，失败时尝试低一级 Terrarium。所有来源均由服务端固定，不向客户端返回带 Key 的上游地址。完整地形缓存和进行中的相同请求可在编辑间复用，缩放海报不重新请求地形。旧内核不需要 `AbortSignal.any`、`AbortSignal.timeout` 或 `DecompressionStream`。地形绘制保留实际来源署名，不替换文件海拔，也不改变活动统计。

同源入口减少了手机直接访问多个海外域名的依赖，但服务端仍需访问上游数据源；部署时需要分别验证国内用户到本站、服务端到天地图 / MapTiler / AWS 的网络连通性；天地图白名单填写服务器出口公网 IP，使用代理时需确认实际出口。内存缓存会在服务重启时清空。

编辑器中的卫星影像入口暂时隐藏，底层接口和配置保留。卫星图源按轨迹所在地图范围自动选择：中国附近区域优先使用已配置的天地图；海外轨迹优先使用已配置的 Esri，再使用免 Key 的 **EOX Sentinel-2 cloudless 2016**。其他图源失败时也会尝试 EOX。切换图源以整幅地图为单位，预览和 PNG 导出均保留实际来源署名。

EOX 备用图源是约 10 米分辨率的历史拼接影像，细节不及高清卫星图。项目固定使用允许按 **CC BY 4.0** 商用的 2016 图层，不使用免费许可限非商用的较新 EOX 图层。公开端点遵循合理使用原则，不提供可用性保证，详见 [EOX 使用与署名条款](https://cloudless.eox.at/documentation/faq)。Esri 需自行配置密钥，并遵循 [ArcGIS Location Platform 的额度与计费规则](https://developers.arcgis.com/pricing/)。

## 部署

项目使用 SvelteKit `adapter-node`，可部署到支持 Node.js 的服务器：

```sh
npm ci
npm run build
HOST=127.0.0.1 PORT=5180 ORIGIN=https://your-domain.example npm start
```

将 `ORIGIN` 替换为实际域名，并把反向代理指向该 Node 服务。`npm start` 会自动读取当前目录的 `.env`，也可由进程管理器或部署平台注入环境变量。

仓库同时提供 GitHub Actions 工作流，推送到 `main` 后自动构建并部署。systemd、Nginx 和专用部署账号的配置见 [docs/deployment.md](docs/deployment.md)。

## 技术与目录

TraceBloom 是独立的 **SvelteKit / Svelte 5 / TypeScript** 应用，使用 **Tailwind CSS、shadcn-svelte、Canvas 2D 与 Three.js**。项目从 VoyageTrack 的海报工具迁出，安装、运行和部署均不依赖相邻项目、数据库或账号服务。

```text
src/
├── routes/+page.svelte          # 编辑器界面
├── routes/tools/route-frame/    # 兼容入口、地点查询与卫星瓦片接口
└── lib/
    ├── route-frame/            # 轨迹解析、统计适配、地图、地形与海报渲染
    ├── components/route-frame/ # Three.js 相框与地形预览
    ├── components/ui/          # shadcn-svelte 组件
    ├── models/gpx/             # 轨迹统计基础算法
    └── server/                 # 地点反查与卫星瓦片代理
static/
├── route-frame/                # 默认地图、地形数据与来源说明
└── fonts/                      # 字体及其许可
docs/assets/examples/           # README 案例预览
```

迁移范围与来源记录见 [docs/migration.md](docs/migration.md)。

## 致谢与许可

- **VoyageTrack**：轨迹海报、相框与统计逻辑的迁移来源。
- **[maptoposter-online](https://github.com/ianho7/maptoposter-online)**：主题配色与本 README 展示结构的参考；相关主题保留 [MIT 许可](static/route-frame/licenses/maptoposter-online-MIT.txt)。
- **OpenStreetMap / OpenFreeMap**：矢量地图数据与服务；**Nominatim**：地点反查。
- **天地图 / Esri World Imagery / EOX Sentinel-2 cloudless 2016**：卫星影像；EOX 影像包含经修改的 Copernicus Sentinel 数据，预览和导出保留其 CC BY 4.0 署名。
- **天地图高程 / MapTiler Terrain RGB v2 / Terrain Tiles / Terrarium**：地形绘制与高程数据。天地图、MapTiler 与 Terrarium 通过本站服务端接口获取，文件缺失海拔仍使用 Terrarium 数据补充，详见[数据来源](static/route-frame/terrain/README.md)与[署名说明](static/route-frame/terrain/attribution.md)。
- **Big Shoulders / IBM Plex Sans**：字体，分别保留 [OFL](static/fonts/route-frame/OFL-BigShoulders.txt) 与 [OFL](static/fonts/IBMPlexSans/OFL.txt) 许可。

本项目采用 **AGPL-3.0-only**，详见 [LICENSE](LICENSE)。地图、影像、地形及字体遵循各自的许可与署名要求。
