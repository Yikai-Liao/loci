const TAG = 'docloop-x-timeline';
const SPLIT_RE = /^(.+?)\s*(?:—|--|–)\s+([\s\S]+)$/;

class DocloopTimelineElement extends HTMLElement {
  connectedCallback() {
    if (this.dataset.upgraded === 'true') return;
    this.dataset.upgraded = 'true';

    const body = this.querySelector('.docloop-x__body');
    const list = body ? body.querySelector('ul, ol') : null;
    if (!list) return;

    list.classList.add('docloop-x-timeline__list');
    const order = (this.getAttribute('data-attr-order') || 'asc').toLowerCase();
    const items = Array.from(list.children).filter((el) => el.tagName === 'LI');
    if (order === 'desc' && items.length > 1) {
      items.reverse().forEach((item) => list.appendChild(item));
    }

    for (const item of items) {
      if (item.classList.contains('docloop-x-timeline__item')) continue;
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
  }
}

if (typeof customElements !== 'undefined' && !customElements.get(TAG)) {
  customElements.define(TAG, DocloopTimelineElement);
}
