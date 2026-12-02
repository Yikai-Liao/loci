import type { Context } from '@deepseek-ai/cordis';

/**
 * Observes elements matching `selector` under `document` inside a Cordis `ctx.effect`.
 *
 * Mounts each newly appearing element once and invokes its returned disposer immediately
 * when the element leaves the DOM or when the owning fiber disposes.
 */
export function observeElements<T extends Element>(
  ctx: Context,
  selector: string,
  mountEl: (el: T) => (() => void) | void,
  label = `observeElements(${selector})`,
): () => void {
  return ctx.effect(() => {
    const mounted = new Map<T, () => void>();

    const sync = () => {
      for (const [el, dispose] of Array.from(mounted.entries())) {
        if (!el.isConnected || !el.matches(selector)) {
          mounted.delete(el);
          try {
            dispose();
          } catch (err) {
            ctx.logger('dom-mount').error(err);
          }
        }
      }

      for (const el of Array.from(document.querySelectorAll<T>(selector))) {
        if (!mounted.has(el)) {
          const cleanup = mountEl(el);
          mounted.set(el, typeof cleanup === 'function' ? cleanup : () => {});
        }
      }
    };

    sync();

    const rootNode = document.body ?? document.documentElement;
    let observer: MutationObserver | null = null;
    if (rootNode && typeof MutationObserver !== 'undefined') {
      observer = new MutationObserver(() => {
        sync();
      });
      observer.observe(rootNode, { childList: true, subtree: true });
    }

    return () => {
      observer?.disconnect();
      observer = null;
      for (const dispose of Array.from(mounted.values()).reverse()) {
        try {
          dispose();
        } catch (err) {
          ctx.logger('dom-mount').error(err);
        }
      }
      mounted.clear();
    };
  }, label);
}
