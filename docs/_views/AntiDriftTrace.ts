import type { ViewController, ViewMountContext } from "../../packages/core/src/client/view-host.ts";

interface DriftScenario {
  id: string;
  title: string;
  titleZh?: string;
  diffRef: string;
  touchedFile: string;
  targetAnchor: string;
  hunkSpan: [number, number];
  targetSpan: [number, number];
  companionsUpdated: string[];
  verdict: "clean" | "target-drift" | "decision-impact";
  explanation: string;
  explanationZh?: string;
}

interface DriftFixture {
  scenarios: DriftScenario[];
}

export function mount(
  stage: HTMLElement,
  ctx: ViewMountContext<Record<string, unknown>, DriftFixture>,
): ViewController {
  const scenarios = ctx.fixture?.scenarios ?? [];
  let index = Math.max(0, Math.min(scenarios.length - 1, ctx.step ?? 0));

  const doc = stage.ownerDocument;
  const isZh = doc.documentElement.lang?.toLowerCase().startsWith("zh");
  const style = doc.createElement("style");
  style.textContent = `
    .tr-root {
      font-family: var(--font-sans, system-ui, sans-serif);
      color: var(--ink, #16171a);
      display: grid;
      gap: 14px;
    }
    .tr-tabs {
      display: flex;
      gap: 16px;
      border-bottom: 1px solid var(--border, rgba(22,23,26,0.09));
    }
    .tr-tab {
      font-family: inherit;
      border: 0;
      border-bottom: 2px solid transparent;
      background: transparent;
      color: var(--muted, #70757f);
      padding: 2px 0 8px;
      margin-bottom: -1px;
      font-size: 12px;
      font-weight: 550;
      cursor: pointer;
      transition: color 140ms ease, border-color 140ms ease;
    }
    .tr-tab:hover { color: var(--ink, #16171a); }
    .tr-tab[data-active="true"] {
      color: var(--ink, #16171a);
      border-bottom-color: var(--ink, #16171a);
      font-weight: 650;
    }
    .tr-bar-legend {
      display: flex;
      justify-content: space-between;
      font-family: var(--font-mono, sans-serif);
      font-variant-numeric: tabular-nums;
      font-size: 11px;
      color: var(--muted, #70757f);
      margin-bottom: 6px;
    }
    .tr-track {
      position: relative;
      height: 14px;
      border-radius: 4px;
      background: var(--surface-subtle, #f2f0eb);
      overflow: hidden;
    }
    .tr-span-target {
      position: absolute;
      top: 1px;
      bottom: 1px;
      background: var(--accent-soft, rgba(15, 118, 110, 0.14));
      border: 1px solid var(--accent, #0f766e);
      border-radius: 3px;
      transition: left 200ms cubic-bezier(0.22, 1, 0.36, 1), width 200ms cubic-bezier(0.22, 1, 0.36, 1);
    }
    .tr-span-hunk {
      position: absolute;
      top: 3px;
      bottom: 3px;
      background: var(--danger, #be123c);
      opacity: 0.72;
      border-radius: 2px;
      transition: left 200ms cubic-bezier(0.22, 1, 0.36, 1), width 200ms cubic-bezier(0.22, 1, 0.36, 1);
    }
    .tr-grid {
      display: grid;
      grid-template-columns: 76px 1fr;
      gap: 6px 12px;
      font-size: 12.8px;
      line-height: 1.5;
    }
    .tr-key { color: var(--muted, #70757f); font-size: 12px; }
    .tr-code { font-family: var(--font-mono, sans-serif); font-size: 12px; }
    .tr-badge {
      font-family: var(--font-mono, sans-serif);
      font-size: 12px;
      font-weight: 650;
    }
    .tr-badge[data-verdict="clean"] { color: var(--accent, #0f766e); }
    .tr-badge[data-verdict="target-drift"] { color: var(--warn, #b45309); }
    .tr-badge[data-verdict="decision-impact"] { color: var(--danger, #be123c); }
    .tr-note {
      margin: 0;
      padding-top: 10px;
      border-top: 1px solid var(--border, rgba(22,23,26,0.09));
      font-size: 13px;
      line-height: 1.58;
      color: var(--ink-soft, #363940);
    }
  `;

  const root = doc.createElement("div");
  root.className = "tr-root";
  const tabs = doc.createElement("div");
  tabs.className = "tr-tabs";
  const tabBtns: HTMLButtonElement[] = [];

  scenarios.forEach((_, idx) => {
    const btn = doc.createElement("button");
    btn.type = "button";
    btn.className = "tr-tab";
    btn.textContent = isZh ? `0${idx + 1}` : `0${idx + 1}`;
    btn.addEventListener("click", () => {
      if (index === idx) return;
      index = idx;
      syncUI();
    }, { signal: ctx.signal });
    tabBtns.push(btn);
    tabs.appendChild(btn);
  });

  const barWrap = doc.createElement("div");
  const legend = doc.createElement("div");
  legend.className = "tr-bar-legend";
  const legLeft = doc.createElement("span");
  const legRight = doc.createElement("span");
  legend.append(legLeft, legRight);
  const track = doc.createElement("div");
  track.className = "tr-track";
  const spanTarget = doc.createElement("div");
  spanTarget.className = "tr-span-target";
  const spanHunk = doc.createElement("div");
  spanHunk.className = "tr-span-hunk";
  track.append(spanTarget, spanHunk);
  barWrap.append(legend, track);

  const grid = doc.createElement("div");
  grid.className = "tr-grid";
  const mkRow = (label: string, mono = false) => {
    const k = doc.createElement("div");
    k.className = "tr-key";
    k.textContent = label;
    const v = doc.createElement("div");
    if (mono) v.className = "tr-code";
    grid.append(k, v);
    return v;
  };
  const vScene = mkRow(isZh ? "场景" : "Case");
  const vBase = mkRow(isZh ? "基线" : "Base", true);
  const vFile = mkRow(isZh ? "改动" : "Diff", true);
  const vAnchor = mkRow(isZh ? "锚点" : "Target", true);
  const vComp = mkRow(isZh ? "伴随" : "Paired", true);
  const vVerdictWrap = mkRow(isZh ? "结论" : "Result");
  const badge = doc.createElement("span");
  badge.className = "tr-badge";
  vVerdictWrap.appendChild(badge);

  const note = doc.createElement("p");
  note.className = "tr-note";
  root.append(tabs, barWrap, grid, note);

  const syncUI = () => {
    const cur = scenarios[index];
    if (!cur) return;
    tabBtns.forEach((b, i) => (b.dataset.active = String(i === index)));
    const [tStart, tEnd] = cur.targetSpan ?? [18, 42];
    const [hStart, hEnd] = cur.hunkSpan ?? [24, 31];
    legLeft.textContent = isZh ? `L1–L60 · 锚点 L${tStart}–L${tEnd}` : `L1–L60 · target L${tStart}–L${tEnd}`;
    legRight.textContent = isZh ? `差异 L${hStart}–L${hEnd}` : `hunk L${hStart}–L${hEnd}`;
    spanTarget.style.left = `${((tStart - 1) / 60) * 100}%`;
    spanTarget.style.width = `${((tEnd - tStart + 1) / 60) * 100}%`;
    spanHunk.style.left = `${((hStart - 1) / 60) * 100}%`;
    spanHunk.style.width = `${Math.max(3, ((hEnd - hStart + 1) / 60) * 100)}%`;

    vScene.textContent = (isZh && cur.titleZh) || cur.title;
    vBase.textContent = cur.diffRef;
    vFile.textContent = cur.touchedFile;
    vAnchor.textContent = cur.targetAnchor;
    vComp.textContent = cur.companionsUpdated.length ? cur.companionsUpdated.join(", ") : "—";
    badge.dataset.verdict = cur.verdict;
    badge.textContent = cur.verdict;
    note.textContent = (isZh && cur.explanationZh) || cur.explanation;
  };

  syncUI();
  stage.append(style, root);
  ctx.onDispose(() => {
    style.remove();
    root.remove();
  });

  return {
    updateStep(nextStep) {
      if (nextStep >= 0 && nextStep < scenarios.length && nextStep !== index) {
        index = nextStep;
        syncUI();
      }
    },
    snapshot() {
      const cur = scenarios[index];
      return cur ? { scenarioId: cur.id, verdict: cur.verdict, targetAnchor: cur.targetAnchor } : {};
    },
  };
}
