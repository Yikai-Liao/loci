import { Service, type Context } from '@deepseek-ai/cordis';
import type { AnchorTarget } from '../types.js';

function getHeadingDepth(el: Element): number | null {
  if (/^H[1-6]$/.test(el.tagName)) return Number(el.tagName.slice(1));
  if (el.classList.contains('sl-heading-wrapper')) {
    const h = el.querySelector('h1, h2, h3, h4, h5, h6');
    if (h) return Number(h.tagName.slice(1));
  }
  return null;
}

function findHeadingSectionEnd(wrapper: Element, depth: number): Element {
  let last: Element = wrapper;
  let cur = wrapper.nextElementSibling;
  while (cur) {
    if (cur.classList.contains('pagination-links') || cur.tagName === 'FOOTER') {
      break;
    }
    if (
      cur.classList.contains('docloop-threads') ||
      cur.classList.contains('docloop-composer')
    ) {
      cur = cur.nextElementSibling;
      continue;
    }
    const nextDepth = getHeadingDepth(cur);
    if (nextDepth !== null && nextDepth <= depth) {
      break;
    }
    last = cur;
    cur = cur.nextElementSibling;
  }
  return last;
}

/**
 * `anchors` service (`ctx.anchors`).
 *
 * - **What it hides**: Starlight `.sl-markdown-content` DOM traversal for commentable `h2[id]` / `h3[id]`
 *   headings and `[data-docloop="decision"][id]` blocks, plus section-end discovery for narrow inline mounts.
 * - **Contract**: `discover()` returns ordered `AnchorTarget[]`; caches the latest snapshot on `.targets`.
 *   Emits `'anchors/changed'` if anchor ids shift while observing `.sl-markdown-content` mutations.
 * - **Failure semantics**: When `.sl-markdown-content` does not exist on the page (e.g. `/docloop/` review
 *   desk), returns `[]` cleanly without error.
 */
export class AnchorsService extends Service {
  static provide = 'anchors';

  private _targets: AnchorTarget[] = [];
  private lastSignature = '';

  constructor(ctx: Context) {
    super(ctx, 'anchors');
    this.sync(false);

    ctx.effect(() => {
      const contentRoot =
        typeof document !== 'undefined' ? document.querySelector('.sl-markdown-content') : null;
      if (!contentRoot || typeof MutationObserver === 'undefined') {
        return () => {};
      }
      const observer = new MutationObserver(() => {
        this.sync(true);
      });
      observer.observe(contentRoot, { childList: true, subtree: true });
      return () => observer.disconnect();
    }, 'AnchorsService.observe');
  }

  get targets(): readonly AnchorTarget[] {
    return this._targets;
  }

  discover(): readonly AnchorTarget[] {
    return this.sync(false);
  }

  private sync(emitOnChange: boolean): readonly AnchorTarget[] {
    const contentRoot =
      typeof document !== 'undefined' ? document.querySelector('.sl-markdown-content') : null;
    if (!contentRoot) {
      this._targets = [];
      this.lastSignature = '';
      return this._targets;
    }

    const next: AnchorTarget[] = [];
    for (const heading of Array.from(contentRoot.querySelectorAll<HTMLElement>('h2[id], h3[id]'))) {
      const wrapper = heading.closest('.sl-heading-wrapper') ?? heading;
      const depth = Number(heading.tagName.slice(1)) || 2;
      next.push({
        anchor: heading.id,
        buttonHost: wrapper,
        marginMountAfter: wrapper,
        inlineMountAfter: findHeadingSectionEnd(wrapper, depth),
      });
    }

    for (const dec of Array.from(
      contentRoot.querySelectorAll<HTMLElement>('[data-docloop="decision"][id]'),
    )) {
      const head = dec.querySelector('.docloop-decision__head') ?? dec;
      const bodyMount = dec.querySelector('.docloop-decision__body') ?? dec;
      const mountEl = dec.parentElement === contentRoot ? dec : bodyMount;
      next.push({
        anchor: dec.id,
        buttonHost: head,
        marginMountAfter: mountEl,
        inlineMountAfter: mountEl,
      });
    }

    const sig = next.map((t) => t.anchor).join('\0');
    this._targets = next;
    if (emitOnChange && sig !== this.lastSignature) {
      this.lastSignature = sig;
      this.ctx.emit('anchors/changed', this._targets);
    } else {
      this.lastSignature = sig;
    }
    return this._targets;
  }
}
