# Loci Architecture & Module Boundaries

## 1. Core Thesis

In AI-assisted software engineering, writing code is no longer the primary bottleneck. Two harder problems dominate day-to-day velocity and long-term repository health:

1. **Human comprehension & verification bandwidth:** Reviewers arrive cold with scarce attention. Verifying an algorithm trace, state machine, or audio/DSP change through raw diffs is slow and error-prone; humans need interactive views, deterministic fixtures, scroll-driven explanations, and spatial landmarks (`95% content, 5% progressive chrome`).
2. **Cross-session agent context & negative boundaries:** Coding agents degrade when Markdown is polluted with JSX/HTML/CSS UI code, and stateless agents routinely re-introduce rejected designs or deleted legacy shims because deleted code leaves no comments behind.

Loci resolves both problems from **one pure Git source of truth** governed by [`docs/design/protocol-v0.1.md`](./protocol-v0.1.md).

---

## 2. Three-Layer Architecture (`@loci/core`)

`@loci/core` splits strictly by runtime dependency and change frequency so static checks never pay SSG/highlighter startup costs and browser bundles never pull Node APIs.

### Layer 1: Protocol & Anti-Drift Engine (Node/Bun, Zero Astro/Shiki Dependency)

- **`config.ts` — Workspace Role Authority:** Resolves zero-config semantic paths (`l0: "docs/drafts"`, `l1: "docs/decisions"`, `l2: ["docs"]`, `views: "docs/_views"`, `harness`) merged with optional `loci.config.json` or `package.json#loci`. Enforces disjoint role partitioning so `l2` traversal automatically excludes `l0`, `l1`, `views`, and all `**/_views/**` UI subtrees.
- **`pointer.ts` — Pure Target & Context Pointer Codec (Zero Node Imports):** Parses `targets` anchors (`path`, `path#symbol`, `path:Lstart-Lend`) and formats/parses `[Loci Context Pointer]` blocks. Shared directly between Node CLI/compilers and the browser client runtime.
- **`protocol.ts` — Contract Scanner:** Parses Markdown ` ```view ` YAML blocks and `docs/decisions/*.md` frontmatter + required sections in milliseconds without invoking HTML rendering or syntax highlighting.
- **`check.ts` & `cli.ts` (`loci check`) — Integrity & Drift Verifier:**
  - Hard errors (`exit 1`): malformed `view` schemas, missing `component` / `fixture` / `targets` files, out-of-range `:Lstart-Lend`, missing `#symbol` tokens in target source, broken relative links, duplicate `owns` claims, invalid L1 decision records or unindexed `active` decisions, and unsettled `L0` drafts under `--merge-gate`.
  - Git-aware warnings (`--base <rev>`): `target-drift` when `git diff` touches a `targets` file/range without updating its owning doc/component/fixture, and `decision-impact` when `git diff` touches or re-creates paths governed by an `active` decision's `affects` list.

### Layer 2: Repository Graph & Headless Astro Integration

- **`graph.ts` — Repository Graph Compiler:** Compiles `L1`, `L2`, `harness`, and (only in `dev` or `DOCS_PREVIEW=1`) `L0` Markdown files plus JSON Canvas 1.0 (`*.canvas`) maps, co-located `*.cover.svg` landmarks, automatic backlinks, decentralized `owns: [...]` claims, and live `ROADMAP.md` milestone tracks.
- **`markdown.ts` — Markdown & View Compiler:** Compiles ` ```view ` contracts into `<loci-view>` custom elements (or zero-JS inline `<figure>` for static `.svg`), binds `layout: scrolly` views to following ordered lists, applies `<!-- table: ... -->` semantic attributes, tags Wiki glossary terms, and emits lossless Agent `.md` twins (`renderAgentMarkdown`).
- **`index.ts` — Astro 6 Integration (`lociIntegration`):** Exposes `virtual:loci` (`getGraph`, `renderDocBySlug`, `renderAgentMdBySlug`, `getLlmsTxt`, and auto-generated lazy `import()` loaders for discovered `view.component` and `view.fixture` paths—eliminating central manual registries and merge conflicts).

### Layer 3: Zero-Dependency Headless Browser Primitives

- **`client/view-host.ts` (`@loci/core/client`):** Defines `<loci-view>` with an isolated `<div data-loci-toolbar>` (environment-aware `vscode://file/...` links in `dev` vs `${repositoryUrl}/blob/${rev}/...` in static builds, plus 1-click `[Loci Context Pointer]` clipboard copy) and an isolated `<div data-loci-stage>` passed to `mount(stage, ctx)`. Supports optional `mountAdapter` hooks so downstream shells can mount `.tsx` React/Preact components with zero framework dependency inside `@loci/core`.
- **`client/viewport.ts` (`@loci/core/viewport`):** 60–120fps pan/zoom viewport for JSON Canvas 1.0 maps and layered SVG boards.
- **`client/wiki-hover.ts` (`@loci/core/wiki`):** Floating glossary definition and internal page preview popovers.

---

## 3. Lifecycle, Deployment & Non-Goals

- **`L0 (docs/drafts/) → L1 (docs/decisions/) → L2 (docs/)`:** Every feature branch prototype settles before merge by promoting to `L2`, compressing negative/architectural boundaries into `L1`, or deleting scratch artifacts (`loci check --merge-gate`).
- **Hosting:** Pure static output compatible with Cloudflare Workers Static Assets, GitHub Pages, or internal static hosts, paired with `.md` twins and `/llms.txt`.
- **Deliberate v0.1 Non-Goals:** No custom infinite-canvas editor (reuse JSON Canvas 1.0), no built-in LLM chat pane (stay agent-agnostic via `[Loci Context Pointer]`), and no dedicated VS Code extension (URI protocol links suffice).
