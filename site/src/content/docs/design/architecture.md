---
title: 系统架构与核心决策（D1⁠–⁠D11）
description: docloop 自身的模块边界、数据流与基础架构决策记录。
status: stable
kind: architecture
updated: 2026-12-02
code:
  - packages/docloop/src/*.ts
  - packages/docloop/src/client/**/*.ts
  - packages/docloop/src/server/**/*.ts
---

## 全局数据流

```mermaid
flowchart LR
  MD[".md 源码（含指令）"] --> Parser["doc-model.ts / remark.ts"]
  Parser --> CLI["CLI（serve / check / promote / feedback / context）"]
  Parser --> Build["Astro + Starlight 静态构建（含 Pagefind）"]
  Log[".docloop/feedback/*.jsonl"] --> Feedback["feedback.ts（事件折叠）"]
  Feedback --> CLI
  Feedback --> Build
  Build --> Dist["纯静态产物（dist/ 或 A/B 槽位）"]
  Dist --> StaticHost["纯静态部署（PR 预览 / 生产站）"]
  Dist --> Serve["docloop serve（Node Cordis + SSE + http-api.ts）"]
  Serve --> UI["Cordis 浏览器运行时（liveSync + Comlink 沙盒）"]
  StaticHost --> UI
```

## 架构决策记录（D1–D11）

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

### 浏览器运行时与沙盒底座选型

::::options[D9 浏览器运行时与组件沙箱方案对比]
:::option[@deepseek-ai/cordis + comlink]{chosen}
以精确锁版本的 `@deepseek-ai/cordis@4.1.0` 作为浏览器端服务容器（`page` / `theme` / `feedback` / `anchors` / `sandbox`）与插件 fiber 生命周期底座，借助 `ctx.effect` / `ctx.on` 实现监听、Observer、DOM 挂载的可逆回收，通过 `feedback/before-submit` waterfall 组合引用与立场增强；`::embed` 沙盒经单次握手移交 `MessagePort`，直接用 `comlink`（`expose` / `wrap` / `proxy`）承载能力受限的 RPC。两者均为纯浏览器 ESM（无 Node polyfill），实测压缩后 `guest.js` 仅 ~13.1 KB gzip、host 核心 ~22.1 KB gzip。
:::
:::option[保持现状打补丁]
继续在单体 `client/index.ts` 与散落的 Custom Element 里用 `initialized` / `querySelector` 布尔守卫防止重复挂载、用 `postMessage('*')` + `ev.source` 散落通信。无法在 HMR 或节点卸载时完整回收监听与 DOM，新增沙盒能力缺少能力白名单边界。
:::
:::option[手写插件系统 / 手写 RPC]
自行维护服务注册表、依赖激活顺序、`waterfall` 管线与 `MessagePort` 请求关联 / 错误透传协议，重复造轮子且边界语义（如重入销毁、Promise 错误序列化、回调代理清理）极易出错。
:::
:::option[@deepseek-ai/dsh-cordis-client-runner / dsh-cordis-host-runner]
peerDependencies 会拉入 React 以及整套 dsh `agent` / `llm` / `session` / `api-gateway` 运行时栈，且均处于 `rc` 阶段，体积与复杂度远超文档站轻量定位。
:::
:::option[@deepseek-ai/cordis-plugin-hmr]
面向 Node / chokidar 文件系统监听与后端插件热替换；docloop 的浏览器端 HMR 由 Vite 驱动，只需 fiber 级可逆卸载重装，不需要在客户端引入 Node 文件监视。
:::
::::

:::decision[D9: 浏览器运行时与组件沙箱基于 cordis]{#d9 status=accepted}
客户端宿主与 `::embed` 沙盒运行时统一构建在 `@deepseek-ai/cordis` 与 `comlink` 之上；项目自定义组件遵循 `{ inject, apply(ctx, { el, attrs, label }) }` 契约按元素实例挂载独立 fiber，沙盒画布仅能通过 `MessagePort` 消费显式 `caps` 授权的能力。**已知风险与缓解**：精确锁定 `@deepseek-ai/cordis` 为 `4.1.0` 与 `comlink` 精确版本（不使用 `^` 浮动），并以单元销毁测试、HMR 重挂载测试及真实浏览器双模式沙盒 E2E 守卫我们依赖的每项语义。
:::

### 本地人机评审运行时选型

::::options[D10 本地预览与人机协作运行时方案对比]
:::option[静态构建器 + docloop serve（Node Cordis 双槽位托管 + SSE 热同步）]{chosen}
Astro + Starlight 退居后台静态构建器（产出与纯静态部署完全一致的 HTML + Pagefind 索引），由轻量 Node Cordis 服务（`BuilderService`、`EventStreamService`、`WatcherService`、`HttpServerService`）托管 `.docloop/serve-cache/slot-{a,b}` 双槽位原子切换，仅在 HTTP 响应边缘注入 `<meta name="docloop-live" content="1">` 升级浏览器交互能力。切页走纯静态缓存、Pagefind 全文搜索满血可用、`.jsonl` 反馈零重建推送、构建失败自动保留上一版好槽位，且纯静态 PR 预览与生产部署产物零污染。
:::
:::option[继续用 astro dev（Vite dev server）支撑日常文档评审]
Vite 针对前端源码毫秒级 HMR 优化，每次切页走 dev SSR 与无缓存模块图，内存重、易字体抖动，且因为不输出 `dist/` 导致 Starlight 内置 Pagefind 全文搜索直接不可用；仅适合修改 Astro/主题源码时使用。
:::
:::option[抛弃 Astro 改写纯前端 SPA Markdown 渲染器]
虽然本地启动最快，但会丢失零 JS 静态 PR 预览、SEO、Starlight 成熟排版/Shiki/i18n 与同一仓库直发公开文档站的能力，需要重造大量基础设施。
:::
::::

:::decision[D10: 本地人机评审采用 docloop serve（双端 Cordis + 纯静态产物零耦合）]{#d10 status=accepted}
本地人机评审默认通过 `docloop serve` 启动 Node Cordis 静态预览服务，与 `astro dev` 共用唯一 HTTP 信任边界 `packages/docloop/src/http-api.ts`（`/__docloop/feedback`、`/llms.txt` 与同源 CSRF 校验）。磁盘上的静态构建产物永远保持纯静态（绝不写入 `docloop-live` 标记），确保 `astro build`（生产）与 `DOCLOOP_MODE=preview astro build`（PR 预览）可直接部署到任意纯静态托管平台；仅在 `docloop serve` 本地运行时经 HTTP 响应边缘标记自动激活实时提交与浏览器 `liveSyncPlugin` 无刷同步。
:::

### 框架适配与业务边界

:::decision[D11: 项目快照独立于 Astro，页面刷新复用同一生命周期]{#d11 status=accepted}
`project.ts` 负责读取文档与反馈，`snapshot.ts` 负责投影预览、在线评审和发布所需的业务数据，`mode.ts` 负责模式选择。Astro 集成层调用这些模块，不再拥有项目快照的定义；路由索引随快照建立一次。浏览器反馈类型从存储线程类型派生，避免两端独立维护同一份字段定义。

正文更新由 `liveSyncPlugin` 发出 `docloop:refresh` 请求，`DocloopHead` 使用 Astro `navigate` 执行。普通切页与实时刷新统一经过 Astro 的 head / 样式 / 脚本处理以及 `astro:page-load`，后者是宿主重挂载入口。刷新保留当前 URL 锚点和滚动位置；存在未提交输入时仍由用户选择应用更新。关闭 transitions 时退回浏览器整页刷新。

不再公开手写 DOM 替换函数 `applyFetchedDocumentSwap`，组件 fiber 查询与注册表重置也仅供内部测试直接导入。现有组件注册、宿主挂载、Guest SDK 等入口保持不变。
:::

D11 收敛数据与页面生命周期的边界。全站反馈计数和评审台明细仍来自构建快照；把这些派生视图接到实时反馈数据，以及为反馈绑定文档版本，是后续独立工作。完整 Astro 构建与 A/B 槽位仍按 D10 执行。

## 模块代码地图

::code[核心反馈事件折叠逻辑（事件溯源状态计算）]{src="packages/docloop/src/feedback.ts" region="foldFeedback"}

:::files
- `packages/docloop/src/vocabulary.ts` — 指令词汇表唯一权威与文档生成函数
- `packages/docloop/src/schema.ts` — Zod v4 frontmatter schema 扩展
- `packages/docloop/src/remark.ts` — 统一兼容 unified 与 Astro satteri 的指令及 Mermaid 转换器
- `packages/docloop/src/doc-model.ts` — 统一解析文档元信息、标题锚点、ask、decision、embed 与 files
- `packages/docloop/src/feedback.ts` — JSONL 读写、路径防穿越校验与事件折叠
- `packages/docloop/src/http-api.ts` — `/__docloop/feedback`、`/llms.txt` 与同源 CSRF 校验单一权威
- `packages/docloop/src/project.ts` — 跨 CLI 与插件共享的站点、Git 仓库加载器与文档 URL 规则
- `packages/docloop/src/snapshot.ts` — 独立于 Astro 的项目快照投影
- `packages/docloop/src/mode.ts` — CLI / 集成 / 内容加载器共享的模式选择
- `packages/docloop/src/check.ts` — 生命周期、决策唯一性与遗留代码门禁检查
- `packages/docloop/src/promote.ts` — 门禁校验、文件迁移、embeds 与链接重写
- `packages/docloop/src/integration.ts` — Starlight 插件、dev 反馈端点、`/docloop/` 路由、`/docloop/tokens.css` 与 `/docloop/guest.js`
- `packages/docloop/src/server/index.ts` — 基于 `@deepseek-ai/cordis` 的 `docloop serve` 本地预览运行时（A/B 原子槽位、SSE 与文件监听）
- `packages/docloop/src/client/index.ts` — 基于 `@deepseek-ai/cordis` 的浏览器宿主运行时、插件（含 `liveSyncPlugin`）与项目组件加载器
- `packages/docloop/src/client/guest.ts` — 打包为 `/docloop/guest.js` 的沙盒 Guest Cordis 运行时（`comlink` + `MessagePort`）
:::
