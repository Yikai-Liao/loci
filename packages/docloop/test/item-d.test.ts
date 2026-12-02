import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseDoc } from '../src/doc-model.js';
import { loadProject } from '../src/project.js';
import { checkProject } from '../src/check.js';
import { buildLlmsIndexMarkdown, queryContextForFile } from '../src/context.js';
import { appendFeedbackEvent, foldFeedback, readDocFeedback } from '../src/feedback.js';
import { runCli } from '../src/cli.js';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = path.resolve(TEST_DIR, '..');
const REPO_ROOT = path.resolve(PKG_ROOT, '../..');

const tempDirs: string[] = [];

async function makeTempRepo(): Promise<{ repoRoot: string; siteRoot: string }> {
  const repoRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'docloop-itemd-'));
  tempDirs.push(repoRoot);
  execFileSync('git', ['init'], { cwd: repoRoot, stdio: 'ignore' });
  const siteRoot = path.join(repoRoot, 'docs');
  await fs.mkdir(path.join(siteRoot, 'src/content/docs/design'), { recursive: true });
  await fs.mkdir(path.join(repoRoot, 'src/auth'), { recursive: true });
  return { repoRoot, siteRoot };
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

describe('ITEM D (context recall, rejected options ledger, stance toggles, reading-order rules)', () => {
  it('D1: builds compact /llms.txt per mode and queries code + ::code + retires context for a file', async () => {
    const { repoRoot, siteRoot } = await makeTempRepo();

    await fs.writeFile(
      path.join(repoRoot, 'src/auth/token.ts'),
      [
        '// #region issueToken',
        'export function issueToken() {',
        '  return "tok";',
        '}',
        '// #endregion issueToken',
        '',
      ].join('\n'),
      'utf8',
    );
    await fs.writeFile(path.join(repoRoot, 'src/auth/legacy-cookie.ts'), 'export const legacy = true;\n', 'utf8');

    await fs.writeFile(
      path.join(siteRoot, 'src/content/docs/design/auth-arch.md'),
      `---
title: Auth Architecture
description: Token boundary and session model
status: stable
kind: architecture
code:
  - src/auth/token.ts
retires:
  - src/auth/legacy-cookie.ts
---

:::decision[Use stateless signed tokens]{#d-token status=accepted}
Signed bearer tokens avoid shared DB lookups.
:::

## Implementation

::code[Token issuer]{src="src/auth/token.ts" region="issueToken"}
BODY_MARKER_MUST_NOT_APPEAR_IN_LLMS_TXT
`,
      'utf8',
    );

    await fs.writeFile(
      path.join(siteRoot, 'src/content/docs/design/auth-draft.md'),
      `---
title: Token Rotation Draft
description: Proposed rotation cadence
status: draft
kind: proposal
retires:
  - src/auth/legacy-*.ts
---

:::tldr
结论：缩短 refresh TTL。推翻条件：移动端误登出率高于 1%。
:::
`,
      'utf8',
    );

    const project = await loadProject(siteRoot);

    const prodLlms = buildLlmsIndexMarkdown(project, 'production', {
      url: 'https://github.com/acme/demo',
      branch: 'main',
    });
    expect(prodLlms).toContain('## architecture（架构）');
    expect(prodLlms).toContain('Auth Architecture');
    expect(prodLlms).toContain('https://github.com/acme/demo/blob/main/docs/src/content/docs/design/auth-arch.md');
    expect(prodLlms).toContain('decisions:#d-token');
    expect(prodLlms).toContain('code:src/auth/token.ts');
    expect(prodLlms).not.toContain('Token Rotation Draft');
    expect(prodLlms).not.toContain('BODY_MARKER_MUST_NOT_APPEAR_IN_LLMS_TXT');

    const previewLlms = buildLlmsIndexMarkdown(project, 'preview', {
      url: 'https://github.com/acme/demo',
      branch: 'main',
    });
    expect(previewLlms).toContain('## 草稿区（未定稿）');
    expect(previewLlms).toContain('Token Rotation Draft');

    const tokenCtx = queryContextForFile(project, path.join(repoRoot, 'src/auth/token.ts'), repoRoot);
    expect(tokenCtx.file).toBe('src/auth/token.ts');
    expect(tokenCtx.matches).toHaveLength(1);
    expect(tokenCtx.matches[0]?.matchedByCodeGlobs).toEqual(['src/auth/token.ts']);
    expect(tokenCtx.matches[0]?.matchedByCodeDirectives[0]?.region).toBe('issueToken');
    expect(tokenCtx.retiresWarnings).toHaveLength(0);

    const legacyCtx = queryContextForFile(project, 'src/auth/legacy-cookie.ts', repoRoot);
    expect(legacyCtx.retiresWarnings.length).toBeGreaterThanOrEqual(1);
    expect(legacyCtx.retiresWarnings.some((w) => w.docId === 'design/auth-arch')).toBe(true);

    const logs: string[] = [];
    const spy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    });
    try {
      const code = await runCli(['context', '--for', 'src/auth/legacy-cookie.ts', '--json', '--dir', siteRoot], repoRoot);
      expect(code).toBe(0);
    } finally {
      spy.mockRestore();
    }
    const parsedJson = JSON.parse(logs.join('\n')) as { retiresWarnings: Array<{ docId: string }> };
    expect(parsedJson.retiresWarnings.some((w) => w.docId === 'design/auth-arch')).toBe(true);

    const snippet = await fs.readFile(path.join(PKG_ROOT, 'templates/AGENTS.md.snippet.md'), 'utf8');
    const skill = await fs.readFile(path.join(PKG_ROOT, 'skill/SKILL.md'), 'utf8');
    expect(snippet).toContain('docloop context');
    expect(snippet).toContain('/llms.txt');
    expect(skill).toContain('docloop context');
    expect(skill).toContain('/llms.txt');
  });

  it('D2: parses optionsGroups and warns with options/no-chosen on stable docs missing {chosen}', async () => {
    const { repoRoot, siteRoot } = await makeTempRepo();

    const parsedWithChoice = parseDoc(
      `---
title: Chosen Options
status: stable
---

::::options[存储方案对比]
:::option[JSONL 事件流]{chosen}
纯文件，无后台进程。
:::
:::option[SQLite 单文件]
需要原生编译，不利于 git diff。
:::
::::
`,
      { id: 'design/chosen' },
    );
    expect(parsedWithChoice.optionsGroups).toHaveLength(1);
    expect(parsedWithChoice.optionsGroups[0]?.hasChosen).toBe(true);
    expect(parsedWithChoice.optionsGroups[0]?.options.filter((o) => !o.chosen)[0]?.title).toBe('SQLite 单文件');
    expect(parsedWithChoice.optionsGroups[0]?.options.filter((o) => !o.chosen)[0]?.bodyText).toContain('git diff');

    await fs.writeFile(
      path.join(siteRoot, 'src/content/docs/design/no-chosen.md'),
      `---
title: Missing Chosen
status: stable
---

::::options[未标选定]
:::option[方案 A]
理由 A
:::
:::option[方案 B]
理由 B
:::
::::
`,
      'utf8',
    );
    await fs.writeFile(
      path.join(siteRoot, 'src/content/docs/design/has-chosen.md'),
      `---
title: Has Chosen
status: stable
---

::::options[已标选定]
:::option[方案 A]{chosen}
选用理由 A
:::
:::option[方案 B]
否决理由 B
:::
::::
`,
      'utf8',
    );

    const project = await loadProject(siteRoot);
    const check = await checkProject(project);
    const noChosenWarnings = check.issues.filter((i) => i.rule === 'options/no-chosen');
    expect(noChosenWarnings).toHaveLength(1);
    expect(noChosenWarnings[0]?.severity).toBe('warning');
    expect(noChosenWarnings[0]?.doc).toBe('design/no-chosen');
    expect(repoRoot).toBeTruthy();
  });

  it('D3: records optional stance on comments (even with empty text) and outputs it in fold + CLI', async () => {
    const { repoRoot, siteRoot } = await makeTempRepo();
    await fs.writeFile(
      path.join(siteRoot, 'src/content/docs/design/stance-doc.md'),
      `---
title: Stance Doc
status: draft
---

:::tldr
结论：测 stance。推翻条件：不需要 stance。
:::

## 核心方案

内容描述。
`,
      'utf8',
    );

    const feedbackDir = path.join(siteRoot, '.docloop/feedback');
    const ev = await appendFeedbackEvent(feedbackDir, {
      doc: 'design/stance-doc',
      anchor: '核心方案',
      kind: 'comment',
      stance: 'push-back',
      text: '',
      author: 'reviewer',
    });
    expect(ev.stance).toBe('push-back');

    const foldedEmpty = foldFeedback(
      'design/stance-doc',
      [ev],
      new Set(['核心方案']),
    );
    expect(foldedEmpty.pending[0]?.stance).toBe('push-back');

    const loadedFeedback = await readDocFeedback(feedbackDir, 'design/stance-doc', new Set(['核心方案']));
    expect(loadedFeedback.pending).toHaveLength(1);
    expect(loadedFeedback.pending[0]?.stance).toBe('push-back');

    const mdLogs: string[] = [];
    const jsonLogs: string[] = [];
    const spyMd = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      mdLogs.push(args.map(String).join(' '));
    });
    try {
      expect(await runCli(['feedback', '--dir', siteRoot], repoRoot)).toBe(0);
    } finally {
      spyMd.mockRestore();
    }
    expect(mdLogs.join('\n')).toContain('反对 (push-back)');

    const spyJson = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      jsonLogs.push(args.map(String).join(' '));
    });
    try {
      expect(await runCli(['feedback', '--json', '--dir', siteRoot], repoRoot)).toBe(0);
    } finally {
      spyJson.mockRestore();
    }
    const parsedFb = JSON.parse(jsonLogs.join('\n')) as {
      docs: Array<{ items: Array<{ stance?: string }> }>;
    };
    expect(parsedFb.docs[0]?.items[0]?.stance).toBe('push-back');
  });

  it('D4: guides follow reading-order + <details> principles without rigid 2-minute/1500-char caps', async () => {
    const writingRules = await fs.readFile(path.join(REPO_ROOT, 'site/src/content/docs/guides/writing-rules.md'), 'utf8');
    const skill = await fs.readFile(path.join(PKG_ROOT, 'skill/SKILL.md'), 'utf8');

    expect(writingRules).toContain('判断 → 依据 → 取舍 → 风险');
    expect(writingRules).toContain('<details>');
    expect(writingRules).not.toContain('2 分钟');
    expect(writingRules).not.toContain('1500');

    expect(skill).toContain('判断 → 依据 → 取舍 → 风险');
    expect(skill).toContain('<details>');
    expect(skill).not.toContain('2 分钟');
    expect(skill).not.toContain('1500');
  });
});
