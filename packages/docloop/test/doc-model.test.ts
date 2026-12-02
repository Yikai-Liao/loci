import { describe, expect, it } from 'vitest';
import { parseDoc } from '../src/doc-model.js';

describe('doc-model', () => {
  it('extracts frontmatter, headings, directives, asks, decisions, embeds, files, and anchors', () => {
    const md = `---
title: 示例提案
status: draft
kind: proposal
updated: 2026-12-01
code:
  - packages/docloop/src/*.ts
retires:
  - legacy/*.js
---

:::tldr
结论：先用本地 JSONL。
:::

## 背景方案

:::ask[选型问题]{#db}
- (推荐) SQLite
- (recommended) DuckDB
- Postgres
:::

### 决策记录

:::decision[采用单仓方案]{#d-main status=accepted supersedes=d-old}
原因说明。
:::

::embed[架构原型]{src="/embeds/drafts/sample/arch.html" height=420}

:::files
- \`src/a.ts\` — 模块 A
:::

\`\`\`mermaid
graph TD
  A --> B
\`\`\`
`;
    const parsed = parseDoc(md, { id: 'drafts/sample', path: '/tmp/sample.md' });
    expect(parsed.frontmatter.status).toBe('draft');
    expect(parsed.frontmatter.kind).toBe('proposal');
    expect(parsed.frontmatter.updated).toBeInstanceOf(Date);
    expect(parsed.startsWithTldr).toBe(true);
    expect(parsed.hasMermaid).toBe(true);
    expect(parsed.headings.map((h) => h.slug)).toEqual(['背景方案', '决策记录']);
    expect(parsed.asks).toEqual([
      {
        id: 'db',
        question: '选型问题',
        line: 18,
        options: [
          { text: 'SQLite', recommended: true },
          { text: 'DuckDB', recommended: true },
          { text: 'Postgres', recommended: false },
        ],
      },
    ]);
    expect(parsed.decisions).toEqual([
      {
        id: 'd-main',
        title: '采用单仓方案',
        status: 'accepted',
        supersedes: 'd-old',
        line: 26,
      },
    ]);
    expect(parsed.embeds).toEqual([
      {
        summary: '架构原型',
        src: '/embeds/drafts/sample/arch.html',
        height: 420,
        line: 30,
      },
    ]);
    expect(parsed.files).toEqual([{ path: 'src/a.ts', role: '模块 A', line: 33 }]);
    expect([...parsed.anchors]).toEqual(['背景方案', 'db', '决策记录', 'd-main']);
  });
});
