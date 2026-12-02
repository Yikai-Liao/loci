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

每篇文档始终按主题与功能域目录（例如 `design/auth/`、`guides/`）存放在原地，**仅通过** frontmatter 中的 `status` 管理生命周期（注意：永远不要使用 Starlight 内置的 `draft: true` 键，因为它会干扰全站内容收集）：

```mermaid
flowchart LR
  D[draft · 主题目录下起草] -->|收拢意见、ask 转为 decision| A[aligned · 待对齐待实现]
  A -->|实现代码、删除 retires 旧代码、清空反馈| S[stable · 稳态沉淀]
  S -->|被新方案取代| X[superseded · 已替代]
```

所有 `status: draft` 与 `status: aligned` 的文档会自动加上侧栏状态徽章，并汇总到 **[评审台（`/docloop/`）](../../docloop/)** 的收件箱中按主题分组与优先级排序。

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

归档前必须通过两道硬门禁：**没有未处理的反馈** 且 **文档中不再有未转换的 `:::ask`**。在主题目录下直接原地转为 `stable`：

```bash
npx docloop promote design/auth/auth-token
```

若确实需要迁移目录路径，可附加 `--to <new-path>`：

1. 将 frontmatter 更新为 `status: stable` 与最新 `updated` 日期（若指定 `--to` 则同时移动 `.md` 与 `public/embeds/<doc-id>/` 并改写全站链接，否则原地升级、保留 URL 零断链）；
2. 清理 `.docloop/feedback/<doc-id>.jsonl`（历史对话与决策演变保留在 Git 提交记录中）。
