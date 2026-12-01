---
status: active
branch: main
affects:
  - packages/core/src
  - skills/loci-authoring
---

# 纯 v0.1 协议，不保留历史兼容垫片

## 最终决定

Loci v0.1 唯一标准化为以下核心形态：
- `docs/` 下的四类语义目录：`docs/drafts/`（`L0` 分支草稿）、`docs/decisions/`（`L1` 决策账本）、`docs/`（`L2` 长期沉淀）与 `docs/_views/`（人类交互组件与 fixture 隔离目录）。
- 唯一围栏契约语法 ` ```view `，编译为无头自定义元素 `<loci-view>`，支持一键导出上下文指针与环境感知源码跳转链接。
- 唯一静态完整性与防漂移命令 `loci check`（含 `--base <rev>` 漂移告警与 `--merge-gate` 草稿结算门禁），彻底脱离 Astro 与语法高亮器的启动开销。

## 放弃的候选方案

- **同时保留 `figure` 与 `view` 两套围栏及 `<doc-figure>` 标签别名：** 双倍放大解析器、渲染器与测试面，且不存在任何需要迁移的外部生产用户。
- **将 `.tsx` 视图或 `.json` 数据混放在 `.md` 正文同目录（非 `_views/`）：** 会污染 Coding Agent 执行 `ripgrep` 与目录枚举时的语义信噪比。
- **依赖单一全局手工 `defineFigures` 注册表：** 多分支并行新增交互视图时极易在同一个注册表文件上产生合并冲突。

## 已作废的旧行为与兼容边界

- Loci 当前处于 v0.1 首发前阶段，无任何外部存量数据需要向后兼容。
- 以下历史标识符与旧文件路径已彻底删除，**严禁以别名、fallback 或 deprecated 垫片形式重新引入**：
  - 围栏名 ` ```figure `、自定义元素 `<doc-figure>` 及 `figureTagAliases` / VitePress `<script setup>` 剥离逻辑。
  - 旧配置与入口名 `DocKitConfig`、`docKit()`，以及已删除文件 `packages/core/src/check-drafts.ts`、`packages/core/src/client/figure-host.ts`。
  - 旧层级目录名 `playground`（`_playground/`）与 `working`（`docs/working/`）。
