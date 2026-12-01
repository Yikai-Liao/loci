/**
 * Interactive four-scenario trace demonstrating `loci check` merge-base hunk matching,
 * companion co-updates, and `L1` `decision-impact` detection.
 */

import type { ViewController, ViewMountContext } from "../../packages/core/src/client/view-host.ts";

interface DriftScenario {
  id: string;
  title: string;
  diffRef: string;
  touchedFile: string;
  targetAnchor: string;
  companionsUpdated: string[];
  verdict: "clean" | "target-drift" | "decision-impact";
  explanation: string;
}

interface DriftFixture {
  scenarios: DriftScenario[];
}

/**
 * Mounts the anti-drift scenario explorer into `stage`, binding DOM cleanup to `ctx.onDispose`,
 * button listeners to `ctx.signal`, and scrolly / `[Loci Context Pointer]` hooks via `ViewController`.
 */
export function mount(
  stage: HTMLElement,
  ctx: ViewMountContext<Record<string, unknown>, DriftFixture>,
): ViewController {
  const scenarios = ctx.fixture?.scenarios ?? [];
  let index = Math.max(0, Math.min(scenarios.length - 1, ctx.step ?? 0));

  const doc = stage.ownerDocument;
  const style = doc.createElement("style");
  style.textContent = `
    .trace-card {
      font-family: ui-sans-serif, system-ui, sans-serif;
      border: 1px solid #d4d4d8;
      border-radius: 10px;
      padding: 16px;
      background: #fafafa;
      color: #18181b;
    }
    .trace-tabs {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-bottom: 14px;
    }
    .trace-tab {
      border: 1px solid #d4d4d8;
      background: #ffffff;
      color: #3f3f46;
      border-radius: 6px;
      padding: 5px 10px;
      font-size: 12px;
      cursor: pointer;
    }
    .trace-tab[data-active="true"] {
      background: #18181b;
      color: #ffffff;
      border-color: #18181b;
    }
    .trace-grid {
      display: grid;
      grid-template-columns: 130px 1fr;
      gap: 6px 12px;
      font-size: 13px;
      margin-bottom: 12px;
    }
    .trace-key {
      color: #71717a;
      font-weight: 500;
    }
    .trace-code {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
    }
    .trace-badge {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 600;
    }
    .trace-badge[data-verdict="clean"] { background: #dcfce7; color: #166534; }
    .trace-badge[data-verdict="target-drift"] { background: #fef3c7; color: #92400e; }
    .trace-badge[data-verdict="decision-impact"] { background: #fee2e2; color: #991b1b; }
    .trace-note {
      margin: 0;
      padding-top: 10px;
      border-top: 1px solid #e4e4e7;
      font-size: 13px;
      line-height: 1.5;
      color: #3f3f46;
    }
  `;

  const root = doc.createElement("div");
  root.className = "trace-card";
  stage.append(style, root);
  ctx.onDispose(() => {
    style.remove();
    root.remove();
  });

  const render = () => {
    const cur = scenarios[index];
    if (!cur) {
      root.textContent = "No scenarios loaded.";
      return;
    }
    root.innerHTML = "";

    const tabs = doc.createElement("div");
    tabs.className = "trace-tabs";
    scenarios.forEach((item, idx) => {
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "trace-tab";
      btn.dataset.active = String(idx === index);
      btn.textContent = `Step ${idx + 1}`;
      btn.addEventListener("click", () => {
        index = idx;
        render();
      }, { signal: ctx.signal });
      tabs.appendChild(btn);
    });

    const grid = doc.createElement("div");
    grid.className = "trace-grid";
    const rows: Array<[string, string, boolean?]> = [
      ["Scenario", cur.title],
      ["Diff Baseline", cur.diffRef, true],
      ["Touched Path", cur.touchedFile, true],
      ["Governed Anchor", cur.targetAnchor, true],
      ["Companions", cur.companionsUpdated.length ? cur.companionsUpdated.join(", ") : "(none)", true],
    ];
    for (const [label, value, mono] of rows) {
      const k = doc.createElement("div");
      k.className = "trace-key";
      k.textContent = label;
      const v = doc.createElement("div");
      if (mono) v.className = "trace-code";
      v.textContent = value;
      grid.append(k, v);
    }

    const verdictKey = doc.createElement("div");
    verdictKey.className = "trace-key";
    verdictKey.textContent = "Check Outcome";
    const verdictVal = doc.createElement("div");
    const badge = doc.createElement("span");
    badge.className = "trace-badge";
    badge.dataset.verdict = cur.verdict;
    badge.textContent = cur.verdict;
    verdictVal.appendChild(badge);
    grid.append(verdictKey, verdictVal);

    const note = doc.createElement("p");
    note.className = "trace-note";
    note.textContent = cur.explanation;

    root.append(tabs, grid, note);
  };

  render();

  return {
    updateStep(nextStep) {
      if (nextStep >= 0 && nextStep < scenarios.length) {
        index = nextStep;
        render();
      }
    },
    snapshot() {
      const cur = scenarios[index];
      return cur
        ? { scenarioId: cur.id, verdict: cur.verdict, targetAnchor: cur.targetAnchor }
        : {};
    },
  };
}
