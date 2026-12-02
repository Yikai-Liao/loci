export type DirectiveKind = 'container' | 'leaf';

export interface DirectiveAttrSpec {
  name: string;
  syntax: string;
  required: boolean;
  values?: readonly string[];
  defaultValue?: string;
  description: string;
}

export interface DirectiveSpec {
  name: string;
  kind: DirectiveKind;
  syntax: string;
  summary: string;
  label: {
    role: 'title' | 'question' | 'summary' | 'none';
    required: boolean;
    description: string;
  };
  attrs: readonly DirectiveAttrSpec[];
  textEquivalent: string;
  checkRule: string;
  exampleSource: string;
}

export const DIRECTIVE_VOCABULARY: readonly DirectiveSpec[] = [
  {
    name: 'tldr',
    kind: 'container',
    syntax: ':::tldr[可选标题]',
    summary: '首屏结论块：先说结论、需读者拍板的问题与核心代价。',
    label: {
      role: 'title',
      required: false,
      description: '可选标题（默认显示“一句话结论 / TL;DR”）',
    },
    attrs: [],
    textEquivalent: 'Agent 与人类共读的开篇摘要，概括方案结论、待拍板问题与核心代价。',
    checkRule: '草稿（drafts/ 下或 status=draft）建议以 :::tldr 开头，缺失时触发 warning。',
    exampleSource: `:::tldr
**结论**：采用单仓 Markdown + remark 指令作为唯一事实源。
**需决策**：确认目录生命周期划分（\`#lifecycle\`）。
**代价**：团队需遵守 \`docloop check\` 门禁。
:::`,
  },
  {
    name: 'ask',
    kind: 'container',
    syntax: ':::ask[问题]{#id}',
    summary: '交互式待决问题卡片：向审阅者征求选型拍板与意见。',
    label: {
      role: 'question',
      required: true,
      description: '必填：明确具体的决策问题文本',
    },
    attrs: [
      {
        name: 'id',
        syntax: '#id',
        required: true,
        description: '必填：文档内唯一锚点 ID，用于绑定反馈日志中的 answer/comment 事件',
      },
    ],
    textEquivalent: '向人类审阅者发起的决策询问；列表项为候选方案，以 `(推荐)` 或 `(recommended)` 开头表示推荐项。',
    checkRule: '#id 与问题文本必填（error）；建议 ≤3 个选项，超过 4 个触发 warning；status=stable 的文档禁止保留 :::ask（error）。',
    exampleSource: `:::ask[反馈存储采用哪种格式？]{#feedback-format}
- (推荐) 每篇文档一个 append-only JSONL — 与正文解耦，Git diff 冲突极少
- 直接写回 Markdown 注释 — 易污染正文且并发修改冲突大
:::`,
  },
  {
    name: 'options',
    kind: 'container',
    syntax: '::::options',
    summary: '并排方案对比容器，内部嵌套多个 :::option 卡片（外层冒号数须多于内层）。',
    label: {
      role: 'title',
      required: false,
      description: '可选对比组标题',
    },
    attrs: [],
    textEquivalent: '候选方案的横向对比容器，用于并列展示各方案的取舍。',
    checkRule: '内部通常包含 2 个以上 :::option 子块（外层使用 ::::options，内层使用 :::option）。',
    exampleSource: `::::options
:::option[Markdown + 指令]{chosen}
Agent 直接读写 \`.md\`，站点自动渲染交互组件，零同步漂移。
:::
:::option[MDX + 导出脚本]
组件自由度高，但易出现 Agent 版与站点版漂移。
:::
::::`,
  },
  {
    name: 'option',
    kind: 'container',
    syntax: ':::option[方案名称]{chosen?}',
    summary: '单个候选方案卡片，可标注 chosen 表示已选定。',
    label: {
      role: 'title',
      required: true,
      description: '方案标题',
    },
    attrs: [
      {
        name: 'chosen',
        syntax: 'chosen',
        required: false,
        description: '无值布尔属性，标记该方案为当前选定项',
      },
    ],
    textEquivalent: '单个候选方案说明；带 chosen 属性表示最终选定方案。',
    checkRule: '通常作为 ::::options 的直接子块使用。',
    exampleSource: `:::option[方案 A]{chosen}
明确收益、前提条件与放弃的替代品。
:::`,
  },
  {
    name: 'decision',
    kind: 'container',
    syntax: ':::decision[标题]{#id status=proposed|accepted|superseded supersedes=other-id}',
    summary: '带印章状态的架构决策记录（ADR），支持替代链追踪与锚点评论。',
    label: {
      role: 'title',
      required: true,
      description: '必填：决策标题',
    },
    attrs: [
      {
        name: 'id',
        syntax: '#id',
        required: true,
        description: '必填：跨全项目唯一的决策 ID',
      },
      {
        name: 'status',
        syntax: 'status=proposed|accepted|superseded',
        required: false,
        values: ['proposed', 'accepted', 'superseded'],
        defaultValue: 'proposed',
        description: '决策状态',
      },
      {
        name: 'supersedes',
        syntax: 'supersedes=other-id',
        required: false,
        description: '可选：被本决策替代的旧决策 ID',
      },
    ],
    textEquivalent: '正式沉淀的决策记录，标明状态、原因与被替代的旧决策 ID。',
    checkRule: '#id 必填且跨全项目唯一（error）；status 仅限 proposed/accepted/superseded（error）；supersedes 指向的决策必须存在且状态为 superseded（error）。',
    exampleSource: `:::decision[D1：单仓 Markdown 指令为唯一事实源]{#example-d1 status=accepted}
所有设计草稿与稳定文档均直接以 \`.md\` 存在，Agent 读取源码即可获得完整决策上下文。
:::`,
  },
  {
    name: 'risk',
    kind: 'container',
    syntax: ':::risk[风险标题]',
    summary: '主动暴露代价、边界条件与不确定性，避免 AI 一味报喜。',
    label: {
      role: 'title',
      required: false,
      description: '风险或代价摘要标题',
    },
    attrs: [],
    textEquivalent: '代价与不确定性提示块，标明前提假设、失败模式与回滚方案。',
    checkRule: '建议在每个方案草稿中显式列出主要风险。',
    exampleSource: `:::risk[大幅改写标题会导致锚点漂移]
若修改了带有历史评论的标题文字，原有反馈会标记为 orphaned（仍可见，不会丢失），需在评审台核对。
:::`,
  },
  {
    name: 'embed',
    kind: 'leaf',
    syntax: '::embed[必填文字摘要]{src="/embeds/<doc-id>/x.html" height=480}',
    summary: '嵌入独立交互式 HTML 画布（流程图、状态机、UI 原型），继承站点明暗主题。',
    label: {
      role: 'summary',
      required: true,
      description: '必填：给纯文本阅读者与 Agent 的文字摘要（同时用作 iframe title）',
    },
    attrs: [
      {
        name: 'src',
        syntax: 'src="/embeds/<doc-id>/x.html"',
        required: true,
        description: '必填：位于站点 public/embeds/ 下的 HTML 文件路径',
      },
      {
        name: 'height',
        syntax: 'height=480',
        required: false,
        defaultValue: '480',
        description: '可选：画布高度（像素）',
      },
    ],
    textEquivalent: '交互式前端画布的文字等价描述；HTML 源码位于 public/embeds/，引入 /docloop/tokens.css 保持主题一致。',
    checkRule: '文字摘要必填（error）；src 必填且对应 public/ 下的文件必须存在（error）。',
    exampleSource: `::embed[docloop 反馈折叠与静态回退交互画布]{src="/embeds/example/demo.html" height=360}`,
  },
  {
    name: 'files',
    kind: 'container',
    syntax: ':::files',
    summary: '代码地图：将文档章节映射到仓库真实文件与职责，支持链接到代码库。',
    label: {
      role: 'title',
      required: false,
      description: '可选代码地图标题',
    },
    attrs: [],
    textEquivalent: '仓库文件路径与职责列表，格式为 `- `path` — 职责说明`。',
    checkRule: '列表中的文件路径在仓库中不存在时触发 warning。',
    exampleSource: `:::files
- \`packages/docloop/src/vocabulary.ts\` — 指令词汇表唯一权威
- \`packages/docloop/src/check.ts\` — 文档校验与 legacy 清理门禁
:::`,
  },
] as const;

export const DIRECTIVE_BY_NAME: ReadonlyMap<string, DirectiveSpec> = new Map(
  DIRECTIVE_VOCABULARY.map((d) => [d.name, d]),
);

export const MERMAID_SPEC = {
  syntax: '```mermaid\nflowchart LR\n  Draft --> Aligned --> Stable\n```',
  summary: '客户端懒加载 Mermaid 图表，仅在包含 mermaid 代码块的页面加载渲染脚本。',
  checkRule: '无需额外配置；静态回退时显示原始 Mermaid 源码。',
} as const;

function fencedMarkdownBlock(source: string): string {
  const fence = source.includes('```') ? '````' : '```';
  return `${fence}markdown\n${source}\n${fence}`;
}

/**
 * Generates compact component reference markdown for SKILL.md (single source of truth).
 */
export function generateSkillReferenceMarkdown(): string {
  const lines: string[] = [
    '<!-- GENERATED FROM packages/docloop/src/vocabulary.ts — DO NOT EDIT MANUALLY -->',
    '',
  ];
  for (const spec of DIRECTIVE_VOCABULARY) {
    lines.push(`### \`${spec.name}\`（${spec.kind}）`);
    lines.push('');
    lines.push(`- **语法**：\`${spec.syntax}\``);
    lines.push(`- **用途**：${spec.summary}`);
    lines.push(
      `- **标签**：${spec.label.required ? '必填' : '可选'}（${spec.label.description}）`,
    );
    if (spec.attrs.length > 0) {
      lines.push('- **属性**：');
      for (const attr of spec.attrs) {
        const req = attr.required ? '必填' : '可选';
        const def = attr.defaultValue ? `，默认 \`${attr.defaultValue}\`` : '';
        lines.push(`  - \`${attr.syntax}\`（${req}${def}）：${attr.description}`);
      }
    }
    lines.push(`- **文本等价**：${spec.textEquivalent}`);
    lines.push(`- **校验规则**：${spec.checkRule}`);
    lines.push('');
    lines.push(fencedMarkdownBlock(spec.exampleSource));
    lines.push('');
  }
  lines.push('### `mermaid`（代码围栏）');
  lines.push('');
  lines.push(`- **用途**：${MERMAID_SPEC.summary}`);
  lines.push(`- **校验规则**：${MERMAID_SPEC.checkRule}`);
  lines.push('');
  lines.push(fencedMarkdownBlock(MERMAID_SPEC.syntax));
  lines.push('');
  return lines.join('\n');
}

/**
 * Generates full showcase markdown for the site's Component Reference page,
 * rendering raw source right beside the live rendered component for every directive.
 */
export function generateSiteReferenceBody(): string {
  const lines: string[] = [
    '<!-- GENERATED FROM packages/docloop/src/vocabulary.ts — DO NOT EDIT MANUALLY -->',
    '',
    '下面每一节均直接从 `src/vocabulary.ts` 自动生成：左侧/上方为 Agent 直接读写的原始 Markdown，紧接着是站点渲染后的实际效果。',
    '',
  ];

  for (const spec of DIRECTIVE_VOCABULARY) {
    lines.push(`## \`${spec.name}\``);
    lines.push('');
    lines.push(`${spec.summary}（类型：\`${spec.kind}\`，校验：${spec.checkRule}）`);
    lines.push('');
    lines.push('**原始 Markdown：**');
    lines.push('');
    lines.push(fencedMarkdownBlock(spec.exampleSource));
    lines.push('');
    lines.push('**渲染效果：**');
    lines.push('');
    if (spec.name === 'ask') {
      // Stable reference docs cannot contain live :::ask directives (enforced by docloop check),
      // so we embed the equivalent rendered <docloop-ask> element directly inside a <div> block for valid HTML5 nesting.
      lines.push(
        `<div class="docloop-example-preview">\n<docloop-ask class="docloop-block docloop-ask" data-docloop="ask" data-ask-id="example-feedback-format" data-question="反馈存储采用哪种格式？" id="example-feedback-format"><header class="docloop-block__head docloop-ask__head"><span class="docloop-eyebrow">→ 需要拍板 · #example-feedback-format</span><p class="docloop-ask__question">反馈存储采用哪种格式？</p></header><div class="docloop-ask__body"><ul><li>(推荐) 每篇文档一个 append-only JSONL — 与正文解耦，Git diff 冲突极少</li><li>直接写回 Markdown 注释 — 易污染正文且并发修改冲突大</li></ul></div></docloop-ask>\n</div>`,
      );
    } else {
      lines.push(spec.exampleSource);
    }
    lines.push('');
  }

  lines.push('## `mermaid`');
  lines.push('');
  lines.push(`${MERMAID_SPEC.summary}`);
  lines.push('');
  lines.push('**原始 Markdown：**');
  lines.push('');
  lines.push(fencedMarkdownBlock(MERMAID_SPEC.syntax));
  lines.push('');
  lines.push('**渲染效果：**');
  lines.push('');
  lines.push(MERMAID_SPEC.syntax);
  lines.push('');

  return lines.join('\n');
}
