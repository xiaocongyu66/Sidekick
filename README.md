# Sidekick — 暖灯

Sidekick 是自带 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）后端的 Android 聊天应用：

- 前端使用 NSH TSX，渲染为 Android 原生 View，不使用 WebView。
- DSH SDK 运行时与 Android arm64 `libnode.so` 一起打包进 APK，由 NSH Rust 原生模块在应用内启动。
- 前端通过本地 Unix socket 与 DSH 的新行分隔 JSON-RPC 通信，不需要部署外部服务器。
- 旧的 Rust/harn/companion 实现已移除，不保留另一套后端。

MD3 Expressive、液态玻璃和自定义背景图暂未开始，等待后续通知。

## 仓库结构

```text
nsh-app/                  NSH 原生聊天客户端（TSX + Rust 原生模块）
deepseek-harness/         DSH 源码子模块
dsh-android/              注入 DSH 子模块的 android-chat profile 与 android-runtime
third_party/yunzai-rust/  libnode 构建资源、bridge 参考源码与许可
patches/                  CI 中应用的 DSH / NSH Android 兼容补丁
```

## 构建

所有构建都在 GitHub Actions 中执行，不在本地安装依赖或构建 APK。

- `dsh-android-runtime`：精简 DSH SDK 运行时；归档中的软链接与硬链接在打包时全部展开，设备上只会解压普通文件与目录。
- `libnode-android-arm64`：Node.js v24.22.3 Android arm64 动态库，使用 full-icu 提供完整 `Intl` 数据。
- `sidekick-apk`：同时包含 NSH 前端、DSH 后端和 libnode 的 Android APK，`arm64-v8a`，API 26+，使用 debug 签名。

工作流：`.github/workflows/ci.yml`。libnode 由独立可复用 workflow `.github/workflows/libnode.yml` 构建，并按 Node 版本、NDK、API 和源码哈希缓存最终动态库；缓存命中时不再编译 Node 源码。

## 模型配置

首次启动时填写 DeepSeek API Key，并选择 `deepseek-chat` 或 `deepseek-reasoner`。配置只保存在本机 NSH Storage 中，不写入 APK，也不上传到其他服务。

不要提交真实凭据。
