---
title: v0.2：把 PR 评论同步进反馈日志
description: 在保留 Git 仓库唯一事实源的前提下，打通 PR 预览评论与本地 JSONL 反馈日志。
status: draft
kind: proposal
updated: 2026-12-02
code:
  - packages/docloop/src/feedback.ts
  - packages/docloop/src/cli.ts
---

:::tldr
- **判断**：通过 CLI `docloop sync-pr`（配可选 GitHub Action）<mark>单向拉取 PR Review 评论并追加进 JSONL 日志</mark>，保持单仓唯一事实源。
- **证据**：现有本地 `.docloop/feedback/*.jsonl` 已验证多人/Agent 追加零 `.md` 合并冲突，GitHub PR 评论 API 可直接读取评论锚点链接与引用正文。
- **推翻条件**：若团队普遍要求在 GitHub PR UI 内直接点选并自动触发本地/CI 即时改写代码（而无法接受本地按需 `sync-pr` 的延迟），则应推翻 CLI 拉取方案、升级为受控 GitHub App。
- **需拍板**：请直接跳至下方拍板 **[PR 评论同步的默认触发时机](#sync-trigger)**（`#sync-trigger`）；**代价**：启用自动 Action 需配置 `GITHUB_TOKEN` 写权限且同步保持单向。
:::

## 同步链路

```mermaid
flowchart LR
  PR["1. PR Review 评论"] --> Action["2. docloop sync-pr 拉取"]
  Action --> Log["3. 追加到 .docloop/feedback/*.jsonl"]
  Log --> Agent["4. feedback & resolve"]
  class Log key
```

<p class="docloop-diagram-note">↑ 关键沉淀点：PR 评审只追加写入 JSONL 事件流，不改写原始 <code>.md</code> 文档正文。</p>

## 方案对比

::::options
:::option[CLI 按需拉取 + 可选 Action]{chosen}
本地运行 `docloop sync-pr <pr>` 即可拉取，无后台服务；CI 仅在 PR 评论时追加 commit。
:::
:::option[自托管 Webhook Server]
实时性高，但破坏了零基础设施纯静态仓库设计。
:::
::::

## 交互演示

::embed[按行号挂的评论在改动后失效，按标题锚点挂的仍能对上，所以同步时必须解析 #anchor]{src="/embeds/design/feedback/v0-2-pr-sync/anchors.html" height=260 caps="theme,frame"}

## 需要拍板的问题

:::ask[PR 评论同步的默认触发时机选哪种？]{#sync-trigger}
- (推荐) 开发者本地运行 `docloop sync-pr` 按需拉取 — 零 CI 提交噪音
- GitHub Action 在 `issue_comment` 时自动提交 JSONL — 自动化高但会多出 bot commit
:::

## 风险与代价

:::decision[保留单向拉取，暂不自动回写 PR 评论]{#d-sync-oneway status=proposed}
v0.2 先打通从 PR 到 `.docloop/feedback/*.jsonl` 的拉取与 `resolve` 核销，不在 CI 自动在 PR 下刷回复，避免制造机器人噪音。
:::

:::risk[PR 行号锚点与文档标题锚点差异]
PR 评论通常挂在文件行号而非页面 heading slug，若直接按行号映射容易在编辑后全部变成 orphaned；因此需在同步时从锚点链接 URL 解析 `#anchor`。
:::

## 关联代码

::code[当前反馈事件折叠核心（v0.2 需保持幂等）]{src="packages/docloop/src/feedback.ts" region="foldFeedback"}

:::agent[v0.2 实现与测试备忘]
- 新增 `sync-pr` 命令时优先使用 `appendFeedbackEvent` 并发文件锁写入 `.docloop/feedback/<doc-id>.jsonl`，勿直接用 `fs.writeFile` 覆盖日志。
- 若 PR 评论含 GitHub URL，可在事件 `ref` 字段保留外部标识便于去重。
:::

:::files
- `packages/docloop/src/feedback.ts` — 反馈 JSONL 事件结构与状态折叠
- `packages/docloop/src/cli.ts` — 命令行入口
:::
