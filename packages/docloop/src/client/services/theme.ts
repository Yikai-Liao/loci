import { Service, type Context } from '@deepseek-ai/cordis';
import type { ThemeMode } from '../types.js';

/**
 * `theme` service (`ctx.theme`).
 *
 * - **What it hides**: Inspecting `<html data-theme>` + `window.matchMedia('(prefers-color-scheme: dark)')`,
 *   observing Starlight theme switcher mutations via `MutationObserver`, and tracking OS color-scheme changes.
 * - **Contract**: `current()` synchronously returns `'light' | 'dark'`; emits `'theme/change'` on `ctx`
 *   whenever the resolved theme changes. Observers and media listeners are bound inside `ctx.effect` and
 *   disconnected automatically on fiber disposal.
 * - **Failure semantics**: Read-only queries never throw; when `window.matchMedia` is unavailable in minimal
 *   test DOM environments, falls back deterministically to `'light'`.
 */
export class ThemeService extends Service {
  static provide = 'theme';

  private lastTheme: ThemeMode;

  constructor(ctx: Context) {
    super(ctx, 'theme');
    this.lastTheme = this.current();

    ctx.effect(() => {
      const checkAndEmit = () => {
        const next = this.current();
        if (next !== this.lastTheme) {
          this.lastTheme = next;
          ctx.emit('theme/change', next);
        }
      };

      let observer: MutationObserver | null = null;
      if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined') {
        observer = new MutationObserver(checkAndEmit);
        observer.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ['data-theme'],
        });
      }

      const mq =
        typeof window !== 'undefined' && typeof window.matchMedia === 'function'
          ? window.matchMedia('(prefers-color-scheme: dark)')
          : null;
      mq?.addEventListener('change', checkAndEmit);

      return () => {
        observer?.disconnect();
        observer = null;
        mq?.removeEventListener('change', checkAndEmit);
      };
    }, 'ThemeService.observe');
  }

  current(): ThemeMode {
    if (typeof document !== 'undefined') {
      const explicit = document.documentElement.dataset.theme;
      if (explicit === 'dark' || explicit === 'light') return explicit;
    }
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    return 'light';
  }
}
