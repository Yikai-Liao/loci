/**
 * Zero-dependency Web Component runtime for `<doc-figure>` islands and
 * pure-Markdown `[data-doc-scrolly]` scroll-driven stages.
 *
 * Consuming repositories register their own interactive visuals (pure SVG,
 * Rough.js, GSAP, WASM replays, Canvas, React, Preact, Motion Canvas, etc.)
 * via `defineFigures({ "my-figure": () => import("./my-figure") })`.
 *
 * Invariants:
 * - Framework-agnostic: mounts any widget implementing `{ mount(el, props) }`.
 * - Lazy-loaded via IntersectionObserver so off-screen WASM/GSAP bundles never block first paint.
 * - Optional scrollytelling controller `{ updateStep(i), destroy() }` automatically receives
 *   scroll/click beat changes from `[data-doc-scrolly]` without per-figure boilerplate.
 */

export type FigureCleanup = () => void;

export interface FigureController {
  updateStep?: (stepIndex: number) => void;
  destroy?: () => void;
}

export type FigureMountResult = void | FigureCleanup | FigureController;

export interface FigureModule {
  mount: (
    container: HTMLElement,
    props: Record<string, unknown>,
  ) => FigureMountResult | Promise<FigureMountResult>;
}

export type FigureLoader = () => Promise<FigureModule>;

export type FigureRegistry = Record<string, FigureLoader>;

interface DocFigureHost extends HTMLElement {
  setStep?: (index: number) => void;
}

function bindScrollySections(): void {
  const sections = document.querySelectorAll<HTMLElement>("[data-doc-scrolly]");
  sections.forEach((section) => {
    if (section.dataset.scrollyBound === "true") return;
    section.dataset.scrollyBound = "true";

    const target = section.querySelector<DocFigureHost>("doc-figure[data-scrolly-target]");
    const steps = Array.from(section.querySelectorAll<HTMLElement>("[data-scrolly-step]"));
    if (!target || steps.length === 0) return;

    let currentStep = 0;

    const activate = (index: number) => {
      if (index < 0 || index >= steps.length) return;
      currentStep = index;
      steps.forEach((stepEl, i) => {
        stepEl.dataset.active = i === index ? "true" : "false";
      });
      if (typeof target.setStep === "function") {
        target.setStep(index);
      } else {
        target.dataset.pendingStep = String(index);
      }
    };

    // Click or keyboard jump lets readers tap any beat directly
    steps.forEach((stepEl, i) => {
      stepEl.addEventListener("click", (ev) => {
        if ((ev.target as HTMLElement | null)?.closest("a")) return;
        activate(i);
      });
      stepEl.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          activate(i);
        }
      });
    });

    if ("IntersectionObserver" in window) {
      const visible = new Map<number, number>();
      const observer = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            const idx = Number((entry.target as HTMLElement).dataset.scrollyStep ?? -1);
            if (idx < 0) return;
            if (entry.isIntersecting) {
              visible.set(idx, entry.intersectionRatio);
            } else {
              visible.delete(idx);
            }
          });
          if (visible.size > 0) {
            let bestIdx = currentStep;
            let bestRatio = -1;
            for (const [idx, ratio] of visible.entries()) {
              if (ratio > bestRatio) {
                bestRatio = ratio;
                bestIdx = idx;
              }
            }
            if (bestIdx !== currentStep) {
              activate(bestIdx);
            }
          }
        },
        { rootMargin: "-22% 0px -42% 0px", threshold: [0.15, 0.4, 0.7] },
      );
      steps.forEach((stepEl) => observer.observe(stepEl));
    }

    activate(0);
  });
}

function bindSortableTables(): void {
  document.querySelectorAll<HTMLTableElement>('table[data-table-sortable="true"]').forEach((table) => {
    if (table.dataset.sortBound === "true") return;
    table.dataset.sortBound = "true";
    const tbody = table.querySelector("tbody");
    if (!tbody) return;
    const ths = Array.from(table.querySelectorAll<HTMLTableCellElement>("thead th[data-sort-col]"));
    ths.forEach((th) => {
      const col = Number(th.dataset.sortCol ?? -1);
      if (col < 0) return;
      const runSort = () => {
        const nextDir = th.dataset.sortDir === "asc" ? "desc" : "asc";
        ths.forEach((h) => delete h.dataset.sortDir);
        th.dataset.sortDir = nextDir;

        const rows = Array.from(tbody.querySelectorAll("tr"));
        rows.sort((a, b) => {
          const ca = a.children[col] as HTMLElement | undefined;
          const cb = b.children[col] as HTMLElement | undefined;
          const na = ca?.dataset.sortValue !== undefined ? Number(ca.dataset.sortValue) : NaN;
          const nb = cb?.dataset.sortValue !== undefined ? Number(cb.dataset.sortValue) : NaN;
          let cmp = 0;
          if (Number.isFinite(na) && Number.isFinite(nb)) {
            cmp = na - nb;
          } else {
            cmp = (ca?.textContent ?? "").trim().localeCompare((cb?.textContent ?? "").trim(), undefined, {
              numeric: true,
            });
          }
          return nextDir === "asc" ? cmp : -cmp;
        });
        rows.forEach((r) => tbody.appendChild(r));
      };
      th.addEventListener("click", runSort);
      th.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          runSort();
        }
      });
    });
  });
}

export function defineFigures(registry: FigureRegistry): void {
  if (typeof window === "undefined") return;

  if (!customElements.get("doc-figure")) {
    class DocFigureElement extends HTMLElement implements DocFigureHost {
      private cleanup: FigureCleanup | null = null;
      private stepHandler: ((index: number) => void) | null = null;
      private observer: IntersectionObserver | null = null;
      private mounted = false;
      private activeStep: number | null = null;

      setStep(index: number): void {
        this.activeStep = index;
        this.dataset.activeStep = String(index);
        if (this.stepHandler) {
          this.stepHandler(index);
        }
      }

      connectedCallback(): void {
        if (this.mounted) return;
        if ("IntersectionObserver" in window) {
          this.observer = new IntersectionObserver(
            (entries) => {
              if (entries.some((e) => e.isIntersecting)) {
                this.observer?.disconnect();
                this.observer = null;
                void this.hydrate();
              }
            },
            { rootMargin: "240px 0px" },
          );
          this.observer.observe(this);
        } else {
          void this.hydrate();
        }
      }

      disconnectedCallback(): void {
        this.observer?.disconnect();
        this.observer = null;
        if (this.cleanup) {
          this.cleanup();
          this.cleanup = null;
        }
        this.stepHandler = null;
        this.mounted = false;
      }

      private async hydrate(): Promise<void> {
        if (this.mounted) return;
        this.mounted = true;

        const name = this.getAttribute("name") ?? "";
        const rawProps = this.getAttribute("data-props") ?? "{}";
        const loader = registry[name];
        if (!loader) {
          this.innerHTML = `<div data-doc-figure-error="missing">Unknown figure: <code>${name}</code></div>`;
          return;
        }

        let props: Record<string, unknown> = {};
        try {
          props = JSON.parse(rawProps) as Record<string, unknown>;
        } catch {
          props = {};
        }

        try {
          const mod = await loader();
          const result = await mod.mount(this, props);
          if (typeof result === "function") {
            this.cleanup = result;
          } else if (result && typeof result === "object") {
            this.cleanup = result.destroy ?? null;
            this.stepHandler = result.updateStep ?? null;
          }

          // Deliver initial or queued scrolly step right after mount
          const queued =
            this.activeStep ??
            (this.dataset.pendingStep !== undefined ? Number(this.dataset.pendingStep) : null);
          if (queued !== null && Number.isFinite(queued) && this.stepHandler) {
            this.stepHandler(queued);
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          this.innerHTML = `<div data-doc-figure-error="runtime">Figure <code>${name}</code> failed to render: ${msg}</div>`;
          console.error(`[@loci/core] Figure "${name}" failed:`, err);
        }
      }
    }

    customElements.define("doc-figure", DocFigureElement);
  }

  const bindAll = () => {
    bindScrollySections();
    bindSortableTables();
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bindAll, { once: true });
  } else {
    bindAll();
  }
}
