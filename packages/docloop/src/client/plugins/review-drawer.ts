import type { Plugin } from '@deepseek-ai/cordis';
import {
  copyText,
  formatAllPendingMarkdown,
  formatStanceLabel,
  formatThreadBodyText,
} from '../ui-helpers.js';

/**
 * Built-in `review-drawer` plugin.
 *
 * Attaches the page-level sticky-note drawer trigger onto `.sl-banner`, renders pending
 * and resolved feedback threads, supports "Copy All Pending Feedback for Agent", and
 * unwinds all DOM nodes + keyboard listeners cleanly upon disposal.
 */
export const reviewDrawerPlugin: Plugin<void> = {
  name: 'docloop-review-drawer',
  inject: ['page', 'feedback'],
  apply(ctx) {
    if (ctx.page.mode === 'production' || !ctx.page.docId) return;

    const labels = ctx.page.labels;
    const isEn = ctx.page.isEn;

    ctx.effect(() => {
      const banner = document.querySelector('.sl-banner');
      if (!banner) return () => {};

      const drawer = document.createElement('aside');
      drawer.className = 'docloop-panel-drawer';
      drawer.hidden = true;
      drawer.setAttribute('aria-label', labels.panelTitle);

      const bannerSpacer = document.createTextNode(' ');
      const bannerTrigger = document.createElement('button');
      bannerTrigger.type = 'button';
      bannerTrigger.className = 'docloop-banner-trigger';

      const setDrawerOpen = (open: boolean) => {
        drawer.hidden = !open;
        document.body.classList.toggle('docloop-drawer-open', open);
        if (!open) {
          bannerTrigger.focus();
        }
      };

      bannerTrigger.addEventListener('click', () => {
        setDrawerOpen(drawer.hidden);
      });
      banner.append(bannerSpacer, bannerTrigger);

      const head = document.createElement('header');
      head.className = 'docloop-panel-drawer__head';
      const title = document.createElement('strong');
      title.textContent = labels.panelTitle;
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'docloop-btn';
      closeBtn.textContent = '×';
      closeBtn.addEventListener('click', () => setDrawerOpen(false));
      head.append(title, closeBtn);

      const filterBar = document.createElement('div');
      filterBar.style.display = 'flex';
      filterBar.style.gap = '0.4rem';
      filterBar.style.padding = '0.6rem 1rem 0';

      let showAll = false;
      const pendingFilterBtn = document.createElement('button');
      pendingFilterBtn.type = 'button';
      pendingFilterBtn.className = 'docloop-btn docloop-btn--primary';
      pendingFilterBtn.textContent = labels.filterPending;

      const allFilterBtn = document.createElement('button');
      allFilterBtn.type = 'button';
      allFilterBtn.className = 'docloop-btn';
      allFilterBtn.textContent = labels.filterAll;
      filterBar.append(pendingFilterBtn, allFilterBtn);

      const body = document.createElement('div');
      body.className = 'docloop-panel-drawer__body';

      const foot = document.createElement('footer');
      foot.className = 'docloop-panel-drawer__foot';
      const copyAllBtn = document.createElement('button');
      copyAllBtn.type = 'button';
      copyAllBtn.className = 'docloop-btn docloop-btn--primary';
      copyAllBtn.textContent = labels.copyAllForAgent;
      copyAllBtn.addEventListener('click', () => {
        const md = formatAllPendingMarkdown(ctx.page.docId, ctx.feedback.threads);
        if (md) {
          void copyText(md, copyAllBtn, labels);
        }
      });
      foot.appendChild(copyAllBtn);

      if (ctx.page.mode === 'static') {
        const hint = document.createElement('p');
        hint.style.margin = '0.35rem 0 0';
        hint.style.fontSize = '0.78rem';
        hint.style.color = 'var(--dl-ink-muted)';
        hint.textContent = labels.staticHint;
        foot.appendChild(hint);
      }

      drawer.append(head, filterBar, body, foot);
      document.body.appendChild(drawer);

      const onKeyDown = (ev: KeyboardEvent) => {
        if (ev.key === 'Escape' && !drawer.hidden) {
          setDrawerOpen(false);
        }
      };
      document.addEventListener('keydown', onKeyDown);

      const renderPanel = () => {
        const threads = ctx.feedback.threads;
        const pending = threads.filter((t) => t.status === 'open');
        bannerTrigger.dataset.pending = String(pending.length > 0);
        bannerTrigger.textContent = labels.panelBtn(pending.length);
        copyAllBtn.disabled = pending.length === 0;

        pendingFilterBtn.className = showAll ? 'docloop-btn' : 'docloop-btn docloop-btn--primary';
        allFilterBtn.className = showAll ? 'docloop-btn docloop-btn--primary' : 'docloop-btn';

        const list = showAll ? threads : pending;
        body.replaceChildren();
        if (list.length === 0) {
          const empty = document.createElement('p');
          empty.style.color = 'var(--dl-ink-muted)';
          empty.textContent = labels.noThreads;
          body.appendChild(empty);
          return;
        }

        for (const t of list) {
          const card = document.createElement('div');
          card.className = `docloop-thread ${t.status === 'resolved' ? 'docloop-thread--resolved' : ''}`;

          const meta = document.createElement('div');
          meta.className = 'docloop-thread__meta';

          const anchorLink = document.createElement('a');
          anchorLink.href = `#${t.anchor}`;
          anchorLink.textContent = `#${t.anchor}`;
          meta.appendChild(anchorLink);

          const statusBadge = document.createElement('span');
          statusBadge.className = `docloop-thread__badge docloop-thread__badge--${t.status}`;
          statusBadge.textContent = t.status === 'resolved' ? labels.resolvedBadge : labels.openBadge;
          meta.appendChild(statusBadge);

          if (t.orphaned) {
            const orphan = document.createElement('span');
            orphan.className = 'docloop-thread__badge docloop-thread__badge--orphan';
            orphan.textContent = labels.orphanBadge;
            meta.appendChild(orphan);
          }

          if (t.stale) {
            const staleBadge = document.createElement('span');
            staleBadge.className = 'docloop-thread__badge docloop-thread__badge--stale';
            staleBadge.textContent = labels.staleBadge;
            meta.appendChild(staleBadge);
          }

          if (t.stance) {
            const stanceBadge = document.createElement('span');
            stanceBadge.className = `docloop-thread__badge docloop-thread__stance docloop-thread__stance--${t.stance}`;
            stanceBadge.textContent = formatStanceLabel(t.stance, isEn);
            meta.appendChild(stanceBadge);
          }

          const idSpan = document.createElement('span');
          idSpan.textContent = `${t.author} · ${t.id}`;
          meta.appendChild(idSpan);
          card.appendChild(meta);

          if (t.quote) {
            const q = document.createElement('blockquote');
            q.className = 'docloop-thread__quote';
            q.textContent = t.quote;
            card.appendChild(q);
          }

          const p = document.createElement('p');
          p.className = 'docloop-thread__text';
          p.textContent = formatThreadBodyText(t);
          card.appendChild(p);

          if (t.resolution) {
            const res = document.createElement('p');
            res.className = 'docloop-thread__resolution';
            res.textContent = `${labels.resolvedBy}: ${t.resolution.text}`;
            card.appendChild(res);
          }
          body.appendChild(card);
        }
      };

      pendingFilterBtn.addEventListener('click', () => {
        showAll = false;
        renderPanel();
      });
      allFilterBtn.addEventListener('click', () => {
        showAll = true;
        renderPanel();
      });

      renderPanel();
      const offFeedback = ctx.on('feedback/changed', renderPanel);

      return () => {
        offFeedback();
        document.removeEventListener('keydown', onKeyDown);
        document.body.classList.remove('docloop-drawer-open');
        drawer.remove();
        bannerTrigger.remove();
        bannerSpacer.remove();
      };
    }, 'reviewDrawerPlugin.mount');
  },
};
