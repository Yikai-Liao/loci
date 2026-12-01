import type { ViewController, ViewMountContext } from "../../packages/core/src/client/view-host.ts";

interface TierSpec {
  id: "l0" | "l1" | "l2";
  path: string;
  en: { badge: string; title: string; summary: string; gate: string; example: string };
  zh: { badge: string; title: string; summary: string; gate: string; example: string };
}

const TIERS: TierSpec[] = [
  {
    id: "l0",
    path: "docs/drafts/<topic>/",
    en: {
      badge: "01 · L0 Scratch",
      title: "Live branch workbench for active exploration",
      summary: "Agents drop prototypes, traces, and hypotheses here during local dev or PR previews (DOCS_PREVIEW=1). Excluded from production.",
      gate: "loci check --merge-gate requires promoting to L2, compressing to L1, or deleting before merge.",
      example: "docs/drafts/reverb-tuning/\n├── plan.md           # Verification steps\n└── _views/Reverb.ts  # Live A/B prototype",
    },
    zh: {
      badge: "01 · L0 Scratch 草稿区",
      title: "分支开发期的自由原型与验证工作台",
      summary: "开发期随时往这里投放临时验证原型、对比曲线与假说；本地 dev 与 PR 预览实时可见，正式生产构建物理剔除。",
      gate: "合并前由 loci check --merge-gate 强制结算（晋升 L2 / 浓缩 L1 / 直接清理）。",
      example: "docs/drafts/reverb-tuning/\n├── plan.md           # 当前分支验证计划\n└── _views/Reverb.ts  # 临时交互对比原型",
    },
  },
  {
    id: "l1",
    path: "docs/decisions/",
    en: {
      badge: "02 · L1 Decisions",
      title: "Negative guardrails against resurrected shims",
      summary: "Records chosen boundaries, rejected alternatives, and deleted legacy paths (`affects`). Agents read `decisions/index.md` first.",
      gate: "Touching or recreating any governed path emits a `decision-impact` warning.",
      example: "---\nstatus: active\naffects: [src/legacy-shim.ts]\n---\n## Obsolete Boundaries\n- Deleted without shims; never reintroduce.",
    },
    zh: {
      badge: "02 · L1 决策红线",
      title: "阻止无状态 Agent 把已删旧代码接回来",
      summary: "专门沉淀否决方案与已彻底移除的旧兼容路径（affects 可指向已删除文件）；新会话 Agent 第一步必读 decisions/index.md。",
      gate: "一旦改动或重新创建受管路径，loci check 立即输出 decision-impact 告警。",
      example: "---\nstatus: active\naffects: [src/legacy-shim.ts]\n---\n## 已作废的旧行为与兼容边界\n- 已彻底移除，严禁补回兼容分支。",
    },
  },
  {
    id: "l2",
    path: "docs/ + docs/_views/",
    en: {
      badge: "03 · L2 Evergreen",
      title: "Interactive stages for humans, pure .md for agents",
      summary: "Single-owner chapters (`owns`) mount isolated UI from `_views/` via 8-line YAML contracts while serving zero-JSX `.md` twins.",
      gate: "Editing `targets` source without updating doc/view/fixture raises `target-drift`.",
      example: "```view\nid: anti-drift-trace\nkind: algorithm-trace\ncomponent: ../_views/AntiDriftTrace.ts\ntargets: [src/check.ts#checkWorkspace]\nsummary: \"Verifies hunk overlap.\"\n```",
    },
    zh: {
      badge: "03 · L2 长期双轨",
      title: "给人类交互舞台，给 Agent 零噪音纯契约",
      summary: "每项核心事实由唯一文档声明归属（owns），通过 8 行 view 契约挂载隔离组件，同时向 Agent 输出零 JSX 的 .md 孪生体。",
      gate: "业务源码变动而文档/组件/fixture 未同步更新时自动报 target-drift。",
      example: "```view\nid: anti-drift-trace\nkind: algorithm-trace\ncomponent: ../_views/AntiDriftTrace.ts\ntargets: [src/check.ts#checkWorkspace]\nsummary: \"校验差异块重叠与防漂移。\"\n```",
    },
  },
];

export function mount(stage: HTMLElement, ctx: ViewMountContext): ViewController {
  const doc = stage.ownerDocument;
  const isZh = doc.documentElement.lang?.toLowerCase().startsWith("zh");
  let activeTier: TierSpec = TIERS[0];
  let damping = 0.44;
  let tab: "tiers" | "stage" | "twin" = "tiers";

  const style = doc.createElement("style");
  style.textContent = `
    .le-root {
      font-family: var(--font-sans, system-ui, sans-serif);
      color: var(--ink, #16171a);
      display: grid;
      gap: 14px;
    }
    /* Linear-style borderless underline tabs */
    .le-nav {
      display: flex;
      flex-wrap: wrap;
      gap: 18px;
      border-bottom: 1px solid var(--border, rgba(22,23,26,0.09));
    }
    .le-tab {
      font-family: inherit;
      border: 0;
      border-bottom: 2px solid transparent;
      background: transparent;
      color: var(--muted, #70757f);
      padding: 4px 0 9px;
      margin-bottom: -1px;
      font-size: 12.5px;
      font-weight: 550;
      cursor: pointer;
      transition: color 140ms ease, border-color 140ms ease;
    }
    .le-tab:hover { color: var(--ink, #16171a); }
    .le-tab[data-active="true"] {
      color: var(--ink, #16171a);
      border-bottom-color: var(--ink, #16171a);
      font-weight: 650;
    }
    .le-body {
      transition: opacity 140ms ease, transform 140ms cubic-bezier(0.22, 1, 0.36, 1);
    }
    .le-body[data-switching="true"] {
      opacity: 0.45;
      transform: translateY(2px);
    }
    .le-pipeline {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 8px;
      margin-bottom: 14px;
    }
    .le-node {
      font-family: inherit;
      text-align: left;
      padding: 9px 11px;
      border-radius: 7px;
      border: 1px solid transparent;
      background: var(--surface-subtle, #f2f0eb);
      color: var(--ink, #16171a);
      cursor: pointer;
      transition: border-color 140ms ease, background-color 140ms ease;
    }
    .le-node:hover { border-color: var(--border-strong, rgba(22,23,26,0.16)); }
    .le-node[data-selected="true"] {
      border-color: var(--accent, #0f766e);
      background: var(--accent-soft, rgba(15,118,110,0.08));
    }
    .le-node-tag {
      display: block;
      font-family: var(--font-mono, sans-serif);
      font-size: 10.5px;
      font-weight: 600;
      color: var(--muted, #70757f);
      margin-bottom: 2px;
    }
    .le-node[data-selected="true"] .le-node-tag {
      color: var(--accent, #0f766e);
    }
    .le-node-path {
      font-family: var(--font-mono, sans-serif);
      font-size: 12px;
      font-weight: 600;
    }
    .le-split {
      display: grid;
      grid-template-columns: minmax(0, 1.05fr) minmax(0, 0.95fr);
      gap: 16px;
      padding-top: 12px;
      border-top: 1px solid var(--border, rgba(22,23,26,0.09));
    }
    .le-split h4 { margin: 0 0 6px; font-size: 14.5px; font-weight: 650; }
    .le-split p { margin: 0 0 8px; font-size: 13px; line-height: 1.6; color: var(--ink-soft, #363940); }
    .le-gate { font-size: 12.2px !important; color: var(--ink-soft, #363940) !important; opacity: 0.85; margin-bottom: 0 !important; }
    .le-pre {
      margin: 0;
      padding: 12px 14px;
      border-radius: 7px;
      background: var(--surface-subtle, #f2f0eb);
      color: var(--ink, #16171a);
      font-family: var(--font-mono, sans-serif);
      font-size: 11.5px;
      line-height: 1.58;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .le-controls {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 10px;
      font-variant-numeric: tabular-nums;
    }
    .le-slider {
      accent-color: var(--accent, #0f766e);
      cursor: pointer;
    }
    .le-wave {
      width: 100%;
      height: auto;
      display: block;
      border-radius: 7px;
      background: var(--surface-subtle, #f2f0eb);
    }
    @media (max-width: 680px) {
      .le-pipeline, .le-split { grid-template-columns: 1fr; }
    }
  `;

  const root = doc.createElement("div");
  root.className = "le-root";
  const nav = doc.createElement("div");
  nav.className = "le-nav";
  const body = doc.createElement("div");
  body.className = "le-body";
  const tabBtns = new Map<typeof tab, HTMLButtonElement>();

  const tabItems: Array<[typeof tab, string]> = isZh
    ? [
        ["tiers", "L0 → L1 → L2 记忆流转"],
        ["stage", "交互参数验证舞台"],
        ["twin", "纯 .md 与帧指针"],
      ]
    : [
        ["tiers", "L0 → L1 → L2 Compaction"],
        ["stage", "Interactive Stage"],
        ["twin", ".md Twin & Pointer"],
      ];

  for (const [id, label] of tabItems) {
    const btn = doc.createElement("button");
    btn.type = "button";
    btn.className = "le-tab";
    btn.textContent = label;
    btn.addEventListener("click", () => {
      if (tab === id) return;
      tab = id;
      animateSwap(renderBody);
    }, { signal: ctx.signal });
    tabBtns.set(id, btn);
    nav.appendChild(btn);
  }
  root.append(nav, body);

  const animateSwap = (fn: () => void) => {
    body.dataset.switching = "true";
    fn();
    requestAnimationFrame(() => {
      body.dataset.switching = "false";
    });
  };

  const buildWave = (d: number) => {
    const pts: string[] = [];
    for (let i = 0; i <= 56; i++) {
      const t = i / 56;
      const x = 20 + t * 520;
      const y = 64 - Math.exp(-t * (1.2 + d * 5.2)) * Math.sin(t * (38 - d * 18)) * (1 - d * 0.72) * 42;
      pts.push(`${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`);
    }
    return pts.join(" ");
  };

  const renderBody = () => {
    for (const [id, btn] of tabBtns) btn.dataset.active = String(id === tab);
    body.innerHTML = "";

    if (tab === "tiers") {
      const pipe = doc.createElement("div");
      pipe.className = "le-pipeline";
      for (const item of TIERS) {
        const copy = isZh ? item.zh : item.en;
        const btn = doc.createElement("button");
        btn.type = "button";
        btn.className = "le-node";
        btn.dataset.selected = String(activeTier.id === item.id);
        const tagSpan = doc.createElement("span");
        tagSpan.className = "le-node-tag";
        tagSpan.textContent = copy.badge;
        const pathSpan = doc.createElement("span");
        pathSpan.className = "le-node-path";
        pathSpan.textContent = item.path;
        btn.append(tagSpan, pathSpan);
        btn.addEventListener("click", () => {
          if (activeTier.id === item.id) return;
          activeTier = item;
          animateSwap(renderBody);
        }, { signal: ctx.signal });
        pipe.appendChild(btn);
      }

      const copy = isZh ? activeTier.zh : activeTier.en;
      const split = doc.createElement("div");
      split.className = "le-split";
      const left = doc.createElement("div");
      const h4 = doc.createElement("h4");
      h4.textContent = copy.title;
      const p1 = doc.createElement("p");
      p1.textContent = copy.summary;
      const p2 = doc.createElement("p");
      p2.className = "le-gate";
      p2.textContent = copy.gate;
      left.append(h4, p1, p2);

      const pre = doc.createElement("pre");
      pre.className = "le-pre";
      pre.textContent = copy.example;
      split.append(left, pre);
      body.append(pipe, split);
    } else if (tab === "stage") {
      const controls = doc.createElement("div");
      controls.className = "le-controls";
      const label = doc.createElement("span");
      label.style.fontSize = "13px";
      const updateLabel = () => {
        label.textContent = isZh
          ? `拖动阻尼系数对比尾音衰减 · damping = ${damping.toFixed(2)}`
          : `Scrub damping coefficient · damping = ${damping.toFixed(2)}`;
      };
      updateLabel();
      const slider = doc.createElement("input");
      slider.type = "range";
      slider.className = "le-slider";
      slider.min = "0.10";
      slider.max = "0.86";
      slider.step = "0.02";
      slider.value = String(damping);

      const svgNS = "http://www.w3.org/2000/svg";
      const svg = doc.createElementNS(svgNS, "svg");
      svg.setAttribute("viewBox", "0 0 560 128");
      svg.setAttribute("class", "le-wave");
      const baseLine = doc.createElementNS(svgNS, "line");
      baseLine.setAttribute("x1", "20");
      baseLine.setAttribute("y1", "64");
      baseLine.setAttribute("x2", "540");
      baseLine.setAttribute("y2", "64");
      baseLine.setAttribute("stroke", "currentColor");
      baseLine.setAttribute("stroke-opacity", "0.15");
      baseLine.setAttribute("stroke-dasharray", "4 4");
      const refPath = doc.createElementNS(svgNS, "path");
      refPath.setAttribute("d", buildWave(0.14));
      refPath.setAttribute("fill", "none");
      refPath.setAttribute("stroke", "currentColor");
      refPath.setAttribute("stroke-opacity", "0.22");
      refPath.setAttribute("stroke-width", "1.4");
      const livePath = doc.createElementNS(svgNS, "path");
      livePath.setAttribute("d", buildWave(damping));
      livePath.setAttribute("fill", "none");
      livePath.setAttribute("stroke", "#0f766e");
      livePath.setAttribute("stroke-width", "2.2");
      svg.append(baseLine, refPath, livePath);

      slider.addEventListener("input", () => {
        damping = Number(slider.value);
        updateLabel();
        livePath.setAttribute("d", buildWave(damping));
      }, { signal: ctx.signal });
      controls.append(label, slider);
      body.append(controls, svg);
    } else {
      const split = doc.createElement("div");
      split.className = "le-split";
      const twinPre = doc.createElement("pre");
      twinPre.className = "le-pre";
      twinPre.textContent = [
        "# Agent .md Twin (0 JSX)",
        "```view",
        "id: dual-track-lens",
        "kind: interactive",
        "component: ./docs/_views/DualTrackInspector.ts",
        "targets:",
        "  - packages/core/src/markdown.ts#renderAgentMarkdown",
        "```",
      ].join("\n");
      const ptrPre = doc.createElement("pre");
      ptrPre.className = "le-pre";
      ptrPre.textContent = [
        "[Loci Context Pointer]",
        "doc: README.md",
        "view: dual-track-lens (./docs/_views/DualTrackInspector.ts)",
        `state: ${JSON.stringify({ tab, tier: activeTier.id, damping: Number(damping.toFixed(2)) })}`,
      ].join("\n");
      split.append(twinPre, ptrPre);
      body.appendChild(split);
    }
  };

  renderBody();
  stage.append(style, root);
  ctx.onDispose(() => {
    style.remove();
    root.remove();
  });

  return {
    snapshot: () => ({
      tab,
      selectedTier: activeTier.id,
      damping: Number(damping.toFixed(2)),
    }),
  };
}
