import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

export type DirectiveKind = 'container' | 'leaf';

export const STARLIGHT_ASIDE_NAMES: ReadonlySet<string> = new Set([
  'note',
  'tip',
  'caution',
  'danger',
]);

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
    checkRule: '草稿（status: draft | aligned）建议以 :::tldr 开头，缺失时触发 warning。',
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
      {
        name: 'caps',
        syntax: 'caps="theme,frame"',
        required: false,
        defaultValue: 'theme,frame',
        description: '可选：授予沙盒内嵌页面的能力白名单（逗号分隔，支持 theme、frame；默认 theme,frame）',
      },
    ],
    textEquivalent: '交互式前端画布的文字等价描述；HTML 源码位于 public/embeds/，引入 /docloop/tokens.css（及可选 /docloop/guest.js）保持主题一致。',
    checkRule: '文字摘要必填（error）；src 必填且对应 public/ 下的文件必须存在（error）。',
    exampleSource: `::embed[docloop 反馈折叠与静态回退交互画布]{src="/embeds/guides/components/demo.html" height=360}`,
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
  {
    name: 'code',
    kind: 'leaf',
    syntax: '::code[可选标题]{src="path" region="name" lines="a-b" lang="ts"}',
    summary: '从仓库真实源码动态提取代码片段（优先 #region），始终与源码保持同步，避免文档粘贴大段过时代码。',
    label: {
      role: 'title',
      required: false,
      description: '可选的代码片段说明标题',
    },
    attrs: [
      {
        name: 'src',
        syntax: 'src="<repo-relative path>"',
        required: true,
        description: '必填：仓库根目录相对路径（禁止绝对路径或越界路径）',
      },
      {
        name: 'region',
        syntax: 'region="<name>"',
        required: false,
        description: '可选（推荐）：提取 `#region <name>` 与匹配 `#endregion` 之间的代码（不含标记行），与 lines 互斥',
      },
      {
        name: 'lines',
        syntax: 'lines="<a-b>"',
        required: false,
        description: '可选（不推荐，易碎）：1-based 闭区间行号范围，与 region 互斥且触发 brittle warning',
      },
      {
        name: 'lang',
        syntax: 'lang="..."',
        required: false,
        description: '可选：覆盖根据文件扩展名自动推断的语法高亮语言',
      },
    ],
    textEquivalent: '引用仓库指定源码文件（及其 #region 或行范围）的代码块与源码链接。',
    checkRule: 'src 必填且不能越出仓库；缺失文件/region/越界/region 与 lines 共存/超过 400 行触发 error（code/broken-ref）；使用 lines 触发 warning（code/line-ref-brittle）；引用 retires 文件触发 warning（code/refs-legacy）。',
    exampleSource: `::code[反馈事件折叠核心逻辑]{src="packages/docloop/src/feedback.ts" region="foldFeedback"}`,
  },
  {
    name: 'agent',
    kind: 'container',
    syntax: ':::agent[可选备注主题]',
    summary: '仅面向 Agent 的实现上下文与后续操作备注：预览/开发态默认折叠显示，生产发布态自动从输出剔除，原始 Markdown 保留。',
    label: {
      role: 'title',
      required: false,
      description: '可选 Agent 备注主题',
    },
    attrs: [],
    textEquivalent: '面向后续编程 Agent 的实施备忘，仅包含工程提示，不承载面向人类的拍板问题或风险。',
    checkRule: '内部禁止包含 ask / decision / options / tldr / risk（error: agent/hides-decision）或嵌套 :::agent（error: agent/nested）。',
    exampleSource: `:::agent[后续实现校验提醒]
修改 \`foldFeedback\` 时保持事件流幂等性；任何时候不要直接写回 \`.md\` 源文件。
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

const KEBAB_CASE_RE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

const projectComponentAttrSchema = z.object({
  name: z.string().trim().min(1),
  required: z.boolean().default(false),
  values: z.array(z.string().min(1)).optional(),
  defaultValue: z.string().optional(),
  syntax: z.string().optional(),
  description: z.string().trim().min(1),
});

export const projectComponentJsonSchema = z.object({
  name: z
    .string()
    .trim()
    .regex(KEBAB_CASE_RE, 'component name must be lowercase kebab-case (e.g. timeline, arch-card)'),
  kind: z.enum(['container', 'leaf']),
  label: z.object({
    required: z.boolean(),
    description: z.string().trim().min(1),
    role: z.enum(['title', 'question', 'summary', 'none']).optional(),
  }),
  attrs: z.array(projectComponentAttrSchema).default([]),
  description: z.string().trim().min(1),
  textEquivalent: z.string().trim().min(1),
  example: z.string().trim().min(1),
});

export type ProjectComponentJson = z.infer<typeof projectComponentJsonSchema>;

export interface ProjectComponentSpec extends DirectiveSpec {
  source: 'project';
  tagName: string;
  componentDir: string;
  componentJsonPath: string;
  elementPath: string;
  stylePath?: string;
}

export type ComposedDirectiveSpec = DirectiveSpec | ProjectComponentSpec;

export function isProjectComponentSpec(
  spec: ComposedDirectiveSpec | undefined,
): spec is ProjectComponentSpec {
  return Boolean(spec && 'source' in spec && spec.source === 'project');
}

export interface DocloopVocabulary {
  core: readonly DirectiveSpec[];
  project: readonly ProjectComponentSpec[];
  all: readonly ComposedDirectiveSpec[];
  byName: ReadonlyMap<string, ComposedDirectiveSpec>;
}

export const CORE_VOCABULARY: DocloopVocabulary = {
  core: DIRECTIVE_VOCABULARY,
  project: [],
  all: DIRECTIVE_VOCABULARY,
  byName: DIRECTIVE_BY_NAME,
};

function formatAttrSyntax(attr: z.infer<typeof projectComponentAttrSchema>): string {
  if (attr.syntax && attr.syntax.trim()) return attr.syntax.trim();
  if (attr.name === 'id') return '#id';
  if (attr.values && attr.values.length > 0) {
    return `${attr.name}=${attr.values.join('|')}`;
  }
  return `${attr.name}="..."`;
}

function buildProjectCheckRule(parsed: ProjectComponentJson): string {
  const rules: string[] = [];
  if (parsed.label.required) rules.push('标签必填');
  for (const attr of parsed.attrs) {
    if (attr.required && attr.values && attr.values.length > 0) {
      rules.push(`${attr.name} 必填且取值限于 ${attr.values.join(' | ')}`);
    } else if (attr.required) {
      rules.push(`${attr.name} 必填`);
    } else if (attr.values && attr.values.length > 0) {
      rules.push(`${attr.name} 可选值：${attr.values.join(' | ')}`);
    }
  }
  return rules.length > 0 ? `${rules.join('；')}。` : '无额外必填约束。';
}

function buildProjectComponentSpec(
  parsedJson: unknown,
  paths: {
    componentDir: string;
    componentJsonPath: string;
    elementPath: string;
    stylePath?: string;
  },
  seenProjectNames: Set<string>,
): ProjectComponentSpec {
  const result = projectComponentJsonSchema.safeParse(parsedJson);
  if (!result.success) {
    const detail = result.error.issues
      .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid component specification in ${paths.componentJsonPath}: ${detail}`);
  }
  const data = result.data;
  if (DIRECTIVE_BY_NAME.has(data.name) || STARLIGHT_ASIDE_NAMES.has(data.name)) {
    throw new Error(
      `Project component name "${data.name}" in ${paths.componentJsonPath} collides with core directive "${data.name}".`,
    );
  }
  if (seenProjectNames.has(data.name)) {
    throw new Error(
      `Duplicate project component name "${data.name}" in ${paths.componentJsonPath}.`,
    );
  }
  seenProjectNames.add(data.name);

  const prefix = data.kind === 'container' ? ':::' : '::';
  const labelSample = data.label.required ? '[标题]' : '[可选标题]';
  const attrSyntaxList: DirectiveAttrSpec[] = data.attrs.map((attr) => ({
    name: attr.name,
    syntax: formatAttrSyntax(attr),
    required: attr.required,
    values: attr.values,
    defaultValue: attr.defaultValue,
    description: attr.description,
  }));
  const attrsStr =
    attrSyntaxList.length > 0
      ? `{${attrSyntaxList.map((a) => a.syntax).join(' ')}}`
      : '';

  return {
    source: 'project',
    name: data.name,
    kind: data.kind,
    tagName: `docloop-x-${data.name}`,
    syntax: `${prefix}${data.name}${labelSample}${attrsStr}`,
    summary: data.description,
    label: {
      role: data.label.role ?? 'title',
      required: data.label.required,
      description: data.label.description,
    },
    attrs: attrSyntaxList,
    textEquivalent: data.textEquivalent,
    checkRule: buildProjectCheckRule(data),
    exampleSource: data.example,
    componentDir: paths.componentDir,
    componentJsonPath: paths.componentJsonPath,
    elementPath: paths.elementPath,
    stylePath: paths.stylePath,
  };
}

function parseComponentJsonString(raw: string, componentJsonPath: string): unknown {
  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new Error(
      `Invalid JSON in ${componentJsonPath}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

function composeVocabulary(project: ProjectComponentSpec[]): DocloopVocabulary {
  const all: ComposedDirectiveSpec[] = [...DIRECTIVE_VOCABULARY, ...project];
  return {
    core: DIRECTIVE_VOCABULARY,
    project,
    all,
    byName: new Map(all.map((spec) => [spec.name, spec])),
  };
}

export function loadVocabularySync(siteRoot?: string): DocloopVocabulary {
  if (!siteRoot) return CORE_VOCABULARY;
  const componentsRoot = path.join(path.resolve(siteRoot), 'docloop', 'components');
  let entries: fsSync.Dirent[];
  try {
    entries = fsSync.readdirSync(componentsRoot, { withFileTypes: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return CORE_VOCABULARY;
    }
    throw err;
  }

  const dirs = entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));

  const project: ProjectComponentSpec[] = [];
  const seenProjectNames = new Set<string>();

  for (const dirName of dirs) {
    const componentDir = path.join(componentsRoot, dirName);
    const componentJsonPath = path.join(componentDir, 'component.json');
    let rawJson: string;
    try {
      rawJson = fsSync.readFileSync(componentJsonPath, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
        throw new Error(
          `Missing component.json for project component "${dirName}" at ${componentJsonPath}`,
        );
      }
      throw err;
    }

    const parsedJson = parseComponentJsonString(rawJson, componentJsonPath);
    const elementPath = path.join(componentDir, 'element.js');
    const styleCandidate = path.join(componentDir, 'style.css');
    const stylePath = fsSync.existsSync(styleCandidate) ? styleCandidate : undefined;

    const spec = buildProjectComponentSpec(
      parsedJson,
      { componentDir, componentJsonPath, elementPath, stylePath },
      seenProjectNames,
    );

    if (!fsSync.existsSync(elementPath) || !fsSync.statSync(elementPath).isFile()) {
      throw new Error(
        `Missing element.js for project component "${spec.name}" at ${elementPath}`,
      );
    }

    project.push(spec);
  }

  return composeVocabulary(project);
}

export async function loadVocabulary(siteRoot?: string): Promise<DocloopVocabulary> {
  if (!siteRoot) return CORE_VOCABULARY;
  const componentsRoot = path.join(path.resolve(siteRoot), 'docloop', 'components');
  let entries: fsSync.Dirent[];
  try {
    entries = await fs.readdir(componentsRoot, { withFileTypes: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return CORE_VOCABULARY;
    }
    throw err;
  }

  const dirs = entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));

  const project: ProjectComponentSpec[] = [];
  const seenProjectNames = new Set<string>();

  for (const dirName of dirs) {
    const componentDir = path.join(componentsRoot, dirName);
    const componentJsonPath = path.join(componentDir, 'component.json');
    let rawJson: string;
    try {
      rawJson = await fs.readFile(componentJsonPath, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
        throw new Error(
          `Missing component.json for project component "${dirName}" at ${componentJsonPath}`,
        );
      }
      throw err;
    }

    const parsedJson = parseComponentJsonString(rawJson, componentJsonPath);
    const elementPath = path.join(componentDir, 'element.js');
    const styleCandidate = path.join(componentDir, 'style.css');
    let stylePath: string | undefined;
    try {
      const st = await fs.stat(styleCandidate);
      if (st.isFile()) stylePath = styleCandidate;
    } catch {
      stylePath = undefined;
    }

    const spec = buildProjectComponentSpec(
      parsedJson,
      { componentDir, componentJsonPath, elementPath, stylePath },
      seenProjectNames,
    );

    try {
      const st = await fs.stat(elementPath);
      if (!st.isFile()) {
        throw new Error(`element.js is not a file at ${elementPath}`);
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
        throw new Error(
          `Missing element.js for project component "${spec.name}" at ${elementPath}`,
        );
      }
      throw err;
    }

    project.push(spec);
  }

  return composeVocabulary(project);
}

function fencedMarkdownBlock(source: string): string {
  const fence = source.includes('```') ? '````' : '```';
  return `${fence}markdown\n${source}\n${fence}`;
}

function formatDirectiveMarkdownLines(spec: ComposedDirectiveSpec): string[] {
  const lines: string[] = [];
  const tagNote = isProjectComponentSpec(spec) ? ` · 自定义标签 \`<${spec.tagName}>\`` : '';
  lines.push(`### \`${spec.name}\`（${spec.kind}${tagNote}）`);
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
  return lines;
}

/**
 * Generates compact component reference markdown for SKILL.md (core authority).
 */
export function generateSkillReferenceMarkdown(): string {
  const lines: string[] = [
    '<!-- GENERATED FROM packages/docloop/src/vocabulary.ts — DO NOT EDIT MANUALLY -->',
    '',
  ];
  for (const spec of DIRECTIVE_VOCABULARY) {
    lines.push(...formatDirectiveMarkdownLines(spec));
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
 * Generates markdown documentation for a composed vocabulary (core + project components).
 */
export function generateVocabularyMarkdown(vocabulary: DocloopVocabulary): string {
  const lines: string[] = [
    '# docloop 组件词表',
    '',
    `核心指令 ${vocabulary.core.length} 个，项目自定义指令 ${vocabulary.project.length} 个。`,
    '',
    '## 核心指令（Core）',
    '',
  ];
  for (const spec of vocabulary.core) {
    lines.push(...formatDirectiveMarkdownLines(spec));
  }
  lines.push('### `mermaid`（代码围栏）');
  lines.push('');
  lines.push(`- **用途**：${MERMAID_SPEC.summary}`);
  lines.push(`- **校验规则**：${MERMAID_SPEC.checkRule}`);
  lines.push('');
  lines.push(fencedMarkdownBlock(MERMAID_SPEC.syntax));
  lines.push('');

  lines.push('## 项目自定义组件（Project Components）');
  lines.push('');
  if (vocabulary.project.length === 0) {
    lines.push('_当前项目尚未定义自定义组件（可通过 `docloop component new <name>` 创建）。_');
    lines.push('');
  } else {
    for (const spec of vocabulary.project) {
      lines.push(...formatDirectiveMarkdownLines(spec));
    }
  }
  return lines.join('\n');
}
