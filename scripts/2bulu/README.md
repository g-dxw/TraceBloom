# 两步路链接导入

使用 Python requests 会话完成两步路公开分享页读取、当前支持的 SafeLine v2 level 1 检查，以及轨迹点和标注点获取。不运行浏览器，也不读取浏览器 Cookie。收到 GPX 后仍由 TraceBloom 浏览器端现有解析、统计和绘图流程处理。

## 安装与运行

需要 Python 3.10+ 和项目已要求的 Node.js 22.12+。在项目根目录运行：

```sh
npm run setup:2bulu
npm run dev
```

默认 Python 路径为项目的 `.venv-2bulu/bin/python3`；可通过 `TRACEBLOOM_2BULU_PYTHON` 指定已安装依赖的解释器。生产部署必须保留本目录的 `import_track.py`、`runtime.mjs`、`requirements.txt` 和 `NOTICE.md`，并安装 requirements；仅发布 SvelteKit 的 build 目录不能运行此功能。

`TRACEBLOOM_2BULU_PROXY` 可配置 requests 的 HTTP/HTTPS 代理，优先于继承的代理环境变量；未设置时遵循 requests 标准的 `HTTP_PROXY`、`HTTPS_PROXY`、`NO_PROXY` 及 CA 配置。代理地址属于服务器配置，不接收来自页面的地址或 Cookie。

Node wrapper 会将当前 Node 解释器路径传入 `TRACEBLOOM_2BULU_NODE`。独立调用脚本时，没有该变量则在 PATH 查找 node。此 Node 子进程仅处理官网协议签名与解码，不做 HTTP 请求；使用最小环境和 Node 权限模式。关于协议代码的信任范围与来源见 [NOTICE.md](NOTICE.md)。

## 子进程协议

入口 `import_track.py` 从 stdin 接收一行 JSON `{ "url": "https://2bulu.com/share/share_track.htm?trackId=..." }`，stdout 只返回一行 JSON。不会记录分享链接、Cookie、验证令牌、轨迹或照片，也不复用先前会话。

成功字段：

```json
{
  "ok": true,
  "fileName": "轨迹名称.gpx",
  "gpx": "<?xml version=\"1.0\" ...",
  "metadata": {
    "pointCount": 1218,
    "markerCount": 53,
    "segmentCount": 1,
    "movingTimeSeconds": 24856,
    "requestCount": 8
  }
}
```

失败字段为 `{ "ok": false, "code": "...", "message": "..." }`。错误码包括 `invalid_url`、`challenge_required`、`authentication_required`、`not_found`、`upstream_error`、`missing_dependency`、`timeout`、`too_large`，不会把上游 HTML、原始异常或验证令牌返回页面。

仅支持 `https://2bulu.com`、`https://www.2bulu.com` 的 `/share/share_track.htm`、`/track/track_detail.htm`、`/track/track_detail_app.htm`（参数 `trackId` 或 `trackIdStr`）以及 `/track/t-编号.htm`。从链接提取轨迹编号后，统一读取裸域的公开分享页，以使用一致的接口编号并保留源运动时长。页面最多跟随三次经过相同域名和路径校验的跳转；API 和协议资源不跟随跳转。正常页面加载验证码 SDK 不视为验证失败；实际验证页仅在当前支持的协议明确返回通过后继续。需要账号权限、未公开、已失效或要求其他验证方式的轨迹会返回对应失败。

单次导入最多 12 次网络请求，单请求连接超时 5 秒、读取超时 15 秒，总网络截止 75 秒，外层 Node wrapper 在 90 秒终止。响应、轨迹点和标注点数量均有限制，不自动重试。会话仅保存在当前进程的内存。

## 数据保留规则

轨迹的分段、坐标、文件海拔和源 epoch 时间保持原值。缺失海拔留空，由现有浏览器端逻辑决定地形补充；不在下载层平滑、简化或重算距离、爬升。

分享页同时有唯一且有效的“全程耗时”和“休息时间”时，按两者相减生成明确的 `movingTimeSeconds` GPX 扩展，让现有解析器优先使用源运动时长；缺失、重复或矛盾时不生成时长扩展，继续由现有统计规则处理。不会为了对齐页面当地时间而改写源时间戳。标注点和照片链接写入 GPX waypoint，不下载照片。

## 验证

```sh
npm run test:2bulu
```

离线覆盖 URL 和跳转限制、验证失败终止、登录与删除错误、源坐标/海拔/时间/分段保留、时长缺失与矛盾处理、GPX 转义、显式代理优先级、Node 环境和文件/子进程权限限制。测试不向两步路发送请求。

2026-12-03 的全新会话实测，参考“江津红岩硐寨群环线”取得 1,218 个轨迹点、53 个标注点，源运动时长为 24,856 秒。此记录说明当次分享链接和站点配置可用；网站协议和验证策略变化后可能失败。
