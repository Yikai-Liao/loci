---
title: 系统架构与核心决策
description: docloop 的 7 项基础架构决策记录（D1–D7）。
status: stable
kind: architecture
updated: 2026-12-02
code:
  - packages/docloop/src/*.ts
---

:::decision[D1：单仓 Markdown + Remark 指令为唯一事实源]{#d1 status=accepted}
Agent 直接读写 `.md` 源码，站点通过 remark/satteri 插件渲染为交互组件，消除双份表达漂移。
:::

:::decision[D3：每篇文档一个 Append-only JSONL 反馈日志]{#d3 status=accepted}
所有批注、回答与解决记录写入 `.docloop/feedback/<doc-id>.jsonl`，避免改写正文引发冲突。
:::
