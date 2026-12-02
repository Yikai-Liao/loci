import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { loadProject } from '../src/project.js';
import { checkProject } from '../src/check.js';

const FIXTURE_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  'fixtures/sample-repo',
);

const tempDirs: string[] = [];

async function makeTempRepoCopy(): Promise<{ repoRoot: string; siteRoot: string }> {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'docloop-check-'));
  tempDirs.push(tmp);
  await fs.cp(FIXTURE_DIR, tmp, { recursive: true });
  execFileSync('git', ['init'], { cwd: tmp, stdio: 'ignore' });
  return { repoRoot: tmp, siteRoot: path.join(tmp, 'docs') };
}

afterEach(async () => {
  await Promise.all(tempDirs.map((d) => fs.rm(d, { recursive: true, force: true })));
  tempDirs.length = 0;
});

describe('checkProject', () => {
  it('passes cleanly on valid fixture repo', async () => {
    const { siteRoot } = await makeTempRepoCopy();
    const project = await loadProject(siteRoot);
    const result = await checkProject(project, new Date('2026-12-02T00:00:00Z'));

    expect(result.summary.errors).toBe(0);
    expect(result.summary.warnings).toBe(0);
    expect(result.summary.docs).toBe(2);
    expect(result.summary.drafts).toBe(1);
    expect(result.summary.decisions).toBe(3);
    expect(result.summary.pendingFeedback).toBe(1);
  });

  it('flags all error and warning rules explicitly', async () => {
    const { siteRoot } = await makeTempRepoCopy();
    const docsDir = path.join(siteRoot, 'src/content/docs');

    // Topic-nested draft with: no leading tldr, stale (>14d), ask missing id, ask >4 options, missing embed label/file, missing files path, retires warning, stale code glob
    await fs.mkdir(path.join(docsDir, 'design/feedback'), { recursive: true });
    await fs.writeFile(
      path.join(docsDir, 'design/feedback/broken-draft.md'),
      `---
title: Broken Draft
status: draft
updated: 2026-10-01
retires:
  - src/legacy-old.js
code:
  - src/nonexistent-*.ts
---

这里没有以 tldr 开头。

:::ask[缺 ID 的问题]
- A
- B
:::

:::ask[太多选项的问题]{#many}
- (推荐) 1
- 2
- 3
- 4
- 5
:::

::embed[]{src="/embeds/does-not-exist.html"}

:::files
- \`src/missing-file.ts\` — 不存在
:::
`,
      'utf8',
    );

    // Stable doc anywhere (no directory coupling) + duplicate decision id + invalid decision status + invalid supersedes + ask in stable + retires error when stable
    await fs.writeFile(
      path.join(docsDir, 'drafts/illegal-stable.md'),
      `---
title: Stable Doc Checks
status: stable
retires:
  - src/legacy-old.js
---

:::tldr
在 drafts 里错误标了 stable。
:::

:::ask[稳定文档不能有 ask]{#bad-ask}
- A
- B
:::

:::decision[重复决策]{#d-core status=bogus supersedes=nonexistent-dec}
冲突测试。
:::
`,
      'utf8',
    );

    // Decision superseding a non-superseded decision
    await fs.writeFile(
      path.join(docsDir, 'design/bad-supersede.md'),
      `---
title: Bad Supersede
status: stable
---

:::decision[试图替代未标 superseded 的决策]{#d-bad-sup status=accepted supersedes=d-feature-a}
d-feature-a 状态是 accepted，不是 superseded。
:::
`,
      'utf8',
    );

    const project = await loadProject(siteRoot);
    const res = await checkProject(project, new Date('2026-12-02T00:00:00Z'));

    const rules = res.issues.map((i) => `${i.severity}:${i.rule}`);
    expect(rules).toContain('warning:draft/tldr-first');
    expect(rules).toContain('warning:draft/stale');
    expect(rules).toContain('warning:ask/too-many-options');
    expect(rules).toContain('warning:files/missing-path');
    expect(rules).toContain('warning:legacy/retires-remaining');
    expect(rules).toContain('warning:doc/stale-code-glob');

    expect(rules).toContain('error:ask/missing-id');
    expect(rules).toContain('error:embed/missing-label');
    expect(rules).toContain('error:embed/missing-file');
    expect(rules).not.toContain('error:lifecycle/draft-status-stable');
    expect(rules).toContain('error:ask/forbidden-in-stable');
    expect(rules).toContain('error:decision/duplicate-id');
    expect(rules).toContain('error:decision/invalid-status');
    expect(rules).toContain('error:decision/supersedes-missing');
    expect(rules).toContain('error:decision/supersedes-not-superseded');
    expect(rules).toContain('error:legacy/retires-remaining');
    expect(res.summary.errors).toBeGreaterThan(0);
    expect(res.summary.legacyRemaining).toBe(2);
  });

  it('catches Starlight draft key, invalid frontmatter, hidden retires dotfiles, wrong directive kinds, and unsafe embed src', async () => {
    const { repoRoot, siteRoot } = await makeTempRepoCopy();
    const docsDir = path.join(siteRoot, 'src/content/docs');

    await fs.writeFile(path.join(repoRoot, '.legacy-secret'), 'old', 'utf8');
    await fs.writeFile(
      path.join(docsDir, 'drafts/edge-cases.md'),
      `---
title: Edge Cases
status: draft
draft: true
updated: not-a-valid-date
retires:
  - .legacy-*
---

::ask[Leaf ask should fail]{#leaf-ask}

:::option
Missing label on option
:::

::embed[External embed]{src="https://evil.example/a.html"}
`,
      'utf8',
    );

    const project = await loadProject(siteRoot);
    const res = await checkProject(project, new Date('2026-12-02T00:00:00Z'));
    const rules = res.issues.map((i) => `${i.severity}:${i.rule}`);

    expect(rules).toContain('error:frontmatter/schema');
    expect(rules).toContain('error:frontmatter/starlight-draft-forbidden');
    expect(rules).toContain('warning:legacy/retires-remaining');
    expect(rules).toContain('error:directive/wrong-kind');
    expect(rules).toContain('error:option/missing-label');
    expect(rules).toContain('error:embed/invalid-src');
  });
});
