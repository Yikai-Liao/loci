import type { Plugin } from '@deepseek-ai/cordis';
import type { AnchorTarget, FeedbackStance } from '../types.js';
import {
  copyText,
  formatSingleMarkdown,
  getMarkdownSelectionQuote,
} from '../ui-helpers.js';

/**
 * Built-in `composer` plugin (includes selection-quote enrichment & D3 stance toggles).
 *
 * Hooks `feedback/before-submit` waterfall so active text selection in `.sl-markdown-content`
 * enriches draft comments automatically, and listens to `composer/toggle` to mount inline
 * sticky-note composers tied to the active fiber's disposal lifecycle.
 */
export const composerPlugin: Plugin<void> = {
  name: 'docloop-composer',
  inject: ['page', 'feedback'],
  apply(ctx) {
    if (ctx.page.mode === 'production' || !ctx.page.docId) return;

    const labels = ctx.page.labels;
    const isEn = ctx.page.isEn;

    // Selection-quote waterfall enricher: attaches highlighted markdown quote if none supplied.
    ctx.on('feedback/before-submit', (draft, next) => {
      if (draft.kind === 'comment' && !draft.quote) {
        const quote = getMarkdownSelectionQuote();
        if (quote) {
          draft.quote = quote;
        }
      }
      return next();
    });

    ctx.effect(() => {
      const openComposers = new Map<string, { el: HTMLElement; close: () => void }>();

      const closeAll = () => {
        for (const entry of Array.from(openComposers.values())) {
          entry.close();
        }
        openComposers.clear();
      };

      const offToggle = ctx.on('composer/toggle', (target: AnchorTarget) => {
        const existing = openComposers.get(target.anchor);
        if (existing) {
          existing.close();
          openComposers.delete(target.anchor);
          return;
        }

        const quote = getMarkdownSelectionQuote();
        const composer = document.createElement('div');
        composer.className = 'docloop-composer';
        composer.dataset.composerAnchor = target.anchor;

        if (quote) {
          const qEl = document.createElement('div');
          qEl.className = 'docloop-composer__quote';
          qEl.textContent = `${labels.quoteLabel}：${quote}`;
          composer.appendChild(qEl);
        }

        const stanceBar = document.createElement('div');
        stanceBar.className = 'docloop-stance-bar';
        let selectedStance: FeedbackStance | undefined;
        const stanceButtons: HTMLButtonElement[] = [];

        for (const st of labels.stances) {
          const sBtn = document.createElement('button');
          sBtn.type = 'button';
          sBtn.className = `docloop-stance-btn docloop-stance-btn--${st.value}`;
          sBtn.dataset.stance = st.value;
          sBtn.setAttribute('aria-pressed', 'false');
          sBtn.textContent = st.label;
          sBtn.addEventListener('click', () => {
            selectedStance = selectedStance === st.value ? undefined : st.value;
            for (const b of stanceButtons) {
              b.setAttribute('aria-pressed', String(b.dataset.stance === selectedStance));
            }
          });
          stanceButtons.push(sBtn);
          stanceBar.appendChild(sBtn);
        }
        composer.appendChild(stanceBar);

        const ta = document.createElement('textarea');
        ta.placeholder = labels.placeholder;
        composer.appendChild(ta);

        const actions = document.createElement('div');
        actions.className = 'docloop-composer__actions';

        const statusSpan = document.createElement('span');

        const close = () => {
          openComposers.delete(target.anchor);
          composer.remove();
        };

        if (ctx.page.mode === 'dev') {
          const submitBtn = document.createElement('button');
          submitBtn.type = 'button';
          submitBtn.className = 'docloop-btn docloop-btn--primary';
          submitBtn.textContent = labels.submitComment;
          submitBtn.addEventListener('click', async () => {
            const text = ta.value.trim();
            if (!text && !selectedStance) {
              statusSpan.textContent = labels.enterComment;
              return;
            }
            submitBtn.disabled = true;
            try {
              await ctx.feedback.submit({
                anchor: target.anchor,
                kind: 'comment',
                stance: selectedStance,
                text,
                quote: quote || undefined,
              });
              close();
            } catch (err) {
              statusSpan.textContent = err instanceof Error ? err.message : String(err);
              submitBtn.disabled = false;
            }
          });
          actions.appendChild(submitBtn);
        }

        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'docloop-btn';
        copyBtn.textContent = labels.copyMd;
        copyBtn.addEventListener('click', () => {
          const md = formatSingleMarkdown({
            docId: ctx.page.docId,
            anchor: target.anchor,
            quote: quote || undefined,
            stance: selectedStance,
            text: ta.value.trim(),
          });
          void copyText(md, copyBtn, labels);
        });

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'docloop-btn';
        cancelBtn.textContent = labels.cancel;
        cancelBtn.addEventListener('click', close);

        actions.append(copyBtn, cancelBtn, statusSpan);
        composer.appendChild(actions);
        target.marginMountAfter.insertAdjacentElement('afterend', composer);
        openComposers.set(target.anchor, { el: composer, close });
        ta.focus();
      });

      void isEn;
      return () => {
        offToggle();
        closeAll();
      };
    }, 'composerPlugin.mount');
  },
};
