---
title: 系统架构与核心决策（D1⁠–⁠D8）
description: docloop 自身的模块边界、数据流与基础架构决策记录。
status: stable
kind: architecture
updated: 2026-12-02
code:
  - packages/docloop/src/*.ts
  - packages/docloop/src/client/index.ts
---

## 全局数据流

```mermaid
flowchart LR
  MD[".md 源码（含指令）"] --> Parser["doc-model.ts / remark.ts"]
  Parser --> CLI["CLI（check / promote / feedback）"]
  Parser --> Vite["Starlight 插件 & 虚拟数据模块"]
  Log[".docloop/feedback/*.jsonl"] --> Feedback["feedback.ts（事件折叠）"]
  Feedback --> CLI
  Feedback --> Vite
  Vite --> UI["Web Components + /docloop/ 评审台"]
```

## 架构决策记录（D1–D8）

:::decision[D1：Single Source = Markdown + Remark Directives]{#d1 status=accepted}
同一份 `.md` 文件即是 Agent 的输入源，也是站点的渲染源。不采用 MDX + 导出脚本（避免双份表达漂移）或 YAML 大块数据（手写体验差）。
:::

:::decision[D2：Vocabulary Authority 集中于 vocabulary.ts]{#d2 status=accepted}
所有核心指令的名称、标签约束、属性、校验规则与示例全部以 `packages/docloop/src/vocabulary.ts` 为唯一权威，同时驱动渲染插件、校验模型和生成的参考文档，并由单元测试保障文档与代码同步。
:::

:::decision[D3：Append-only JSONL 事件日志存储反馈]{#d3 status=accepted}
每篇文档对应 `<site>/.docloop/feedback/<doc-id>.jsonl`，事件类型为 `comment | answer | resolve`，状态通过事件折叠计算。锚点绑定标题 slug 与 `ask`/`decision` id；失效锚点标记为 `orphaned` 保留展示而不丢弃。工具链绝不改写 `.md` 正文。
:::

:::decision[D4：生命周期通过 Frontmatter 与目录表达]{#d4 status=superseded}
早期版本使用 `src/content/docs/drafts/` 作为草稿区并通过 frontmatter `status` 协同控制生命周期。已被 `#d8` 替代：文档直接按主题目录组织，生命周期收敛为单一的 frontmatter `status`。
:::

:::decision[D5：基于 retires / code globs 的遗留代码清理门禁]{#d5 status=accepted}
`docloop check` 结合 Git 仓库根目录检测 `retires`：草稿/待对齐阶段若仍匹配文件发出 warning；文档 `stable` 后仍匹配遗留文件则报 error 阻断。`code` glob 匹配不到任何文件时触发过时文档 warning。
:::

:::decision[D6：单 npm 包打包（docloop）]{#d6 status=accepted}
将 Starlight 插件（默认导出与具名 `docloop`）、`docloopSchema`、CLI 可执行文件 `docloop`、`skill/` 与 `templates/` 收敛于单个 npm 包（构建前需确认公网注册表包名占用情况）。客户端零框架依赖，仅在含 Mermaid 的页面懒加载 `mermaid`。
:::

:::decision[D7：静态站点内置只读反馈与 Markdown 导出]{#d7 status=accepted}
生产构建绝不包含开发态写接口；构建时把当前 JSONL 反馈折叠内嵌到页面，支持单条「复制为 Markdown」以及抽屉内「复制全部待处理反馈给 Agent」，让 PR 静态预览页照常参与评审闭环。
:::

:::decision[D8: 生命周期只由 status 表达，文档按主题组织]{#d8 status=accepted supersedes=d4}
文档始终放置在所属功能与主题目录（如 `design/feedback/`、`guides/`）下，任意深度均可存放草稿与稳态文档；生命周期（`draft` / `aligned` / `stable` / `superseded`）**仅由** frontmatter `status` 表达：单一表示消除了目录与状态不一致的边界，`docloop promote` 默认原地转为 `stable` 而不再被迫改动所有跨文档链接，嵌套折叠的主题目录树也能自然随项目规模扩展。
:::

## 模块代码地图

::code[核心反馈事件折叠逻辑（事件溯源状态计算）]{src="packages/docloop/src/feedback.ts" region="foldFeedback"}

:::files
- `packages/docloop/src/vocabulary.ts` — 指令词汇表唯一权威与文档生成函数
- `packages/docloop/src/schema.ts` — Zod v4 frontmatter schema 扩展
- `packages/docloop/src/remark.ts` — 统一兼容 unified 与 Astro satteri 的指令及 Mermaid 转换器
- `packages/docloop/src/doc-model.ts` — 统一解析文档元信息、标题锚点、ask、decision、embed 与 files
- `packages/docloop/src/feedback.ts` — JSONL 读写、路径防穿越校验与事件折叠
- `packages/docloop/src/project.ts` — 跨 CLI 与插件共享的站点及 Git 仓库加载器
- `packages/docloop/src/check.ts` — 生命周期、决策唯一性与遗留代码门禁检查
- `packages/docloop/src/promote.ts` — 门禁校验、文件迁移、embeds 与链接重写
- `packages/docloop/src/integration.ts` — Starlight 插件、dev 反馈端点、`/docloop/` 路由与 `/docloop/tokens.css`
- `packages/docloop/src/client/index.ts` — 无框架 Web Components、页边批注与抽屉面板
:::
