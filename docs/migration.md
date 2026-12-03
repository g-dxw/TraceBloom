# VoyageTrack → TraceBloom

迁移日期：2026-12-03。新项目与 VoyageTrack 同级，产品名称为 TraceBloom（最美轨迹）。

迁入当前已验证的海报与相框实现，保留橙色主题、移动端布局、比例联动分辨率、字体、真实鼓浪屿默认路线、统计逻辑、等高线、3D 地形、玻璃文字、卫星叠加、可编辑自动副标题和 PNG 导出。

主页面从 `/tools/route-frame` 移至 `/`。保留旧路径跳转以及 `/tools/route-frame/location`、`/tools/route-frame/imagery/[z]/[x]/[y]` 同源接口，静态资源路径不变。语言偏好改用 `tracebloom_locale`，不读取原站账户。

独立移除原站布局、导航、账户、PocketBase、运营后台、OpenAPI 生成和相关依赖。保留现有 SvelteKit、shadcn-svelte、Canvas 与 Three.js；运行时和安装产物不引用相邻项目。

距离与爬升基础算法 `src/lib/models/gpx/gpx-metrics-computation.ts` 和 `utils.ts` 从 VoyageTrack 原样复制；本轮不改变计算规则。`docs/migration-source-hashes.json` 记录迁移起点的核心源码摘要，用于定位来源，品牌替换发生在该快照之后。

原项目迁移前工具源码已在原项目 `outputs/route-frame/tracebloom-migration-20261203/voyagetrack-route-frame-before.tar.gz` 留档。该文件仅供回退，新项目运行不使用它。

本轮验证结果记录在 `outputs/migration-20261203/validation.md`。
