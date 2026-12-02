import type { Plugin } from '@deepseek-ai/cordis';

interface LiveSyncEventPayload {
  type?: string;
  doc?: string;
  buildId?: number;
  durationMs?: number;
  reason?: string;
  error?: string;
}

function buildEventsEndpoint(baseUrl?: string): string {
  const b = (baseUrl ?? '/').replace(/\/+$/, '');
  return `${b}/__docloop/events`;
}

function isUserActivelyEditing(): boolean {
  if (typeof document === 'undefined') return false;
  const active = document.activeElement as HTMLElement | null;
  if (active) {
    const tag = active.tagName;
    if (tag === 'TEXTAREA' || tag === 'INPUT' || active.isContentEditable) {
      return true;
    }
  }
  if (document.querySelector('site-search dialog[open]')) {
    return true;
  }
  const textareas = document.querySelectorAll<HTMLTextAreaElement>(
    '.docloop-composer textarea, .docloop-ask__note',
  );
  for (const ta of textareas) {
    if (ta.value.trim().length > 0) return true;
  }
  return false;
}

function ensureToastElement(): HTMLDivElement {
  let el = document.querySelector<HTMLDivElement>('[data-docloop-live-toast]');
  if (!el) {
    el = document.createElement('div');
    el.className = 'docloop-live-toast';
    el.setAttribute('data-docloop-live-toast', '');
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    document.body.appendChild(el);
  }
  return el;
}

function removeToastElement(): void {
  document.querySelectorAll('[data-docloop-live-toast]').forEach((el) => el.remove());
}

/** Ask the installed page router to refresh; plain MPA sites use the browser lifecycle. */
export function requestPageRefresh(
  doc: Document = document,
  reload: () => void = () => window.location.reload(),
): void {
  const event = new Event('docloop:refresh', { cancelable: true });
  if (doc.dispatchEvent(event)) reload();
}

/**
 * `liveSyncPlugin`: connects the browser Cordis host to `docloop serve`'s SSE stream
 * (`/__docloop/events`) when `<meta name="docloop-live" content="1">` is present.
 *
 * - **What it hides**: `EventSource` lifecycle, monotonic `buildId` deduplication,
 *   editing-aware deferment (never clobbers an active comment/search input), and
 *   refresh through the same router lifecycle used for ordinary navigation.
 * - **Contract**: Completely inert on pure static deploys (`!ctx.page.isLiveServer`)
 *   and on `astro dev`. Zero network requests outside `docloop serve`.
 */
export const liveSyncPlugin: Plugin<void> = {
  name: 'live-sync',
  inject: ['page', 'feedback'],
  apply(ctx) {
    if (!ctx.page.isLiveServer || typeof EventSource === 'undefined') {
      return;
    }

    const isEn = ctx.page.isEn;
    let lastBuildId = 0;
    let disposed = false;

    const showToast = (
      text: string,
      opts: {
        variant?: 'info' | 'error';
        actionLabel?: string;
        onAction?: () => void;
        dismissible?: boolean;
      } = {},
    ) => {
      if (disposed) return;
      const el = ensureToastElement();
      el.className = `docloop-live-toast${opts.variant ? ` is-${opts.variant}` : ''}`;
      el.textContent = '';

      const span = document.createElement('span');
      span.className = 'docloop-live-toast__text';
      span.textContent = text;
      el.appendChild(span);

      if (opts.actionLabel && opts.onAction) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'docloop-live-toast__btn';
        btn.textContent = opts.actionLabel;
        btn.addEventListener('click', opts.onAction);
        el.appendChild(btn);
      }

      if (opts.dismissible) {
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'docloop-live-toast__close';
        closeBtn.setAttribute('aria-label', isEn ? 'Dismiss' : '关闭');
        closeBtn.textContent = '×';
        closeBtn.addEventListener('click', () => removeToastElement());
        el.appendChild(closeBtn);
      }
    };

    const applyLiveUpdate = () => {
      if (!disposed) requestPageRefresh();
    };

    ctx.effect(() => {
      const es = new EventSource(buildEventsEndpoint(ctx.page.baseUrl));

      const parseData = (ev: MessageEvent): LiveSyncEventPayload | null => {
        try {
          return JSON.parse(String(ev.data)) as LiveSyncEventPayload;
        } catch {
          return null;
        }
      };

      const onHello = (ev: MessageEvent) => {
        const data = parseData(ev);
        if (typeof data?.buildId === 'number') {
          if (lastBuildId === 0) {
            lastBuildId = data.buildId;
          } else if (data.buildId > lastBuildId) {
            // Reconnected after missing a build
            lastBuildId = data.buildId;
            if (!isUserActivelyEditing()) {
              applyLiveUpdate();
            }
          }
        }
      };

      const onFeedbackChanged = (ev: MessageEvent) => {
        const data = parseData(ev);
        if (!data?.doc) return;
        if (ctx.page.docId && data.doc === ctx.page.docId) {
          void ctx.feedback.refresh(() => disposed);
        }
      };

      const onBuildStarted = () => {
        showToast(isEn ? 'Syncing draft changes…' : '正在同步草稿变更…', {
          variant: 'info',
        });
      };

      const onBuildReady = (ev: MessageEvent) => {
        const data = parseData(ev);
        const buildId = typeof data?.buildId === 'number' ? data.buildId : lastBuildId + 1;
        if (buildId <= lastBuildId) return;
        lastBuildId = buildId;

        if (isUserActivelyEditing()) {
          showToast(isEn ? 'Draft updated' : '文档已更新', {
            variant: 'info',
            actionLabel: isEn ? 'Refresh' : '应用更新',
            onAction: () => {
              applyLiveUpdate();
            },
            dismissible: true,
          });
          return;
        }

        applyLiveUpdate();
      };

      const onBuildError = (ev: MessageEvent) => {
        const data = parseData(ev);
        const firstLine = (data?.error ?? '').split('\n')[0]?.trim();
        const msg = firstLine
          ? `${isEn ? 'Rebuild failed' : '重建失败'}：${firstLine.slice(0, 120)}`
          : isEn
            ? 'Rebuild failed (keeping previous preview)'
            : '重建失败（已保留上一版预览）';
        showToast(msg, { variant: 'error', dismissible: true });
      };

      es.addEventListener('hello', onHello as EventListener);
      es.addEventListener('feedback-changed', onFeedbackChanged as EventListener);
      es.addEventListener('build-started', onBuildStarted as EventListener);
      es.addEventListener('build-ready', onBuildReady as EventListener);
      es.addEventListener('build-error', onBuildError as EventListener);

      return () => {
        disposed = true;
        es.removeEventListener('hello', onHello as EventListener);
        es.removeEventListener('feedback-changed', onFeedbackChanged as EventListener);
        es.removeEventListener('build-started', onBuildStarted as EventListener);
        es.removeEventListener('build-ready', onBuildReady as EventListener);
        es.removeEventListener('build-error', onBuildError as EventListener);
        es.close();
      };
    }, 'liveSyncPlugin.sse');
  },
};
