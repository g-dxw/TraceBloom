# TraceBloom · 最美轨迹

- 独立 SvelteKit / TypeScript 项目，使用现有 shadcn-svelte 组件、Canvas 2D 与 Three.js。
- 页面入口为 `/`，兼容入口为 `/tools/route-frame`。卫星瓦片与地点查询接口保留在 `/tools/route-frame/` 下。
- 核心逻辑在 `src/lib/route-frame/`；UI 在 `src/routes/+page.svelte` 与 `src/lib/components/`；轻量服务端在 `src/lib/server/`。
- 轨迹和照片在浏览器处理。保留文件海拔，缺失时补充地形；绘图简化、平滑不能改变活动统计。
- 优先使用文件自带运动时长，缺失时才估算；单位保留 KM、M、/KM。
- 自动副标题允许自由修改；手动输入不能被异步地点结果或语言切换覆盖。
- `src/lib/models/gpx/` 从 VoyageTrack 的统计算法迁入。保持现有规则；修改时运行统计、轨迹解析与地形相关测试。
- 安装 `npm ci`，开发 `npm run dev`，检查 `npm run check`，单元测试 `npm test`，构建 `npm run build`，浏览器验证 `npm run test:e2e`。
- 保留已有未提交工作；不要把本项目改成对相邻 VoyageTrack 目录或其 node_modules 的依赖。
