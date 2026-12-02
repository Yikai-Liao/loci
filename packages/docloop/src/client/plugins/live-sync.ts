import type { Plugin } from '@deepseek-ai/cordis';

interface LiveSyncEventPayload {
  type?: string;
  doc?: string;
  buildId?: number;
  durationMs?: number;
  reason?: string;
  error?: string;
}

export interface LiveSyncPluginConfig {
  onSwapComplete?: () => unknown;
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

let sharedToastHideTimer: ReturnType<typeof setTimeout> | null = null;

function clearSharedToastHideTimer(): void {
  if (sharedToastHideTimer) {
    clearTimeout(sharedToastHideTimer);
    sharedToastHideTimer = null;
  }
}

function removeToastElement(): void {
  clearSharedToastHideTimer();
  document.querySelectorAll('[data-docloop-live-toast]').forEach((el) => el.remove());
}

/**
 * Replaces the live document body regions from a freshly fetched static HTML page
 * while preserving scroll position and sidebar open/collapsed state.
 */
export function applyFetchedDocumentSwap(nextDoc: Document, doc: Document = document): boolean {
  const currentMain = doc.querySelector('main');
  const nextMain = nextDoc.querySelector('main');
  if (!currentMain || !nextMain) {
    return false;
  }

  const savedScrollY = typeof window !== 'undefined' ? window.scrollY : 0;

  if (nextDoc.title) {
    doc.title = nextDoc.title;
  }

  // Update embedded page data JSON before remounting Cordis services
  const currentPageData = doc.getElementById('docloop-page-data');
  const nextPageData = nextDoc.getElementById('docloop-page-data');
  if (nextPageData) {
    if (currentPageData) {
      currentPageData.textContent = nextPageData.textContent;
    } else {
      doc.head.appendChild(doc.importNode(nextPageData, true));
    }
  }

  // Sync top status banner (e.g. pending count or draft -> stable status change)
  const currentBanner = doc.querySelector('.sl-banner');
  const nextBanner = nextDoc.querySelector('.sl-banner');
  if (currentBanner && nextBanner) {
    currentBanner.replaceWith(doc.importNode(nextBanner, true));
  } else if (!currentBanner && nextBanner && currentMain.parentElement) {
    currentMain.parentElement.insertBefore(doc.importNode(nextBanner, true), currentMain);
  } else if (currentBanner && !nextBanner) {
    currentBanner.remove();
  }

  // Swap main article region
  currentMain.replaceWith(doc.importNode(nextMain, true));

  // Refresh sidebar nav (draft/pending badges & new pages) while preserving open groups + scroll
  const currentSidebar = doc.querySelector('#starlight__sidebar, .sidebar-pane');
  const nextSidebar = nextDoc.querySelector('#starlight__sidebar, .sidebar-pane');
  if (currentSidebar && nextSidebar) {
    const savedSidebarScroll = currentSidebar.scrollTop;
    const openByLabel = new Map<string, boolean>();
    currentSidebar.querySelectorAll('details').forEach((d) => {
      const summary = d.querySelector('summary');
      const key = summary?.textContent?.trim() ?? '';
      if (key) openByLabel.set(key, d.open);
    });

    const currentPersist = currentSidebar.querySelector('sl-sidebar-state-persist');
    const nextPersist = nextSidebar.querySelector('sl-sidebar-state-persist');
    if (currentPersist && nextPersist) {
      const imported = doc.importNode(nextPersist, true);
      imported.querySelectorAll('details').forEach((d) => {
        if (d.querySelector('[aria-current="page"]')) return;
        const summary = d.querySelector('summary');
        const key = summary?.textContent?.trim() ?? '';
        if (key && openByLabel.has(key)) {
          d.open = Boolean(openByLabel.get(key));
        }
      });
      currentPersist.replaceWith(imported);
      currentSidebar.scrollTop = savedSidebarScroll;
    }
  }

  if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
    window.scrollTo(0, savedScrollY);
  }
  return true;
}

/**
 * `liveSyncPlugin`: connects the browser Cordis host to `docloop serve`'s SSE stream
 * (`/__docloop/events`) when `<meta name="docloop-live" content="1">` is present.
 *
 * - **What it hides**: `EventSource` lifecycle, monotonic `buildId` deduplication,
 *   editing-aware deferment (never clobbers an active comment/search input), and
 *   in-place DOM hot-swap followed by Cordis host remount.
 * - **Contract**: Completely inert on pure static deploys (`!ctx.page.isLiveServer`)
 *   and on `astro dev`. Zero network requests outside `docloop serve`.
 */
export const liveSyncPlugin: Plugin<LiveSyncPluginConfig> = {
  name: 'live-sync',
  inject: ['page', 'feedback'],
  apply(ctx, config = {}) {
    if (!ctx.page.isLiveServer || typeof EventSource === 'undefined') {
      return;
    }

    const isEn = ctx.page.isEn;
    let lastBuildId = 0;
    let disposed = false;

    const showToast = (
      text: string,
      opts: {
        variant?: 'info' | 'success' | 'error';
        autoHideMs?: number;
        actionLabel?: string;
        onAction?: () => void;
        dismissible?: boolean;
      } = {},
    ) => {
      if (disposed) return;
      clearSharedToastHideTimer();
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

      if (opts.autoHideMs) {
        sharedToastHideTimer = setTimeout(() => {
          removeToastElement();
        }, opts.autoHideMs);
      }
    };

    const applyLiveUpdate = async () => {
      if (disposed) return;
      try {
        const res = await fetch(window.location.href, { cache: 'no-store' });
        if (disposed) return;
        if (res.status === 404) {
          showToast(
            isEn ? 'This page was moved or removed.' : '当前页面已移动或删除。',
            { variant: 'error', dismissible: true },
          );
          return;
        }
        if (!res.ok) return;

        const html = await res.text();
        if (disposed) return;
        const parsed = new DOMParser().parseFromString(html, 'text/html');
        const swapped = applyFetchedDocumentSwap(parsed, document);
        if (!swapped) {
          window.location.reload();
          return;
        }

        // Notify user briefly, then remount Cordis host so anchors/asks/embeds re-bind cleanly.
        showToast(isEn ? 'Synced latest draft' : '已同步最新内容', {
          variant: 'success',
          autoHideMs: 1800,
        });
        if (config.onSwapComplete) {
          await config.onSwapComplete();
        }
      } catch (err) {
        ctx.logger('live-sync').warn('Failed to apply live build update:', err);
      }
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
              void applyLiveUpdate();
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
              void applyLiveUpdate();
            },
            dismissible: true,
          });
          return;
        }

        void applyLiveUpdate();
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
