---
title: docloop — 活的协作文档平台
description: 把项目文档站从“事后静态站”变成“沟通 → 对齐 → 沉淀 → 展示”的全流程协作台。
status: stable
kind: reference
updated: 2026-12-02
---

传统项目文档只在代码写完后才补写，开发过程中与 AI Agent 的方案拉锯却散落在聊天窗口和用完即删的临时 `design.md` 里——结论容易丢失，遗留代码不敢删，开发者也容易陷入读不懂长文、情绪暴躁的无效拉锯。

**docloop** 把 Starlight 文档站盘活成从「沟通对齐」到「沉淀展示」的统一工作台：

- **单一事实源**：同一份 `.md` 源码既是 Agent 直接读写的上下文，也在文档站渲染为 `TL;DR`、`ask` 拍板卡片、`options` 对比、`decision` 印章记录、`mermaid` 图表与 `::embed` 交互画布。
- **零正文污染反馈**：页面批注与选项拍板追加写入 `.docloop/feedback/<doc-id>.jsonl`，在 PR 静态预览站点中自动降级为只读 +「复制为 Markdown」给 Agent。
- **生命周期与旧代码门禁**：文档按主题目录组织，`status: draft | aligned` 在 **[评审台](./docloop/)** 与侧栏徽章中集中跟踪，通过 `docloop promote` 升格为 `stable`，并由 `docloop check` 强制检查 `retires` 声明的遗留代码是否已经清理。

## 五分钟体验

1. 打开 **[评审台](./docloop/)** 收件箱查看待对齐草稿、待处理反馈、决策台账（ADR）与遗留清理状态。
2. 阅读示例草稿 **[v0.2：把 PR 评论同步进反馈日志](./design/feedback/v0-2-pr-sync/)**，体验标题批注、选区引用与 `:::ask` 拍板交互。
3. 按 **[快速开始](./guides/quickstart/)** 将 `docloop` 接入任意新仓库或已有 Starlight 项目。
