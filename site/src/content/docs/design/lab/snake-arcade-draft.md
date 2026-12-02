---
title: 互动原型草稿：白板贪吃蛇小游戏
description: 验证沙箱 iframe 承载实时键盘输入、粒子特效、明暗主题同步与全屏沉浸模式的极限能力。
status: draft
kind: proposal
updated: 2026-12-02
---

:::tldr
**判断**：`::embed` 的 `sandbox="allow-scripts"` + Comlink 能力沙箱足以承载<mark>完整交互小游戏与键盘事件循环</mark>，无需放开 `allow-same-origin`。
**依据**：下方白板贪吃蛇在完全隔离的 opaque origin 下运行 60fps 渲染、AI 自动巡航与粒子特效，同时响应宿主的明暗主题切换与全屏放大。
**推翻条件**：若后续原型需要持久化跨页排行榜到宿主存储，则需要新增受控的 `storage` 能力槽位。
**待拍板**：是否把此原型保留在组件展示集里（`#arcade-keep`）。
:::

## 实时可玩原型

::embed[白板手绘风贪吃蛇小游戏：默认 AI 自动演示巡航，按方向键或 WASD 或右侧按钮随时切手动游玩，支持全屏放大与明暗主题同步]{src="/embeds/design/lab/snake-arcade-draft/game.html" height=420 caps="theme,frame"}

## 保留与清理决策

:::ask[验证完沙箱交互能力后，这篇小游戏草稿怎么处理？]{#arcade-keep}
- (推荐) 仅作本地实验室体验，演示完随手删除 — 保持正式文档站克制聚焦
- 收入 `guides/components` 的沙箱示例集 — 作为开发者测试全屏与键盘隔离的样例
:::

:::risk[iframe 键盘焦点与宿主快捷键冲突]
当焦点落在小游戏 iframe 内时，方向键与空格键被游戏消费，宿主页面的 `Ctrl+K` 搜索快捷键需先点击画布外部或按全屏退出后生效。
:::
