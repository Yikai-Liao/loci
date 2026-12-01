---
owns:
  - cordis-dual-kernel
  - three-rung-stage-isolation
---

# Loci Architecture & Module Boundaries

## 1. Core Thesis

When coding agents generate changes quickly, two bottlenecks limit day-to-day velocity and long-term repository health:

1. **Human comprehension & verification bandwidth:** Reviewers arrive cold with limited attention. Verifying an algorithm trace, state machine, or audio/DSP change through raw diffs is slow and error-prone; humans need interactive views, deterministic fixtures, and scroll-driven explanations (`95% content, 5% progressive chrome`).
2. **Cross-session agent context & negative boundaries:** Coding agents degrade when Markdown is polluted with JSX/HTML/CSS UI code, and stateless agents routinely re-introduce rejected designs or deleted legacy shims because deleted code leaves no comments behind.

Loci addresses both problems from Git-tracked files governed by [`docs/design/protocol-v0.1.md`](./protocol-v0.1.md), unified on `@deepseek-ai/cordis` (`4.1.0`) for service registration and reversible effect lifecycles.

```view
id: architecture-inspector
kind: diagram
component: ../_views/ArchitectureMap.ts
targets:
  - packages/core/src/kernel.ts#LociHostService
  - packages/core/src/index.ts#lociIntegration
  - packages/core/src/client/view-host.ts#ViewsService
layout: breakout
isolation: shadow
summary: "Interactive three-layer module and compiler-face explorer mapping Host static verification, Astro dual-track compilation, and Browser stage confinement."
```

---

## 2. Three-Layer Architecture (`@loci/core`)

`@loci/core` enforces explicit Host (`tsconfig.json`, `types: ["node"]`) and Client (`tsconfig.client.json`, `types: []`) compiler faces so static checks never pay SSG/highlighter startup costs and browser bundles never import Node APIs.

### Layer 1: Cordis Host Kernel, Protocol & Anti-Drift Engine

- **`config.ts` — Workspace Configuration Authority:** Resolves zero-config semantic paths (`l0: "docs/drafts"`, `l1: "docs/decisions"`, `l2: ["docs"]`, `views: "docs/_views"`, `harness`) merged with `loci.config.json` or `package.json#loci`. Enforces role-tier precedence (`_views` > `l0` > `l1` > `harness` > `l2`) and symlink `realpath` containment within `repoRoot`.
- **`pointer.ts` — Pure Target & Context Pointer Codec (Client-Safe):** Parses `targets` anchors (`path`, `path#symbol`, `path:Lstart-Lend`) and formats/parses `[Loci Context Pointer]` blocks.
- **`protocol.ts` — Contract Scanner:** Parses Markdown ` ```view ` YAML blocks (resolving `driverId` and `isolation`) and `docs/decisions/*.md` records directly, without invoking HTML rendering or syntax highlighting.
- **`kernel.ts`, `check.ts` & `cli.ts` (`loci check`) — Cordis Host Service (`ctx.loci`) & Drift Verifier:**
  - Shares one repository document/canvas scanner with Layer 2, then dispatches `"loci/check"` so built-in gates (such as standing-document `budgets`) and custom rules register via reversible Cordis effects.
  - Rejects broken anchors, symlink escapes, and non-`L0` documents referencing `L0` draft assets; computes `git merge-base` diffs to surface `target-drift` and `decision-impact` warnings.

### Layer 2: Repository Graph & Headless Astro Integration

- **`graph.ts` — Repository Graph Compiler:** Compiles `L1`, `L2`, `harness`, and (only in `dev` or `DOCS_PREVIEW=1`) `L0` Markdown files plus JSON Canvas 1.0 (`*.canvas`) maps, co-located `*.cover.svg` landmarks, automatic backlinks, decentralized `owns: [...]` claims, and live `ROADMAP.md` milestone tracks.
- **`markdown.ts` — Markdown & View Compiler:** Compiles ` ```view ` contracts into `<loci-view>` elements, binds `layout: scrolly` views to following ordered lists, applies `<!-- table: ... -->` semantic attributes, tags Wiki glossary terms, and emits lossless Agent `.md` twins (`renderAgentMarkdown`) using the shared AST link resolver.
- **`index.ts` — Astro 6 Integration (`lociIntegration`):** Exposes `virtual:loci` (`getGraph`, `renderDocBySlug`, `renderAgentMdBySlug`, `getLlmsTxt`, and auto-generated lazy `import()` registries `viewRegistry` and `fixtureRegistry` scoped per integration instance with zero `globalThis` singletons).

### Layer 3: Cordis Browser Host & Multi-Rung Stage Confinement

- **`client/view-host.ts` (`@loci/core/client`):** Registers `ViewsService` (`ctx.views`) and `<loci-view>`:
  - Dispatches by `driverId` (`svg-inline`, `json-canvas`, `dom-module`, `iframe-sandbox`) and plugin-registered `ViewDriver` / `ViewFrameworkAdapter` entries.
  - Runs every mounted view inside its own child Cordis `Fiber` (`ctx.signal`, `ctx.effect`, `ctx.onDispose`) so mid-mount crashes, disconnect races, and HMR reloads unwind acquired timers, listeners, ports, and frames in reverse order.
  - Confines untrusted or experimental prototypes via `isolation: "shadow"` (`ShadowRoot` CSS containment) or `isolation: "iframe"` (`<iframe sandbox="allow-scripts" referrerpolicy="no-referrer">` + nonce-bound `MessageChannel`), while keeping `<div data-loci-toolbar>` outside the stage and capturing live `snapshot()` state or runtime errors into `[Loci Context Pointer]`.
- **`client/viewport.ts` (`@loci/core/viewport`):** 60–120fps pan/zoom viewport for JSON Canvas 1.0 maps and layered SVG boards.
- **`client/wiki-hover.ts` (`@loci/core/wiki`):** Floating glossary definition and internal page preview popovers.

<!-- table: compare, verdict, highlight="iframe" -->

| Isolation Rung | Default For | Blocks Rogue CSS Bleed | Isolates `window` & Origin | Protects Host Toolbar | Captures Crash in Pointer |
|---|---|---|---|---|---|
| `none` | `.svg`, `.canvas`, trusted `.ts` | No | No | Yes | Yes |
| `shadow` | Scoped DOM & widget traces | Yes | No | Yes | Yes |
| `iframe` | `.html` & untrusted agent prototypes | Yes | Yes | Yes | Yes |

```view
id: sandbox-blast-demo
kind: prototype
component: ../_views/SandboxBlastDemo.html
targets:
  - packages/core/src/client/view-host.ts#ViewsService
layout: breakout
isolation: iframe
summary: "Opaque sandbox='allow-scripts' iframe probe proving rogue CSS, frame updates, and uncaught prototype crashes stay confined while Copy Frame exports live state or errors."
```

---

## 3. Self-Hosting Projection & Non-Goals

- **Zero-Content Workstation Shell (`packages/site/`):** Projects Loci's canonical `docs/` and root harness files through `lociIntegration()` without storing duplicate documentation Markdown inside `packages/site/`.
- **`L0 (docs/drafts/) → L1 (docs/decisions/) → L2 (docs/)`:** Every feature branch prototype settles before merge by promoting to `L2`, compressing negative/architectural boundaries into `L1`, or deleting scratch artifacts (`loci check --merge-gate`).
- **Deliberate v0.1 Non-Goals:** No custom infinite-canvas editor (reuse JSON Canvas 1.0), no built-in LLM chat pane (stay agent-agnostic via `[Loci Context Pointer]`), and no dedicated VS Code extension (URI protocol links suffice).
