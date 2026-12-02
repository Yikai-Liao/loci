// @vitest-environment happy-dom
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearRegisteredProjectComponentsForTests,
  getComponentFiber,
  marginNotesPlugin,
  mountDocloopHost,
  registerProjectComponents,
} from '../src/client/index.js';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const SRC_DIR = path.resolve(TEST_DIR, '../src');

function flushAsync(ms = 10): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildTestPageDom(mode: 'dev' | 'static' = 'dev'): void {
  document.body.innerHTML = `
    <div class="sl-banner">Draft banner</div>
    <main>
      <div class="sl-markdown-content">
        <div class="sl-heading-wrapper"><h2 id="sec-a">Section A</h2></div>
        <p id="quote-para">Stateless signed token quote sample text for selection.</p>
        <docloop-ask class="docloop-block docloop-ask" data-docloop="ask" data-ask-id="q1" id="q1">
          <div class="docloop-ask__body">
            <ul>
              <li>(推荐) Option One</li>
              <li>Option Two</li>
            </ul>
          </div>
        </docloop-ask>
        <docloop-embed
          class="docloop-block docloop-embed"
          data-docloop="embed"
          data-src="about:blank"
          data-height="240"
          data-caps="theme"
        >
          <div class="docloop-embed__bar">
            <a class="docloop-embed__open" href="about:blank">↗</a>
          </div>
          <iframe class="docloop-embed__frame" height="240" sandbox="allow-scripts"></iframe>
        </docloop-embed>
      </div>
    </main>
    <script type="application/json" id="docloop-page-data">${JSON.stringify({
      docId: 'design/sample',
      status: 'draft',
      mode,
      locale: 'zh-CN',
      baseUrl: '/',
      dashboardRoute: '/docloop/',
      anchors: ['sec-a', 'q1'],
      threads: [],
    })}</script>
  `;
}

function instrumentDomLifecycle() {
  let activeObservers = 0;
  let totalCreatedObservers = 0;
  const NativeObserver = globalThis.MutationObserver;

  class TrackedMutationObserver extends NativeObserver {
    private observing = false;

    constructor(cb: MutationCallback) {
      super(cb);
      totalCreatedObservers += 1;
    }

    override observe(target: Node, options?: MutationObserverInit): void {
      if (!this.observing) {
        this.observing = true;
        activeObservers += 1;
      }
      super.observe(target, options);
    }

    override disconnect(): void {
      if (this.observing) {
        this.observing = false;
        activeObservers -= 1;
      }
      super.disconnect();
    }
  }

  globalThis.MutationObserver = TrackedMutationObserver as typeof MutationObserver;

  const trackTarget = (target: EventTarget) => {
    const origAdd = target.addEventListener.bind(target);
    const origRem = target.removeEventListener.bind(target);
    const active = new Map<string, Set<EventListenerOrEventListenerObject>>();

    target.addEventListener = function (
      type: string,
      listener: EventListenerOrEventListenerObject | null,
      options?: boolean | AddEventListenerOptions,
    ) {
      if (listener) {
        let set = active.get(type);
        if (!set) {
          set = new Set();
          active.set(type, set);
        }
        set.add(listener);
      }
      return origAdd(type, listener, options);
    };

    target.removeEventListener = function (
      type: string,
      listener: EventListenerOrEventListenerObject | null,
      options?: boolean | EventListenerOptions,
    ) {
      if (listener) {
        active.get(type)?.delete(listener);
      }
      return origRem(type, listener, options);
    };

    return {
      count: () => Array.from(active.values()).reduce((sum, s) => sum + s.size, 0),
      restore: () => {
        target.addEventListener = origAdd;
        target.removeEventListener = origRem;
      },
    };
  };

  const winTrack = trackTarget(window);
  const docTrack = trackTarget(document);

  return {
    snapshot: () => ({
      windowListeners: winTrack.count(),
      documentListeners: docTrack.count(),
      activeObservers,
      totalCreatedObservers,
    }),
    restore: () => {
      globalThis.MutationObserver = NativeObserver;
      winTrack.restore();
      docTrack.restore();
    },
  };
}

describe('ITEM G cordis host runtime & component lifecycle', () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
    clearRegisteredProjectComponentsForTests();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('disposes root and single plugin fibers cleanly, removing all listeners, observers, and DOM nodes', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ threads: [] }),
      })),
    );
    buildTestPageDom('dev');

    const tracker = instrumentDomLifecycle();
    cleanups.push(() => tracker.restore());
    const before = tracker.snapshot();

    const host = await mountDocloopHost();
    cleanups.push(() => host.dispose());
    await flushAsync();

    // Active DOM mounts exist
    expect(document.querySelectorAll('.docloop-anchor-trigger').length).toBe(1);
    expect(document.querySelectorAll('.docloop-threads[data-anchor-threads]').length).toBe(1);
    expect(document.querySelectorAll('docloop-ask .docloop-threads').length).toBe(1);
    expect(document.querySelectorAll('.docloop-banner-trigger').length).toBe(1);
    expect(document.querySelectorAll('.docloop-panel-drawer').length).toBe(1);
    expect(document.querySelectorAll('.docloop-ask__controls').length).toBe(1);
    expect(document.querySelectorAll('.docloop-embed__expand').length).toBe(1);
    const askList = document.querySelector<HTMLElement>('docloop-ask ul')!;
    expect(askList.hidden).toBe(true);

    // Open a composer too and verify disposal removes it cleanly
    document.querySelector<HTMLButtonElement>('.docloop-anchor-trigger')!.click();
    expect(document.querySelectorAll('.docloop-composer').length).toBe(1);

    const during = tracker.snapshot();
    expect(during.activeObservers).toBeGreaterThan(before.activeObservers);

    // Dispose entire host fiber
    await host.dispose();
    await flushAsync();

    const after = tracker.snapshot();
    expect(after.windowListeners).toBe(before.windowListeners);
    expect(after.documentListeners).toBe(before.documentListeners);
    expect(after.activeObservers).toBe(before.activeObservers);

    expect(document.querySelectorAll('.docloop-anchor-trigger').length).toBe(0);
    expect(document.querySelectorAll('.docloop-threads').length).toBe(0);
    expect(document.querySelectorAll('.docloop-composer').length).toBe(0);
    expect(document.querySelectorAll('.docloop-banner-trigger').length).toBe(0);
    expect(document.querySelectorAll('.docloop-panel-drawer').length).toBe(0);
    expect(document.querySelectorAll('.docloop-ask__controls').length).toBe(0);
    expect(document.querySelectorAll('.docloop-embed__expand').length).toBe(0);
    expect(askList.hidden).toBe(false);

    // Also test disposing a single plugin fiber leaves other plugins intact while unwinding its own DOM
    const host2 = await mountDocloopHost();
    cleanups.push(() => host2.dispose());
    await flushAsync();
    const notesRt = host2.ctx.registry.get(marginNotesPlugin);
    const notesFiber = notesRt ? [...notesRt.fibers][0] : undefined;
    expect(notesFiber).toBeTruthy();
    await notesFiber!.dispose();
    await flushAsync();
    expect(document.querySelectorAll('.docloop-anchor-trigger').length).toBe(0);
    expect(document.querySelectorAll('.docloop-banner-trigger').length).toBe(1);
  });

  it('simulated HMR re-apply yields zero duplicate margin notes, triggers, or drawers', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ threads: [] }),
      })),
    );
    buildTestPageDom('dev');

    const host1 = await mountDocloopHost();
    await flushAsync();
    const host2 = await host1.reapply();
    await flushAsync();
    const host3 = await host2.reapply();
    cleanups.push(() => host3.dispose());
    await flushAsync();

    expect(document.querySelectorAll('.docloop-anchor-trigger').length).toBe(1);
    expect(document.querySelectorAll('.docloop-threads[data-anchor-threads]').length).toBe(1);
    expect(document.querySelectorAll('docloop-ask .docloop-threads').length).toBe(1);
    expect(document.querySelectorAll('.docloop-banner-trigger').length).toBe(1);
    expect(document.querySelectorAll('.docloop-panel-drawer').length).toBe(1);
    expect(document.querySelectorAll('.docloop-ask__controls').length).toBe(1);
  });

  it('isolates undeclared services for project components and disposes the component fiber on DOM removal', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ threads: [] }),
      })),
    );
    buildTestPageDom('static');

    let sawTheme = false;
    let feedbackIsolated = false;
    let feedbackThrowsOnAccess = false;
    let cleanupCalled = false;

    registerProjectComponents([
      {
        tag: 'docloop-x-metric',
        load: async () => ({
          default: {
            name: 'metric',
            inject: ['theme'],
            apply(ctx, { el, attrs, label }) {
              sawTheme = typeof ctx.theme.current() === 'string';
              feedbackIsolated = ctx.get('feedback') === undefined;
              try {
                void (ctx as unknown as { feedback: unknown }).feedback;
              } catch {
                feedbackThrowsOnAccess = true;
              }
              return ctx.effect(() => {
                el.dataset.upgraded = 'true';
                el.dataset.seenLabel = label;
                el.dataset.seenTone = attrs.tone ?? '';
                return () => {
                  cleanupCalled = true;
                  delete el.dataset.upgraded;
                };
              });
            },
          },
        }),
      },
    ]);

    const host = await mountDocloopHost();
    cleanups.push(() => host.dispose());
    await flushAsync();

    const compEl = document.createElement('docloop-x-metric');
    compEl.setAttribute('data-attr-tone', 'ok');
    compEl.innerHTML = '<header><span class="docloop-x__label">Latency</span></header>';
    document.querySelector('.sl-markdown-content')!.appendChild(compEl);

    await flushAsync(30);

    expect(sawTheme).toBe(true);
    expect(feedbackIsolated).toBe(true);
    expect(feedbackThrowsOnAccess).toBe(true);
    expect(compEl.dataset.upgraded).toBe('true');
    expect(compEl.dataset.seenLabel).toBe('Latency');
    expect(compEl.dataset.seenTone).toBe('ok');

    const fiber = getComponentFiber(compEl);
    expect(fiber).toBeTruthy();
    expect(fiber!.uid).not.toBeNull();

    // Removing the element from DOM automatically disposes its component fiber
    compEl.remove();
    await flushAsync(30);

    expect(cleanupCalled).toBe(true);
    expect(compEl.dataset.upgraded).toBeUndefined();
    expect(fiber!.uid).toBeNull();
  });

  it('enriches feedback.submit() via feedback/before-submit waterfall with selection quote and stance', async () => {
    const postedBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === 'POST') {
          const parsed = JSON.parse(String(init.body)) as Record<string, unknown>;
          postedBodies.push(parsed);
          return {
            ok: true,
            json: async () => ({
              folded: {
                threads: [
                  {
                    id: 'fb_test_1',
                    ts: '2026-12-02T00:00:00Z',
                    doc: 'design/sample',
                    anchor: parsed.anchor,
                    kind: parsed.kind,
                    stance: parsed.stance,
                    quote: parsed.quote,
                    text: parsed.text,
                    author: 'reviewer',
                    status: 'open',
                    orphaned: false,
                  },
                ],
              },
            }),
          };
        }
        return {
          ok: true,
          json: async () => ({ threads: [] }),
        };
      }),
    );

    buildTestPageDom('dev');
    const host = await mountDocloopHost();
    cleanups.push(() => host.dispose());
    await flushAsync();

    // Mock active DOM selection inside .sl-markdown-content
    const quoteNode = document.getElementById('quote-para')!.firstChild!;
    vi.spyOn(window, 'getSelection').mockReturnValue({
      isCollapsed: false,
      anchorNode: quoteNode,
      toString: () => 'Stateless signed token quote',
    } as unknown as Selection);

    await host.ctx.feedback.submit({
      anchor: 'sec-a',
      kind: 'comment',
      stance: 'need-proof',
      text: '',
    });

    expect(postedBodies).toHaveLength(1);
    expect(postedBodies[0].stance).toBe('need-proof');
    expect(postedBodies[0].quote).toBe('Stateless signed token quote');
    expect(host.ctx.feedback.threads).toHaveLength(1);
    expect(host.ctx.feedback.threads[0].stance).toBe('need-proof');
  });

  it('keeps @deepseek-ai/cordis and comlink strictly isolated from server/build/CLI source modules', async () => {
    const serverFiles = [
      'vocabulary.ts',
      'remark.ts',
      'doc-model.ts',
      'project.ts',
      'feedback.ts',
      'check.ts',
      'promote.ts',
      'context.ts',
      'integration.ts',
      'cli.ts',
      'loaders.ts',
      'route-middleware.ts',
      'schema.ts',
      'reference.ts',
      'code-ref.ts',
      'theme-contract.ts',
    ];
    for (const file of serverFiles) {
      const src = await fs.readFile(path.join(SRC_DIR, file), 'utf8');
      expect(src).not.toContain('cordis');
      expect(src).not.toContain('comlink');
    }
  });
});
