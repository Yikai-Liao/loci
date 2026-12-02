import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MAX_SEEN_BYTES,
  extractAnchorSection,
  extractAnchorSections,
} from '../src/doc-model.js';
import { appendFeedbackEvent, foldFeedback } from '../src/feedback.js';
import { loadProject } from '../src/project.js';
import { runCli } from '../src/cli.js';

const tempDirs: string[] = [];

async function makeTempSite(): Promise<{ repoRoot: string; siteRoot: string }> {
  const repoRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'docloop-c3-'));
  tempDirs.push(repoRoot);
  execFileSync('git', ['init'], { cwd: repoRoot, stdio: 'ignore' });
  const siteRoot = path.join(repoRoot, 'docs');
  await fs.mkdir(path.join(siteRoot, 'src/content/docs/design'), { recursive: true });
  return { repoRoot, siteRoot };
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

describe('C3 section snapshot seen & stale tracking', () => {
  it('extracts heading sections up to same/higher level and ask/decision blocks, capped at 4 KB', () => {
    const bigBody = '详情内容 '.repeat(700); // > 4 KB UTF-8
    const md = `---
title: Seen Extract
status: draft
---

## 第一节

首段说明。

### 子小节

子段正文。

## 第二节

:::ask[选型问题]{#q1}
- (推荐) A
- B
:::

## 超长章节

${bigBody}
`;

    const sections = extractAnchorSections(md);
    const sec1 = sections.get('第一节');
    expect(sec1).toContain('## 第一节');
    expect(sec1).toContain('### 子小节');
    expect(sec1).not.toContain('## 第二节');

    const sub = sections.get('子小节');
    expect(sub).toContain('### 子小节');
    expect(sub).not.toContain('## 第二节');

    const q1 = sections.get('q1');
    expect(q1).toBe(':::ask[选型问题]{#q1}\n- (推荐) A\n- B\n:::');

    const longSec = sections.get('超长章节')!;
    expect(Buffer.byteLength(longSec, 'utf8')).toBeLessThanOrEqual(MAX_SEEN_BYTES);
    expect(longSec).toContain('[truncated]');
  });

  it('ignores whitespace-only changes for stale, flags semantic edits, and never uses rev/sha256', () => {
    const original = `---
title: Stale Check
status: draft
---

## 设计细节

第一行内容。
第二行内容。
`;
    const whitespaceEdited = `---
title: Stale Check
status: draft
---

## 设计细节

第一行内容。   第二行内容。

`;
    const changed = `---
title: Stale Check
status: draft
---

## 设计细节

第一行内容已改为全新方案。
第二行内容。
`;

    const seen = extractAnchorSection(original, '设计细节')!;
    const anchors = new Set(['设计细节']);
    const events = [
      {
        id: 'fb_1',
        ts: '2026-12-02T00:00:00.000Z',
        doc: 'design/stale',
        anchor: '设计细节',
        kind: 'comment' as const,
        text: '这里需要补充约束。',
        seen,
        author: 'reviewer' as const,
      },
    ];

    const foldedSame = foldFeedback('design/stale', events, anchors, extractAnchorSections(whitespaceEdited));
    expect(foldedSame.pending[0].stale).toBe(false);

    const foldedChanged = foldFeedback('design/stale', events, anchors, extractAnchorSections(changed));
    expect(foldedChanged.pending[0].stale).toBe(true);
    expect(foldedChanged.pending[0].orphaned).toBe(false);
    expect('rev' in foldedChanged.pending[0]).toBe(false);
  });

  it('prints compact line diff in docloop feedback and exposes seen/current/stale in --json', async () => {
    const { siteRoot } = await makeTempSite();
    const docPath = path.join(siteRoot, 'src/content/docs/design/cache.md');
    const v1 = `---
title: Cache Plan
status: draft
updated: 2026-12-02
---

:::tldr
- **判断**：先用内存 LRU。
- **证据**：单机 QPS < 5k。
- **推翻条件**：多实例共享缓存需求出现。
:::

## 淘汰策略

默认容量 512MB，TTL 60 秒。
`;
    await fs.writeFile(docPath, v1, 'utf8');

    const seen = extractAnchorSection(v1, '淘汰策略')!;
    const ev = await appendFeedbackEvent(path.join(siteRoot, '.docloop/feedback'), {
      doc: 'design/cache',
      anchor: '淘汰策略',
      kind: 'comment',
      text: '建议改成 1024MB 并加水位告警。',
      seen,
      author: 'reviewer',
    });

    // Edit section after feedback was recorded
    const v2 = v1.replace('默认容量 512MB，TTL 60 秒。', '默认容量 1024MB，TTL 120 秒。');
    await fs.writeFile(docPath, v2, 'utf8');

    const project = await loadProject(siteRoot);
    expect(project.docs[0].feedback.pending[0].stale).toBe(true);

    const logs: string[] = [];
    const origLog = console.log;
    console.log = (...args: unknown[]) => logs.push(args.join(' '));
    try {
      const codeMd = await runCli(['feedback', '--dir', siteRoot], siteRoot);
      expect(codeMd).toBe(0);
      const mdOut = logs.join('\n');
      expect(mdOut).toContain('内容已改动');
      expect(mdOut).toContain('- 默认容量 512MB，TTL 60 秒。');
      expect(mdOut).toContain('+ 默认容量 1024MB，TTL 120 秒。');

      logs.length = 0;
      const codeJson = await runCli(['feedback', '--json', '--dir', siteRoot], siteRoot);
      expect(codeJson).toBe(0);
      const parsed = JSON.parse(logs.join('\n')) as {
        docs: Array<{
          items: Array<{ id: string; stale: boolean; seen?: string; current?: string }>;
        }>;
      };
      const item = parsed.docs[0].items.find((i) => i.id === ev.id)!;
      expect(item.stale).toBe(true);
      expect(item.seen).toContain('512MB');
      expect(item.current).toContain('1024MB');
    } finally {
      console.log = origLog;
    }
  });
});
