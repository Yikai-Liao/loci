import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { appendFeedbackEvent } from '../src/feedback.js';
import { promoteDoc } from '../src/promote.js';

const FIXTURE_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  'fixtures/sample-repo',
);

const tempDirs: string[] = [];

async function makeTempRepoCopy(): Promise<{ repoRoot: string; siteRoot: string }> {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'docloop-promote-'));
  tempDirs.push(tmp);
  await fs.cp(FIXTURE_DIR, tmp, { recursive: true });
  execFileSync('git', ['init'], { cwd: tmp, stdio: 'ignore' });
  return { repoRoot: tmp, siteRoot: path.join(tmp, 'docs') };
}

afterEach(async () => {
  await Promise.all(tempDirs.map((d) => fs.rm(d, { recursive: true, force: true })));
  tempDirs.length = 0;
});

describe('promoteDoc', () => {
  it('blocks promote while pending feedback or asks remain, then succeeds once cleared', async () => {
    const { siteRoot } = await makeTempRepoCopy();

    // Gate 1: pending feedback fb_open_1 blocks promote
    await expect(promoteDoc(siteRoot, 'drafts/feature-a', 'design/feature-a')).rejects.toThrow(
      /pending feedback/,
    );

    // Resolve the feedback
    await appendFeedbackEvent(path.join(siteRoot, '.docloop/feedback'), {
      doc: 'drafts/feature-a',
      anchor: '架构交互',
      kind: 'resolve',
      ref: 'fb_open_1',
      text: '已补充状态色',
      author: 'agent',
    });

    // Gate 2: add an ask and ensure it blocks
    const draftPath = path.join(siteRoot, 'src/content/docs/drafts/feature-a.md');
    const orig = await fs.readFile(draftPath, 'utf8');
    await fs.writeFile(
      draftPath,
      `${orig}\n:::ask[还没拍板]{#open}\n- A\n- B\n:::\n`,
      'utf8',
    );
    await expect(promoteDoc(siteRoot, 'drafts/feature-a', 'design/feature-a')).rejects.toThrow(
      /:::ask/,
    );

    // Restore without ask and promote
    await fs.writeFile(draftPath, orig, 'utf8');
    const result = await promoteDoc(
      siteRoot,
      'drafts/feature-a',
      'design/feature-a',
      new Date('2026-12-02T12:00:00Z'),
    );

    expect(result.fromId).toBe('drafts/feature-a');
    expect(result.toId).toBe('design/feature-a');
    expect(result.movedEmbedDir).toBe(true);
    expect(result.deletedFeedbackLog).toBe(true);
    expect(result.rewrittenDocs).toEqual(['design/core']);

    // Old draft & feedback log are gone
    await expect(fs.access(draftPath)).rejects.toThrow();
    await expect(
      fs.access(path.join(siteRoot, '.docloop/feedback/drafts/feature-a.jsonl')),
    ).rejects.toThrow();

    // New doc has status: stable, updated: 2026-12-02, rewritten embed src
    const movedDoc = await fs.readFile(
      path.join(siteRoot, 'src/content/docs/design/feature-a.md'),
      'utf8',
    );
    expect(movedDoc).toContain('status: stable');
    expect(movedDoc).toContain('updated: 2026-12-02');
    expect(movedDoc).toContain('/embeds/design/feature-a/demo.html');

    // Moved embed file exists at new path
    await expect(
      fs.access(path.join(siteRoot, 'public/embeds/design/feature-a/demo.html')),
    ).resolves.toBeUndefined();

    // Link in design/core.md was rewritten
    const coreDoc = await fs.readFile(
      path.join(siteRoot, 'src/content/docs/design/core.md'),
      'utf8',
    );
    expect(coreDoc).toContain('(/design/feature-a/)');
    expect(coreDoc).not.toContain('(/drafts/feature-a/)');
  });

  it('blocks promote on remaining retires or malformed JSONL, aborts cleanly on embed conflict, and rewrites links AST-safely', async () => {
    const { repoRoot, siteRoot } = await makeTempRepoCopy();

    // Resolve fb_open_1 cleanly first
    await appendFeedbackEvent(path.join(siteRoot, '.docloop/feedback'), {
      doc: 'drafts/feature-a',
      anchor: '架构交互',
      kind: 'resolve',
      ref: 'fb_open_1',
      text: 'ok',
      author: 'agent',
    });

    // 1. Retires still matching must block promote (status becomes stable -> error)
    await fs.writeFile(path.join(repoRoot, 'src/legacy-old.js'), 'legacy', 'utf8');
    const draftPath = path.join(siteRoot, 'src/content/docs/drafts/feature-a.md');
    const draftOrig = await fs.readFile(draftPath, 'utf8');
    await fs.writeFile(
      draftPath,
      draftOrig.replace('status: aligned', 'status: aligned\nretires:\n  - src/legacy-old.js'),
      'utf8',
    );
    await expect(promoteDoc(siteRoot, 'drafts/feature-a', 'design/feature-a')).rejects.toThrow(
      /legacy\/retires-remaining|stable/,
    );
    // Clean up legacy & retires
    await fs.rm(path.join(repoRoot, 'src/legacy-old.js'));
    await fs.writeFile(draftPath, draftOrig, 'utf8');

    // 2. Corrupt JSONL must block promote
    const fbLogPath = path.join(siteRoot, '.docloop/feedback/drafts/feature-a.jsonl');
    const fbBackup = await fs.readFile(fbLogPath, 'utf8');
    await fs.appendFile(fbLogPath, '{broken json\n', 'utf8');
    await expect(promoteDoc(siteRoot, 'drafts/feature-a', 'design/feature-a')).rejects.toThrow(
      /malformed line/,
    );
    await fs.writeFile(fbLogPath, fbBackup, 'utf8');

    // 3. Target embed dir collision aborts before deleting source draft or feedback log
    const conflictEmbedDir = path.join(siteRoot, 'public/embeds/design/feature-a');
    await fs.mkdir(conflictEmbedDir, { recursive: true });
    await fs.writeFile(path.join(conflictEmbedDir, 'existing.html'), '<h1>exists</h1>', 'utf8');
    await expect(promoteDoc(siteRoot, 'drafts/feature-a', 'design/feature-a')).rejects.toThrow(
      /embed directory already exists/,
    );
    await expect(fs.access(draftPath)).resolves.toBeUndefined();
    await expect(fs.access(fbLogPath)).resolves.toBeUndefined();
    await fs.rm(conflictEmbedDir, { recursive: true, force: true });

    // 4. Add fenced code + reference link in design/core.md to verify AST rewriting preserves code
    const corePath = path.join(siteRoot, 'src/content/docs/design/core.md');
    await fs.appendFile(
      corePath,
      `
参阅 [ref-link][draft-ref] 以及 \`/drafts/feature-a/\` 内联代码。

\`\`\`bash
echo "keep /drafts/feature-a/ inside code block"
\`\`\`

[draft-ref]: /drafts/feature-a/#section
`,
      'utf8',
    );

    const ok = await promoteDoc(siteRoot, 'drafts/feature-a', 'design/feature-a');
    expect(ok.rewrittenDocs).toEqual(['design/core']);
    const coreAfter = await fs.readFile(corePath, 'utf8');
    expect(coreAfter).toContain('[draft-ref]: /design/feature-a/#section');
    expect(coreAfter).toContain('`/drafts/feature-a/`');
    expect(coreAfter).toContain('echo "keep /drafts/feature-a/ inside code block"');
  });

  it('promotes in-place without --to, flipping status to stable and keeping file/embeds at same topic path', async () => {
    const { siteRoot } = await makeTempRepoCopy();
    const topicDraftPath = path.join(siteRoot, 'src/content/docs/design/auth/token-plan.md');
    await fs.mkdir(path.dirname(topicDraftPath), { recursive: true });
    await fs.mkdir(path.join(siteRoot, 'public/embeds/design/auth/token-plan'), { recursive: true });
    await fs.writeFile(
      path.join(siteRoot, 'public/embeds/design/auth/token-plan/state.html'),
      '<h1>state</h1>',
      'utf8',
    );
    await fs.writeFile(
      topicDraftPath,
      `---
title: Token Plan
status: aligned
kind: proposal
updated: 2026-12-01
---

:::tldr
已对齐方案。
:::

::embed[状态演示]{src="/embeds/design/auth/token-plan/state.html" height=200}
`,
      'utf8',
    );

    const ev = await appendFeedbackEvent(path.join(siteRoot, '.docloop/feedback'), {
      doc: 'design/auth/token-plan',
      anchor: 'tldr',
      kind: 'comment',
      text: 'ok',
      author: 'reviewer',
    });
    await appendFeedbackEvent(path.join(siteRoot, '.docloop/feedback'), {
      doc: 'design/auth/token-plan',
      anchor: 'tldr',
      kind: 'resolve',
      ref: ev.id,
      text: 'resolved',
      author: 'agent',
    });

    const res = await promoteDoc(
      siteRoot,
      'design/auth/token-plan',
      undefined,
      new Date('2026-12-02T12:00:00Z'),
    );
    expect(res.fromId).toBe('design/auth/token-plan');
    expect(res.toId).toBe('design/auth/token-plan');
    expect(res.toPath).toBe(topicDraftPath);
    expect(res.movedEmbedDir).toBe(false);
    expect(res.rewrittenDocs).toEqual([]);
    expect(res.deletedFeedbackLog).toBe(true);

    const after = await fs.readFile(topicDraftPath, 'utf8');
    expect(after).toContain('status: stable');
    expect(after).toContain('updated: 2026-12-02');
    expect(after).toContain('/embeds/design/auth/token-plan/state.html');
    await expect(
      fs.access(path.join(siteRoot, 'public/embeds/design/auth/token-plan/state.html')),
    ).resolves.toBeUndefined();
    await expect(
      fs.access(path.join(siteRoot, '.docloop/feedback/design/auth/token-plan.jsonl')),
    ).rejects.toThrow();
  });
});
