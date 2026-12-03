# Sidekick — 暖灯

「暖灯」已迁移到 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）：前端、Agent 后端、Provider/API Key 管理与插件运行时统一由 DSH 提供。原 Rust/nsh/harn 实现已移除。

## 仓库结构

```text
deepseek-harness/   DSH 源码子模块（前端 + 后端 + 插件系统）
```

MD3 Expressive、液态玻璃和自定义背景图暂未开始，等待后续通知。

## 初始化

```bash
git submodule update --init --recursive
cd deepseek-harness
corepack enable
pnpm install
```

DSH 要求 Node.js `^24.22.3 || >=26.13.1`，pnpm 版本由仓库 `packageManager` 固定为 `11.28.5`。

## 构建与运行

```bash
pnpm run build
pnpm dsh web --no-open
```

开发模式（自动构建并监听 client bundle 变化）：

```bash
pnpm run dev:web --no-open
```

默认 Web 地址为 `http://127.0.0.1:3080`。

## 模型配置

DSH 从环境变量或仓库根目录 `.env` 读取真实模型凭据：

```bash
DEEPSEEK_API_KEY=sk-...
DEEPSEEK_BASE_URL=https://...   # 可选
```

不要提交真实凭据。
