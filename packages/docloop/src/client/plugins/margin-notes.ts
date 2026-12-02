import type { Plugin } from '@deepseek-ai/cordis';
import { renderThreadNodes } from '../ui-helpers.js';

/**
 * Built-in `margin-notes` plugin.
 *
 * Renders hover margin comment triggers and thread containers alongside discoverable
 * document anchors (`h2[id]`, `h3[id]`, `decision[id]`). Registers every DOM node,
 * media-query listener, and feedback subscription inside `ctx.effect`/`ctx.on` so
 * disposal removes all triggers and thread lists cleanly without boolean guards.
 */
export const marginNotesPlugin: Plugin<void> = {
  name: 'docloop-margin-notes',
  inject: ['page', 'feedback', 'anchors'],
  apply(ctx) {
    if (ctx.page.mode === 'production' || !ctx.page.docId) return;

    const labels = ctx.page.labels;
    const isEn = ctx.page.isEn;

    ctx.effect(() => {
      const mqMobileNotes =
        typeof window !== 'undefined' && typeof window.matchMedia === 'function'
          ? window.matchMedia('(max-width: 77.999rem)')
          : null;

      let mountedTargets: Array<{
        anchor: string;
        trigger: HTMLButtonElement;
        threadsContainer: HTMLElement;
        place: () => void;
      }> = [];

      const unmountTargets = () => {
        for (const item of mountedTargets) {
          item.trigger.remove();
          item.threadsContainer.remove();
        }
        mountedTargets = [];
      };

      const syncThreads = () => {
        const threads = ctx.feedback.threads;
        for (const item of mountedTargets) {
          const list = threads.filter((t) => t.anchor === item.anchor);
          const openCount = list.filter((t) => t.status === 'open').length;
          item.trigger.dataset.hasComments = String(list.length > 0);
          item.trigger.dataset.hasOpen = String(openCount > 0);
          item.trigger.textContent =
            openCount > 0 ? `${labels.commentBtn} (${openCount})` : labels.commentBtn;
          renderThreadNodes(item.threadsContainer, list, labels, isEn);
        }
      };

      const rebuildTargets = () => {
        unmountTargets();
        const targets = ctx.anchors.discover();
        for (const target of targets) {
          const trigger = document.createElement('button');
          trigger.type = 'button';
          trigger.className = 'docloop-anchor-trigger';
          trigger.dataset.anchor = target.anchor;
          trigger.textContent = labels.commentBtn;
          trigger.addEventListener('click', () => {
            ctx.emit('composer/toggle', target);
          });
          target.buttonHost.appendChild(trigger);

          const threadsContainer = document.createElement('div');
          threadsContainer.className = 'docloop-threads';
          threadsContainer.dataset.anchorThreads = target.anchor;

          const place = () => {
            const mountTarget = mqMobileNotes?.matches
              ? target.inlineMountAfter
              : target.marginMountAfter;
            if (mountTarget.nextElementSibling !== threadsContainer) {
              mountTarget.insertAdjacentElement('afterend', threadsContainer);
            }
          };
          place();

          mountedTargets.push({
            anchor: target.anchor,
            trigger,
            threadsContainer,
            place,
          });
        }
        syncThreads();
      };

      const onMediaChange = () => {
        for (const item of mountedTargets) item.place();
      };

      rebuildTargets();
      mqMobileNotes?.addEventListener('change', onMediaChange);
      const offFeedback = ctx.on('feedback/changed', syncThreads);
      const offAnchors = ctx.on('anchors/changed', rebuildTargets);

      return () => {
        offFeedback();
        offAnchors();
        mqMobileNotes?.removeEventListener('change', onMediaChange);
        unmountTargets();
      };
    }, 'marginNotesPlugin.mount');
  },
};
