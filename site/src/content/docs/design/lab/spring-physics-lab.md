---
title: 交互动效草稿：弹簧物理实验室
description: 在沙箱画布里实时调试刚度与阻尼参数，验证组件过渡动效的物理手感。
status: draft
kind: proposal
updated: 2026-12-02
---

:::tldr
**判断**：文档站抽屉与卡片过渡动效采用<mark>临界阻尼弹簧模型（`k=180, c=27`）</mark>，替代固定 `cubic-bezier` 缓动。
**依据**：下方交互画布用 60fps 欧拉积分实时对比三种阻尼态，拖拽打断时弹簧模型保留速度连续性、无突兀跳变。
**推翻条件**：若目标设备开启 `prefers-reduced-motion` 或低端机帧率低于 45fps，则直接降级为 0ms 瞬切。
**待拍板**：确认默认动效阻尼预设（`#spring-preset`）。
:::

## 弹簧物理交互演示

::embed[可拖拽的二维弹簧质点与实时位移波形画布：支持切换欠阻尼回弹、临界阻尼丝滑落位、过阻尼粘滞阻力，并实时调节刚度 k 与阻尼 c]{src="/embeds/design/lab/spring-physics-lab/pendulum.html" height=430 caps="theme,frame"}

## 参数拍板

:::ask[抽屉与提示条默认采用哪种弹簧阻尼手感？]{#spring-preset}
- (推荐) 临界阻尼（`k=180, c=27`）— 落位利落无多余抖动，适合文档阅读工具
- 轻度欠阻尼（`k=190, c=14`）— 略带手绘弹性，更有白板活泼感
- 保持纯 CSS 120ms 线性淡入淡出 — 零物理计算开销
:::

:::risk[低性能设备与减动效兼容]
高刚度参数在大时间步长下可能发散，因此积分器必须采用子步长（4 sub-steps）并夹紧 `dt <= 32ms`；同时遵循系统 `prefers-reduced-motion` 开关。
:::
