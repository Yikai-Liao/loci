---
title: 快速开始
description: 在全新仓库或已有 Starlight 项目中接入 docloop，启动第一轮沟通对齐闭环。
status: stable
kind: guide
updated: 2026-12-02
sidebar:
  order: 1
---

## 1. 初始化项目

在你的业务仓库根目录运行：

```bash
npx docloop init --dir docs
```

- 如果 `docs/` 下还没有 Starlight 站点：`init` 会自动生成最小可运行的 `package.json`、`astro.config.mjs`、`src/content.config.ts` 以及 `design/`、`guides/` 主题目录（不再单设 `drafts/` 桶）。
- 如果 `docs/` 下已有 Starlight 站点：`init` **不会改动你原有的配置文件**，只在终端打印需要手动添加的插件、schema 与侧边栏配置片段。
- 无论哪种情况，`init` 都会把 `docloop` skill 安装到仓库的 `.agents/skills/docloop/` 目录，并输出可加入 `AGENTS.md` 的工作流片段。

接着安装依赖并启动本地文档评审服务：

```bash
cd docs
pnpm install
npx docloop serve --port 4399
```

`docloop serve` 会在后台完成静态构建（含 Pagefind 全文搜索索引）并以轻量 Node Cordis 服务托管，切页瞬间响应且改动草稿后自动无刷同步；同时完全不影响 `pnpm build`（纯静态生产部署）和 `DOCLOOP_MODE=preview pnpm build`（纯静态 PR 预览部署）。只有在修改 Astro 配置或主题源码需要 Vite HMR 时，再运行 `pnpm dev`。

## 2. 在对应主题目录下发起草稿

当需要提出一个新设计或技术选型时，不要在聊天里堆几千字 Markdown，直接把草稿放到相关领域或主题目录下：

```bash
npx docloop new design/auth/auth-token --title "认证令牌刷新方案"
```

CLI 会生成 `docs/src/content/docs/design/auth/auth-token.md`（frontmatter `status: draft`）并输出预览链接 `http://localhost:4321/design/auth/auth-token/`。如果只传裸名称而省略主题路径，命令会列出已有主题目录提示你归类。

## 3. 在页面上批注与拍板

打开草稿预览页后，审阅者可以：

1. 在 `h2` / `h3` 标题或 `:::decision` 旁点击 **批注**（支持鼠标先选中正文再点击，自动附带原文引用）。
2. 在 `:::ask` 卡片里直接选择推荐项或备选项，附带理由点击 **提交拍板**。
3. 打开 **[评审台收件箱](../../docloop/)** 或页面右下角 **待处理反馈** 抽屉集中追踪所有 `draft` / `aligned` 文档与待处理意见。

在本地开发模式下，反馈会实时追加写入 `docs/.docloop/feedback/<doc-id>.jsonl`。

## 4. 拉取反馈、处理并归档

Agent 运行以下命令拉取待处理反馈并逐条核销：

```bash
npx docloop feedback
npx docloop resolve fb_xxxx --note "已采纳并在风险块补充说明"
```

当方案达成一致并完成代码实现、清理了 `retires` 声明的遗留代码后，通过校验并原地升为稳态（若确需调整目录路径，可附加 `--to <new-path>`）：

```bash
npx docloop check
npx docloop promote design/auth/auth-token
```
