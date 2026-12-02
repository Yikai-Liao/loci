---
title: 工作流与生命周期
description: 从草稿对齐、遗留代码清理到稳态归档的完整生命周期规则。
status: stable
kind: guide
updated: 2026-12-02
sidebar:
  order: 4
---

## 文档状态机

每篇文档通过 frontmatter 中的 `status` 与所在目录管理生命周期（注意：永远不要使用 Starlight 内置的 `draft: true` 键，因为它会在生产构建中隐藏页面，导致 PR 预览站点无法审阅草稿）：

```mermaid
flowchart LR
  D[draft · 草稿区 drafts/] -->|收拢意见、ask 转为 decision| A[aligned · 已对齐]
  A -->|实现代码、删除 retires 旧代码、清空反馈| S[stable · 正式文档 design/guides]
  S -->|被新方案取代| X[superseded · 已替代]
```

## 为什么不在正文里写反馈？

- **避免合并冲突**：多人评论或 Agent 处理状态全部记录在 `.docloop/feedback/<doc-id>.jsonl` 的追加式日志中，正文 `.md` 只因设计修改而改动。
- **状态由事件折叠而来**：一条 `comment` 或 `answer` 事件在没有对应的 `resolve`（`ref` 指向原反馈 ID）之前，始终处于 `open` 待处理状态。
- **锚点漂移可感知**：即使大幅改写了某节标题文字导致旧锚点失效，对应反馈也不会被静默丢弃，而是标记为 `orphaned` 继续展示在评审台与抽屉中。

## 遗留代码清理门禁（`retires`）

传统开发最大的痛点之一是重构后遗留文件没人敢删。在方案草稿阶段就可以把即将淘汰的旧文件路径写进 frontmatter：

```yaml
retires:
  - src/legacy-auth/*.ts
code:
  - src/auth/**/*.ts
```

- 在 `draft` / `aligned` 阶段：`docloop check` 对仍匹配的 `retires` 路径给出 **warning**，提醒尚待清理。
- 一旦 `status: stable`：`docloop check` 对仍匹配的 `retires` 路径报 **error** 阻断 CI，强制在沉淀归档前真正删除死代码。
- 若 `code` glob 匹配不到任何文件，`check` 会报过时文档 **warning**，提醒更新文档或退役过时说明。

## 归档命令（`docloop promote`）

归档前必须通过两道硬门禁：**没有未处理的反馈** 且 **文档中不再有未转换的 `:::ask`**。执行：

```bash
npx docloop promote drafts/auth-token --to design/auth-token
```

命令会自动完成：

1. 将文档移至 `src/content/docs/design/auth-token.md`，更新 `status: stable` 与 `updated` 日期；
2. 迁移 `public/embeds/drafts/auth-token/` 到新目录；
3. 扫描所有文档把指向旧路径和旧 embed 的链接自动改写为新路径；
4. 删除 `.docloop/feedback/drafts/auth-token.jsonl`（历史对话与决策演变保留在 Git 提交记录中）。
