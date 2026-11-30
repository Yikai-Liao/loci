# Loci Architecture & Design Decisions

## 1. Core Thesis

Traditional documentation frameworks assume a 1:1 linear mapping from Markdown files to plain-text HTML columns. In an AI-native workflow, that assumption fails both audiences:

- When developers need raw facts or integration boilerplate, they copy clean `.md` straight to their Agent (`Copy for AI`, `*.md` twins, `/llms.txt`).
- When humans actually read with their own eyes, they arrive cold with scarce attention. They need immediate visual contrast, Memory Palace landmarks, scroll-driven proofs, and uncluttered breathing room (`95% content, 5% chrome`).

Loci keeps **one pure Git source of truth** while giving repositories four composable, headless primitives to render high-craft human experiences without template lock-in.

## 2. Stack Selection

- **Core SSG / Island Host:** **Astro 6 Core** (no Starlight). Zero KB client JS by default, native Vite + Tailwind v4 + Bun + WASM support, arbitrary repo source paths, and thin `.astro` shells keeping all logic in standard `.ts` / `.tsx`.
- **Visual & Diagram Layer (No Mermaid, No Commercial Watermarks):**
  - Co-located standalone animated `.svg` covers (`<stem>.cover.svg`) for Memory Palace identity.
  - Bespoke `<svg>`, **Rough.js** (MIT), **GSAP**, and WASM/Canvas replays via a universal `mount(el, ctx)` host that also accepts Three.js, Remotion, React, WebAudio, or 3D mini-games per-island with zero global bundle cost.
  - Zero-dependency infinite pan/zoom viewport (`@loci/core/viewport`) powering both **JSON Canvas 1.0** (`*.canvas`) spatial maps and read-only **Figma-style layered SVG + motion** artboards.

## 3. Git-Native Authoring Protocols

1. **Co-located Assets:** `<name>.cover.svg` and `<name>.fig.ts` sit right next to `<name>.md` (zero central registry merge conflicts).
2. **Figures & Pure-Markdown Scrollytelling:** ` ```figure src="./demo.fig.ts" layout="scrolly" ` binds to the immediately following ordered list into a pinned visual stage + scrolling beats while keeping links and KaTeX intact.
3. **Semantic Table Directives:** GitHub-invisible `<!-- table: compare | metrics | compact | cards, highlight="Col", verdict, bars, wide, sortable, sticky-col -->` gives agents semantic control over Tufte/editorial tables without inline CSS.
4. **Automatic Backlinks & Wiki Hover:** Derived purely from standard relative Markdown links and JSON Canvas file nodes (no `[[wikilink]]` lock-in); glossary terms render subtle dotted triggers for floating Wiki preview cards.
5. **Single-Owner Facts (`owns: [...]`):** Decentralized frontmatter ownership checked strictly at build time for duplicate-owner collisions.
6. **Direct `ROADMAP.md` Parsing:** Renders live milestone/progress boards straight from `ROADMAP.md`.

## 4. Lifecycle, Deployment & i18n

- **L0 Playground (`_playground/`) → L1 Working (`docs/working/`) → L2 Evergreen:** L0 drafts render in local dev and WIP PR previews (`DOCS_PREVIEW=1`), are physically excluded from `main` production builds, and are blocked from merge by `check-drafts.ts` until triaged via `/dream`.
- **Multi-Session Local App Preview:** Isolated `*.localhost` loopback origins (RFC 6761, e.g., `user.localhost` vs `admin.localhost`) enable side-by-side split debugging of User vs Admin web apps with completely isolated cookies and `localStorage`.
- **Hosting:** Static output tailored for **Cloudflare Workers Static Assets** (native PR previews, custom domains, optional Zero Trust Access for internal docs) or GitHub Pages / intranet static servers.
- **i18n:** Single canonical language in Git; incremental `mdast`-preserving CI translation backed by durable external cache (R2 / S3 / orphan cache branch) so translation diffs never pollute PRs.
