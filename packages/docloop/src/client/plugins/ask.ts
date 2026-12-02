import type { Plugin } from '@deepseek-ai/cordis';
import { observeElements } from '../dom-mount.js';
import {
  RECOMMENDED_RE,
  copyText,
  formatSingleMarkdown,
  renderThreadNodes,
} from '../ui-helpers.js';

/**
 * Built-in `ask` plugin.
 *
 * Upgrades `<docloop-ask>` elements with radio decision cards, rationale scratchpad,
 * dev submission + static Markdown export, and live thread display while preserving
 * the server-rendered fallback `<ul>` for clean teardown and no-JS readability.
 */
export const askPlugin: Plugin<void> = {
  name: 'docloop-ask',
  inject: ['page', 'feedback'],
  apply(ctx) {
    const labels = ctx.page.labels;
    const isEn = ctx.page.isEn;

    observeElements<HTMLElement>(
      ctx,
      'docloop-ask',
      (askEl) => {
        const askId = askEl.dataset.askId || askEl.id || 'ask';
        const body = askEl.querySelector('.docloop-ask__body');
        if (!body) return () => {};

        const list = body.querySelector('ul');
        const options: Array<{ value: string; html: string; recommended: boolean }> = [];
        if (list) {
          for (const li of Array.from(list.querySelectorAll(':scope > li'))) {
            const rawText = (li.textContent ?? '').trim();
            const recommended = RECOMMENDED_RE.test(rawText);
            const cleanValue = recommended ? rawText.replace(RECOMMENDED_RE, '').trim() : rawText;
            const cleanHtml = recommended
              ? li.innerHTML.replace(/^\s*\((?:推荐|recommended)\)\s*/i, '')
              : li.innerHTML;
            options.push({ value: cleanValue, html: cleanHtml, recommended });
          }
          list.hidden = true;
        }

        const controlsWrap = document.createElement('div');
        controlsWrap.className = 'docloop-ask__controls';

        const radioGroup = document.createElement('div');
        radioGroup.className = 'docloop-ask__options';
        radioGroup.setAttribute('role', 'radiogroup');

        const groupName = `docloop-ask-${askId}`;
        options.forEach((opt, idx) => {
          const labelEl = document.createElement('label');
          labelEl.className = 'docloop-ask__option';

          const input = document.createElement('input');
          input.type = 'radio';
          input.name = groupName;
          input.value = opt.value;
          if (opt.recommended && idx === 0) input.checked = true;

          const textSpan = document.createElement('span');
          textSpan.className = 'docloop-ask__option-content';
          textSpan.innerHTML = opt.html;
          if (opt.recommended) {
            const rec = document.createElement('span');
            rec.className = 'docloop-ask__rec';
            rec.textContent = labels.recommended;
            textSpan.appendChild(rec);
          }

          labelEl.append(input, textSpan);
          radioGroup.appendChild(labelEl);
        });

        const note = document.createElement('textarea');
        note.className = 'docloop-ask__note';
        note.placeholder = labels.askPlaceholder;

        const actions = document.createElement('div');
        actions.className = 'docloop-ask__actions';

        const statusMsg = document.createElement('span');
        statusMsg.className = 'docloop-ask__status';

        if (ctx.page.mode === 'dev' && ctx.page.docId) {
          const submitBtn = document.createElement('button');
          submitBtn.type = 'button';
          submitBtn.className = 'docloop-btn docloop-btn--primary';
          submitBtn.textContent = labels.submitAnswer;
          submitBtn.addEventListener('click', async () => {
            const selected = radioGroup.querySelector<HTMLInputElement>('input[type="radio"]:checked');
            if (!selected) {
              statusMsg.textContent = labels.chooseFirst;
              return;
            }
            submitBtn.disabled = true;
            try {
              await ctx.feedback.submit({
                anchor: askId,
                kind: 'answer',
                choice: selected.value,
                text: note.value.trim(),
              });
              note.value = '';
              statusMsg.textContent = '';
            } catch (err) {
              statusMsg.textContent = err instanceof Error ? err.message : String(err);
            } finally {
              submitBtn.disabled = false;
            }
          });
          actions.appendChild(submitBtn);
        }

        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className =
          ctx.page.mode === 'dev' ? 'docloop-btn' : 'docloop-btn docloop-btn--primary';
        copyBtn.textContent = labels.copyMd;
        copyBtn.addEventListener('click', () => {
          const selected = radioGroup.querySelector<HTMLInputElement>('input[type="radio"]:checked');
          const md = formatSingleMarkdown({
            docId: ctx.page.docId,
            anchor: askId,
            choice: selected?.value,
            text: note.value.trim(),
          });
          void copyText(md, copyBtn, labels);
        });
        actions.append(copyBtn);

        if (ctx.page.mode !== 'dev') {
          const hintSpan = document.createElement('span');
          hintSpan.className = 'docloop-ask__hint';
          hintSpan.textContent = labels.askCopyHint;
          actions.appendChild(hintSpan);
        }
        actions.append(statusMsg);

        const threadsEl = document.createElement('div');
        threadsEl.className = 'docloop-threads';

        controlsWrap.append(radioGroup, note, actions, threadsEl);
        body.appendChild(controlsWrap);

        const sync = () => {
          const matching = ctx.feedback.threads.filter((t) => t.anchor === askId);
          renderThreadNodes(threadsEl, matching, labels, isEn);
        };
        sync();
        const offFeedback = ctx.on('feedback/changed', sync);

        return () => {
          offFeedback();
          controlsWrap.remove();
          if (list) list.hidden = false;
        };
      },
      'askPlugin.observe',
    );
  },
};
