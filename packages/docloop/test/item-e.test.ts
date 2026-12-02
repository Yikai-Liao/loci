import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkDirective from 'remark-directive';
import remarkRehype from 'remark-rehype';
import rehypeStringify from 'rehype-stringify';
import { afterEach, describe, expect, it } from 'vitest';
import { resolveCodeSnippetSync } from '../src/code-ref.js';
import { remarkDocloop } from '../src/remark.js';
import { loadProject } from '../src/project.js';
import { checkProject } from '../src/check.js';
import { promoteDoc } from '../src/promote.js';

const tempDirs: string[] = [];

async function makeTempRepo(): Promise<{ repoRoot: string; siteRoot: string }> {
  const repoRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'docloop-iteme-'));
  tempDirs.push(repoRoot);
  execFileSync('git', ['init'], { cwd: repoRoot, stdio: 'ignore' });
  const siteRoot = path.join(repoRoot, 'docs');
  await fs.mkdir(path.join(siteRoot, 'src/content/docs/design'), { recursive: true });
  await fs.mkdir(path.join(repoRoot, 'src'), { recursive: true });
  return { repoRoot, siteRoot };
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

function renderMd(md: string, opts: Parameters<typeof remarkDocloop>[0]): string {
  const file = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkDirective)
    .use(remarkDocloop, opts)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeStringify, { allowDangerousHtml: true })
    .processSync(md);
  return String(file);
}

describe('ITEM E (::code, :::agent, md/inline-visual-code, embed/orphan-dir)', () => {
  it('extracts #region (including nested and language-agnostic), lines, whole file, and enforces caps/boundaries', async () => {
    const { repoRoot } = await makeTempRepo();

    await fs.writeFile(
      path.join(repoRoot, 'src/nested.ts'),
      [
        'const top = 0;',
        '// #region outer',
        'export function outer() {',
        '  // #region inner',
        '  return 42;',
        '  // #endregion inner',
        '}',
        '// #endregion',
        'const bottom = 1;',
      ].join('\n') + '\n',
      'utf8',
    );

    await fs.writeFile(
      path.join(repoRoot, 'src/worker.py'),
      ['# #region parse', 'def parse(x):', '    return x.strip()', '# #endregion'].join('\n') + '\n',
      'utf8',
    );

    const longLines = Array.from({ length: 405 }, (_, i) => `export const v${i} = ${i};`);
    await fs.writeFile(path.join(repoRoot, 'src/long.ts'), longLines.join('\n') + '\n', 'utf8');

    const innerRes = resolveCodeSnippetSync(repoRoot, { src: 'src/nested.ts', region: 'inner' });
    expect(innerRes.ok).toBe(true);
    if (innerRes.ok) {
      expect(innerRes.value).toBe('  return 42;');
      expect(innerRes.startLine).toBe(5);
      expect(innerRes.endLine).toBe(5);
      expect(innerRes.lang).toBe('ts');
    }

    const outerRes = resolveCodeSnippetSync(repoRoot, { src: 'src/nested.ts', region: 'outer' });
    expect(outerRes.ok).toBe(true);
    if (outerRes.ok) {
      expect(outerRes.value).not.toContain('#region');
      expect(outerRes.value).not.toContain('#endregion');
      expect(outerRes.value).toContain('export function outer()');
      expect(outerRes.value).toContain('return 42;');
    }

    const pyRes = resolveCodeSnippetSync(repoRoot, { src: 'src/worker.py', region: 'parse' });
    expect(pyRes.ok).toBe(true);
    if (pyRes.ok) {
      expect(pyRes.lang).toBe('python');
      expect(pyRes.value).toContain('def parse(x):');
    }

    const linesRes = resolveCodeSnippetSync(repoRoot, {
      src: 'src/nested.ts',
      lines: '1-2',
      lang: 'javascript',
    });
    expect(linesRes.ok).toBe(true);
    if (linesRes.ok) {
      expect(linesRes.usedLinesAttr).toBe(true);
      expect(linesRes.lang).toBe('javascript');
      expect(linesRes.value).toBe('const top = 0;\n// #region outer');
    }

    // Error cases
    expect(resolveCodeSnippetSync(repoRoot, { src: 'src/missing.ts' }).ok).toBe(false);
    expect(resolveCodeSnippetSync(repoRoot, { src: '../outside.ts' }).ok).toBe(false);
    expect(resolveCodeSnippetSync(repoRoot, { src: '/etc/passwd' }).ok).toBe(false);
    expect(resolveCodeSnippetSync(repoRoot, { src: 'src/nested.ts', region: 'nope' }).ok).toBe(false);
    expect(resolveCodeSnippetSync(repoRoot, { src: 'src/nested.ts', lines: '1-99' }).ok).toBe(false);
    expect(
      resolveCodeSnippetSync(repoRoot, { src: 'src/nested.ts', region: 'inner', lines: '1-2' }).ok,
    ).toBe(false);

    const tooLongRes = resolveCodeSnippetSync(repoRoot, { src: 'src/long.ts' });
    expect(tooLongRes.ok).toBe(false);
    if (!tooLongRes.ok) {
      expect(tooLongRes.rule).toBe('code/too-long');
    }
  });

  it('renders ::code with repo source link and toggles :::agent visibility between preview and production', async () => {
    const { repoRoot } = await makeTempRepo();
    await fs.writeFile(
      path.join(repoRoot, 'src/demo.ts'),
      ['// #region core', 'export const answer = 42;', '// #endregion'].join('\n') + '\n',
      'utf8',
    );

    const md = `可见正文。

::code[核心常量]{src="src/demo.ts" region="core"}

:::agent[实现提醒]
保持只读语义，不要修改外部状态。
:::
`;

    const previewHtml = renderMd(md, {
      repoRoot,
      repo: { url: 'https://github.com/acme/demo', branch: 'main' },
      buildMode: 'preview',
    });
    expect(previewHtml).toContain('<figure class="docloop-block docloop-code" data-docloop="code">');
    expect(previewHtml).toContain('<code class="language-ts">export const answer = 42;');
    expect(previewHtml).toContain('https://github.com/acme/demo/blob/main/src/demo.ts#L2');
    expect(previewHtml).toContain('<details class="docloop-block docloop-agent" data-docloop="agent">');
    expect(previewHtml).toContain('给 Agent 的备注');
    expect(previewHtml).not.toContain('<details open');

    const prodHtml = renderMd(md, {
      repoRoot,
      repo: { url: 'https://github.com/acme/demo', branch: 'main' },
      buildMode: 'production',
    });
    expect(prodHtml).toContain('export const answer = 42;');
    expect(prodHtml).not.toContain('docloop-agent');
    expect(prodHtml).not.toContain('给 Agent 的备注');
  });

  it('flags code/*, agent/*, md/inline-visual-code, and embed/orphan-dir while allowing safe allowlist and code fences', async () => {
    const { repoRoot, siteRoot } = await makeTempRepo();
    await fs.writeFile(path.join(repoRoot, 'src/legacy.ts'), 'export const old = 1;\n', 'utf8');
    await fs.writeFile(
      path.join(repoRoot, 'src/ok.ts'),
      ['const a = 1;', 'const b = 2;', 'const c = 3;'].join('\n') + '\n',
      'utf8',
    );

    // Active embed + nested asset dir + truly orphan embed dir
    await fs.mkdir(path.join(siteRoot, 'public/embeds/design/check-e/assets'), { recursive: true });
    await fs.writeFile(path.join(siteRoot, 'public/embeds/design/check-e/demo.html'), '<h1>ok</h1>', 'utf8');
    await fs.writeFile(path.join(siteRoot, 'public/embeds/design/check-e/assets/sub.js'), '// ok', 'utf8');

    await fs.mkdir(path.join(siteRoot, 'public/embeds/design/ghost-deleted'), { recursive: true });
    await fs.writeFile(
      path.join(siteRoot, 'public/embeds/design/ghost-deleted/old.html'),
      '<h1>orphan</h1>',
      'utf8',
    );

    await fs.writeFile(
      path.join(siteRoot, 'src/content/docs/design/check-e.md'),
      `---
title: Check E Rules
status: draft
updated: 2026-12-02
retires:
  - src/legacy.ts
---

:::tldr
测试 E1/E2/E3 规则。
:::

::embed[正常嵌入]{src="/embeds/design/check-e/demo.html"}

::code[合法但脆性行号]{src="src/ok.ts" lines="1-2"}

::code[引用待删除代码]{src="src/legacy.ts"}

::code[缺失 region]{src="src/ok.ts" region="missing"}

:::agent[藏了决策的备注]
:::ask[不该放进 agent]{#hidden-q}
- A
- B
:::
:::

:::agent[外层]
:::agent[内层]
嵌套了
:::
:::

<mark>允许的内联高亮</mark> <kbd>Cmd+K</kbd>

\`\`\`html
<svg><script>alert(1)</script></svg>
\`\`\`

<svg width="20" height="20"></svg>

<div>
1
2
3
4
5
6
7
8
9
10
11
</div>
`,
      'utf8',
    );

    const project = await loadProject(siteRoot);
    const res = await checkProject(project, new Date('2026-12-02T12:00:00Z'));
    const rules = res.issues.map((i) => `${i.severity}:${i.rule}`);

    expect(rules).toContain('error:code/broken-ref');
    expect(rules).toContain('warning:code/line-ref-brittle');
    expect(rules).toContain('warning:code/refs-legacy');
    expect(rules).toContain('error:agent/hides-decision');
    expect(rules).toContain('error:agent/nested');
    expect(rules.filter((r) => r === 'warning:md/inline-visual-code')).toHaveLength(2);
    expect(rules).toContain('warning:embed/orphan-dir');

    const orphanIssues = res.issues.filter((i) => i.rule === 'embed/orphan-dir');
    expect(orphanIssues).toHaveLength(1);
    expect(orphanIssues[0].doc).toBe('design/ghost-deleted');
  });

  it('emits embeds cleanup reminder warning when promoting a doc with embeds', async () => {
    const { siteRoot } = await makeTempRepo();
    await fs.mkdir(path.join(siteRoot, 'public/embeds/design/with-demo'), { recursive: true });
    await fs.writeFile(
      path.join(siteRoot, 'public/embeds/design/with-demo/proto.html'),
      '<h1>proto</h1>',
      'utf8',
    );
    await fs.writeFile(
      path.join(siteRoot, 'src/content/docs/design/with-demo.md'),
      `---
title: With Demo
status: aligned
updated: 2026-12-02
---

:::tldr
已收敛。
:::

::embed[一次性原型]{src="/embeds/design/with-demo/proto.html"}
`,
      'utf8',
    );

    const promoted = await promoteDoc(siteRoot, 'design/with-demo');
    expect(promoted.warnings.length).toBeGreaterThan(0);
    expect(promoted.warnings[0]).toContain('/embeds/design/with-demo/proto.html');
  });
});
