import { describe, expect, it } from 'vitest';
import { createMarkdownProcessor } from '@astrojs/markdown-remark';
import { createSatteriMarkdownProcessor } from '@astrojs/markdown-satteri';
import remarkDirective from 'remark-directive';
import { remarkDocloop, satteriDocloopPlugin } from '../src/remark.js';

const ALL_DIRECTIVES_MD = `
:::tldr
**结论**：选择方案 A。
:::

:::ask[数据库选型？]{#db}
- (推荐) SQLite — 单文件零运维
- Postgres — 多写并发
:::

::::options
:::option[SQLite]{chosen}
简单可靠。
:::
:::option[Postgres]
扩展性强。
:::
::::

:::decision[D1：单仓 Markdown]{#d1 status=accepted supersedes=d0}
无需导出步骤。
:::

:::risk[迁移成本]
旧文件需人工确认。
:::

::embed[架构流向交互画布]{src="/embeds/drafts/demo/flow.html" height=360}

:::files
- \`packages/docloop/src/vocabulary.ts\` — 词汇表
:::

\`\`\`mermaid
flowchart LR
  subgraph Loop[协同]
    A --> B
  end
\`\`\`
`;

function assertRenderedDirectives(html: string) {
  expect(html).not.toContain(':::tldr');
  expect(html).not.toContain(':::ask');
  expect(html).not.toContain(':::options');
  expect(html).not.toContain('::::option');
  expect(html).not.toContain(':::decision');
  expect(html).not.toContain(':::risk');
  expect(html).not.toContain('::embed');
  expect(html).not.toContain(':::files');

  expect(html).toContain('data-docloop="tldr"');
  expect(html).toContain('<docloop-ask');
  expect(html).toContain('id="db"');
  expect(html).toContain('data-docloop="options"');
  expect(html).toContain('data-chosen="true"');
  expect(html).toContain('data-decision-id="d1"');
  expect(html).toContain('data-status="accepted"');
  expect(html).toContain('href="#d0"');
  expect(html).toContain('data-docloop="risk"');
  expect(html).toContain('<docloop-embed');
  expect(html).toContain('架构流向交互画布');
  expect(html).toContain('src="/embeds/drafts/demo/flow.html"');
  expect(html).toContain('data-docloop="files"');
  expect(html).toContain('https://github.com/acme/repo/blob/main/packages/docloop/src/vocabulary.ts');
  expect(html).toContain('<docloop-mermaid');
  expect(html).toContain('  subgraph Loop[协同]\n');
  expect(html.includes('A --&gt; B') || html.includes('A --> B')).toBe(true);
  expect(html).not.toContain('language-mermaid');
}

describe('remark & satteri directive rendering', () => {
  it('renders all v1 directives and mermaid in unified remark processor', async () => {
    const processor = await createMarkdownProcessor({
      remarkPlugins: [
        remarkDirective,
        [remarkDocloop, { repo: { url: 'https://github.com/acme/repo', branch: 'main' } }],
      ],
    });
    const res = await processor.render(ALL_DIRECTIVES_MD);
    assertRenderedDirectives(res.code);
  });

  it('renders all v1 directives and mermaid in Astro default satteri processor', async () => {
    const processor = await createSatteriMarkdownProcessor({
      features: { directive: true },
      mdastPlugins: [
        satteriDocloopPlugin({
          repo: { url: 'https://github.com/acme/repo', branch: 'main' },
          resolveDecisionHref: (id) => (id === 'd0' ? '/design/previous/#d0' : undefined),
        }),
      ],
    });
    const res = await processor.render(ALL_DIRECTIVES_MD);
    expect(res.code).toContain('sandbox="allow-scripts"');
    expect(res.code).not.toContain('allow-same-origin');
    expect(res.code).toContain('href="/design/previous/#d0"');
    // Check non-supersedes render without cross-link still passes baseline assertions
    const fallbackProcessor = await createSatteriMarkdownProcessor({
      features: { directive: true },
      mdastPlugins: [
        satteriDocloopPlugin({ repo: { url: 'https://github.com/acme/repo', branch: 'main' } }),
      ],
    });
    const fallbackRes = await fallbackProcessor.render(ALL_DIRECTIVES_MD);
    assertRenderedDirectives(fallbackRes.code);
  });

  it('rejects external or javascript: embed src in iframe output', async () => {
    const processor = await createMarkdownProcessor({
      remarkPlugins: [remarkDirective, [remarkDocloop, {}]],
    });
    const badJs = await processor.render('::embed[XSS test]{src="javascript:alert(1)"}');
    expect(badJs.code).toContain('data-src=""');
    expect(badJs.code).toContain('已拦截非站内 /embeds/ 路径');
    expect(badJs.code).not.toContain('src="javascript:');
    expect(badJs.code).not.toContain('<iframe');

    const badExternal = await processor.render('::embed[External]{src="https://evil.example/x.html"}');
    expect(badExternal.code).toContain('data-src=""');
    expect(badExternal.code).not.toContain('src="https://evil.example');
    expect(badExternal.code).not.toContain('<iframe');
  });
});
