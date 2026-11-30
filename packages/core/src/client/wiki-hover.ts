/**
 * Zero-dependency Wiki Term & Internal Page Hover Popover controller.
 *
 * - Hovering any `<abbr data-doc-term="MSD">` pops up its crisp 1-sentence
 *   glossary definition + owning chapter jump link.
 * - Hovering any internal doc link inside `.doc-prose` pops up a Wikipedia-style
 *   preview card (title, summary, section, backlink count) without breaking flow.
 */

export interface WikiTermEntry {
  term: string;
  short: string;
  route: string;
}

export interface WikiPageEntry {
  title: string;
  route: string;
  section: string;
  description: string;
  backlinks: number;
}

export interface WikiIndexPayload {
  terms: Record<string, WikiTermEntry>;
  pages: Record<string, WikiPageEntry>;
}

export function initWikiHover(index: WikiIndexPayload): void {
  if (typeof window === "undefined") return;
  if (document.body.dataset.wikiHoverBound === "true") return;
  document.body.dataset.wikiHoverBound = "true";

  const card = document.createElement("div");
  card.className = "wiki-popover";
  card.setAttribute("role", "tooltip");
  card.hidden = true;
  document.body.appendChild(card);

  let showTimer = 0;
  let hideTimer = 0;

  const clearTimers = () => {
    if (showTimer) {
      window.clearTimeout(showTimer);
      showTimer = 0;
    }
    if (hideTimer) {
      window.clearTimeout(hideTimer);
      hideTimer = 0;
    }
  };

  const scheduleHide = () => {
    if (showTimer) {
      window.clearTimeout(showTimer);
      showTimer = 0;
    }
    hideTimer = window.setTimeout(() => {
      card.hidden = true;
    }, 220);
  };

  const positionCard = (anchor: HTMLElement) => {
    const rect = anchor.getBoundingClientRect();
    card.hidden = false;
    const cw = card.offsetWidth || 300;
    const ch = card.offsetHeight || 120;
    const margin = 12;

    let left = rect.left + rect.width / 2 - cw / 2;
    left = Math.max(margin, Math.min(window.innerWidth - cw - margin, left));

    let top = rect.bottom + 8;
    if (top + ch > window.innerHeight - margin) {
      top = Math.max(margin, rect.top - ch - 8);
    }

    card.style.left = `${Math.round(left)}px`;
    card.style.top = `${Math.round(top)}px`;
  };

  const renderAndShow = (anchor: HTMLElement, html: string) => {
    clearTimers();
    showTimer = window.setTimeout(() => {
      card.innerHTML = html;
      positionCard(anchor);
    }, 150);
  };

  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  const resolveHoverTarget = (el: HTMLElement | null): { anchor: HTMLElement; html: string } | null => {
    if (!el) return null;

    const termEl = el.closest<HTMLElement>("[data-doc-term]");
    if (termEl) {
      const key = termEl.dataset.docTerm ?? "";
      const entry = index.terms[key];
      if (!entry) return null;
      return {
        anchor: termEl,
        html: `
          <div class="wiki-popover-head">
            <strong>${esc(entry.term)}</strong>
            <span class="wiki-popover-meta">Glossary</span>
          </div>
          <p class="wiki-popover-body">${esc(entry.short)}</p>
          <a class="wiki-popover-link" href="${esc(entry.route)}">Read owning section →</a>
        `,
      };
    }

    const linkEl = el.closest<HTMLAnchorElement>(".doc-prose a[href]");
    if (linkEl && !linkEl.closest(".doc-trail")) {
      const rawHref = linkEl.getAttribute("href") ?? "";
      if (!rawHref.startsWith("/") || rawHref.endsWith(".md")) return null;
      const cleanPath = rawHref.split("#", 1)[0].replace(/\/+$/, "") || "/";
      const currentPath = window.location.pathname.replace(/\/+$/, "") || "/";
      if (cleanPath === currentPath) return null;
      const page = index.pages[cleanPath];
      if (!page) return null;
      return {
        anchor: linkEl,
        html: `
          <div class="wiki-popover-head">
            <strong>${esc(page.title)}</strong>
            <span class="wiki-popover-meta">${esc(page.section)}</span>
          </div>
          <p class="wiki-popover-body">${esc(page.description)}</p>
          <div class="wiki-popover-foot">
            <span>${page.backlinks} backlink${page.backlinks === 1 ? "" : "s"}</span>
            <a class="wiki-popover-link" href="${esc(rawHref)}">Open chapter →</a>
          </div>
        `,
      };
    }
    return null;
  };

  document.addEventListener("pointerover", (ev) => {
    const target = ev.target as HTMLElement | null;
    if (target && card.contains(target)) {
      clearTimers();
      return;
    }
    const found = resolveHoverTarget(target);
    if (found) {
      renderAndShow(found.anchor, found.html);
    }
  });

  document.addEventListener("pointerout", (ev) => {
    const target = ev.target as HTMLElement | null;
    const related = ev.relatedTarget as HTMLElement | null;
    if (related && (card.contains(related) || resolveHoverTarget(related))) return;
    if (target && (card.contains(target) || resolveHoverTarget(target))) {
      scheduleHide();
    }
  });

  document.addEventListener("focusin", (ev) => {
    const found = resolveHoverTarget(ev.target as HTMLElement | null);
    if (found) renderAndShow(found.anchor, found.html);
  });

  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") {
      clearTimers();
      card.hidden = true;
    }
  });
}
