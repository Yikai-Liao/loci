---
title: v0.1 演进复盘：从闭环骨架到白板视觉体系
description: 记录 docloop v0.1 从单源 Markdown 闭环到三层主题契约与可插拔组件体系的演进历程与经验沉淀。
status: stable
kind: retro
updated: 2026-12-02
code:
  - packages/docloop/src/**
  - packages/docloop/themes/**
  - site/docloop/components/timeline/**
sidebar:
  order: 5
---

:::tldr
- **结论**：v0.1 验证了“`.md` 单一事实源 + 外部 JSONL 反馈折叠 + 三层样式契约”在沟通、对齐与归档链路上的可行性。
- **核心取舍**：用受控指令词表 + 项目自定义组件替代任意 MDX 编程，以极低阅读与维护成本保留 Agent 直读能力。
- **后续焦点**：通过预览/生产环境分离与上下文索引，把文档站进一步接入 CI 门禁与长期上下文召回。
:::

## 里程碑时间线

:::timeline[v0.1 核心里程碑（M0–M5 至组件可扩展）]{order=asc}
- M0–M5 — 完成 `vocabulary.ts` 单源词表、`doc-model.ts` 解析管线、append-only JSONL 反馈折叠、`/docloop/` 评审台与 `init/new/feedback/resolve/check/promote` CLI 闭环。
- B-r1 — 确立手绘白板与暗色黑板视觉语言，引入 `LXGW WenKai Screen`、手绘 `mermaid` 与红笔批注样式。
- ITEM A — 拆分 `base.css` / `kit.css` / 主题目录三层样式契约，提供 `sketch` / `plain` 内置主题与 `docloop theme init` 脚手架。
- B-r2 & b-final — 清理草稿右栏 TOC、收口窄屏抽屉定位与暗黑高对比粉笔配色，独立视觉走查收敛。
- ITEM B — 引入 `site/docloop/components/<name>/` 项目组件扩展、按需懒加载及 `directive/unknown` 守卫。
:::

## 关键经验

- **样式契约先于组件装饰**：把结构、白板原子类与 `--dl-*` 变量拆层后，同一个组件（如上方的 `timeline`）在 `sketch` 白板、暗色黑板和 `plain` 主题下均无需写两份样式。
- **无 JS 回退不是妥协而是底座**：所有指令先在 Markdown → HTML 阶段输出语义化结构与完整文本，再通过自定义元素渐进增强；无论在纯终端、静态归档还是 Agent 读源文件时，信息损失为零。
- **视觉问题用真实浏览器走查闭环**：窄屏图例溢出、iframe 黑框、TOC 与批注抢占宽度等问题只有在 Playwright 多视口截图下才会立刻暴露。

:::files
- `packages/docloop/src/vocabulary.ts` — 核心词表与项目组件组合加载器
- `packages/docloop/src/styles/base.css` — 零硬编码色值的结构样式底座
- `site/docloop/components/timeline/element.js` — 无框架渐进增强时间线组件
:::
