import { Service, type Context } from '@deepseek-ai/cordis';
import type { FeedbackSubmitDraft, FeedbackThread } from '../types.js';

function buildFeedbackEndpoint(baseUrl?: string): string {
  const b = (baseUrl ?? '/').replace(/\/+$/, '');
  return `${b}/__docloop/feedback`;
}

/**
 * `feedback` service (`ctx.feedback`).
 *
 * - **What it hides**: In-memory folded thread list hydrated from `ctx.page`, HTTP `GET`/`POST /__docloop/feedback`
 *   transport, and the `feedback/before-submit` Cordis waterfall enrichment pipeline.
 * - **Contract**:
 *   - `threads` returns the current read-only list of `FeedbackThread` entries.
 *   - `refresh()` reloads threads from the dev middleware in `dev` mode and emits `'feedback/changed'`.
 *   - `submit(draft)` runs `ctx.waterfall('feedback/before-submit', draft, ...)` so enrichment plugins
 *     (selection quotes, stance tags) can augment the draft, validates required fields, submits to the dev
 *     endpoint, updates `threads`, and emits `'feedback/changed'`.
 * - **Failure semantics**:
 *   - `refresh()` swallows transient network errors with a logger warning and leaves existing `threads` intact.
 *   - `submit()` rejects with a descriptive `Error` outside `dev` mode, when validation fails, or when the server
 *     returns a non-2xx response (preserving local state so the user can retry or copy as Markdown).
 */
export class FeedbackService extends Service {
  static provide = 'feedback';
  static inject = ['page'];

  private _threads: FeedbackThread[];

  constructor(ctx: Context) {
    super(ctx, 'feedback');
    this._threads = [...ctx.page.initialThreads];

    if (ctx.page.mode === 'dev' && ctx.page.docId) {
      let cancelled = false;
      ctx.effect(() => {
        void this.refresh(() => cancelled);
        return () => {
          cancelled = true;
        };
      }, 'FeedbackService.initialRefresh');
    }
  }

  get threads(): readonly FeedbackThread[] {
    return this._threads;
  }

  get pendingCount(): number {
    return this._threads.filter((t) => t.status === 'open').length;
  }

  setThreads(next: readonly FeedbackThread[]): void {
    this._threads = [...next];
    this.ctx.emit('feedback/changed', this._threads);
  }

  async refresh(isCancelled?: () => boolean): Promise<void> {
    const page = this.ctx.page;
    if (page.mode !== 'dev' || !page.docId) return;
    try {
      const endpoint = buildFeedbackEndpoint(page.baseUrl);
      const res = await fetch(`${endpoint}?doc=${encodeURIComponent(page.docId)}`);
      if (!res.ok || isCancelled?.()) return;
      const body = (await res.json()) as { threads?: FeedbackThread[] };
      if (Array.isArray(body.threads) && !isCancelled?.()) {
        this.setThreads(body.threads);
      }
    } catch (err) {
      this.ctx.logger('feedback').warn('Failed to refresh dev feedback:', err);
    }
  }

  async submit(rawDraft: FeedbackSubmitDraft): Promise<readonly FeedbackThread[]> {
    const page = this.ctx.page;
    if (page.mode !== 'dev' || !page.docId) {
      throw new Error('Feedback submission is only available in dev mode');
    }

    const working: FeedbackSubmitDraft = { ...rawDraft };
    const enriched = this.ctx.waterfall('feedback/before-submit', working, () => working);

    if (enriched.kind === 'comment' && !enriched.text.trim() && !enriched.stance) {
      throw new Error(page.labels.enterComment);
    }
    if (enriched.kind === 'answer' && !enriched.choice?.trim()) {
      throw new Error(page.labels.chooseFirst);
    }

    const res = await fetch(buildFeedbackEndpoint(page.baseUrl), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        doc: page.docId,
        ...enriched,
      }),
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(err.error || `HTTP ${res.status}`);
    }

    const body = (await res.json()) as { folded?: { threads?: FeedbackThread[] } };
    if (Array.isArray(body.folded?.threads)) {
      this.setThreads(body.folded.threads);
    } else {
      await this.refresh();
    }
    return this._threads;
  }
}
