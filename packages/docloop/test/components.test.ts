import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkDirective from 'remark-directive';
import remarkRehype from 'remark-rehype';
import rehypeStringify from 'rehype-stringify';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CORE_VOCABULARY,
  loadVocabulary,
  loadVocabularySync,
} from '../src/vocabulary.js';
import { remarkDocloop } from '../src/remark.js';
import { loadProject } from '../src/project.js';
import { checkProject } from '../src/check.js';
import { runCli } from '../src/cli.js';

const tempDirs: string[] = [];

async function makeTempSite(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'docloop-comp-test-'));
  tempDirs.push(dir);
  await fs.mkdir(path.join(dir, 'src/content/docs/guides'), { recursive: true });
  return dir;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })),
  );
});

function renderMarkdown(md: string, vocabulary = CORE_VOCABULARY): string {
  const file = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkDirective)
    .use(remarkDocloop, { vocabulary })
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeStringify, { allowDangerousHtml: true })
    .processSync(md);
  return String(file);
}

describe('project-defined components (ITEM B)', () => {
  it('loads valid project component and renders docloop-x-<name> with attrs, header, and children HTML', async () => {
    const site = await makeTempSite();
    const compDir = path.join(site, 'docloop/components/kpi-card');
    await fs.mkdir(compDir, { recursive: true });
    await fs.writeFile(
      path.join(compDir, 'component.json'),
      JSON.stringify({
        name: 'kpi-card',
        kind: 'container',
        label: { required: true, description: '指标卡标题' },
        attrs: [
          {
            name: 'tone',
            required: true,
            values: ['ok', 'warn'],
            description: '指标状态色',
          },
        ],
        description: '展示单行指标对比卡',
        textEquivalent: '带状态的指标说明块',
        example: ':::kpi-card[延迟]{tone=ok}\nP99 < 50ms\n:::',
      }),
      'utf8',
    );
    await fs.writeFile(
      path.join(compDir, 'element.js'),
      'customElements.define("docloop-x-kpi-card", class extends HTMLElement {});\n',
      'utf8',
    );
    await fs.writeFile(
      path.join(compDir, 'style.css'),
      'docloop-x-kpi-card { display: block; }\n',
      'utf8',
    );

    const vocab = await loadVocabulary(site);
    expect(vocab.project).toHaveLength(1);
    expect(vocab.project[0].tagName).toBe('docloop-x-kpi-card');
    expect(vocab.project[0].stylePath).toBe(path.join(compDir, 'style.css'));

    const html = renderMarkdown(
      ':::kpi-card[构建耗时]{tone=ok #build-kpi}\n- 首屏 **320ms**\n:::',
      vocab,
    );
    expect(html).toContain('<docloop-x-kpi-card');
    expect(html).toContain('data-docloop="x-kpi-card"');
    expect(html).toContain('data-attr-tone="ok"');
    expect(html).toContain('data-attr-id="build-kpi"');
    expect(html).toContain('id="build-kpi"');
    expect(html).toContain('<span class="docloop-x__label">构建耗时</span>');
    expect(html).toContain('<li>首屏 <strong>320ms</strong></li>');
  });

  it('checks project component required label, required attrs, enum values, and kind mismatch', async () => {
    const site = await makeTempSite();
    const compDir = path.join(site, 'docloop/components/badge-box');
    await fs.mkdir(compDir, { recursive: true });
    await fs.writeFile(
      path.join(compDir, 'component.json'),
      JSON.stringify({
        name: 'badge-box',
        kind: 'container',
        label: { required: true, description: '标题必填' },
        attrs: [
          {
            name: 'level',
            required: true,
            values: ['low', 'high'],
            description: '级别',
          },
        ],
        description: '带等级边框的容器',
        textEquivalent: '分级说明块',
        example: ':::badge-box[示例]{level=low}\n内容\n:::',
      }),
      'utf8',
    );
    await fs.writeFile(
      path.join(compDir, 'element.js'),
      'customElements.define("docloop-x-badge-box", class extends HTMLElement {});\n',
      'utf8',
    );

    await fs.writeFile(
      path.join(site, 'src/content/docs/guides/bad.md'),
      `---
title: Bad Component Usage
status: stable
---

::badge-box{level=invalid}
`,
      'utf8',
    );

    const project = await loadProject(site);
    const result = await checkProject(project);
    const rules = new Set(result.issues.map((i) => i.rule));
    expect(rules.has('directive/wrong-kind')).toBe(true);
    expect(rules.has('badge-box/missing-label')).toBe(true);
    expect(rules.has('badge-box/invalid-level')).toBe(true);

    // Also test missing required attr
    await fs.writeFile(
      path.join(site, 'src/content/docs/guides/bad.md'),
      `---
title: Missing Attr
status: stable
---

:::badge-box[标题]
内容
:::
`,
      'utf8',
    );
    const project2 = await loadProject(site);
    const result2 = await checkProject(project2);
    expect(result2.issues.some((i) => i.rule === 'badge-box/missing-level' && i.severity === 'error')).toBe(true);
  });

  it('throws hard error with file path on core-name collision or missing element.js', async () => {
    const site = await makeTempSite();
    const collisionDir = path.join(site, 'docloop/components/ask');
    const jsonPath = path.join(collisionDir, 'component.json');
    await fs.mkdir(collisionDir, { recursive: true });
    await fs.writeFile(
      jsonPath,
      JSON.stringify({
        name: 'ask',
        kind: 'container',
        label: { required: true, description: 'q' },
        attrs: [],
        description: 'shadow ask',
        textEquivalent: 'shadow',
        example: ':::ask[q]\n:::',
      }),
      'utf8',
    );

    await expect(loadVocabulary(site)).rejects.toThrow(jsonPath);
    expect(() => loadVocabularySync(site)).toThrow(/collides with core directive "ask"/);

    // Fix name to valid unused component, omit element.js -> hard error with element.js path
    await fs.rm(collisionDir, { recursive: true, force: true });
    const missingElDir = path.join(site, 'docloop/components/valid-comp');
    await fs.mkdir(missingElDir, { recursive: true });
    await fs.writeFile(
      path.join(missingElDir, 'component.json'),
      JSON.stringify({
        name: 'valid-comp',
        kind: 'leaf',
        label: { required: false, description: 'l' },
        attrs: [],
        description: 'valid spec missing js',
        textEquivalent: 'valid',
        example: '::valid-comp[ok]',
      }),
      'utf8',
    );
    const missingElPath = path.join(missingElDir, 'element.js');
    await expect(loadVocabulary(site)).rejects.toThrow(missingElPath);
    expect(() => loadVocabularySync(site)).toThrow(missingElPath);
  });

  it('warns on unknown directive with hint while ignoring Starlight asides', async () => {
    const site = await makeTempSite();
    await fs.writeFile(
      path.join(site, 'src/content/docs/guides/unknown-check.md'),
      `---
title: Unknown vs Asides
status: stable
---

:::note
Starlight 内置提示块不应告警。
:::

:::tip[提示]
Starlight tip 也不应告警。
:::

:::caution
小心事项
:::

:::danger
危险提示
:::

:::mystery-box[未定义]
需要告警
:::
`,
      'utf8',
    );

    const project = await loadProject(site);
    const result = await checkProject(project);
    const unknownIssues = result.issues.filter((i) => i.rule === 'directive/unknown');
    expect(unknownIssues).toHaveLength(1);
    expect(unknownIssues[0].severity).toBe('warning');
    expect(unknownIssues[0].message).toContain(
      'define docloop/components/mystery-box/ or use ::embed',
    );
  });

  it('scaffolds working component via CLI and prints composed vocabulary', async () => {
    const site = await makeTempSite();
    const exitScaffold = await runCli(
      ['component', 'new', 'milestone-card', '--kind', 'container', '--dir', site],
      site,
    );
    expect(exitScaffold).toBe(0);

    const compDir = path.join(site, 'docloop/components/milestone-card');
    const vocab = await loadVocabulary(site);
    expect(vocab.project.map((p) => p.name)).toContain('milestone-card');

    await fs.writeFile(
      path.join(site, 'src/content/docs/guides/use-it.md'),
      `---
title: Use Scaffolded Component
status: stable
---

:::milestone-card[上线检查]
- 阶段一 — 灰度 5%
- 阶段二 — 全量发布
:::
`,
      'utf8',
    );

    const project = await loadProject(site);
    const result = await checkProject(project);
    expect(result.summary.errors).toBe(0);
    expect(result.summary.warnings).toBe(0);

    const html = renderMarkdown(
      await fs.readFile(path.join(site, 'src/content/docs/guides/use-it.md'), 'utf8'),
      vocab,
    );
    expect(html).toContain('<docloop-x-milestone-card');
    expect(html).toContain('阶段一 — 灰度 5%');

    const logs: string[] = [];
    const origLog = console.log;
    console.log = (...args: unknown[]) => logs.push(args.join(' '));
    try {
      const code = await runCli(['components', '--json', '--dir', site], site);
      expect(code).toBe(0);
      const parsed = JSON.parse(logs.join('\n')) as {
        core: unknown[];
        project: Array<{ name: string; tagName: string }>;
      };
      expect(parsed.core.length).toBeGreaterThanOrEqual(8);
      expect(parsed.project.map((p) => p.name)).toContain('milestone-card');
      expect(parsed.project[0].tagName).toBe('docloop-x-milestone-card');
    } finally {
      console.log = origLog;
    }

    // Verify scaffolded files exist cleanly
    const elStat = await fs.stat(path.join(compDir, 'element.js'));
    const cssStat = await fs.stat(path.join(compDir, 'style.css'));
    expect(elStat.isFile()).toBe(true);
    expect(cssStat.isFile()).toBe(true);
  });
});
