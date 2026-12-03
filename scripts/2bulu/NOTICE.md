# 两步路 HTTP 导入实现

HTTP 请求均由 Python requests 发起；不启动浏览器、不导入浏览器 Cookie，不访问用户本地轨迹或照片。轨迹只在本次进程内转换为 GPX 并经 stdout 返回，不保存会话和轨迹。

SafeLine v2 协议兼容实现参考 `tiny-jiu/SafeLine-WAF-Bypass` 的公开研究（https://github.com/tiny-jiu/SafeLine-WAF-Bypass ，检查日期 2026-12-03，参考 commit `3698f30738bd6cefe99cb979baddc61672d1d84b`）。该仓库没有提供 LICENSE；本目录没有复制、捆绑或导入其 Python 源文件，而是实现限定于两步路公开轨迹读取的协议适配。协议只在服务端返回当前支持的 v2 level 1 挑战时参与一次验证；遇到其他检查返回明确失败。

请求签名和响应解码使用两步路官网在运行时通过固定 HTTPS 地址返回的 `encryption.js` 与 `encryption_bg.wasm`，在受限独立 Node 进程中执行；不将官网资产提交到项目，也不依赖相邻项目的代码、node_modules 或缓存。网站可以更新或停用该协议，失败时保留文件导入入口。

依赖 requests 使用 Apache-2.0 许可证，随 Python 环境安装。脚本自身遵循本项目 AGPL-3.0-only 许可证。

Node 进程使用最小环境（不继承服务器密钥、NODE_OPTIONS 等变量），权限模式仅允许读取本目录的 runtime.mjs，默认拒绝其他文件访问、文件写入、子进程、worker 和原生扩展。vm 只用于模块作用域，不是安全边界；此权限模式也不是完整网络沙箱，仍然信任两步路官网返回的协议代码。
