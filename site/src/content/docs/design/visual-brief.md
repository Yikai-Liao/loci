---
title: 视觉设计简报：手绘白板（Sketchnote / Excalidraw）
description: docloop 的视觉隐喻、手绘白板设计系统（B 方向）与暗色黑板规范。
status: stable
kind: reference
updated: 2026-12-02
code:
  - packages/docloop/src/styles/base.css
  - packages/docloop/src/styles/kit.css
  - packages/docloop/src/theme-contract.ts
  - packages/docloop/themes/sketch/fonts.css
  - packages/docloop/themes/sketch/tokens.css
  - packages/docloop/themes/sketch/skin.css
  - packages/docloop/themes/plain/tokens.css
---

## 1. 选定方向：手绘白板（Sketchnote / Excalidraw）

- **核心隐喻**：站到白板前与 Agent 一起画图对齐——点阵笔记本纸、手绘歪扭线框、马克笔荧光重点、红蓝绿圆珠笔批注、图钉固定在白板上的 TL;DR 索引卡、贴在章节旁的黄色/薄荷绿便利贴。
- **拒绝的反模式**：拒绝大片实心色块（实心红头栏、实心侧栏高亮）、拒绝把所有块包进千篇一律的矩形卡片、拒绝宽留白边缘与 Starlight 默认模板感。
- **暗色模式**：黑板模式（Chalkboard）—— 深石板底（`#1F2428`）配微弱点阵、粉笔暖白（`#E7E5E0`）、高明度蓝红绿粉笔线、柔黄荧光笔（`rgba(250, 204, 21, 0.30)`）与深底低饱和便利贴，保持正文 WCAG AA 可读性。

## 2. 字体、色彩与材质体系

- **字体**：正文与标题统一采用落霞孤鹜文楷屏幕版（`LXGW WenKai Screen`），代码与锚点 ID 采用 `JetBrains Mono`。按需加载 unicode-range WOFF2 分片。
- **色彩与对比度**：
  - 浅色点阵纸：`#FCFBF7` + `radial-gradient(22px)` 点阵（`rgba(45,58,75,0.14)`），墨黑 `#1F2937`，柔灰 `#4B5563`；
  - 三色记号笔：蓝笔 `#2563EB`（链接、图表主线、交互边框）、红笔 `#DC2626`（`→ 需要拍板`、风险警告、数字圈注）、绿笔 `#15803D`（`★ 选定`、`★ 推荐`、`✓ 已核销`）；
  - 荧光与便利贴：荧光笔 `rgba(254, 240, 138, 0.72)`，待处理便利贴 `#FEF9C3`，已核销便利贴 `#DCFCE7`（原问题加删除线）。
- **手绘几何**：通过 `border-radius` 四角不对称手绘弧度（如 `255px 15px 225px 15px / 15px 225px 15px 255px`、`4px 18px 6px 14px / 14px 6px 16px 4px`）与硬边偏移阴影 `4px 4px 0` 体现手绘质感，禁用发光阴影与渐变装饰。

## 3. 组件视觉职责分工

- **星标标题与链接**：`h1` 下方带蓝红手绘双下划线，`h2` 下方带手绘单波浪线；链接为蓝笔色并在悬停呈现波浪下划线；行内代码采用淡蓝笔迹底边；`<mark>` 为荧光笔划重点。
- **侧栏与顶栏**：点阵纸贯穿内容与左侧导航（无独立色块侧栏，仅用虚线分隔）；当前导航项采用黄色荧光笔下划线 + 加粗，不用实心背景块。
- **`:::tldr`**：左上角带红色图钉的索引卡（微倾 `-0.35deg`，带偏移阴影），用 `<mark>` 标出审阅者最不能错过的结论。
- **`:::ask`**：红色歪扭手绘框配 `→ 需要拍板` 指向，选项间以虚线分隔，推荐项自动高亮并标 `★ 推荐`。
- **`::::options` / `:::decision` / `:::risk` / `::embed` / `:::files`**：选定方案带绿笔框与 `★ 选定`，其余虚线退后；决策状态使用微倾 `2°` 镂空橡皮图章；风险使用红笔竖线与 `⚠`；画布使用蓝笔虚线框；代码地图采用无框虚线列表。
- **页边便利贴与 `/docloop/` 评审台**：宽屏下黄色/薄荷绿带胶带便利贴停靠在对应章节右侧，窄屏（`≤720px`）取消旋转并回归章节下方内联；Mermaid 自动以 `handDrawn` 手绘风格渲染；评审台采用手写大数字，非零待处理项带手绘红笔圈注，表格用虚线分割。
