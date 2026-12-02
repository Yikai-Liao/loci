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

下面每一节均直接从 `src/vocabulary.ts` 自动生成：上方为 Agent 直接读写的原始 Markdown，紧接着是经同一 `remarkDocloop` 管线预渲染后的组件效果。

## `tldr`

首屏结论块：先说结论、需读者拍板的问题与核心代价。（类型：`container`，校验：草稿（status: draft | aligned）建议以 :::tldr 开头，缺失时触发 warning。）

**原始 Markdown：**

```markdown
:::tldr
**结论**：采用单仓 Markdown + remark 指令作为唯一事实源。
**需决策**：确认目录生命周期划分（`#lifecycle`）。
**代价**：团队需遵守 `docloop check` 门禁。
:::
```

**渲染效果：**

<div class="docloop-example-preview">
<section class="docloop-block docloop-tldr" data-docloop="tldr"><header class="docloop-block__head docloop-tldr__head"><span class="docloop-eyebrow">TL;DR</span><span class="docloop-tldr__title">结论与待决</span></header><div class="docloop-tldr__body"><p><strong>结论</strong>：采用单仓 Markdown + remark 指令作为唯一事实源。
<strong>需决策</strong>：确认目录生命周期划分（<code>#lifecycle</code>）。
<strong>代价</strong>：团队需遵守 <code>docloop check</code> 门禁。</p></div></section>
</div>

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
<docloop-ask class="docloop-block docloop-ask" data-docloop="ask" data-ask-id="feedback-format" data-question="反馈存储采用哪种格式？" id="feedback-format"><header class="docloop-block__head docloop-ask__head"><span class="docloop-eyebrow">→ 需要拍板 · #feedback-format</span><p class="docloop-ask__question">反馈存储采用哪种格式？</p></header><div class="docloop-ask__body"><ul>
<li>(推荐) 每篇文档一个 append-only JSONL — 与正文解耦，Git diff 冲突极少</li>
<li>直接写回 Markdown 注释 — 易污染正文且并发修改冲突大</li>
</ul></div></docloop-ask>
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

<div class="docloop-example-preview">
<div class="docloop-block docloop-options" data-docloop="options"><section class="docloop-option docloop-option--chosen" data-docloop="option" data-chosen="true"><header class="docloop-option__head"><span class="docloop-option__title">Markdown + 指令</span><span class="docloop-badge docloop-badge--chosen">★ 选定</span></header><div class="docloop-option__body"><p>Agent 直接读写 <code>.md</code>，站点自动渲染交互组件，零同步漂移。</p></div></section><section class="docloop-option" data-docloop="option" data-chosen="false"><header class="docloop-option__head"><span class="docloop-option__title">MDX + 导出脚本</span></header><div class="docloop-option__body"><p>组件自由度高，但易出现 Agent 版与站点版漂移。</p></div></section></div>
</div>

## `option`

单个候选方案卡片，可标注 chosen 表示已选定。（类型：`container`，校验：通常作为 ::::options 的直接子块使用。）

**原始 Markdown：**

```markdown
:::option[方案 A]{chosen}
明确收益、前提条件与放弃的替代品。
:::
```

**渲染效果：**

<div class="docloop-example-preview">
<section class="docloop-option docloop-option--chosen" data-docloop="option" data-chosen="true"><header class="docloop-option__head"><span class="docloop-option__title">方案 A</span><span class="docloop-badge docloop-badge--chosen">★ 选定</span></header><div class="docloop-option__body"><p>明确收益、前提条件与放弃的替代品。</p></div></section>
</div>

## `decision`

带印章状态的架构决策记录（ADR），支持替代链追踪与锚点评论。（类型：`container`，校验：#id 必填且跨全项目唯一（error）；status 仅限 proposed/accepted/superseded（error）；supersedes 指向的决策必须存在且状态为 superseded（error）。）

**原始 Markdown：**

```markdown
:::decision[D1：单仓 Markdown 指令为唯一事实源]{#example-d1 status=accepted}
所有设计草稿与稳定文档均直接以 `.md` 存在，Agent 读取源码即可获得完整决策上下文。
:::
```

**渲染效果：**

<div class="docloop-example-preview">
<section class="docloop-block docloop-decision docloop-decision--accepted" data-docloop="decision" data-decision-id="example-d1" data-status="accepted" id="example-d1"><header class="docloop-block__head docloop-decision__head"><span class="docloop-decision__stamp docloop-decision__stamp--accepted" data-status="accepted">已采纳</span><span class="docloop-decision__id">#example-d1</span><p class="docloop-decision__title">D1：单仓 Markdown 指令为唯一事实源</p></header><div class="docloop-decision__body"><p>所有设计草稿与稳定文档均直接以 <code>.md</code> 存在，Agent 读取源码即可获得完整决策上下文。</p></div></section>
</div>

## `risk`

主动暴露代价、边界条件与不确定性，避免 AI 一味报喜。（类型：`container`，校验：建议在每个方案草稿中显式列出主要风险。）

**原始 Markdown：**

```markdown
:::risk[大幅改写标题会导致锚点漂移]
若修改了带有历史评论的标题文字，原有反馈会标记为 orphaned（仍可见，不会丢失），需在评审台核对。
:::
```

**渲染效果：**

<div class="docloop-example-preview">
<aside class="docloop-block docloop-risk" data-docloop="risk"><header class="docloop-block__head docloop-risk__head"><span class="docloop-eyebrow">⚠ 风险与代价</span><span class="docloop-risk__title">大幅改写标题会导致锚点漂移</span></header><div class="docloop-risk__body"><p>若修改了带有历史评论的标题文字，原有反馈会标记为 orphaned（仍可见，不会丢失），需在评审台核对。</p></div></aside>
</div>

## `embed`

嵌入独立交互式 HTML 画布（流程图、状态机、UI 原型），继承站点明暗主题。（类型：`leaf`，校验：文字摘要必填（error）；src 必填且对应 public/ 下的文件必须存在（error）。）

**原始 Markdown：**

```markdown
::embed[docloop 反馈折叠与静态回退交互画布]{src="/embeds/guides/components/demo.html" height=360}
```

**渲染效果：**

<div class="docloop-example-preview">
<docloop-embed class="docloop-block docloop-embed" data-docloop="embed" data-src="/embeds/guides/components/demo.html" data-height="360" data-summary="docloop 反馈折叠与静态回退交互画布"><div class="docloop-embed__bar"><span class="docloop-eyebrow">INTERACTIVE</span><span class="docloop-embed__summary">docloop 反馈折叠与静态回退交互画布</span><a class="docloop-embed__open" href="/embeds/guides/components/demo.html" target="_blank" rel="noopener noreferrer" title="在新标签页打开">↗</a></div><iframe class="docloop-embed__frame" src="/embeds/guides/components/demo.html" title="docloop 反馈折叠与静态回退交互画布" height="360" sandbox="allow-scripts" style="height:360px"></iframe></docloop-embed>
</div>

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

<div class="docloop-example-preview">
<section class="docloop-block docloop-files" data-docloop="files"><header class="docloop-block__head docloop-files__head"><span class="docloop-eyebrow">FILES</span><span class="docloop-files__title">关联代码地图</span></header><div class="docloop-files__body"><ul class="docloop-files__list"><li class="docloop-files__item"><span class="docloop-files__path"><code class="docloop-files__path-code">packages/docloop/src/vocabulary.ts</code></span><span class="docloop-files__sep" aria-hidden="true"> — </span><span class="docloop-files__role">指令词汇表唯一权威</span></li><li class="docloop-files__item"><span class="docloop-files__path"><code class="docloop-files__path-code">packages/docloop/src/check.ts</code></span><span class="docloop-files__sep" aria-hidden="true"> — </span><span class="docloop-files__role">文档校验与 legacy 清理门禁</span></li></ul></div></section>
</div>

## `code`

从仓库真实源码动态提取代码片段（优先 #region），始终与源码保持同步，避免文档粘贴大段过时代码。（类型：`leaf`，校验：src 必填且不能越出仓库；缺失文件/region/越界/region 与 lines 共存/超过 400 行触发 error（code/broken-ref）；使用 lines 触发 warning（code/line-ref-brittle）；引用 retires 文件触发 warning（code/refs-legacy）。）

**原始 Markdown：**

```markdown
::code[反馈事件折叠核心逻辑]{src="packages/docloop/src/feedback.ts" region="foldFeedback"}
```

**渲染效果：**

<div class="docloop-example-preview">
<figure class="docloop-block docloop-code" data-docloop="code"><pre><code class="language-ts">export function foldFeedback(
  doc: string,
  events: FeedbackEvent[],
  validAnchors?: ReadonlySet&#x3C;string>,
  currentSections?: ReadonlyMap&#x3C;string, string>,
): FoldedFeedback {
  const threadMap = new Map&#x3C;string, FeedbackThread>();
  const threads: FeedbackThread[] = [];
  for (const ev of events) {
    if (ev.kind === 'comment' || ev.kind === 'answer') {
      const orphaned = validAnchors ? !validAnchors.has(ev.anchor) : false;
      const currentRaw = !orphaned ? currentSections?.get(ev.anchor) : undefined;
      const stale = Boolean(
        ev.seen !== undefined &#x26;&#x26;
          !orphaned &#x26;&#x26;
          currentRaw !== undefined &#x26;&#x26;
          normalizeSectionWhitespace(capSectionSnapshot(currentRaw)) !==
            normalizeSectionWhitespace(ev.seen),
      );
      const thread: FeedbackThread = {
        id: ev.id,
        ts: ev.ts,
        doc: ev.doc,
        anchor: ev.anchor,
        kind: ev.kind,
        choice: ev.choice,
        stance: ev.stance,
        text: ev.text,
        quote: ev.quote,
        seen: ev.seen,
        author: ev.author,
        status: 'open',
        orphaned,
        stale,
      };
      threadMap.set(thread.id, thread);
      threads.push(thread);
    } else if (ev.kind === 'resolve') {
      if (ev.ref &#x26;&#x26; threadMap.has(ev.ref)) {
        const target = threadMap.get(ev.ref)!;
        target.status = 'resolved';
        target.stale = false;
        target.resolution = {
          id: ev.id,
          ts: ev.ts,
          text: ev.text,
          author: ev.author,
        };
      }
    }
  }
  const pending = threads.filter((t) => t.status === 'open');
  const resolved = threads.filter((t) => t.status === 'resolved');
  return { doc, events, threads, pending, resolved };
}
</code></pre><figcaption class="docloop-code__caption"><span class="docloop-eyebrow docloop-code__eyebrow">CODE</span><span class="docloop-code__label">反馈事件折叠核心逻辑</span><span class="docloop-code__source"><code>packages/docloop/src/feedback.ts#L186-L242</code></span></figcaption></figure>
</div>

## `agent`

仅面向 Agent 的实现上下文与后续操作备注：预览/开发态默认折叠显示，生产发布态自动从输出剔除，原始 Markdown 保留。（类型：`container`，校验：内部禁止包含 ask / decision / options / tldr / risk（error: agent/hides-decision）或嵌套 :::agent（error: agent/nested）。）

**原始 Markdown：**

```markdown
:::agent[后续实现校验提醒]
修改 `foldFeedback` 时保持事件流幂等性；任何时候不要直接写回 `.md` 源文件。
:::
```

**渲染效果：**

<div class="docloop-example-preview">
<details class="docloop-block docloop-agent" data-docloop="agent"><summary class="docloop-agent__summary"><span class="docloop-eyebrow docloop-agent__eyebrow">AGENT</span><span class="docloop-agent__title">给 Agent 的备注 · 后续实现校验提醒</span></summary><div class="docloop-agent__body"><p>修改 <code>foldFeedback</code> 时保持事件流幂等性；任何时候不要直接写回 <code>.md</code> 源文件。</p></div></details>
</div>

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

<div class="docloop-example-preview">
<docloop-mermaid class="docloop-block docloop-mermaid" data-docloop="mermaid"><div class="docloop-mermaid__stage" aria-live="polite"></div><pre class="docloop-mermaid__source">flowchart LR
  Draft --&gt; Aligned --&gt; Stable</pre></docloop-mermaid>
</div>

<!-- DOCLOOP:REFERENCE:END -->
