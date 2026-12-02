import type { Plugin } from '@deepseek-ai/cordis';
import { observeElements } from '../dom-mount.js';

let mermaidSeq = 0;

/**
 * Built-in `mermaid` plugin.
 *
 * Lazily imports `mermaid` only when `<docloop-mermaid>` elements exist on the page,
 * synchronizes diagram palette and look (`handDrawn` vs `classic`) with CSS tokens and
 * `theme/change`, and tears down listeners/SVGs cleanly on disposal.
 */
export const mermaidPlugin: Plugin<void> = {
  name: 'docloop-mermaid',
  inject: ['page', 'theme'],
  apply(ctx) {
    observeElements<HTMLElement>(
      ctx,
      'docloop-mermaid',
      (el) => {
        const stage = el.querySelector<HTMLElement>('.docloop-mermaid__stage');
        const sourceEl = el.querySelector<HTMLElement>('.docloop-mermaid__source');
        if (!stage || !sourceEl) return () => {};

        const mqNarrow =
          typeof window !== 'undefined' && typeof window.matchMedia === 'function'
            ? window.matchMedia('(max-width: 639px)')
            : null;

        let disposed = false;
        let renderedTheme = '';
        let renderedNarrow: boolean | null = null;

        const renderDiagram = async () => {
          if (disposed) return;
          const rawCode = (sourceEl.textContent ?? '').trim();
          if (!rawCode) return;

          const isNarrow = Boolean(mqNarrow?.matches);
          const code = isNarrow
            ? rawCode.replace(/^(\s*(?:flowchart|graph)\s+)LR\b/m, '$1TD')
            : rawCode;

          const theme = ctx.theme.current();
          const isDark = theme === 'dark';
          renderedTheme = theme;
          renderedNarrow = isNarrow;

          const styles = getComputedStyle(document.documentElement);
          const tok = (name: string, fallback: string) =>
            styles.getPropertyValue(name).trim() || fallback;
          const paper = tok('--dl-paper', isDark ? '#1f2428' : '#fcfbf7');
          const ink = tok('--dl-ink', isDark ? '#e7e5e0' : '#1f2937');
          const inkSoft = tok('--dl-ink-soft', isDark ? '#b6bdc6' : '#4b5563');
          const penBlue = tok('--dl-pen-blue', isDark ? '#60a5fa' : '#2563eb');
          const stickyYellow = tok('--dl-sticky-yellow', isDark ? '#252b31' : '#fef9c3');
          const stickyMint = tok('--dl-sticky-mint', isDark ? '#252b31' : '#dcfce7');
          const handFont = tok(
            '--dl-font-hand',
            "'LXGW WenKai Screen', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', system-ui, -apple-system, sans-serif",
          );
          const rawLook = tok('--dl-mermaid-look', 'handDrawn');
          const look = rawLook === 'classic' ? 'classic' : 'handDrawn';
          const arrowStroke = isDark ? '#cbd5e1' : ink;

          try {
            const { default: mermaid } = await import('mermaid');
            if (disposed) return;
            mermaid.initialize({
              startOnLoad: false,
              look,
              handDrawnSeed: 42,
              theme: 'base',
              themeVariables: {
                fontFamily: handFont,
                background: paper,
                primaryColor: isDark ? '#262c32' : '#ffffff',
                primaryTextColor: ink,
                primaryBorderColor: penBlue,
                secondaryColor: stickyYellow,
                secondaryTextColor: ink,
                secondaryBorderColor: inkSoft,
                tertiaryColor: stickyMint,
                tertiaryTextColor: ink,
                lineColor: arrowStroke,
                textColor: ink,
                mainBkg: isDark ? '#262c32' : '#ffffff',
                nodeBorder: penBlue,
                clusterBkg: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(254, 249, 195, 0.35)',
                clusterBorder: inkSoft,
                edgeLabelBackground: paper,
              },
              securityLevel: 'strict',
            });
            const id = `docloop-mermaid-${++mermaidSeq}`;
            const { svg } = await mermaid.render(id, code);
            if (disposed) return;
            stage.innerHTML = svg;
            el.dataset.rendered = 'true';

            if (!el.querySelector('.docloop-mermaid__toolbar')) {
              const toolbar = document.createElement('div');
              toolbar.className = 'docloop-mermaid__toolbar';
              const toggle = document.createElement('button');
              toggle.type = 'button';
              toggle.className = 'docloop-mermaid__toggle';
              toggle.textContent = ctx.page.labels.sourceToggle;
              toggle.addEventListener('click', () => {
                const showing = sourceEl.style.display === 'block';
                sourceEl.style.display = showing ? '' : 'block';
              });
              toolbar.appendChild(toggle);
              el.prepend(toolbar);
            }
          } catch {
            if (!disposed) el.dataset.rendered = 'false';
          }
        };

        const onMediaChange = () => {
          const narrow = Boolean(mqNarrow?.matches);
          if (narrow !== renderedNarrow) {
            void renderDiagram();
          }
        };

        const offTheme = ctx.on('theme/change', (nextTheme) => {
          if (nextTheme !== renderedTheme) {
            void renderDiagram();
          }
        });

        mqNarrow?.addEventListener('change', onMediaChange);
        void renderDiagram();

        return () => {
          disposed = true;
          offTheme();
          mqNarrow?.removeEventListener('change', onMediaChange);
          el.querySelector('.docloop-mermaid__toolbar')?.remove();
          sourceEl.style.display = '';
          stage.replaceChildren();
          delete el.dataset.rendered;
        };
      },
      'mermaidPlugin.observe',
    );
  },
};
