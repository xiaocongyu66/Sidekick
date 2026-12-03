# Sidekick 设计规范

## 目标与平台

- 产品：连接 DeepSeek Harness 的原生手机聊天客户端。
- 渲染：NSH 原生 View；不使用 WebView、不嵌入 DSH Web 页面。
- 当前目标：Android API 26+，arm64-v8a；界面按移动端触摸密度设计。
- 视觉：暖灯、纸张质感、克制阴影；暂不引入 MD3 Expressive、液态玻璃或自定义背景图。

## 主题

- 所有 presentation 颜色从 `theme.json` 的语义 token 读取。
- 浅色以暖白纸张和琥珀棕为主；深色以暖黑和烛光橙为主。
- 圆角：控件 12、卡片 22、输入区 24；移动端可点击区域至少 44。
- 字体使用系统字体；代码与协议标识使用等宽字体。

## UI 层

- `ui/tokens.ts`：语义颜色、圆角、焦点环、按压反馈。
- `ui/controls.tsx`：按钮、图标按钮、输入框、头像、状态点、分隔线。
- `ui/markdown.tsx`：轻量 Markdown 原生渲染，覆盖段落、标题、列表和 fenced code block。
- 页面只组合 `ui/` 组件，不直接定义散落的颜色或按钮外观。

## Motion inventory

| 状态变化 | 工具 | 时长与曲线 | 降级 |
| --- | --- | --- | --- |
| 抽屉打开/关闭 | `Sheet` 原生过渡 | 平台默认 | 遵循系统 reduced motion |
| 设置底部面板打开/关闭 | `Sheet` 原生过渡 | 平台默认 | 遵循系统 reduced motion |
| 按钮按下 | `activeStyle` opacity | 立即反馈 | reduced motion 时保留 opacity |
| 发送消息 | `LayoutAnimation.easeInEaseOut` | 220ms | reduced motion 时立即布局 |
| 流式文本增长 | 原生文本 binding | 每帧更新，不额外动画 | 不增加动画 |
| 连接状态变化 | 颜色 transition | 160ms | reduced motion 时立即切换 |
| 回到底部按钮出现 | animated value + spring | 280ms | reduced motion 时立即显示 |

## 可访问性

- 所有图标按钮有中文 accessibility label。
- 抽屉、设置面板和表单使用 NSH 语义组件，保留焦点、返回键与 Escape 关闭行为。
- 输入框有明确标签；token 使用 masked 输入。
- 文本与背景对比度同时覆盖浅色和深色主题。

## 验证清单

- [ ] `nsh check`
- [ ] `nsh build` 无未知 class、asset 或 capability 警告
- [ ] `nsh test`
- [ ] Android 真机或模拟器检查抽屉、设置、键盘、发送、停止、重连
- [ ] 浅色/深色截图检查 radius、typography、spacing、alignment、color、hover、pressed、states、motion
