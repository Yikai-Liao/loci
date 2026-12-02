import type { IncomingMessage, ServerResponse } from 'node:http';
import { buildLlmsIndexMarkdown } from './context.js';
import {
  FEEDBACK_STANCES,
  appendFeedbackEvent,
  normalizeDocId,
  readDocFeedback,
  type FeedbackEvent,
  type FeedbackStance,
} from './feedback.js';
import type { DocloopBuildMode } from './loaders.js';
import { loadProject, loadSingleDoc } from './project.js';
import type { DocloopRepoConfig } from './remark.js';

export function prefixBase(href: string, base: string | undefined): string {
  const b = (base ?? '/').replace(/\/+$/, '');
  if (!b) return href;
  return href === '/' ? `${b}/` : `${b}${href}`;
}

export function sendJson(res: ServerResponse, status: number, data: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.end(JSON.stringify(data));
}

export class BodyTooLargeError extends Error {}

export async function readBody(req: IncomingMessage, maxBytes = 1024 * 1024): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
    total += buf.length;
    if (total > maxBytes) {
      throw new BodyTooLargeError('Request body too large');
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export type SameOriginCheckResult =
  | { ok: true }
  | { ok: false; status: number; error: string };

/**
 * Trust-boundary guard for mutating local HTTP endpoints (`POST /__docloop/*`).
 *
 * - **What it hides**: `Sec-Fetch-Site`, `Origin`, `Referer`, and `Content-Type` CSRF checks.
 * - **Contract**: Accepts only same-origin `application/json` requests; rejects cross-site,
 *   cross-origin, malformed-header, or non-JSON requests with an explicit HTTP status (`403`/`415`).
 */
export function isSameOriginPostRequest(req: IncomingMessage): SameOriginCheckResult {
  const secFetchSite = req.headers['sec-fetch-site'];
  if (typeof secFetchSite === 'string' && secFetchSite !== 'same-origin') {
    return { ok: false, status: 403, error: 'Cross-site request rejected' };
  }

  const host = req.headers.host;
  const origin = req.headers.origin;
  if (typeof origin === 'string') {
    try {
      const originUrl = new URL(origin);
      if (!host || originUrl.host !== host) {
        return { ok: false, status: 403, error: 'Cross-origin request rejected' };
      }
    } catch {
      return { ok: false, status: 403, error: 'Invalid Origin header' };
    }
  } else if (typeof req.headers.referer === 'string') {
    try {
      const refererUrl = new URL(req.headers.referer);
      if (!host || refererUrl.host !== host) {
        return { ok: false, status: 403, error: 'Cross-origin referer rejected' };
      }
    } catch {
      return { ok: false, status: 403, error: 'Invalid Referer header' };
    }
  }

  const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
  if (!contentType.includes('application/json')) {
    return { ok: false, status: 415, error: 'Content-Type must be application/json' };
  }

  return { ok: true };
}

export interface FeedbackWrittenInfo {
  doc: string;
  event: FeedbackEvent;
  pendingCount: number;
  resolvedCount: number;
}

export interface DocloopApiHandlerOptions {
  siteRoot: string;
  baseUrl?: string;
  docloopMode: DocloopBuildMode;
  repo?: DocloopRepoConfig;
  onFeedbackWritten?: (info: FeedbackWrittenInfo) => void;
}

/**
 * Single HTTP authority for `/llms.txt` and `/__docloop/feedback` (`GET` / `POST`),
 * shared by both `docloop serve` (Node Cordis runtime) and `astro dev` (Vite middleware).
 *
 * - **What it hides**: Path matching (including custom Astro `base`), same-origin CSRF checks,
 *   body size limits, feedback schema validation, `seen` section snapshot capture, and JSONL append.
 * - **Contract**: Returns `true` when the request path matched and a complete response was written;
 *   returns `false` without touching `res` when the path does not belong to this API.
 * - **Failure semantics**: Validation, security, and I/O errors are translated into JSON HTTP
 *   responses (`400`/`403`/`404`/`405`/`413`/`415`/`500`) rather than rejecting the caller.
 */
export async function handleDocloopApiRequest(
  req: IncomingMessage,
  res: ServerResponse,
  options: DocloopApiHandlerOptions,
): Promise<boolean> {
  const urlStr = req.url ?? '/';
  const reqUrl = new URL(urlStr, 'http://localhost');

  const prefixedLlmsPath = prefixBase('/llms.txt', options.baseUrl);
  if (reqUrl.pathname === '/llms.txt' || reqUrl.pathname === prefixedLlmsPath) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, 405, { error: 'Method not allowed' });
      return true;
    }
    try {
      const project = await loadProject(options.siteRoot);
      const llmsTxt = buildLlmsIndexMarkdown(project, options.docloopMode, options.repo);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      if (req.method === 'HEAD') {
        res.end();
      } else {
        res.end(llmsTxt);
      }
    } catch (err) {
      res.statusCode = 500;
      res.end(String(err));
    }
    return true;
  }

  const prefixedFeedbackPath = prefixBase('/__docloop/feedback', options.baseUrl);
  if (reqUrl.pathname !== '/__docloop/feedback' && reqUrl.pathname !== prefixedFeedbackPath) {
    return false;
  }

  if (options.docloopMode === 'production') {
    sendJson(res, 404, { error: 'Feedback API is disabled in production mode' });
    return true;
  }

  try {
    if (req.method === 'GET') {
      const rawDoc = reqUrl.searchParams.get('doc') ?? '';
      if (!rawDoc || rawDoc.includes('..') || rawDoc.includes('\\') || rawDoc.includes('\0')) {
        sendJson(res, 400, { error: 'Invalid doc parameter' });
        return true;
      }
      const docId = normalizeDocId(rawDoc);
      const single = await loadSingleDoc(options.siteRoot, docId);
      if (!single) {
        sendJson(res, 404, { error: `Unknown doc: ${docId}` });
        return true;
      }
      sendJson(res, 200, {
        doc: docId,
        anchors: [...single.loaded.doc.anchors],
        threads: single.loaded.feedback.threads,
        pendingCount: single.loaded.feedback.pending.length,
        resolvedCount: single.loaded.feedback.resolved.length,
      });
      return true;
    }

    if (req.method === 'POST') {
      const originCheck = isSameOriginPostRequest(req);
      if (!originCheck.ok) {
        sendJson(res, originCheck.status, { error: originCheck.error });
        return true;
      }

      const rawBody = await readBody(req);
      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(rawBody) as Record<string, unknown>;
      } catch {
        sendJson(res, 400, { error: 'Invalid JSON body' });
        return true;
      }

      const rawDoc = typeof payload.doc === 'string' ? payload.doc : '';
      if (!rawDoc || rawDoc.includes('..') || rawDoc.includes('\\') || rawDoc.includes('\0')) {
        sendJson(res, 400, { error: 'Invalid doc parameter' });
        return true;
      }
      const docId = normalizeDocId(rawDoc);
      const single = await loadSingleDoc(options.siteRoot, docId);
      if (!single) {
        sendJson(res, 404, { error: `Document not found: ${docId}` });
        return true;
      }

      const kind = payload.kind === 'answer' ? 'answer' : payload.kind === 'comment' ? 'comment' : null;
      const anchor = typeof payload.anchor === 'string' ? payload.anchor.trim() : '';
      const text = typeof payload.text === 'string' ? payload.text.trim() : '';
      const choice = typeof payload.choice === 'string' ? payload.choice.trim() : undefined;
      const quote = typeof payload.quote === 'string' ? payload.quote.trim() : undefined;
      let stance: FeedbackStance | undefined;
      if (payload.stance !== undefined && payload.stance !== null && payload.stance !== '') {
        if (
          typeof payload.stance !== 'string' ||
          !(FEEDBACK_STANCES as readonly string[]).includes(payload.stance)
        ) {
          sendJson(res, 400, { error: 'Invalid stance value' });
          return true;
        }
        stance = payload.stance as FeedbackStance;
      }

      if (!kind || !anchor) {
        sendJson(res, 400, { error: 'Missing required fields: kind, anchor' });
        return true;
      }
      if (kind === 'comment' && !text && !stance) {
        sendJson(res, 400, { error: 'Comment text or stance cannot both be empty' });
        return true;
      }
      if (kind === 'answer' && !choice) {
        sendJson(res, 400, { error: 'Answer must include a choice' });
        return true;
      }

      const seen = single.loaded.doc.anchorSections.get(anchor);
      const event = await appendFeedbackEvent(single.feedbackDir, {
        doc: docId,
        anchor,
        kind,
        choice,
        stance,
        text,
        quote: quote || undefined,
        seen,
        author: 'reviewer',
      });

      const folded = await readDocFeedback(
        single.feedbackDir,
        docId,
        single.loaded.doc.anchors,
        single.loaded.doc.anchorSections,
      );

      options.onFeedbackWritten?.({
        doc: docId,
        event,
        pendingCount: folded.pending.length,
        resolvedCount: folded.resolved.length,
      });

      sendJson(res, 201, { event, folded });
      return true;
    }

    sendJson(res, 405, { error: 'Method not allowed' });
    return true;
  } catch (err) {
    if (err instanceof BodyTooLargeError) {
      sendJson(res, 413, { error: err.message });
    } else {
      sendJson(res, 400, {
        error: err instanceof Error ? err.message : String(err),
      });
    }
    return true;
  }
}
