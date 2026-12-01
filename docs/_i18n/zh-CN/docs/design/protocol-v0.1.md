---
owns:
  - v0.1-protocol
  - view-fence-contract
  - context-pointer-format
---

# Loci 协议规范 (v0.1)

Loci 是面向 AI 辅助软件工程的仓库原生可视化验证工作站与知识沉淀协议。

它将**人类在评审与理解阶段所需的高信噪比交互视图**（算法单步追踪、参数 A/B 对比、空间关系图）与 **Coding Agent 在编码阶段所需的零噪音语义契约及负向兼容红线**彻底解耦。

---

## 1. 核心架构不变量

1. **Markdown 对 Agent 绝对纯净（零内联 UI 代码）**
   `.md` 正文严禁混写 JSX/TSX、内联 HTML/CSS 小部件或多行裸 SVG。一切可视化与交互实现均存放在外部 `_views/` 文件中，正文仅保留结构化的 `view` 围栏契约（`id`、`kind`、`component`、`fixture`、`targets`、`summary`）。
2. **语义化、去品牌化的仓库路径**
   受 Git 追踪的文档、决策与草稿全部存放在标准可见目录（`docs/` 等），确保裸 `ripgrep` 与任意外部 Agent 无需安装 Loci 即可直接发现与检索；`.loci/` 仅允许出现在 `.gitignore` 中作为本地缓存目录。
3. **双向源码追溯与静态防漂移**
   每个渲染出的 `view` 均可一键跳转至**视图组件源码**（`component`）与被验证的**业务源码**（`targets`），并支持将实时交互状态导出为纯文本上下文指针。静态校验器 `loci check` 自动拦截断链锚点，并在业务源码变更而配套文档/视图未更新时发出目标漂移告警。

---

## 2. 目录布局与多层记忆角色（`L0` / `L1` / `L2` / `views` / `i18n`）

```text
repo/
└── docs/
    ├── ...                  # [L2 长期沉淀] 稳定机制说明、单源事实与长期维护的交互视图
    ├── decisions/           # [L1 决策账本] 跨会话取舍、否决方案与“已作废兼容红线”
    │   └── index.md         # 新 Agent 接入任务时第一步必读入口
    ├── drafts/              # [L0 Scratch] 分支级临时原型与验证计划，合并前强制结算
    ├── _views/              # 人类 UI 组件与确定性 fixture（与 Markdown 物理隔离）
    └── _i18n/               # 多语言叠加层（docs/_i18n/<locale>/...，不污染主干检索）
```

<!-- table: compare, verdict, highlight="L2 长期沉淀" -->

| 记忆层级 | 默认路径 | 进入正式构建 | 允许合入主干 | 核心职责 |
|---|---|---|---|---|
| **L0 Scratch** | `docs/drafts/` | 不进入 | 禁止 | 分支期探索假说、临时对比原型与 PR 验证计划 |
| **L1 决策账本** | `docs/decisions/` | 支持 | 允许 | 记录架构取舍、放弃方案与已删旧路径禁回退红线 |
| **L2 长期沉淀** | `docs/` | 支持 | 允许 | 单源事实归属（`owns`）章节与长期维护的交互舞台 |
| **视图资产区** | `docs/_views/` | 不进入 | 允许 | 隔离存放交互组件与确定性测试输入 fixture |

---

## 3. 纯净 Markdown `view` 契约块

交互视图、算法追踪器、沙箱原型与画布统一通过 YAML 格式的 ` ```view ` 代码块挂载：

```yaml
# Markdown 中的 ```view 契约围栏内容：
id: reverb-tail-ab
kind: audio-ab
component: ./_views/ReverbAB.tsx
fixture: ./_views/fixtures/reverb-tail.json
targets:
  - src/rvoice/fluid_rev.c#fluid_revmodel_process
  - src/rvoice/fluid_rev.h:L18-L42
isolation: shadow
summary: "对比同一 MIDI 在 2.4s–4.4s 的尾音衰减，验证新阻尼系数消除了高频金属振铃。"
```

<!-- table: compact -->

| 字段 | 必填 | 类型 | 语义说明 |
|---|---|---|---|
| `id` | 是 | `string` | 当前文档内唯一视图标识（`[a-zA-Z0-9_/-]+`）。 |
| `kind` | 是 | `string` | 视图语义类别（如 `interactive`、`algorithm-trace`、`prototype`、`diagram`、`canvas`）。 |
| `component` | 是 | `string` | 相对当前 `.md` 的外部组件或资产路径（`.ts`、`.tsx`、`.html`、`.svg`、`.canvas`）。 |
| `fixture` | 否 | `string` | 相对当前 `.md` 的确定性场景输入数据（如 `.json`）。 |
| `targets` | 否 | `string[]` | 相对仓库根目录的业务源码锚点（支持 `path`、`path#symbol`、`path:L10-L40`）。 |
| `summary` | 是 | `string` | 供 Agent 与快速扫读者直接读取的一句话验证结论。 |
| `layout` | 否 | `"inline" \| "breakout" \| "scrolly"` | 布局模式；设为 `"scrolly"` 时自动与紧随其后的有序列表联动推进 `updateStep(index)`。 |
| `isolation` | 否 | `"none" \| "shadow" \| "iframe"` | 舞台爆炸半径隔离级别（`.html` 默认 `"iframe"`，其余默认 `"none"`）。 |

---

## 4. L1 决策与已作废边界格式（`docs/decisions/`）

代码库只记录“现在还留着什么代码”，却从不记录“哪些兼容分支已经彻底删掉”。没有显式的负向边界记录，无状态 Agent 极易把已淘汰逻辑重新写回来。

每篇决策文件须包含 `status`、`affects` 头信息及三个固定二级标题（`## 最终决定`、`## 放弃的候选方案`、`## 已作废的旧行为与兼容边界` 或对应英文标题）：

- 所有 `status: active` 的决策必须被 `docs/decisions/index.md` 显式链接。
- `affects` 允许直接填写**已被故意删除的旧文件路径**；一旦某次改动重新创建或触碰了该路径而未同步修改对应决策，`loci check` 会立即输出 `decision-impact` 告警。

---

## 5. `L0 → L1 → L2` 合并前结算规则

特性分支合入主干前，必须对 `docs/drafts/<topic>/`（`L0`）完成三选一结算并通过 `loci check --merge-gate`：

1. **晋升至 L2：** 值得长期保留的机制说明与交互组件迁入 `docs/` 与 `docs/_views/`。
2. **浓缩至 L1：** 删除一次性原型代码，仅将澄清出的架构边界与禁回退声明写入 `docs/decisions/`。
3. **直接清理：** 完成使命的临时草稿直接删除，不留主干噪音。

---

## 6. 跨 Agent 帧交接协议（`[Loci Context Pointer]`）

在任意交互视图右上角点击 **Copy Frame for Agent**，即可将当前视图契约与实时交互状态序列化为纯文本，直接粘贴进 Claude Code、Codex、Cursor 或 Antigravity：

```text
[Loci Context Pointer]
repo: loci @ ad86682
doc: docs/design/protocol-v0.1.md
view: anti-drift-trace (../_views/AntiDriftTrace.ts)
targets: packages/core/src/check.ts#checkWorkspace, packages/core/src/protocol.ts#findSymbolLine
state: {"scenarioId":"overlapping-target-drift","verdict":"target-drift","step":1}
```

---

## 7. 静态防漂移检查与步进追踪（`loci check`）

```view
id: anti-drift-trace
kind: algorithm-trace
component: ../_views/AntiDriftTrace.ts
fixture: ../_views/fixtures/drift-trace.json
targets:
  - packages/core/src/check.ts#checkWorkspace
  - packages/core/src/protocol.ts#findSymbolLine
layout: scrolly
isolation: shadow
summary: "交互演示 git merge-base 差异块行区间比对、配套 fixture 同步消警以及 L1 已删路径重建拦截的四种典型场景。"
```

1. **先求取分支 `merge-base`**，确保主干合入其他提交时绝不在当前分支产生误报。
2. **比对差异块与 `:Lstart-Lend` / `#symbol` 锚点区间**；命中业务源码但文档、组件与 fixture 均未变动时发出 `target-drift` 告警。
3. **同提交更新配套 fixture 或文档即可自动消警**，证明人类验证材料已与最新代码对齐。
4. **拦截已删旧路径回潮**：一旦新文件或改动命中活跃 `L1` 决策的 `affects` 前缀，立即触发 `decision-impact` 提醒。
