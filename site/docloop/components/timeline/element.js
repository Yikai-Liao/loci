const SPLIT_RE = /^(.+?)\s*(?:—|--|–)\s+([\s\S]+)$/;

export default {
  name: 'timeline',
  inject: ['theme'],
  apply(ctx, { el, attrs }) {
    return ctx.effect(() => {
      const body = el.querySelector('.docloop-x__body');
      const list = body ? body.querySelector('ul, ol') : null;
      if (!list) return () => {};

      const originalHtml = list.innerHTML;
      const hadListClass = list.classList.contains('docloop-x-timeline__list');

      list.classList.add('docloop-x-timeline__list');
      const order = String(attrs.order || el.getAttribute('data-attr-order') || 'asc').toLowerCase();
      const items = Array.from(list.children).filter((child) => child.tagName === 'LI');
      if (order === 'desc' && items.length > 1) {
        items.reverse().forEach((item) => list.appendChild(item));
      }

      for (const item of items) {
        const raw = (item.textContent || '').trim();
        const match = SPLIT_RE.exec(raw);
        item.classList.add('docloop-x-timeline__item');
        if (match) {
          const dateText = match[1].trim();
          const eventHtml = item.innerHTML;
          const splitPos = eventHtml.search(/\s(?:—|--|–)\s/);
          item.textContent = '';

          const marker = document.createElement('span');
          marker.className = 'docloop-x-timeline__marker';
          marker.setAttribute('aria-hidden', 'true');

          const dateEl = document.createElement('time');
          dateEl.className = 'docloop-x-timeline__date';
          dateEl.textContent = dateText;

          const eventEl = document.createElement('div');
          eventEl.className = 'docloop-x-timeline__event';
          if (splitPos !== -1) {
            eventEl.innerHTML = eventHtml.slice(splitPos).replace(/^\s*(?:—|--|–)\s*/, '').trim();
          } else {
            eventEl.textContent = match[2].trim();
          }

          item.append(marker, dateEl, eventEl);
        } else {
          const marker = document.createElement('span');
          marker.className = 'docloop-x-timeline__marker';
          marker.setAttribute('aria-hidden', 'true');
          item.prepend(marker);
        }
      }

      el.dataset.upgraded = 'true';
      el.dataset.theme = ctx.theme.current();
      const offTheme = ctx.on('theme/change', (nextTheme) => {
        el.dataset.theme = nextTheme;
      });

      return () => {
        offTheme();
        delete el.dataset.upgraded;
        delete el.dataset.theme;
        if (!hadListClass) list.classList.remove('docloop-x-timeline__list');
        list.innerHTML = originalHtml;
      };
    });
  },
};
