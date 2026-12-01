# Loci

**Token 很廉价，但人类的注意力极其稀缺。** Loci 是面向 AI 协同开发的仓库原生（Repo-native）、不绑定特定 Agent（Agent-agnostic）的可视化验证工作站与负向知识沉淀引擎（`@loci/core` + `loci` CLI）。

在 AI 编程时代，“写代码”早已不是瓶颈；真正的瓶颈在于**如何让冷启动的人类评审者用最低阅读阻力迅速看懂并拍板**，以及**如何防止无状态的下一任 Agent 把已否决方案或已删旧兼容层重新接回来**。Loci 直接基于普通 Git 文件同时解决这两件事：

```view
id: dual-track-lens
kind: interactive
component: ./docs/_views/DualTrackInspector.ts
targets:
  - packages/core/src/markdown.ts#renderAgentMarkdown
  - packages/core/src/pointer.ts#formatContextPointer
isolation: shadow
summary: "交互演示 L0→L1→L2 三层沉淀流转、人类交互验证舞台，以及零 JSX 噪音的 Agent Markdown 孪生体与上下文指针。"
```

<!-- table: compare, verdict, highlight="Loci 双轨架构" -->

| 核心能力 | 纯文本 Markdown | MDX / 传统文档站 | Loci 双轨架构 |
|---|---|---|---|
| 对 Coding Agent 零 JSX/HTML 噪音 | 支持 | 不支持 | 支持 |
| 原生承载交互步进、A/B 对比与沙箱原型 | 不支持 | 支持 | 支持 |
| `L0 Scratch → L1 决策红线 → L2 沉淀` 闭环 | 不支持 | 不支持 | 支持 |
| 基于 `git merge-base` 的目标漂移校验 | 不支持 | 不支持 | 支持 |
| 单一 Git 规范源驱动任意多语言 `i18n` | 不支持 | 不支持 | 支持 |
| 一键复制实时交互帧（上下文指针）给 Agent | 不支持 | 不支持 | 支持 |

## 核心设计原则

1. **人机双轨解耦（严禁 MDX 混写）。** `.md` 正文保持 100% 纯净，绝不塞入 React/HTML/CSS 视图代码；人类所需的交互原型与确定性 fixture 统一隔离在 `_views/` 下，通过 8 行 ` ```view ` 语义契约挂载，并同步输出零噪音 `.md` 孪生端点。
2. **多层记忆流转与负向边界沉淀（`L0 → L1 → L2`）。**
   - **L0 Scratch（`docs/drafts/`）**：按分支/主题隔离的临时方案与狂野交互原型，本地 `dev` 与 PR 预览实时可见，合并主干前由 `loci check --merge-gate` 强制拦截结算。
   - **L1 决策账本（`docs/decisions/`）**：沉淀跨会话架构取舍、放弃的候选方案以及**已删除旧路径的禁回退红线**（新 Agent 启动第一步必读 [`docs/decisions/index.md`](docs/decisions/index.md)）。
   - **L2 长期沉淀（`docs/`）**：单源事实归属（`owns: [...]`）、长期维护的交互验证舞台与双向反向链接。
3. **双向源码追溯与静态防漂移（`loci check`）。** 每个视图显式绑定业务源码锚点（`src/file.c#symbol` 或 `:L10-L40`）；一旦业务代码发生修改而配对的文档、组件或 fixture 未同步更新，`loci check` 自动发出目标漂移（`target-drift`）提醒。
4. **一等公民多语言 `i18n`。** Git 主目录只维护单一规范源，避免多份翻译文件污染 Agent 检索；多语言叠加层存放在 `docs/_i18n/<locale>/`（或由外部翻译缓存注入），支持缺页自动回退与实时热重载。

## 仓库导览

- [`docs/design/protocol-v0.1.md`](docs/design/protocol-v0.1.md) — v0.1 正式协议规范（`L0/L1/L2` 角色划分、`view` 契约、L1 决策格式、上下文指针与交互式防漂移追踪）。
- [`docs/design/architecture.md`](docs/design/architecture.md) — 基于 Cordis 的前后端双内核架构、模块编译面划分与三级沙箱隔离探针。
- [`docs/decisions/index.md`](docs/decisions/index.md) — 活跃架构决策与已作废兼容边界索引。
- [`ROADMAP.md`](ROADMAP.md) — 核心引擎轨道、自举里程碑与 v0.1 明确不做的事。

## 本地验证与启动

```sh
bun install
bun run typecheck
bun run test
bun run check
bun run dev
```
