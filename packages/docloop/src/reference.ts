import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkDirective from 'remark-directive';
import remarkRehype from 'remark-rehype';
import rehypeStringify from 'rehype-stringify';
import { remarkDocloop, type DocloopRemarkOptions } from './remark.js';
import { DIRECTIVE_VOCABULARY, MERMAID_SPEC } from './vocabulary.js';
import { findRepoRoot } from './project.js';

function defaultRepoRoot(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return findRepoRoot(here);
}

function fencedMarkdownBlock(source: string): string {
  const fence = source.includes('```') ? '````' : '```';
  return `${fence}markdown\n${source}\n${fence}`;
}

/**
 * Renders a single markdown directive or mermaid example through the real remarkDocloop
 * pipeline into HTML, collapsing blank lines so it stays a single CommonMark HTML block.
 */
export function renderReferenceExampleHtml(
  markdownSource: string,
  options: DocloopRemarkOptions = {},
): string {
  const effectiveOptions: DocloopRemarkOptions = {
    repoRoot: defaultRepoRoot(),
    ...options,
  };
  const file = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkDirective)
    .use(remarkDocloop, effectiveOptions)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeStringify, { allowDangerousHtml: true })
    .processSync(markdownSource);
  return String(file).replace(/\n{2,}/g, '\n').trim();
}

/**
 * Generates full showcase markdown for the site's Component Reference page.
 * Each example is pre-rendered to static HTML via remarkDocloop at generation time
 * so example blocks (e.g. #example-d1, :::ask, :::files) never pollute the project's
 * decision log or docloop check.
 */
export function generateSiteReferenceBody(options: DocloopRemarkOptions = {}): string {
  const lines: string[] = [
    '<!-- GENERATED FROM packages/docloop/src/vocabulary.ts — DO NOT EDIT MANUALLY -->',
    '',
    '下面每一节均直接从 `src/vocabulary.ts` 自动生成：上方为 Agent 直接读写的原始 Markdown，紧接着是经同一 `remarkDocloop` 管线预渲染后的组件效果。',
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
    lines.push(`<div class="docloop-example-preview">\n${renderReferenceExampleHtml(spec.exampleSource, options)}\n</div>`);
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
  lines.push(`<div class="docloop-example-preview">\n${renderReferenceExampleHtml(MERMAID_SPEC.syntax, options)}\n</div>`);
  lines.push('');

  return lines.join('\n');
}
