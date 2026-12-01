# 在 Loci 中协作开发

Loci 是仓库原生、不绑定特定 Agent 的可视化验证工作站与知识沉淀引擎（`@loci/core` + `loci` CLI）。

## 新会话 Agent 强制读取顺序

在提出方案或修改任何代码前，必须严格按以下顺序建立上下文：

1. [`docs/decisions/index.md`](docs/decisions/index.md) — **第一步必读。** 列出当前生效的架构决策，以及**已彻底删除、严禁重新接回的旧路径与兼容层红线**。
2. `docs/drafts/<topic>/`（若当前分支存在）— 当前分支正在推进的 `L0` Scratch 原型与验证计划。
3. [`docs/design/protocol-v0.1.md`](docs/design/protocol-v0.1.md) 与 [`docs/design/architecture.md`](docs/design/architecture.md) — v0.1 正式协议契约与三层模块边界。

## 架构红线（不可违背）

- **保持 Markdown 对 Agent 纯净（零 MDX / 零内联 UI）。** 严禁在 `.md` 中混写 JSX/TSX、HTML/CSS 组件代码或多行裸 SVG；一切交互视图、追踪器、沙箱原型统一放入 `_views/`，通过 ` ```view ` YAML 契约挂载。
- **路径去品牌化。** 严禁将需要 Git 追踪的文档、草稿或决策塞进 `.loci/` 隐藏目录；受追踪资产一律放在标准语义目录（`docs/`、`docs/decisions/`、`docs/drafts/`、`docs/_views/`），`.loci/` 仅作为 `.gitignore` 中的本地缓存目录。
- **`@loci/core` 零样式与零框架绑定。** 核心包只负责协议解析、图谱编译、`loci check` 防漂移校验、无头 `<loci-view>` DOM 钩子与 `.md` 孪生体；视觉令牌与前端框架适配器由下游站点壳层持有。
- **零投机性历史兼容层。** 严格遵守 `docs/decisions/index.md`，绝不为已废弃的 v0.1 前旧概念补回别名或 fallback。

## 完成任务前的三道必过门禁

```sh
bun run typecheck
bun run test
bun run check
```
