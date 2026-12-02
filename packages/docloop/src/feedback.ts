import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { z } from 'zod/v4';
import { capSectionSnapshot, normalizeSectionWhitespace } from './doc-model.js';

export const FEEDBACK_KINDS = ['comment', 'answer', 'resolve'] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];

export const FEEDBACK_AUTHORS = ['reviewer', 'agent'] as const;
export type FeedbackAuthor = (typeof FEEDBACK_AUTHORS)[number];

export const FEEDBACK_STANCES = ['agree', 'push-back', 'need-proof'] as const;
export type FeedbackStance = (typeof FEEDBACK_STANCES)[number];

export const DOC_EXTENSIONS_RE = /\.(md|mdx|markdown|mdown|mkdn|mkd|mdwn)$/i;

export const feedbackEventSchema = z.object({
  id: z.string().min(1),
  ts: z.string().min(1),
  doc: z.string().min(1),
  anchor: z.string().min(1),
  kind: z.enum(FEEDBACK_KINDS),
  choice: z.string().optional(),
  stance: z.enum(FEEDBACK_STANCES).optional(),
  text: z.string(),
  quote: z.string().optional(),
  seen: z.string().optional(),
  ref: z.string().optional(),
  author: z.enum(FEEDBACK_AUTHORS),
});

export type FeedbackEvent = z.infer<typeof feedbackEventSchema>;

export interface NewFeedbackInput {
  doc: string;
  anchor: string;
  kind: FeedbackKind;
  choice?: string;
  stance?: FeedbackStance;
  text: string;
  quote?: string;
  seen?: string;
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
  stance?: FeedbackStance;
  text: string;
  quote?: string;
  seen?: string;
  author: FeedbackAuthor;
  status: 'open' | 'resolved';
  orphaned: boolean;
  stale: boolean;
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
  const cleaned = docId
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .replace(DOC_EXTENSIONS_RE, '');
  return cleaned || 'index';
}

/**
 * Verifies that every existing path component under rootDir is within realpath(rootDir)
 * and rejects symlinks escaping the trusted boundary.
 */
export async function assertSafePathWithinRoot(
  rootDir: string,
  targetPath: string,
): Promise<string> {
  const absRoot = path.resolve(rootDir);
  const absTarget = path.resolve(targetPath);
  if (absTarget !== absRoot && !absTarget.startsWith(absRoot + path.sep)) {
    throw new Error(`Path escapes trusted root: "${targetPath}"`);
  }

  let realRoot: string;
  try {
    realRoot = await fs.realpath(absRoot);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return absTarget;
    }
    throw err;
  }

  const rel = path.relative(absRoot, absTarget);
  if (!rel) return realRoot;
  const segments = rel.split(path.sep);
  let current = absRoot;
  for (const seg of segments) {
    current = path.join(current, seg);
    try {
      const lstat = await fs.lstat(current);
      if (lstat.isSymbolicLink()) {
        const realCurrent = await fs.realpath(current);
        if (realCurrent !== realRoot && !realCurrent.startsWith(realRoot + path.sep)) {
          throw new Error(`Symlink escapes trusted root: "${current}" -> "${realCurrent}"`);
        }
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        break;
      }
      throw err;
    }
  }
  return absTarget;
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

// #region foldFeedback
export function foldFeedback(
  doc: string,
  events: FeedbackEvent[],
  validAnchors?: ReadonlySet<string>,
  currentSections?: ReadonlyMap<string, string>,
): FoldedFeedback {
  const threadMap = new Map<string, FeedbackThread>();
  const threads: FeedbackThread[] = [];

  for (const ev of events) {
    if (ev.kind === 'comment' || ev.kind === 'answer') {
      const orphaned = validAnchors ? !validAnchors.has(ev.anchor) : false;
      const currentRaw = !orphaned ? currentSections?.get(ev.anchor) : undefined;
      const stale = Boolean(
        ev.seen !== undefined &&
          !orphaned &&
          currentRaw !== undefined &&
          normalizeSectionWhitespace(capSectionSnapshot(currentRaw)) !==
            normalizeSectionWhitespace(ev.seen),
      );
      const thread: FeedbackThread = {
        id: ev.id,
        ts: ev.ts,
        doc: ev.doc,
        anchor: ev.anchor,
        kind: ev.kind,
        choice: ev.choice,
        stance: ev.stance,
        text: ev.text,
        quote: ev.quote,
        seen: ev.seen,
        author: ev.author,
        status: 'open',
        orphaned,
        stale,
      };
      threadMap.set(thread.id, thread);
      threads.push(thread);
    } else if (ev.kind === 'resolve') {
      if (ev.ref && threadMap.has(ev.ref)) {
        const target = threadMap.get(ev.ref)!;
        target.status = 'resolved';
        target.stale = false;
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
// #endregion foldFeedback

export async function withDocloopLock<T>(
  lockDir: string,
  fn: () => Promise<T>,
  timeoutMs = 5000,
): Promise<T> {
  await fs.mkdir(lockDir, { recursive: true });
  const lockPath = path.join(lockDir, '.lock');
  const deadline = Date.now() + timeoutMs;

  while (true) {
    try {
      const handle = await fs.open(lockPath, 'wx');
      try {
        await handle.writeFile(JSON.stringify({ pid: process.pid, ts: Date.now() }));
        return await fn();
      } finally {
        await handle.close();
        await fs.unlink(lockPath).catch(() => {});
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'EEXIST') throw err;
      // Clear stale lock only when older than 30s and owner process is no longer alive (or >5m old)
      try {
        const stat = await fs.stat(lockPath);
        const ageMs = Date.now() - stat.mtimeMs;
        if (ageMs > 30000) {
          let ownerAlive = false;
          if (ageMs < 300000) {
            try {
              const info = JSON.parse(await fs.readFile(lockPath, 'utf8')) as { pid?: number };
              if (typeof info.pid === 'number' && info.pid > 0) {
                process.kill(info.pid, 0);
                ownerAlive = true;
              }
            } catch {
              ownerAlive = false;
            }
          }
          if (!ownerAlive) {
            await fs.unlink(lockPath).catch(() => {});
            continue;
          }
        }
      } catch {
        continue;
      }
      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for docloop lock at ${lockPath}`);
      }
      await new Promise((r) => setTimeout(r, 25));
    }
  }
}

export async function readDocFeedback(
  feedbackDir: string,
  docId: string,
  validAnchors?: ReadonlySet<string>,
  currentSections?: ReadonlyMap<string, string>,
): Promise<FoldedFeedback & { errors: string[] }> {
  const logPath = resolveFeedbackLogPath(feedbackDir, docId);
  await assertSafePathWithinRoot(feedbackDir, logPath);
  try {
    const lstat = await fs.lstat(logPath);
    if (lstat.isSymbolicLink()) {
      throw new Error(`Refusing to read feedback symlink: ${logPath}`);
    }
    const raw = await fs.readFile(logPath, 'utf8');
    const { events, errors } = parseFeedbackJsonl(raw);
    return { ...foldFeedback(docId, events, validAnchors, currentSections), errors };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return { ...foldFeedback(docId, [], validAnchors, currentSections), errors: [] };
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
    stance: input.stance,
    text: input.text,
    quote: input.quote,
    seen: input.seen,
    ref: input.ref,
    author: input.author ?? (input.kind === 'resolve' ? 'agent' : 'reviewer'),
  });

  const lockRoot = path.dirname(path.resolve(feedbackDir));
  return withDocloopLock(lockRoot, async () => {
    await fs.mkdir(feedbackDir, { recursive: true });
    await assertSafePathWithinRoot(feedbackDir, logPath);
    await fs.mkdir(path.dirname(logPath), { recursive: true });
    await assertSafePathWithinRoot(feedbackDir, logPath);
    const flags = fsSync.constants.O_WRONLY | fsSync.constants.O_CREAT | fsSync.constants.O_APPEND | fsSync.constants.O_NOFOLLOW;
    const handle = await fs.open(logPath, flags, 0o644);
    try {
      await handle.writeFile(JSON.stringify(event) + '\n', 'utf8');
    } finally {
      await handle.close();
    }
    return event;
  });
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
      if (entry.isSymbolicLink()) continue;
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
