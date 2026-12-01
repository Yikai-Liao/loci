import type { ViewController, ViewMountContext } from "../../packages/core/src/client/view-host.ts";

interface Preset {
  id: "ringing" | "tuned" | "overdamped";
  label: string;
  damping: number;
  verdict: string;
  badgeTone: string;
}

const PRESETS: Preset[] = [
  { id: "ringing", label: "Legacy (0.14 · Ringing)", damping: 0.14, verdict: "High-frequency tail oscillation persists past 3.2s", badgeTone: "#e11d48" },
  { id: "tuned", label: "v0.1 Tuned (0.44 · Clean)", damping: 0.44, verdict: "Smooth decay; zero metallic ringing above 4 kHz", badgeTone: "#0d9488" },
  { id: "overdamped", label: "Overdamped (0.82 · Dull)", damping: 0.82, verdict: "Tail collapses before 1.8s; loses spatial warmth", badgeTone: "#d97706" },
];

function buildWavePath(damping: number): string {
  const pts: string[] = [];
  for (let i = 0; i <= 56; i++) {
    const t = i / 56;
    const x = 24 + t * 512;
    const env = Math.exp(-t * (1.2 + damping * 5.2));
    const ring = Math.sin(t * (38 - damping * 18)) * (1 - damping * 0.72);
    const y = 78 - env * ring * 52;
    pts.push(`${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`);
  }
  return pts.join(" ");
}

export function mount(stage: HTMLElement, ctx: ViewMountContext): ViewController {
  const doc = stage.ownerDocument;
  let activeTab: "human" | "agent" | "pointer" = "human";
  let preset: Preset = PRESETS[1];
  let damping = preset.damping;

  const style = doc.createElement("style");
  style.textContent = `
    .dt-shell {
      font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
      color: #0f172a;
      background: linear-gradient(180deg, #ffffff 0%, #f8fafc 100%);
      border-radius: 10px;
      border: 1px solid #e2e8f0;
      overflow: hidden;
    }
    .dt-tabs {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      padding: 10px 12px;
      background: #f1f5f9;
      border-bottom: 1px solid #e2e8f0;
    }
    .dt-tab {
      border: 1px solid transparent;
      background: transparent;
      color: #475569;
      padding: 6px 12px;
      border-radius: 7px;
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.15s ease;
    }
    .dt-tab[data-active="true"] {
      background: #0f172a;
      color: #f8fafc;
      box-shadow: 0 1px 3px rgba(15, 23, 42, 0.16);
    }
    .dt-body {
      padding: 16px;
    }
    .dt-controls {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 12px;
    }
    .dt-presets {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .dt-pill {
      border: 1px solid #cbd5e1;
      background: #ffffff;
      color: #334155;
      border-radius: 999px;
      padding: 4px 10px;
      font-size: 12px;
      cursor: pointer;
    }
    .dt-pill[data-selected="true"] {
      border-color: #0d9488;
      background: #f0fdfa;
      color: #0f766e;
      font-weight: 600;
    }
    .dt-slider-wrap {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 12px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      color: #334155;
    }
    .dt-canvas {
      width: 100%;
      height: auto;
      display: block;
      background: #0f172a;
      border-radius: 8px;
    }
    .dt-status {
      margin-top: 10px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 12.5px;
      color: #334155;
    }
    .dt-verdict {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-weight: 600;
    }
    .dt-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      display: inline-block;
    }
    .dt-code {
      margin: 0;
      padding: 14px 16px;
      border-radius: 8px;
      background: #0f172a;
      color: #e2e8f0;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12.5px;
      line-height: 1.6;
      overflow-x: auto;
    }
    .dt-note {
      margin: 10px 0 0;
      font-size: 12.5px;
      color: #475569;
    }
  `;

  const root = doc.createElement("div");
  root.className = "dt-shell";

  const render = () => {
    const wave = buildWavePath(damping);
    const baselineWave = buildWavePath(0.14);
    root.innerHTML = "";

    const tabs = doc.createElement("div");
    tabs.className = "dt-tabs";
    const tabDefs: Array<{ id: typeof activeTab; label: string }> = [
      { id: "human", label: "1. Human View · Interactive Stage" },
      { id: "agent", label: "2. Agent .md Twin · Pure YAML (0 JSX)" },
      { id: "pointer", label: "3. Handoff · Live [Loci Context Pointer]" },
    ];
    for (const def of tabDefs) {
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "dt-tab";
      btn.dataset.active = String(activeTab === def.id);
      btn.textContent = def.label;
      btn.addEventListener("click", () => {
        activeTab = def.id;
        render();
      }, { signal: ctx.signal });
      tabs.appendChild(btn);
    }
    root.appendChild(tabs);

    const body = doc.createElement("div");
    body.className = "dt-body";

    if (activeTab === "human") {
      const controls = doc.createElement("div");
      controls.className = "dt-controls";

      const presetGroup = doc.createElement("div");
      presetGroup.className = "dt-presets";
      for (const item of PRESETS) {
        const pill = doc.createElement("button");
        pill.type = "button";
        pill.className = "dt-pill";
        pill.dataset.selected = String(preset.id === item.id && Math.abs(damping - item.damping) < 0.01);
        pill.textContent = item.label;
        pill.addEventListener("click", () => {
          preset = item;
          damping = item.damping;
          render();
        }, { signal: ctx.signal });
        presetGroup.appendChild(pill);
      }

      const sliderWrap = doc.createElement("label");
      sliderWrap.className = "dt-slider-wrap";
      sliderWrap.innerHTML = `<span>damping=${damping.toFixed(2)}</span>`;
      const slider = doc.createElement("input");
      slider.type = "range";
      slider.min = "0.08";
      slider.max = "0.90";
      slider.step = "0.02";
      slider.value = String(damping);
      slider.addEventListener("input", () => {
        damping = Number(slider.value);
        preset = damping < 0.28 ? PRESETS[0] : damping > 0.65 ? PRESETS[2] : PRESETS[1];
        render();
      }, { signal: ctx.signal });
      sliderWrap.appendChild(slider);

      controls.append(presetGroup, sliderWrap);
      body.appendChild(controls);

      const svgNS = "http://www.w3.org/2000/svg";
      const svg = doc.createElementNS(svgNS, "svg");
      svg.setAttribute("viewBox", "0 0 560 156");
      svg.setAttribute("class", "dt-canvas");
      svg.innerHTML = `
        <line x1="24" y1="78" x2="536" y2="78" stroke="#334155" stroke-dasharray="4 4" />
        <path d="${baselineWave}" fill="none" stroke="#fb7185" stroke-opacity="0.38" stroke-width="1.5" />
        <path d="${wave}" fill="none" stroke="#2dd4bf" stroke-width="2.4" />
        <text x="32" y="24" fill="#94a3b8" font-family="ui-monospace, monospace" font-size="10">pink = legacy 0.14 baseline · teal = live candidate (${damping.toFixed(2)})</text>
        <text x="32" y="142" fill="#64748b" font-family="ui-monospace, monospace" font-size="10">2.4s window start</text>
        <text x="452" y="142" fill="#64748b" font-family="ui-monospace, monospace" font-size="10">4.4s tail floor</text>
      `;
      body.appendChild(svg);

      const status = doc.createElement("div");
      status.className = "dt-status";
      status.innerHTML = `
        <span class="dt-verdict"><span class="dt-dot" style="background:${preset.badgeTone}"></span>${preset.verdict}</span>
        <span style="font-family:ui-monospace,monospace;color:#64748b">ShadowRoot isolated</span>
      `;
      body.appendChild(status);
    } else if (activeTab === "agent") {
      const pre = doc.createElement("pre");
      pre.className = "dt-code";
      pre.textContent = [
        "```view",
        "id: dual-track-lens",
        "kind: interactive",
        "component: ./docs/_views/DualTrackInspector.ts",
        "targets:",
        "  - packages/core/src/markdown.ts#renderAgentMarkdown",
        "  - packages/core/src/pointer.ts#formatContextPointer",
        "isolation: shadow",
        'summary: "Interactive dual-track proof: humans scrub live curves while agents read 8 lines of pure YAML."',
        "```",
      ].join("\n");
      const note = doc.createElement("p");
      note.className = "dt-note";
      note.textContent = "Agents fetching README.md or /harness/readme.md receive this exact contract block—zero DOM, SVG, or CSS tokens wasted.";
      body.append(pre, note);
    } else {
      const pre = doc.createElement("pre");
      pre.className = "dt-code";
      pre.textContent = [
        "[Loci Context Pointer]",
        "repo: loci @ main",
        "doc: README.md",
        "view: dual-track-lens (./docs/_views/DualTrackInspector.ts)",
        "targets: packages/core/src/markdown.ts#renderAgentMarkdown, packages/core/src/pointer.ts#formatContextPointer",
        `state: ${JSON.stringify({ lens: activeTab, preset: preset.id, damping: Number(damping.toFixed(2)) })}`,
      ].join("\n");
      const note = doc.createElement("p");
      note.className = "dt-note";
      note.textContent = "Click 'Copy Frame for Agent' in the top-right toolbar to copy this live frame directly into Claude Code, Codex, Cursor, or Antigravity.";
      body.append(pre, note);
    }

    root.appendChild(body);
  };

  render();
  stage.append(style, root);

  return {
    snapshot: () => ({
      lens: activeTab,
      preset: preset.id,
      damping: Number(damping.toFixed(2)),
    }),
  };
}
