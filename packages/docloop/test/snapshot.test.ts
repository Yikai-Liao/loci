import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { readProjectSnapshot } from '../src/snapshot.js';
import { appendFeedbackEvent } from '../src/feedback.js';

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

it('projects the same source into live, static preview, and publication without an Astro runtime', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'docloop-snapshot-'));
  roots.push(root);
  const docs = path.join(root, 'src/content/docs');
  await fs.mkdir(docs, { recursive: true });
  await fs.writeFile(path.join(docs, 'proposal.md'), [
    '---', 'title: Proposal', 'status: draft', 'slug: design/proposal', '---',
    ':::tldr', 'Review this proposal.', ':::', '',
    '## Choice', '', ':::decision[Proposed choice]{#proposal-choice}', 'Consider it.', ':::',
  ].join('\n'));
  await fs.writeFile(path.join(docs, 'guide.md'), [
    '---', 'title: Guide', 'status: stable', '---',
    '## Choice', '', ':::decision[Published choice]{#guide-choice status=accepted}', 'Keep it.', ':::',
  ].join('\n'));
  await appendFeedbackEvent(path.join(root, '.docloop/feedback'), {
    doc: 'proposal', anchor: 'choice', kind: 'comment', text: 'Explain this choice.',
  });

  const live = await readProjectSnapshot(root, 'dev', { mode: 'preview' }, '/docs/');
  const preview = await readProjectSnapshot(root, 'build', { mode: 'preview' }, '/docs/');
  expect(live.mode).toBe('dev');
  expect(preview.mode).toBe('static');
  expect(preview.docs).toEqual(live.docs);
  expect(preview.docs.find((doc) => doc.id === 'proposal')).toMatchObject({
    href: '/docs/design/proposal/', pendingCount: 1,
    threads: [expect.objectContaining({ text: 'Explain this choice.' })],
  });
  expect(preview.dashboardRoute).toBe('/docs/docloop/');

  const published = await readProjectSnapshot(root, 'build', { mode: 'production' }, '/docs/');
  expect(published.mode).toBe('production');
  expect(published.docs.map((doc) => doc.id)).toEqual(['guide']);
  expect(published.decisions.map((decision) => decision.id)).toEqual(['guide-choice']);
  expect(published.summary.pendingFeedback).toBe(0);
  expect(published.docs[0].threads).toEqual([]);
  expect(published.issues).toEqual([]);
});
