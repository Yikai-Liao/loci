---
title: 3D 视口草稿：离线几何与粒子星云引擎
description: 在零外部 CDN 依赖的沙箱 iframe 中渲染可拖拽旋转的 3D 二十面体、Torus Knot 与螺旋星云粒子。
status: draft
kind: proposal
updated: 2026-12-02
---

:::tldr
**判断**：文档内的 3D 架构/几何交互演示应优先<mark>离线自包含（零外部 CDN 脚本）</mark>，同时支持鼠标拖拽轨道相机与全屏检视。
**依据**：下方 3D 引擎直接内嵌透视投影、法线光照、深度排序与三种网格/粒子场景，离线与纯静态部署 100% 可跑，且随文档站明暗主题即时换色。
**推翻条件**：若需要加载外部 `.glb` 复杂 PBR 模型，再把精简版 `three` 作为本地构建产物打包进 `public/vendor/`（仍不依赖公网 CDN）。
**待拍板**：确定 3D 演示的依赖打包策略（`#3d-bundling`）。
:::

## 交互式 3D 场景（可拖拽旋转 / 滚轮缩放 / 全屏）

::embed[交互式 3D 视口画布：支持在二十面体与轨道环、Torus Knot 环形结、480 粒子 3D 螺旋星云之间切换，支持实体着色与纯手绘线框切换、拖拽旋转与滚轮缩放]{src="/embeds/design/lab/webgl-3d-cube/scene3d.html" height=470 caps="theme,frame"}

## 依赖策略拍板

:::ask[团队后续在文档里嵌入 3D/WebGL 原型时，推荐哪种依赖策略？]{#3d-bundling}
- (推荐) 轻量几何用零依赖自包含画布；重型模型把 `three` 本地打包进 `public/vendor/` — 离线与纯静态部署零外链故障
- 允许在 embed 里直接引用公网 CDN ESM（如 esm.sh）— 上手快但离线和内网环境会白屏
:::

:::risk[WebGL 上下文数量上限]
单页嵌入过多 WebGL canvas 会触发浏览器 8–16 个 WebGL context 上限导致丢帧或上下文丢失；轻量几何优先用 2D 透视投影或按视口可见性懒启停。
:::
