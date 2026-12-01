# 活跃架构决策与已作废兼容边界索引

新接入任务的 Coding Agent 在规划或改写代码前**必须最先阅读本索引**，严禁将已否决方案或已彻底删除的历史兼容路径重新接回仓库。

## 活跃决策（`status: active`）

- [纯 v0.1 协议，不保留历史兼容垫片](./pure-v0.1-protocol.md) — 统一收敛至 `docs/drafts`（`L0`）、`docs/decisions`（`L1`）、`docs/_views`、` ```view ` 契约、`<loci-view>` 与 `loci check`；彻底废弃 `doc-kit`、`figure`、`_playground`、`docs/working` 等旧概念。
- [采用 Cordis 插件内核与三级视图舞台沙箱隔离](./cordis-plugin-and-sandbox-kernel.md) — 前后端统一采用 `@deepseek-ai/cordis`（`ctx.loci` 与 `ctx.views`）、每视图独立子 `Fiber` 逆序资源回滚、`none | shadow | iframe` 三级隔离舞台及单源 `snapshot()` 状态导出；废弃 `mountAdapter` 回调与 `ctx.setState` 双状态通道。
