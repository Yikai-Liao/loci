---
owns:
  - cordis-dual-kernel
  - three-rung-stage-isolation
---

# Loci 架构设计与模块边界

## 1. 核心命题

当 Coding Agent 生成代码的速度远超人类逐行审阅速度时，决定工程演进质量的瓶颈集中在两处：

1. **人类的理解与验证带宽：** 评审者冷启动进入复杂算法、状态机或音频/信号处理改动时，看裸 diff 既慢又易漏；人类需要确定性 fixture 驱动的可交互舞台与清晰的视觉主次（`95% 核心内容，5% 渐进式外框`）。
2. **跨会话 Agent 的负向边界记忆：** 把 UI 代码混进 Markdown 会稀释 Agent 注意力，而被删除的旧代码不会在仓库里留下注释，导致下一轮无状态 Agent 反复把废弃兼容层补回来。

Loci 基于 [`docs/design/protocol-v0.1.md`](./protocol-v0.1.md) 规范，在前后端统一采用 `@deepseek-ai/cordis`（`4.1.0`）管理插件服务与可逆副作用生命周期。点击下方模块节点可检视三层架构的编译边界、输入输出与核心不变量：

```view
id: architecture-inspector
kind: diagram
component: ../_views/ArchitectureMap.ts
targets:
  - packages/core/src/kernel.ts#LociHostService
  - packages/core/src/index.ts#lociIntegration
  - packages/core/src/client/view-host.ts#ViewsService
layout: breakout
isolation: shadow
summary: "三层架构与双编译面交互检视器：点击任意模块查看宿主静态校验、Astro 双轨编译桥与浏览器沙箱舞台的职责与不变量。"
```

---

## 2. 三层模块边界与双编译面（`@loci/core`）

`@loci/core` 在编译器层面严格切分 **宿主面**（`tsconfig.json`，`types: ["node"]`）与 **纯浏览器面**（`tsconfig.client.json`，`types: []`）：静态检查 CLI 绝不加载 SSG 或高亮器，浏览器包绝不混入任何 Node API。

### 第一层：Cordis 宿主内核与静态防漂移引擎

- **`config.ts` — 目录角色与软链守卫：** 解析 `L0`、`L1`、`L2`、`_views` 与 `_i18n` 多语言目录映射，强制执行 `_views` / `_i18n` > `L0` > `L1` > `harness` > `L2` 优先级与 `realpathSync` 仓库根边界校验。
- **`pointer.ts` — 前后端同构纯编码器：** 解析三种源码锚点语法并编解码 `[Loci Context Pointer]`，零 Node 依赖。
- **`protocol.ts` — 契约与锚点扫描器：** 直接在 Markdown AST 上解析 `view` 契约与 `L1` 决策记录，校验符号定义行与行号区间。
- **`kernel.ts`、`check.ts` 与 `cli.ts`（`loci check`）：** 在 `ctx.loci` 上运行可逆检查规则（如常驻文档行数/词数预算），并基于 `git merge-base` 检测 `target-drift` 与 `decision-impact`。

### 第二层：仓库知识图谱与 Astro 6 双轨编译桥

- **`graph.ts` — 单遍图谱与多语言 `i18n` 编译器：** 与 `loci check` 共用唯一 `scanWorkspace` 扫描器，编译单源归属（`owns`）、双向反向链接、`ROADMAP.md` 轨道，以及 `docs/_i18n/<locale>/` 多语言叠加与缺页自动回退。
- **`markdown.ts` — 人机双轨渲染器：** 一轨向人类编译 `<loci-view>` 交互舞台、`scrolly` 滚动联动、Tufte 语义表格与术语悬停标签；另一轨向 Agent 输出零 JSX 噪音的 `.md` 孪生体。
- **`index.ts` — `virtual:loci` 集成与跨环境热重载：** 按实例隔离生成懒加载 `viewRegistry` / `fixtureRegistry`，文件变动时同步失效 Astro 6 的 `ssr` 与 `client` 模块图，实现 Agent 边改、浏览器秒级同步刷新。

### 第三层：Cordis 浏览器舞台与三级爆炸半径隔离

在 AI 协同开发过程中，Agent 会高频向 `_views/` 投放实验性组件、全局样式乃至可能抛错的半成品脚本。`client/view-host.ts` 通过**每视图独立子 `Fiber` 逆序回滚**配合**三级隔离舞台**将爆炸半径彻底关进笼子：

<!-- table: compare, verdict, highlight="iframe" -->

| 隔离级别 | 默认适用资产 | 阻断全局 CSS 污染 | 隔离 `window` 与同源存储 | 保护外层工具栏可用 | 崩溃自动捕获至帧指针 |
|---|---|---|---|---|---|
| `none` | `.svg`、`.canvas`、受信 `.ts` | 不支持 | 不支持 | 支持 | 支持 |
| `shadow` | 带局部 `<style>` 的交互追踪组件 | 支持 | 不支持 | 支持 | 支持 |
| `iframe` | `.html` 与不可信实验脚本 | 支持 | 支持 | 支持 | 支持 |

下方探针直接运行在不透明 `null` 源的 `<iframe sandbox="allow-scripts">` 内，可在实机验证样式隔离、跨文档访问拦截与未捕获异常上报：

```view
id: sandbox-blast-demo
kind: prototype
component: ../_views/SandboxBlastDemo.html
targets:
  - packages/core/src/client/view-host.ts#ViewsService
layout: breakout
isolation: iframe
summary: "运行在 sandbox='allow-scripts' 不透明源 iframe 内的实时隔离探针，验证通配符样式、父页面 DOM 拦截与崩溃捕获。"
```

---

## 3. 自举投影与 v0.1 明确不做的事

- **零重复内容的自举壳层（`packages/site/`）：** 不在 `packages/site/` 内复制任何文档 Markdown，直接投影仓库根目录与 `docs/` 下的真实工程资产。
- **v0.1 克制边界：** 不自研无限画布编辑器（直接复用 JSON Canvas 1.0），不内置绑定特定厂商的聊天侧栏（通过 `[Loci Context Pointer]` 衔接任意 Agent），不开发重型编辑器插件（用 `vscode://file/...` 行级跳转满足源码定位）。
