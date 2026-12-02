import type { Plugin } from '@deepseek-ai/cordis';
import { observeElements } from '../dom-mount.js';

/**
 * Built-in `embed` plugin.
 *
 * Binds `<docloop-embed>` sandboxed iframes to `ctx.sandbox` for capability-restricted
 * `MessagePort` + `Comlink` communication (`theme`, `frame`) and adds reversible fullscreen
 * controls. Embeds that load only `/docloop/tokens.css` continue to work without `guest.js`.
 */
export const embedPlugin: Plugin<void> = {
  name: 'docloop-embed',
  inject: ['page', 'sandbox'],
  apply(ctx) {
    observeElements<HTMLElement>(
      ctx,
      'docloop-embed',
      (embedEl) => {
        const iframe = embedEl.querySelector<HTMLIFrameElement>('iframe.docloop-embed__frame');
        const bar = embedEl.querySelector<HTMLElement>('.docloop-embed__bar');
        if (!iframe) return () => {};

        const minHeight = Number(embedEl.dataset.height || 0);
        let lastMeasuredHeight = minHeight;
        const fullscreenListeners = new Set<(fs: boolean) => void>();
        const isEmbedFullscreen = () => document.fullscreenElement === embedEl;

        const detachSandbox = ctx.sandbox.attachEmbed(iframe, {
          src: embedEl.dataset.src,
          capsAttr: embedEl.getAttribute('data-caps'),
          onResize(rawHeight: number) {
            if (isEmbedFullscreen()) return;
            const targetH = Math.min(2400, Math.max(minHeight, Math.ceil(rawHeight)));
            lastMeasuredHeight = targetH;
            if (iframe.height !== String(targetH)) {
              iframe.style.height = `${targetH}px`;
              iframe.height = String(targetH);
            }
          },
          getFullscreen: isEmbedFullscreen,
          subscribeFullscreen(cb) {
            fullscreenListeners.add(cb);
            return () => {
              fullscreenListeners.delete(cb);
            };
          },
        });

        const openLink = bar?.querySelector<HTMLElement>('.docloop-embed__open') ?? null;
        let expandBtn: HTMLButtonElement | null = null;
        if (bar) {
          if (openLink) openLink.hidden = true;
          expandBtn = document.createElement('button');
          expandBtn.type = 'button';
          expandBtn.className = 'docloop-btn docloop-embed__expand';
          expandBtn.textContent = ctx.page.labels.expandEmbed;
          expandBtn.setAttribute('aria-pressed', 'false');
          expandBtn.addEventListener('click', () => {
            if (document.fullscreenElement === embedEl) {
              void Promise.resolve(document.exitFullscreen?.()).catch(() => {});
            } else {
              void Promise.resolve(embedEl.requestFullscreen?.()).catch(() => {});
            }
          });
          bar.appendChild(expandBtn);
        }

        const syncFullscreen = () => {
          const isFs = isEmbedFullscreen();
          if (expandBtn) {
            expandBtn.textContent = isFs
              ? ctx.page.labels.exitFullscreenEmbed
              : ctx.page.labels.expandEmbed;
            expandBtn.setAttribute('aria-pressed', String(isFs));
          }
          if (!isFs && lastMeasuredHeight > 0 && iframe.height !== String(lastMeasuredHeight)) {
            iframe.style.height = `${lastMeasuredHeight}px`;
            iframe.height = String(lastMeasuredHeight);
          }
          for (const cb of Array.from(fullscreenListeners)) {
            cb(isFs);
          }
        };
        document.addEventListener('fullscreenchange', syncFullscreen);

        return () => {
          document.removeEventListener('fullscreenchange', syncFullscreen);
          fullscreenListeners.clear();
          detachSandbox();
          expandBtn?.remove();
          if (openLink) openLink.hidden = false;
        };
      },
      'embedPlugin.observe',
    );
  },
};
