---
title: 组件参考
description: 从 vocabulary.ts 自动生成的全部 docloop 指令语法与实时渲染效果。
status: stable
kind: reference
updated: 2026-12-02
sidebar:
  order: 3
---

<!-- DOCLOOP:REFERENCE:START -->

<!-- GENERATED FROM packages/docloop/src/vocabulary.ts — DO NOT EDIT MANUALLY -->

下面每一节均直接从 `src/vocabulary.ts` 自动生成：左侧/上方为 Agent 直接读写的原始 Markdown，紧接着是站点渲染后的实际效果。

## `tldr`

首屏结论块：先说结论、需读者拍板的问题与核心代价。（类型：`container`，校验：草稿（drafts/ 下或 status=draft）建议以 :::tldr 开头，缺失时触发 warning。）

**原始 Markdown：**

```markdown
:::tldr
**结论**：采用单仓 Markdown + remark 指令作为唯一事实源。
**需决策**：确认目录生命周期划分（`#lifecycle`）。
**代价**：团队需遵守 `docloop check` 门禁。
:::
```

**渲染效果：**

:::tldr
**结论**：采用单仓 Markdown + remark 指令作为唯一事实源。
**需决策**：确认目录生命周期划分（`#lifecycle`）。
**代价**：团队需遵守 `docloop check` 门禁。
:::

## `ask`

交互式待决问题卡片：向审阅者征求选型拍板与意见。（类型：`container`，校验：#id 与问题文本必填（error）；建议 ≤3 个选项，超过 4 个触发 warning；status=stable 的文档禁止保留 :::ask（error）。）

**原始 Markdown：**

```markdown
:::ask[反馈存储采用哪种格式？]{#feedback-format}
- (推荐) 每篇文档一个 append-only JSONL — 与正文解耦，Git diff 冲突极少
- 直接写回 Markdown 注释 — 易污染正文且并发修改冲突大
:::
```

**渲染效果：**

<div class="docloop-example-preview">
<docloop-ask class="docloop-block docloop-ask" data-docloop="ask" data-ask-id="example-feedback-format" data-question="反馈存储采用哪种格式？" id="example-feedback-format"><header class="docloop-block__head docloop-ask__head"><span class="docloop-eyebrow">→ 需要拍板 · #example-feedback-format</span><p class="docloop-ask__question">反馈存储采用哪种格式？</p></header><div class="docloop-ask__body"><ul><li>(推荐) 每篇文档一个 append-only JSONL — 与正文解耦，Git diff 冲突极少</li><li>直接写回 Markdown 注释 — 易污染正文且并发修改冲突大</li></ul></div></docloop-ask>
</div>

## `options`

并排方案对比容器，内部嵌套多个 :::option 卡片（外层冒号数须多于内层）。（类型：`container`，校验：内部通常包含 2 个以上 :::option 子块（外层使用 ::::options，内层使用 :::option）。）

**原始 Markdown：**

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

**渲染效果：**

::::options
:::option[Markdown + 指令]{chosen}
Agent 直接读写 `.md`，站点自动渲染交互组件，零同步漂移。
:::
:::option[MDX + 导出脚本]
组件自由度高，但易出现 Agent 版与站点版漂移。
:::
::::

## `option`

单个候选方案卡片，可标注 chosen 表示已选定。（类型：`container`，校验：通常作为 ::::options 的直接子块使用。）

**原始 Markdown：**

```markdown
:::option[方案 A]{chosen}
明确收益、前提条件与放弃的替代品。
:::
```

**渲染效果：**

:::option[方案 A]{chosen}
明确收益、前提条件与放弃的替代品。
:::

## `decision`

带印章状态的架构决策记录（ADR），支持替代链追踪与锚点评论。（类型：`container`，校验：#id 必填且跨全项目唯一（error）；status 仅限 proposed/accepted/superseded（error）；supersedes 指向的决策必须存在且状态为 superseded（error）。）

**原始 Markdown：**

```markdown
:::decision[D1：单仓 Markdown 指令为唯一事实源]{#example-d1 status=accepted}
所有设计草稿与稳定文档均直接以 `.md` 存在，Agent 读取源码即可获得完整决策上下文。
:::
```

**渲染效果：**

:::decision[D1：单仓 Markdown 指令为唯一事实源]{#example-d1 status=accepted}
所有设计草稿与稳定文档均直接以 `.md` 存在，Agent 读取源码即可获得完整决策上下文。
:::

## `risk`

主动暴露代价、边界条件与不确定性，避免 AI 一味报喜。（类型：`container`，校验：建议在每个方案草稿中显式列出主要风险。）

**原始 Markdown：**

```markdown
:::risk[大幅改写标题会导致锚点漂移]
若修改了带有历史评论的标题文字，原有反馈会标记为 orphaned（仍可见，不会丢失），需在评审台核对。
:::
```

**渲染效果：**

:::risk[大幅改写标题会导致锚点漂移]
若修改了带有历史评论的标题文字，原有反馈会标记为 orphaned（仍可见，不会丢失），需在评审台核对。
:::

## `embed`

嵌入独立交互式 HTML 画布（流程图、状态机、UI 原型），继承站点明暗主题。（类型：`leaf`，校验：文字摘要必填（error）；src 必填且对应 public/ 下的文件必须存在（error）。）

**原始 Markdown：**

```markdown
::embed[docloop 反馈折叠与静态回退交互画布]{src="/embeds/example/demo.html" height=360}
```

**渲染效果：**

::embed[docloop 反馈折叠与静态回退交互画布]{src="/embeds/example/demo.html" height=360}

## `files`

代码地图：将文档章节映射到仓库真实文件与职责，支持链接到代码库。（类型：`container`，校验：列表中的文件路径在仓库中不存在时触发 warning。）

**原始 Markdown：**

```markdown
:::files
- `packages/docloop/src/vocabulary.ts` — 指令词汇表唯一权威
- `packages/docloop/src/check.ts` — 文档校验与 legacy 清理门禁
:::
```

**渲染效果：**

:::files
- `packages/docloop/src/vocabulary.ts` — 指令词汇表唯一权威
- `packages/docloop/src/check.ts` — 文档校验与 legacy 清理门禁
:::

## `mermaid`

客户端懒加载 Mermaid 图表，仅在包含 mermaid 代码块的页面加载渲染脚本。

**原始 Markdown：**

````markdown
```mermaid
flowchart LR
  Draft --> Aligned --> Stable
```
````

**渲染效果：**

```mermaid
flowchart LR
  Draft --> Aligned --> Stable
```

<!-- DOCLOOP:REFERENCE:END -->
