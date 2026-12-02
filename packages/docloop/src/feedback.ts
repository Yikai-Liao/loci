import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { z } from 'zod/v4';

export const FEEDBACK_KINDS = ['comment', 'answer', 'resolve'] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];

export const FEEDBACK_AUTHORS = ['reviewer', 'agent'] as const;
export type FeedbackAuthor = (typeof FEEDBACK_AUTHORS)[number];

export const feedbackEventSchema = z.object({
  id: z.string().min(1),
  ts: z.string().min(1),
  doc: z.string().min(1),
  anchor: z.string().min(1),
  kind: z.enum(FEEDBACK_KINDS),
  choice: z.string().optional(),
  text: z.string(),
  quote: z.string().optional(),
  ref: z.string().optional(),
  author: z.enum(FEEDBACK_AUTHORS),
});

export type FeedbackEvent = z.infer<typeof feedbackEventSchema>;

export interface NewFeedbackInput {
  doc: string;
  anchor: string;
  kind: FeedbackKind;
  choice?: string;
  text: string;
  quote?: string;
  ref?: string;
  author?: FeedbackAuthor;
}

export interface FeedbackThread {
  id: string;
  ts: string;
  doc: string;
  anchor: string;
  kind: 'comment' | 'answer';
  choice?: string;
  text: string;
  quote?: string;
  author: FeedbackAuthor;
  status: 'open' | 'resolved';
  orphaned: boolean;
  resolution?: {
    id: string;
    ts: string;
    text: string;
    author: FeedbackAuthor;
  };
}

export interface FoldedFeedback {
  doc: string;
  events: FeedbackEvent[];
  threads: FeedbackThread[];
  pending: FeedbackThread[];
  resolved: FeedbackThread[];
}

export function normalizeDocId(docId: string): string {
  const cleaned = docId.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(/\.(md|mdx|markdown)$/i, '');
  return cleaned || 'index';
}

/**
 * Validates doc-id against path traversal and resolves its JSONL log path under feedbackDir.
 */
export function resolveFeedbackLogPath(feedbackDir: string, docId: string): string {
  const normalized = docId.replace(/\\/g, '/');
  if (
    !normalized ||
    normalized.startsWith('/') ||
    normalized.includes('\0') ||
    normalized.split('/').some((seg) => seg === '..' || seg === '.' || seg === '')
  ) {
    throw new Error(`Invalid doc id for feedback path: "${docId}"`);
  }
  const baseDir = path.resolve(feedbackDir);
  const target = path.resolve(baseDir, `${normalized}.jsonl`);
  if (!target.startsWith(baseDir + path.sep)) {
    throw new Error(`Path traversal rejected for doc id: "${docId}"`);
  }
  return target;
}

export function createFeedbackId(): string {
  const timePart = Date.now().toString(36);
  const randPart = crypto.randomBytes(4).toString('hex');
  return `fb_${timePart}_${randPart}`;
}

export function parseFeedbackJsonl(raw: string): { events: FeedbackEvent[]; errors: string[] } {
  const events: FeedbackEvent[] = [];
  const errors: string[] = [];
  const lines = raw.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    try {
      const parsed = JSON.parse(line);
      const validated = feedbackEventSchema.safeParse(parsed);
      if (validated.success) {
        events.push(validated.data);
      } else {
        errors.push(`Line ${i + 1}: ${validated.error.issues.map((x) => x.message).join('; ')}`);
      }
    } catch (err) {
      errors.push(`Line ${i + 1}: invalid JSON (${err instanceof Error ? err.message : String(err)})`);
    }
  }
  return { events, errors };
}

export function foldFeedback(
  doc: string,
  events: FeedbackEvent[],
  validAnchors?: ReadonlySet<string>,
): FoldedFeedback {
  const threadMap = new Map<string, FeedbackThread>();
  const threads: FeedbackThread[] = [];

  for (const ev of events) {
    if (ev.kind === 'comment' || ev.kind === 'answer') {
      const thread: FeedbackThread = {
        id: ev.id,
        ts: ev.ts,
        doc: ev.doc,
        anchor: ev.anchor,
        kind: ev.kind,
        choice: ev.choice,
        text: ev.text,
        quote: ev.quote,
        author: ev.author,
        status: 'open',
        orphaned: validAnchors ? !validAnchors.has(ev.anchor) : false,
      };
      threadMap.set(thread.id, thread);
      threads.push(thread);
    } else if (ev.kind === 'resolve') {
      if (ev.ref && threadMap.has(ev.ref)) {
        const target = threadMap.get(ev.ref)!;
        target.status = 'resolved';
        target.resolution = {
          id: ev.id,
          ts: ev.ts,
          text: ev.text,
          author: ev.author,
        };
      }
    }
  }

  const pending = threads.filter((t) => t.status === 'open');
  const resolved = threads.filter((t) => t.status === 'resolved');
  return { doc, events, threads, pending, resolved };
}

export async function readDocFeedback(
  feedbackDir: string,
  docId: string,
  validAnchors?: ReadonlySet<string>,
): Promise<FoldedFeedback & { errors: string[] }> {
  const logPath = resolveFeedbackLogPath(feedbackDir, docId);
  try {
    const raw = await fs.readFile(logPath, 'utf8');
    const { events, errors } = parseFeedbackJsonl(raw);
    return { ...foldFeedback(docId, events, validAnchors), errors };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return { ...foldFeedback(docId, [], validAnchors), errors: [] };
    }
    throw err;
  }
}

export async function appendFeedbackEvent(
  feedbackDir: string,
  input: NewFeedbackInput,
): Promise<FeedbackEvent> {
  const logPath = resolveFeedbackLogPath(feedbackDir, input.doc);
  const event: FeedbackEvent = feedbackEventSchema.parse({
    id: createFeedbackId(),
    ts: new Date().toISOString(),
    doc: input.doc,
    anchor: input.anchor,
    kind: input.kind,
    choice: input.choice,
    text: input.text,
    quote: input.quote,
    ref: input.ref,
    author: input.author ?? (input.kind === 'resolve' ? 'agent' : 'reviewer'),
  });
  await fs.mkdir(path.dirname(logPath), { recursive: true });
  await fs.appendFile(logPath, JSON.stringify(event) + '\n', 'utf8');
  return event;
}

export async function listFeedbackDocIds(feedbackDir: string): Promise<string[]> {
  const results: string[] = [];
  async function walk(dir: string, prefix: string): Promise<void> {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw err;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        await walk(path.join(dir, entry.name), prefix ? `${prefix}/${entry.name}` : entry.name);
      } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
        const stem = entry.name.slice(0, -'.jsonl'.length);
        results.push(prefix ? `${prefix}/${stem}` : stem);
      }
    }
  }
  await walk(feedbackDir, '');
  return results.sort();
}
