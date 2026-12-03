# Sidekick — 暖灯

Sidekick 是连接 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）的手机聊天客户端：

- 前端使用 NSH TSX，渲染为 Android 原生 View，不使用 WebView。
- 后端、Agent、模型 Provider、API Key、插件与工具运行时全部由 DSH 提供。
- 旧的 Rust/harn/companion 实现已移除，不保留另一套后端。

MD3 Expressive、液态玻璃和自定义背景图暂未开始，等待后续通知。

## 仓库结构

```text
nsh-app/              NSH 原生聊天客户端（TSX）
deepseek-harness/     DSH 源码子模块（前端 + 后端 + 插件系统）
nsh-src/              本机 NSH 官方源码参考，不纳入主仓库
```

## 构建

所有构建都在 GitHub Actions 中执行，不在本地构建 APK 或 DSH Web。

- `dsh-web`：DSH Web 前端产物。
- `sidekick-apk`：NSH Android APK，`arm64-v8a`，API 26+，使用 debug 签名。

工作流：`.github/workflows/ci.yml`。

## 连接 DSH

启动 DSH Web 后，在 Sidekick 的连接页填写：

- DSH 服务地址，例如 `http://192.168.1.10:3080/`。
- DSH 启动 URL 中的 `token`。

应用用 token 换取 DSH 浏览器会话 cookie，然后通过 HTTP RPC 与 `/api/remote.mux` WebSocket 创建、跟随和发送会话消息。Token 只保存在本机 NSH Storage 中。Android 包允许明文 HTTP，以便连接同一局域网内未配置 TLS 的 DSH 服务。

## 模型配置

模型 Provider、API Key 与工具配置保留在 DSH 端。DSH 从环境变量或仓库根目录 `.env` 读取真实模型凭据：

```bash
DEEPSEEK_API_KEY=sk-...
DEEPSEEK_BASE_URL=https://...   # 可选
```

不要提交真实凭据。
