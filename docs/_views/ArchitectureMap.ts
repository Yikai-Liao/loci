import type { ViewController, ViewMountContext } from "../../packages/core/src/client/view-host.ts";

interface ModuleSpec {
  id: string;
  file: string;
  layer: "host" | "bridge" | "client";
  face: "node" | "shared" | "browser";
  exports: string[];
  en: { role: string; inputs: string; outputs: string; invariant: string };
  zh: { role: string; inputs: string; outputs: string; invariant: string };
}

const MODULES: ModuleSpec[] = [
  {
    id: "config",
    file: "packages/core/src/config.ts",
    layer: "host",
    face: "node",
    exports: ["loadLociConfig", "classifyDocTier", "isRealpathInsideRepo"],
    en: {
      role: "Role-tier resolver & symlink guard",
      inputs: "loci.config.json · package.json#loci",
      outputs: "ResolvedLociConfig (L0 / L1 / L2 / _views / _i18n)",
      invariant: "Precedence _views & _i18n > L0 > L1 > harness > L2; realpathSync blocks symlink escapes.",
    },
    zh: {
      role: "目录角色划分与软链边界守卫",
      inputs: "loci.config.json · package.json#loci",
      outputs: "ResolvedLociConfig（L0 / L1 / L2 / _views / _i18n）",
      invariant: "优先级 _views 与 _i18n > L0 > L1 > harness > L2；realpathSync 阻断软链越界。",
    },
  },
  {
    id: "protocol",
    file: "packages/core/src/protocol.ts",
    layer: "host",
    face: "node",
    exports: ["parseDocViews", "verifyViewTargetsAndAssets", "parseDecisionMarkdown"],
    en: {
      role: "Zero-SSG contract & anchor scanner",
      inputs: "Markdown AST · target source files",
      outputs: "ViewContract[] · DecisionRecord · DiagnosticIssue[]",
      invariant: "Validates #symbol & :Lstart-Lend without starting Astro or Shiki; blocks L2 -> L0 leaks.",
    },
    zh: {
      role: "零 SSG 契约与源码锚点扫描器",
      inputs: "Markdown AST · 业务源码文件",
      outputs: "ViewContract[] · DecisionRecord · DiagnosticIssue[]",
      invariant: "无需启动 Astro/Shiki 即可校验 #symbol 与行号区间，阻断正式文档引用 L0 草稿。",
    },
  },
  {
    id: "kernel",
    file: "packages/core/src/kernel.ts",
    layer: "host",
    face: "node",
    exports: ["LociHostService", "createLociHost"],
    en: {
      role: "Cordis host service (ctx.loci) & drift engine",
      inputs: "scanWorkspace() · git diff merge-base",
      outputs: "CheckResult (target-drift, decision-impact, budgets)",
      invariant: "Compares against merge-base(base, HEAD) so upstream main commits never cause false positives.",
    },
    zh: {
      role: "Cordis 宿主服务与防漂移引擎",
      inputs: "scanWorkspace() · git diff merge-base",
      outputs: "CheckResult（target-drift、decision-impact、篇幅预算）",
      invariant: "基于 merge-base(base, HEAD) 计算差异行重叠，主干合入绝不引发分支误报。",
    },
  },
  {
    id: "graph",
    file: "packages/core/src/graph.ts",
    layer: "bridge",
    face: "node",
    exports: ["scanWorkspace", "buildRepositoryGraph", "resolveCanvasSpec"],
    en: {
      role: "Repository graph & N-locale i18n compiler",
      inputs: "Canonical docs · docs/_i18n/<locale>/* · *.canvas",
      outputs: "RepoDocGraph (localized nav/decisions/roadmap, owns)",
      invariant: "Single scanWorkspace authority shared with loci check; automatic per-page locale fallback.",
    },
    zh: {
      role: "单遍知识图谱与多语言编译器",
      inputs: "主语言文档 · docs/_i18n/<locale>/* · *.canvas",
      outputs: "RepoDocGraph（多语言导航/决策/路线图、唯一归属 owns）",
      invariant: "与 loci check 共用唯一 scanWorkspace 扫描源；未翻译章节自动回退至规范源。",
    },
  },
  {
    id: "markdown",
    file: "packages/core/src/markdown.ts",
    layer: "bridge",
    face: "node",
    exports: ["renderDoc", "renderAgentMarkdown"],
    en: {
      role: "Dual-track HTML stage & .md Twin compiler",
      inputs: "DocEntry · RepoDocGraph",
      outputs: "<loci-view> HTML + scrolly + tables | Pure .md Twin",
      invariant: "Shares one AST link resolver across graph edges, HTML routes, and zero-JSX .md twins.",
    },
    zh: {
      role: "双轨编译器（HTML 舞台 + 纯 .md）",
      inputs: "DocEntry · RepoDocGraph",
      outputs: "<loci-view> 舞台 + 滚动叙事 + 表格 ｜ 纯净 .md",
      invariant: "图谱边、HTML 路由与 .md 孪生体共用同一套 AST 相对链接解析器。",
    },
  },
  {
    id: "integration",
    file: "packages/core/src/index.ts",
    layer: "bridge",
    face: "node",
    exports: ["lociIntegration", "buildLlmsTxt"],
    en: {
      role: "Astro 6 virtual:loci & multi-env HMR",
      inputs: "RepoDocGraph · Chokidar FS events",
      outputs: "virtual:loci (SSR graph + client lazy registries)",
      invariant: "Zero globalThis state; invalidates both SSR and client module graphs on repo edits.",
    },
    zh: {
      role: "Astro 虚拟模块桥与跨环境热更新",
      inputs: "RepoDocGraph · Chokidar 文件事件",
      outputs: "virtual:loci（SSR 图谱 + 浏览器按需懒加载表）",
      invariant: "零 globalThis 污染；文件修改时同步失效 SSR 与 Client 模块图实时刷新。",
    },
  },
  {
    id: "pointer",
    file: "packages/core/src/pointer.ts",
    layer: "client",
    face: "shared",
    exports: ["formatContextPointer", "parseContextPointer", "parseTargetAnchorSyntax"],
    en: {
      role: "Isomorphic Context Pointer & anchor codec",
      inputs: "ContextPointerPayload (repo, doc, viewId, state)",
      outputs: "Deterministic plain-text handoff block",
      invariant: "Compiles cleanly under tsconfig.client.json (types: []) with zero Node imports.",
    },
    zh: {
      role: "同构上下文指针与锚点编码器",
      inputs: "ContextPointerPayload（版本、文档、视图、实时帧状态）",
      outputs: "确定性纯文本 [Loci Context Pointer]",
      invariant: "通过零 Node 类型的 tsconfig.client.json 编译校验，前后端同构复用。",
    },
  },
  {
    id: "views",
    file: "packages/core/src/client/view-host.ts",
    layer: "client",
    face: "browser",
    exports: ["ViewsService", "defineViews", "hydrateViewElement"],
    en: {
      role: "Cordis stage host, Fiber rollback & sandboxes",
      inputs: "<loci-view data-contract> · lazy ViewRegistry",
      outputs: "Isolated stage (none | shadow | iframe) + snapshot()",
      invariant: "Per-mount Fiber unwinds timers/ports/DOM in LIFO order on throw, disconnect, or HMR.",
    },
    zh: {
      role: "Cordis 舞台内核、Fiber 回滚与沙箱",
      inputs: "<loci-view data-contract> · 按需懒加载组件",
      outputs: "三级隔离舞台（none | shadow | iframe）+ snapshot()",
      invariant: "每次挂载独占子 Fiber，半途抛错、节点断开或热重载均按获取逆序彻底释放资源。",
    },
  },
];

const UI_TEXT = {
  en: {
    lanes: {
      host: "01 · Host Static Verifier (Node / Bun)",
      bridge: "02 · Graph & Dual-Track Compiler (Astro 6)",
      client: "03 · Browser Stage & Confinement (Zero-Node)",
    },
    faces: { node: "Host · Node", shared: "Isomorphic · 0-Node", browser: "Browser · 0-Node" },
    fields: { role: "Role", flow: "Flow", exports: "Exports", invariant: "Invariant" },
  },
  zh: {
    lanes: {
      host: "01 · 宿主静态防漂移校验 (Node / Bun)",
      bridge: "02 · 知识图谱与人机双轨编译桥 (Astro 6)",
      client: "03 · 浏览器舞台与三级沙箱隔离 (零 Node)",
    },
    faces: { node: "宿主面 · Node", shared: "同构纯函数 · 0-Node", browser: "浏览器面 · 0-Node" },
    fields: { role: "职责", flow: "数据流", exports: "导出", invariant: "不变量" },
  },
};

export function mount(stage: HTMLElement, ctx: ViewMountContext): ViewController {
  const doc = stage.ownerDocument;
  const isZh = doc.documentElement.lang?.toLowerCase().startsWith("zh");
  const t = isZh ? UI_TEXT.zh : UI_TEXT.en;
  let selected = MODULES[2];

  const style = doc.createElement("style");
  style.textContent = `
    .am-root {
      font-family: var(--font-sans, system-ui, sans-serif);
      color: var(--ink, #16171a);
      display: grid;
      gap: 16px;
    }
    .am-lanes { display: grid; gap: 14px; }
    .am-lane-head {
      font-family: var(--font-mono, sans-serif);
      font-size: 10.5px;
      font-weight: 600;
      letter-spacing: 0.05em;
      text-transform: uppercase;
      color: var(--muted, #70757f);
      margin-bottom: 7px;
    }
    .am-chips {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
      gap: 8px;
    }
    .am-chip {
      font-family: inherit;
      text-align: left;
      padding: 9px 11px;
      border-radius: 7px;
      border: 1px solid var(--border, rgba(22,23,26,0.09));
      background: transparent;
      color: var(--ink, #16171a);
      cursor: pointer;
      transition: border-color 140ms ease, background-color 140ms ease;
    }
    .am-chip:hover {
      background: var(--surface-subtle, #f2f0eb);
    }
    .am-chip[data-active="true"] {
      border-color: var(--accent, #0f766e);
      background: var(--accent-soft, rgba(15,118,110,0.08));
    }
    .am-chip-file {
      display: block;
      font-family: var(--font-mono, sans-serif);
      font-size: 12px;
      font-weight: 650;
      margin-bottom: 2px;
    }
    .am-chip-desc {
      display: block;
      font-size: 11.8px;
      line-height: 1.4;
      color: var(--muted, #70757f);
    }
    .am-detail {
      padding-top: 14px;
      border-top: 1px solid var(--border-strong, rgba(22,23,26,0.16));
      display: grid;
      gap: 8px;
      transition: opacity 140ms ease, transform 140ms cubic-bezier(0.22, 1, 0.36, 1);
    }
    .am-detail[data-switching="true"] {
      opacity: 0.45;
      transform: translateY(2px);
    }
    .am-detail-top {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 2px;
    }
    .am-detail-path {
      font-family: var(--font-mono, sans-serif);
      font-size: 12.5px;
      font-weight: 650;
      color: var(--ink, #16171a);
    }
    .am-face {
      font-family: var(--font-mono, sans-serif);
      font-size: 11px;
      color: var(--muted, #70757f);
    }
    .am-rows {
      display: grid;
      grid-template-columns: 68px 1fr;
      gap: 5px 14px;
      font-size: 12.8px;
      line-height: 1.55;
    }
    .am-k { color: var(--muted, #70757f); font-size: 12px; }
    .am-mono { font-family: var(--font-mono, sans-serif); font-size: 12px; }
  `;

  const root = doc.createElement("div");
  root.className = "am-root";
  const lanes = doc.createElement("div");
  lanes.className = "am-lanes";
  const chipBtns = new Map<string, HTMLButtonElement>();

  for (const layerKey of ["host", "bridge", "client"] as const) {
    const lane = doc.createElement("div");
    const head = doc.createElement("div");
    head.className = "am-lane-head";
    head.textContent = t.lanes[layerKey];
    lane.appendChild(head);

    const chips = doc.createElement("div");
    chips.className = "am-chips";
    for (const mod of MODULES.filter((m) => m.layer === layerKey)) {
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "am-chip";
      const fSpan = doc.createElement("span");
      fSpan.className = "am-chip-file";
      fSpan.textContent = mod.file.replace("packages/core/src/", "");
      const dSpan = doc.createElement("span");
      dSpan.className = "am-chip-desc";
      dSpan.textContent = (isZh ? mod.zh : mod.en).role;
      btn.append(fSpan, dSpan);
      btn.addEventListener("click", () => {
        if (selected.id === mod.id) return;
        selected = mod;
        detail.dataset.switching = "true";
        updateSelection();
        requestAnimationFrame(() => {
          detail.dataset.switching = "false";
        });
      }, { signal: ctx.signal });
      chipBtns.set(mod.id, btn);
      chips.appendChild(btn);
    }
    lane.appendChild(chips);
    lanes.appendChild(lane);
  }

  const detail = doc.createElement("div");
  detail.className = "am-detail";
  const top = doc.createElement("div");
  top.className = "am-detail-top";
  const pathEl = doc.createElement("span");
  pathEl.className = "am-detail-path";
  const faceEl = doc.createElement("span");
  faceEl.className = "am-face";
  top.append(pathEl, faceEl);

  const rows = doc.createElement("div");
  rows.className = "am-rows";
  const mkRow = (label: string, mono = false) => {
    const k = doc.createElement("div");
    k.className = "am-k";
    k.textContent = label;
    const v = doc.createElement("div");
    if (mono) v.className = "am-mono";
    rows.append(k, v);
    return v;
  };
  const vRole = mkRow(t.fields.role);
  const vFlow = mkRow(t.fields.flow, true);
  const vExports = mkRow(t.fields.exports, true);
  const vInv = mkRow(t.fields.invariant);
  detail.append(top, rows);
  root.append(lanes, detail);

  const updateSelection = () => {
    for (const [id, btn] of chipBtns) btn.dataset.active = String(id === selected.id);
    const copy = isZh ? selected.zh : selected.en;
    pathEl.textContent = selected.file;
    faceEl.textContent = t.faces[selected.face];
    vRole.textContent = copy.role;
    vFlow.textContent = `${copy.inputs} → ${copy.outputs}`;
    vExports.textContent = selected.exports.join(" · ");
    vInv.textContent = copy.invariant;
  };
  updateSelection();

  stage.append(style, root);
  ctx.onDispose(() => {
    style.remove();
    root.remove();
  });

  return {
    snapshot: () => ({
      selectedModule: selected.file,
      layer: selected.layer,
      compilerFace: selected.face,
    }),
  };
}
