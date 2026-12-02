import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  appendFeedbackEvent,
  foldFeedback,
  listFeedbackDocIds,
  parseFeedbackJsonl,
  readDocFeedback,
  resolveFeedbackLogPath,
} from '../src/feedback.js';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.map((d) => fs.rm(d, { recursive: true, force: true })));
  tempDirs.length = 0;
});

describe('feedback JSONL log & folding', () => {
  it('appends events, folds comment/answer/resolve, and flags orphaned anchors without dropping', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'docloop-fb-'));
    tempDirs.push(dir);

    const ev1 = await appendFeedbackEvent(dir, {
      doc: 'drafts/plan',
      anchor: 'db',
      kind: 'answer',
      choice: 'SQLite',
      text: '先用 SQLite',
      author: 'reviewer',
    });
    const ev2 = await appendFeedbackEvent(dir, {
      doc: 'drafts/plan',
      anchor: 'old-heading',
      kind: 'comment',
      text: '这段不清楚',
      quote: '模糊描述',
      author: 'reviewer',
    });
    await appendFeedbackEvent(dir, {
      doc: 'drafts/plan',
      anchor: 'db',
      kind: 'resolve',
      ref: ev1.id,
      text: '已记录为 decision',
      author: 'agent',
    });

    const docs = await listFeedbackDocIds(dir);
    expect(docs).toEqual(['drafts/plan']);

    const validAnchors = new Set(['db', 'new-heading']);
    const folded = await readDocFeedback(dir, 'drafts/plan', validAnchors);
    expect(folded.errors).toEqual([]);
    expect(folded.threads).toHaveLength(2);
    expect(folded.resolved).toHaveLength(1);
    expect(folded.resolved[0].id).toBe(ev1.id);
    expect(folded.resolved[0].resolution?.text).toBe('已记录为 decision');

    expect(folded.pending).toHaveLength(1);
    expect(folded.pending[0].id).toBe(ev2.id);
    expect(folded.pending[0].orphaned).toBe(true);
    expect(folded.pending[0].quote).toBe('模糊描述');
  });

  it('rejects path traversal in doc ids', () => {
    expect(() => resolveFeedbackLogPath('/tmp/fb', '../secret')).toThrow();
    expect(() => resolveFeedbackLogPath('/tmp/fb', '/abs/path')).toThrow();
    expect(() => resolveFeedbackLogPath('/tmp/fb', 'a/../b')).toThrow();
    expect(() => resolveFeedbackLogPath('/tmp/fb', '')).toThrow();
  });

  it('keeps valid events and reports line errors for malformed JSONL', () => {
    const line1 = JSON.stringify({
      id: 'fb_1',
      ts: '2026-12-01T00:00:00.000Z',
      doc: 'x',
      anchor: 'h',
      kind: 'comment',
      text: 'ok',
      author: 'reviewer',
    });
    const { events, errors } = parseFeedbackJsonl(`${line1}\n{not json\n`);
    expect(events).toHaveLength(1);
    expect(errors).toHaveLength(1);
    const folded = foldFeedback('x', events);
    expect(folded.pending).toHaveLength(1);
  });
});
