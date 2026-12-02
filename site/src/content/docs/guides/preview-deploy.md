---
title: PR 预览部署
description: 配合 GitHub Actions 在每个 Pull Request 自动校验 docloop 门禁并发布可交互的静态预览站。
status: stable
kind: guide
updated: 2026-12-02
sidebar:
  order: 5
---

:::tldr
在 CI 中运行 `docloop check` + `astro build`，配合 `DOCLOOP_MODE` 自动区分 **PR 预览态** 与 **生产展示态**：PR 预览保留 `draft`/`aligned` 草稿和嵌入反馈（支持一键复制为 Markdown），`main` 生产构建则从集合层排除未定稿文档、剥离反馈快照并隐藏评审悬浮控件。
:::

## 预览态 vs 生产态构建（`mode` / `DOCLOOP_MODE`）

`docloop({ mode })` 支持显式配置或由环境自动推导（优先级：`options.mode` > `DOCLOOP_MODE` 环境变量 > `astro dev` 默认 `preview` / `astro build` 默认 `production`）：

- **预览态（`preview`：`astro dev` 或 `DOCLOOP_MODE=preview astro build`）**：保留所有 `status: draft | aligned` 文档，侧栏显示状态徽章、内嵌 `.docloop/feedback/*.jsonl` 快照与批注/抽取控件，`/docloop/` 显示完整收件箱、待处理反馈、ADR 台账与遗留清理状态。
- **生产态（`production`：无 `DOCLOOP_MODE=preview` 的 `astro build`）**：通过 `docloopDocsLoader()` 在 Astro 内容集合层过滤 `status: draft | aligned`（不生成对应 HTML 页面、侧栏或搜索索引），不内嵌反馈快照、不挂载页边批注与抽屉，`/docloop/` 收敛为仅展示已沉淀文档的公开 ADR 决策台账。

## 静态预览站点如何反馈？

静态托管环境（Cloudflare Pages / Netlify / GitHub Pages）没有本地开发时的写入端点 `/__docloop/feedback`，因此 `docloop` 在静态构建时自动切换为 **只读 + Markdown 导出模式**：

1. 所有截至构建时刻的 `.docloop/feedback/*.jsonl` 会自动打包进每个页面，审阅者仍能看到已有意见与解决记录；
2. 在标题旁点击 **批注** 或在 `:::ask` 卡片选择方案后，主按钮为 **复制为 Markdown**，自动附带引用文本、锚点 URL 与选项，可直接粘贴回 GitHub PR 评论或发给本地 Agent；
3. 页面反馈抽屉底部提供 **复制全部待处理反馈给 Agent** 一键汇总按钮。

## GitHub Workflow 模板（Cloudflare Pages）

仓库包内提供了开箱即用的工作流模板 `packages/docloop/templates/workflows/docloop-preview.yml`：

- 触发条件：改动 `docs/**` 或 `.docloop/**` 的 Pull Request，以及推送到 `main`；
- 校验门禁：运行 `npx docloop check --dir docs`，若存在 `stable` 残留 `ask`、`retires` 遗留代码未删或决策引用错误会直接拦截；
- 部署预览：使用 `cloudflare/wrangler-action@v3` 部署到 Cloudflare Pages，PR 使用 `--branch=${{ github.head_ref }}` 生成独立预览链接；
- 若团队使用 **Netlify** 或 **GitHub Pages**，工作流文件末尾已附带注释好的替代步骤，按需取消注释即可。
