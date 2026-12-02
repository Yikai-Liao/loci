---
name: docloop
description: >-
  当需要向人类提出超过约一屏的设计方案、架构提案、技术选型权衡，或沉淀长期决策/架构/复盘记录时使用。
  在项目文档站草稿区用统一组件展示并与用户对齐，不再在聊天窗堆长篇 Markdown，也不在仓库留用完即删的 design.md / architecture.md。
---

# docloop：从沟通对齐到长期沉淀

用项目文档站替代聊天窗口长文和一次性 `design.md`。同一份 `.md` 源码既是 Agent 读写的事实源，也是站点为人类渲染的校样页面。

## 何时必须走 docloop（而非聊天长文）

- 方案讨论、架构设计或技术取舍超过 **约一屏**；
- 存在需要人类拍板的选型分歧（需要记录 `ask` 与最终 `decision`）；
- 本次改动会替换或淘汰旧代码（需要用 `retires` 追踪删除责任）；
- 完成后需要保留给人或后续 Agent 查阅的架构说明与决策台账。

纯局部报错排查、单行小修或明确指令下的机械执行，直接动手即可，不需要新开草稿。

## 完整协作闭环

1. **按主题建稿**：选择最贴近现有相关文档的主题路径，运行 `npx docloop new <topic-path>/<slug> --title "<简洁标题>"`（例如 `design/feedback/pr-sync`），在 `src/content/docs/<topic-path>/<slug>.md` 创建 `status: draft` 草稿（不再使用 `drafts/` 独立草稿目录；若只传裸文件名会报错并提示已有主题目录）。
2. **写作**：按下方写作规则填写草稿（首屏 `:::tldr`、结构图、对比与 `:::ask`、`:::risk`、`:::files`）。
3. **邀审**：本地协作优先运行 `npx docloop serve --port 4399` 启动轻量静态预览服务（切页零 Vite SSR 开销、Pagefind 全文搜索满血可用、文件变更后台双槽位原子重建 + 浏览器无刷同步；只有修改主题/Astro 源码时才需 `astro dev`），把预览 URL（例如 `http://127.0.0.1:4399/<topic-path>/<slug>/`）和 **具体需要人类拍板的 1–3 个问题** 直接发给用户；`/docloop/` 评审台会作为全局收件箱自动按主题聚合所有 `draft`/`aligned` 草稿、待处理反馈与未拍板 `ask`。
4. **收反馈**：人类在网页标题旁批注或直接在 `:::ask` 选型提交后，运行 `npx docloop feedback` 拉取所有待处理条目（含引用文本、选项和锚点位置）。注：`docloop serve`、`astro dev` 与设置 `DOCLOOP_MODE=preview` 的纯静态 PR 预览构建均包含 `draft`/`aligned` 文档及反馈视图（静态构建产物本身零本地耦合，可直接部署到任意静态托管）；默认 `astro build`（`production`）会从构建产物排除未定稿页面、剥离反馈并只保留稳态决策台账。
5. **修订并消项**：
   - 修改正文回应意见，每处理完一条就执行 `npx docloop resolve <feedback-id> --note "<处理结论>"`；
   - 将已拍板的 `:::ask` 替换为正式的 `:::decision[...]{#id status=accepted}`（若推翻旧决策，把旧决策改为 `status=superseded` 并在新决策加 `supersedes=old-id`）；
   - 所有分歧收敛后，把 frontmatter `status` 改为 `aligned`（侧栏自动展示 `待对齐` 徽章）。
6. **实现与清旧**：按对齐方案写代码，删除 frontmatter `retires` 声明的废弃旧代码，更新 `code` 映射。
7. **门禁与升格稳态**：运行 `npx docloop check` 确认 `0 errors`（特别是 `retires` 已清理、`stable` 文档无残留 `ask`），执行 `npx docloop promote <topic-path>/<slug>` 原地将 `status` 改为 `stable` 并清理反馈日志（仅在确实要迁移路径时传 `--to <new-path>`）。**保留 `::::options` 中被否决的 `:::option` 及其取舍理由**，并在选定项标注 `{chosen}`（若 `stable` 文档存在无 `chosen` 的 `::::options` 组，`docloop check` 会发出 `options/no-chosen` 警告）。

## 上下文召回（`/llms.txt` 与 `docloop context`）

在修改既有代码前，先定位它受哪些架构决策、设计约束或淘汰计划制约：

- 构建产物根目录提供紧凑索引 **`/llms.txt`**（仅列标题、摘要、仓库源码路径/URL、状态、`decision` ID 与 `code` globs，不内联全文；生产构建只含稳态文档，预览构建含草稿分组）。
- 本地开发时优先执行 `npx docloop context --for <repo-relative-file>` 查询与目标源码文件关联的设计/决策文档（同时匹配 frontmatter `code` globs 与正文 `::code` 精确 `#region` 引用）；若目标文件命中某篇文档的 `retires`，命令会给出警告提醒停止追加新依赖。

## 写作铁律（降低阅读阻力，保护用户情绪）

- **结论先行且可证伪**：草稿必须以 `:::tldr` 开头，写清 **判断（结论）**、**证据（数据或代码依据）**、**推翻条件（什么事实出现时应推翻当前判断）**、需拍板的问题锚点与核心代价。
- **按“判断 → 依据 → 取舍 → 风险”的阅读顺序排版**：第一屏让读者先看懂“要做什么、依据什么、要我拍板什么”；不要按操作过程流水账组织，也不人为硬卡字数或分钟数，而是把完整背景与次要推演放进 `<details>` 折叠块、把源码放进 `::code`、把模块索引放进 `:::files`。
- **一页一个决策主题，视觉可扫读**：短段（每段聚焦一个论点）、显式小标题与对比卡取代连续长文墙；出现第二个独立命题时另起一篇文档。
- **主动暴露代价与不确定性**：用 `:::risk` 写清失败模式、迁移成本与回滚代价，严禁只写收益隐藏坑点。
- **不迎合——带证据直说**：当用户提出的方案存在约束冲突、性能隐患或耦合代价时，直接用数据和代码位置指出，给出更好的替代项；不要顺从地把矛盾需求硬缝进去。
- **每个 `:::ask` 控制在 ≤3 个选项**：并把推荐项放在第一条且以 `(推荐)` 开头，简明写清为什么推荐以及不选其他项的原因（超过 4 个选项会触发 `docloop check` 警告）。
- **结构用图不用长文**：数据流、状态机和交互原型优先用 `mermaid` 流程图（站点已默认启用 `handDrawn` 手绘模式并自动同步白板配色）或 `::embed` 交互画布表达，文字只解释“为什么选这样”。绘制 `flowchart` 时，可用 `class NodeId key` 为关键步骤节点加上主题内置 `key` 类（`sketch` 主题会自动渲染为荧光笔底色 + 红笔描边），并在图下附一行简短说明（`<p class="docloop-diagram-note">↑ ...</p>` 仅限 1 行）。
- **荧光笔只划最关键 1–2 句**：在 `:::tldr` 或核心判断中用 `<mark>...</mark>` 标出审阅者最不能错过的 1–2 句结论或风险，切忌整段泛滥高亮。
- **不在 Markdown 中内联图形或前端代码**：禁止直接在 `.md` 里手写 `<svg>`、`<style>`、`<script>`、`<canvas>` 或超过 10 行的原始 HTML（会触发 `md/inline-visual-code` warning）；复杂图示与交互原型放进 `public/embeds/<doc-id>/` 并用 `::embed[文字摘要]` 嵌入。
- **源码用 `::code` 活引用**：在方案或架构文档需要展示关键代码时，用 `::code[说明]{src="..." region="name"}` 从仓库源码实时抽取 `#region`（优先于脆性 `lines`），并在 `:::files` 列出全景模块地图，禁止在正文静态复制大段代码。
- **Agent 备忘用 `:::agent` 隔离**：需要交代给后续 Agent 的实现细节或约束，放入 `:::agent[主题]`（预览态默认折叠，生产态自动移除）；严禁把需要人类拍板的 `ask`、`decision`、`options`、`tldr` 或 `risk` 藏进 `:::agent`。
- **不写过程日记**：禁止出现“首先我读取了 X 文件，然后我尝试了 Y 方法，最后我修改了 Z”的流水账。

## 交互画布（`::embed`）与演示生命周期规则

当静态文字或 Mermaid 难以说清复杂界面原型、状态流转或交互细节时，可在站点 `public/embeds/<doc-id>/` 下生成独立 HTML 页面并用 `::embed` 嵌入：

- **必须提供文字摘要**：`::embed[概括画布内容与结论的纯文本]{src="/embeds/<doc-id>/name.html" height=420}`；Agent 与无 JS 阅读器依赖这段文字理解画布，缺失摘要会被 `docloop check` 报错拦截。
- **直接复用内建自适应布局策略与 `/docloop/guest.js` 沙盒通信（`sandbox="allow-scripts"` 安全隔离）**：画布 HTML 头部引入 `<link rel="stylesheet" href="/docloop/fonts.css" />` 与 `<link rel="stylesheet" href="/docloop/tokens.css" />`，**无需手写媒体查询、全屏适配或暗色滚动条 CSS**——直接给 `<body>` 加 `dl-paper dl-app`，并用 `.dl-toolbar`、`.dl-stage`（单视口 Canvas/3D/SVG）、`.dl-split` / `.dl-split--sidebar`（容器查询自动分栏）与 `.dl-panel` 搭骨架，即可同时获得窄栏自适应、零多余滚动条和真全屏 `flex: 1` 撑满。配合 `/docloop/guest.js`（`caps="theme,frame"`），自动同步 `<html data-theme>`、`<html data-fullscreen>` 与高度，并可直接调用 `DocloopGuest.fitCanvas(canvas)` 与 `DocloopGuest.readThemePalette()`：
  ```html
  <body class="dl-paper dl-app">
    <div class="dl-toolbar">...</div>
    <div class="dl-stage"><canvas id="stage"></canvas></div>
    <script src="/docloop/guest.js"></script>
    <script>
      void window.DocloopGuest.connectGuest({ caps: ['theme', 'frame'] });
      // Canvas 循环内直接调用：
      // const { width, height, dpr } = window.DocloopGuest.fitCanvas(canvas);
      // const pal = window.DocloopGuest.readThemePalette();
    </script>
  </body>
  ```
  不要手写 `window.parent.postMessage('*', ...)` 或直接请求未在指令 `caps="..."` 中声明的能力。
- **控制高度与自包含**：不要加载外部 CDN 依赖；按内容设置合理 `height` 避免大块空白。
- **Promote 时的演示清理生命周期**：草稿升格为 `stable` 时，`docloop promote` 会自动列出关联的 `embeds` 文件；对于仅为对齐阶段推演用的一次性交互原型，确认无长期文档价值后应随手清理其 HTML 文件及 `::embed` 引用。若删除或迁移了文档却遗留了 `public/embeds/<id>/`，`docloop check` 会发出 `embed/orphan-dir` 警告。

## 主题与自定义换肤

`docloop()` 默认启用 `theme: 'sketch'`（手绘白板与暗色黑板），支持通过参数一键切换或扩展为自定义主题：

- **切换内置主题**：在 `astro.config.mjs` 中传入 `docloop({ theme: 'plain' })`，可去掉所有手绘倾斜、虚线与额外字体包（zero extra font transfer），完全继承宿主 Starlight 主题配色与排版，`mermaid` 自动回退为 `classic` 风格。
- **生成并定制项目主题**（当用户要求按品牌色或自有风格换肤时）：
  1. 执行 `npx docloop theme init --from plain --dir docloop-theme`（或 `--from sketch`）导出完整主题模板；
  2. 在 `astro.config.mjs` 设置 `docloop({ theme: './docloop-theme' })`；
  3. 同时维护 `docloop-theme/tokens.css` 中的浅色（`:root`）与暗色（`@media (prefers-color-scheme: dark)` 与 `:root[data-theme='dark']`）全量 `--dl-*` 变量（保持所有契约变量完整，且**不要在 `tokens.css` 内写 `@import`**；字体引入放到同目录 `fonts.css`，额外装饰放到 `skin.css`）；
  4. 执行 `npx docloop check` 确认 `theme/missing-token` 与 `theme/tokens-import-forbidden` 均为 `0 warnings`。

## 表达阶梯与项目自定义组件（Expression Ladder）

撰写文档前，先运行 `npx docloop components` 查看当前项目已定义的完整指令词表（核心指令 + 项目自定义组件）。按表达成本由低到高选择载体：

1. **Markdown / Mermaid / `::code`（默认首选）**：列表、表格、`mermaid` 流程图能说清的内容不升级重型组件；需要展示实现逻辑时直接用 `::code[说明]{src="..." region="..."}` 活引用仓库 `#region`，面向后续 Agent 的细节放到 `:::agent`。
2. **一次性 / 非信任交互画布（`::embed`）**：当静态文字与 Mermaid 难以说清复杂交互原型、动态状态、外部脚本拼装或仅用于当前草稿的一次性演示时，写入 `public/embeds/<doc-id>/` 并用 `::embed[文字摘要]{src="/embeds/<doc-id>/x.html" caps="theme,frame"}` 在沙盒内隔离嵌入，通过 `/docloop/guest.js` 与 `tokens.css` 接入主题和高度通信；**不要把 `<svg>`/`<style>`/`<script>`/`<canvas>` 直接写进 `.md`**。
3. **可信可复用项目级组件（`docloop/components/<name>/`）**：当某类视觉表达模式可信且会在项目里**多篇文档复用**（例如时间线、对比矩阵、状态徽章），或用户明确要求抽成可复用页面内组件时，优先使用页面内项目组件，执行 `npx docloop component new <name>`（或 `--kind leaf`）生成组件骨架：
   - 必须定义 `component.json`（含 `name`、`kind`、`label`、`attrs`、`description`、`textEquivalent`、`example`）与 `element.js`（默认导出 `{ inject?: string[], apply(ctx, { el, attrs, label }) }` Cordis 插件对象，只读取声明在 `inject` 中的宿主服务、禁止注册 `window` 级监听，并用 `ctx.effect` 在服务端预渲染的 HTML 上渐进增强，节点移除或禁用 JS 时回退内容仍完整可读），可选 `style.css`（使用 `--dl-*` 变量保持明暗主题一致）；
   - 站点仅在页面实际出现 `<docloop-x-<name>>` 时按需懒加载对应的 `element.js`，按实例挂载并随节点移除自动销毁 fiber；
   - 命名不得与核心指令或 Starlight 内置 aside（`note`/`tip`/`caution`/`danger`）冲突。
4. **提议沉淀回核心词表**：若某个项目组件在多个仓库被证明是通用刚需，可在复盘文档中提议将其升格为 `docloop` 核心指令。

> **安全边界（Trust Model）**：`docloop/components/*` 作为项目仓库受审代码随站点主文档脚本执行，可自由读取宿主 `--dl-*` 样式上下文；`::embed` 则以 `sandbox="allow-scripts"` 在独立 iframe 中隔离运行（不可访问宿主 DOM/Storage），适合承载快速试错的一次性交互原型。

## 组件参考

<!-- DOCLOOP:REFERENCE:START -->

<!-- GENERATED FROM packages/docloop/src/vocabulary.ts — DO NOT EDIT MANUALLY -->

### `tldr`（container）

- **语法**：`:::tldr[可选标题]`
- **用途**：首屏结论块：先说结论、需读者拍板的问题与核心代价。
- **标签**：可选（可选标题（默认显示“一句话结论 / TL;DR”））
- **文本等价**：Agent 与人类共读的开篇摘要，概括方案结论、待拍板问题与核心代价。
- **校验规则**：草稿（status: draft | aligned）建议以 :::tldr 开头，缺失时触发 warning。

```markdown
:::tldr
**结论**：采用单仓 Markdown + remark 指令作为唯一事实源。
**需决策**：确认目录生命周期划分（`#lifecycle`）。
**代价**：团队需遵守 `docloop check` 门禁。
:::
```

### `ask`（container）

- **语法**：`:::ask[问题]{#id}`
- **用途**：交互式待决问题卡片：向审阅者征求选型拍板与意见。
- **标签**：必填（必填：明确具体的决策问题文本）
- **属性**：
  - `#id`（必填）：必填：文档内唯一锚点 ID，用于绑定反馈日志中的 answer/comment 事件
- **文本等价**：向人类审阅者发起的决策询问；列表项为候选方案，以 `(推荐)` 或 `(recommended)` 开头表示推荐项。
- **校验规则**：#id 与问题文本必填（error）；建议 ≤3 个选项，超过 4 个触发 warning；status=stable 的文档禁止保留 :::ask（error）。

```markdown
:::ask[反馈存储采用哪种格式？]{#feedback-format}
- (推荐) 每篇文档一个 append-only JSONL — 与正文解耦，Git diff 冲突极少
- 直接写回 Markdown 注释 — 易污染正文且并发修改冲突大
:::
```

### `options`（container）

- **语法**：`::::options`
- **用途**：并排方案对比容器，内部嵌套多个 :::option 卡片（外层冒号数须多于内层）。
- **标签**：可选（可选对比组标题）
- **文本等价**：候选方案的横向对比容器，用于并列展示各方案的取舍。
- **校验规则**：内部通常包含 2 个以上 :::option 子块（外层使用 ::::options，内层使用 :::option）。

```markdown
::::options
:::option[Markdown + 指令]{chosen}
Agent 直接读写 `.md`，站点自动渲染交互组件，零同步漂移。
:::
:::option[MDX + 导出脚本]
组件自由度高，但易出现 Agent 版与站点版漂移。
:::
::::
```

### `option`（container）

- **语法**：`:::option[方案名称]{chosen?}`
- **用途**：单个候选方案卡片，可标注 chosen 表示已选定。
- **标签**：必填（方案标题）
- **属性**：
  - `chosen`（可选）：无值布尔属性，标记该方案为当前选定项
- **文本等价**：单个候选方案说明；带 chosen 属性表示最终选定方案。
- **校验规则**：通常作为 ::::options 的直接子块使用。

```markdown
:::option[方案 A]{chosen}
明确收益、前提条件与放弃的替代品。
:::
```

### `decision`（container）

- **语法**：`:::decision[标题]{#id status=proposed|accepted|superseded supersedes=other-id}`
- **用途**：带印章状态的架构决策记录（ADR），支持替代链追踪与锚点评论。
- **标签**：必填（必填：决策标题）
- **属性**：
  - `#id`（必填）：必填：跨全项目唯一的决策 ID
  - `status=proposed|accepted|superseded`（可选，默认 `proposed`）：决策状态
  - `supersedes=other-id`（可选）：可选：被本决策替代的旧决策 ID
- **文本等价**：正式沉淀的决策记录，标明状态、原因与被替代的旧决策 ID。
- **校验规则**：#id 必填且跨全项目唯一（error）；status 仅限 proposed/accepted/superseded（error）；supersedes 指向的决策必须存在且状态为 superseded（error）。

```markdown
:::decision[D1：单仓 Markdown 指令为唯一事实源]{#example-d1 status=accepted}
所有设计草稿与稳定文档均直接以 `.md` 存在，Agent 读取源码即可获得完整决策上下文。
:::
```

### `risk`（container）

- **语法**：`:::risk[风险标题]`
- **用途**：主动暴露代价、边界条件与不确定性，避免 AI 一味报喜。
- **标签**：可选（风险或代价摘要标题）
- **文本等价**：代价与不确定性提示块，标明前提假设、失败模式与回滚方案。
- **校验规则**：建议在每个方案草稿中显式列出主要风险。

```markdown
:::risk[大幅改写标题会导致锚点漂移]
若修改了带有历史评论的标题文字，原有反馈会标记为 orphaned（仍可见，不会丢失），需在评审台核对。
:::
```

### `embed`（leaf）

- **语法**：`::embed[必填文字摘要]{src="/embeds/<doc-id>/x.html" height=480}`
- **用途**：嵌入独立交互式 HTML 画布（流程图、状态机、UI 原型），继承站点明暗主题。
- **标签**：必填（必填：给纯文本阅读者与 Agent 的文字摘要（同时用作 iframe title））
- **属性**：
  - `src="/embeds/<doc-id>/x.html"`（必填）：必填：位于站点 public/embeds/ 下的 HTML 文件路径
  - `height=480`（可选，默认 `480`）：可选：画布高度（像素）
  - `caps="theme,frame"`（可选，默认 `theme,frame`）：可选：授予沙盒内嵌页面的能力白名单（逗号分隔，支持 theme、frame；默认 theme,frame）
- **文本等价**：交互式前端画布的文字等价描述；HTML 源码位于 public/embeds/，引入 /docloop/tokens.css（及可选 /docloop/guest.js）保持主题一致。
- **校验规则**：文字摘要必填（error）；src 必填且对应 public/ 下的文件必须存在（error）。

```markdown
::embed[docloop 反馈折叠与静态回退交互画布]{src="/embeds/guides/components/demo.html" height=360}
```

### `files`（container）

- **语法**：`:::files`
- **用途**：代码地图：将文档章节映射到仓库真实文件与职责，支持链接到代码库。
- **标签**：可选（可选代码地图标题）
- **文本等价**：仓库文件路径与职责列表，格式为 `- `path` — 职责说明`。
- **校验规则**：列表中的文件路径在仓库中不存在时触发 warning。

```markdown
:::files
- `packages/docloop/src/vocabulary.ts` — 指令词汇表唯一权威
- `packages/docloop/src/check.ts` — 文档校验与 legacy 清理门禁
:::
```

### `code`（leaf）

- **语法**：`::code[可选标题]{src="path" region="name" lines="a-b" lang="ts"}`
- **用途**：从仓库真实源码动态提取代码片段（优先 #region），始终与源码保持同步，避免文档粘贴大段过时代码。
- **标签**：可选（可选的代码片段说明标题）
- **属性**：
  - `src="<repo-relative path>"`（必填）：必填：仓库根目录相对路径（禁止绝对路径或越界路径）
  - `region="<name>"`（可选）：可选（推荐）：提取 `#region <name>` 与匹配 `#endregion` 之间的代码（不含标记行），与 lines 互斥
  - `lines="<a-b>"`（可选）：可选（不推荐，易碎）：1-based 闭区间行号范围，与 region 互斥且触发 brittle warning
  - `lang="..."`（可选）：可选：覆盖根据文件扩展名自动推断的语法高亮语言
- **文本等价**：引用仓库指定源码文件（及其 #region 或行范围）的代码块与源码链接。
- **校验规则**：src 必填且不能越出仓库；缺失文件/region/越界/region 与 lines 共存/超过 400 行触发 error（code/broken-ref）；使用 lines 触发 warning（code/line-ref-brittle）；引用 retires 文件触发 warning（code/refs-legacy）。

```markdown
::code[反馈事件折叠核心逻辑]{src="packages/docloop/src/feedback.ts" region="foldFeedback"}
```

### `agent`（container）

- **语法**：`:::agent[可选备注主题]`
- **用途**：仅面向 Agent 的实现上下文与后续操作备注：预览/开发态默认折叠显示，生产发布态自动从输出剔除，原始 Markdown 保留。
- **标签**：可选（可选 Agent 备注主题）
- **文本等价**：面向后续编程 Agent 的实施备忘，仅包含工程提示，不承载面向人类的拍板问题或风险。
- **校验规则**：内部禁止包含 ask / decision / options / tldr / risk（error: agent/hides-decision）或嵌套 :::agent（error: agent/nested）。

```markdown
:::agent[后续实现校验提醒]
修改 `foldFeedback` 时保持事件流幂等性；任何时候不要直接写回 `.md` 源文件。
:::
```

### `mermaid`（代码围栏）

- **用途**：客户端懒加载 Mermaid 图表，仅在包含 mermaid 代码块的页面加载渲染脚本。
- **校验规则**：无需额外配置；静态回退时显示原始 Mermaid 源码。

````markdown
```mermaid
flowchart LR
  Draft --> Aligned --> Stable
```
````

<!-- DOCLOOP:REFERENCE:END -->
