# 路线图 (Roadmap)

Loci v0.1 作为仓库原生可视化验证工作站与负向知识沉淀引擎的演进轨道。

## Core Engine (`@loci/core` & `loci check`)

- **v0.1 协议与目录角色划分：** 零配置识别 `L0`（`docs/drafts`）、`L1`（`docs/decisions`）、`L2`（`docs`）、`views`（`docs/_views`）与 `i18n`（`docs/_i18n`），详规见 [protocol-v0.1.md](docs/design/protocol-v0.1.md)。
- **Cordis 宿主内核与防漂移 CLI（`loci check`）：** 脱离 Astro/Shiki 冷启动开销，毫秒级校验 `view` 契约、`#symbol` 与 `:Lstart-Lend` 源码锚点、`git merge-base` 目标漂移、常驻文档预算及 `--merge-gate` 草稿结算。
- **Cordis 浏览器舞台与三级沙箱隔离（`<loci-view>`）：** 每视图独立子 `Fiber` 逆序资源回滚、`none | shadow | iframe`（`sandbox="allow-scripts"` 不透明源）隔离舞台，以及一键导出上下文指针，详见 [architecture.md](docs/design/architecture.md)。
- **一等公民多语言 `i18n` 与双轨投影：** 单一 Git 规范源配合 `docs/_i18n/<locale>/` 多语言叠加、未翻译页面自动回退，以及跨 SSR/Client 环境的实时热重载。

## Dogfooding & Starter Kit

- **Loci 自举验证工作站：** 基于 `packages/site/` 直接投影仓库自身的多层记忆架构、交互步进视图、L1 红线卡片与纯净 `.md` 孪生端点。
- **下游接入模板与 CI 工作流：** 提供开箱即用的 `loci check --base origin/main`、`--merge-gate` 合并拦截与 `DOCS_PREVIEW=1` 分支预览构建脚本。

## Deferred (Out of Scope for v0.1)

- **自研无限画布编辑器：** 直接复用开放的 JSON Canvas 1.0（`*.canvas`）生态，不重复造画布编辑器轮子。
- **内置通用 AI 聊天侧栏：** 坚持 Agent-agnostic，通过 `[Loci Context Pointer]` 剪贴板协议无缝衔接任意外部 Agent。
- **重型专属 VS Code 插件：** v0.1 阶段通过标准 `vscode://file/...` 协议实现源码行级跳转即可满足需求。
- **自动化音视频录屏管线：** 待多分支真实试跑暴露明确卡点后再按需设计。
