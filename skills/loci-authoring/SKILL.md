---
name: loci-authoring
description: Author and evolve Memory Palace chapters, animated SVG covers, pure Markdown view contracts, L1 decision records, scrollytelling stages, and semantic Tufte tables with @loci/core.
---

# Loci Authoring & Memory Palace Skill

## 0. The Iron Law: Tokens Are Cheap, Human Attention Is Scarce

1. **Coax the Human Reader In (`95% Breathing Content, 5% Progressive Chrome`).** Humans arrive cold with scarce attention. Never dump monochrome walls of text or cluttered multi-panel sidebars onto a reader. Spend LLM tokens to stage **one calm visual focal point per screen**: animated `.cover.svg` chapter landmarks, interactive proofs near the fold, scrollytelling beats (`<= 3` sentences per step), and Tufte comparison tables.
2. **Keep `.md` 100% Pure for Agents.** Never inline JSX/TSX, HTML/CSS widgets, Mermaid blocks, or raw multi-line SVG XML inside `.md`. Place all UI code, `.cover.svg` landmarks, and deterministic fixtures inside `_views/` (`docs/_views/` for `L2` or `docs/drafts/<topic>/_views/` for `L0`).
3. **De-branded Semantic Paths.** Never create Git-tracked files inside `.loci/`. Use standard repository paths (`docs/`, `docs/decisions/`, `docs/drafts/`, `docs/_views/`).
4. **Always Read `docs/decisions/index.md` First.** Respect active `L1` decisions and never reintroduce retired paths or legacy shims.

## 1. Choose the Right Page Mode

| Page Mode | Examples | Human Experience | Authoring Rules |
|---|---|---|---|
| **Tier A: Concept / Entry** | `README.md`, tutorials | Interactive contrast stage near the fold + animated `.cover.svg` + comparison table | Hook curiosity within 5 seconds; show concrete interactive controls before abstract prose. |
| **Tier B: Design / Mechanism** | `docs/design/*`, guides | Spatial `*.canvas` map + `layout: scrolly` trace + Tufte verdict/metric tables | One canonical owner per fact (`owns: [...]`); seamless SVG `stroke-dasharray` loops. |
| **Tier C: Ledger / Harness** | `docs/decisions/*`, `AGENTS.md` | Crisp status badges, governed `affects` chips, and red-line boundaries | Keep `.md` ultra-compact within configured `budgets`; zero theatrical filler. |

## 2. Authoring `view` Contracts & Visual Landmarks

Bind chapters to standalone animated covers via frontmatter (`cover: ../_views/covers/<topic>.cover.svg`), and mount interactive proofs via ` ```view `:

````markdown
```view
id: partition-trace
kind: algorithm-trace
component: ../_views/PartitionTrace.tsx
fixture: ../_views/fixtures/partition-10m.json
targets:
  - src/sort/partition.ts#radixPartition
  - src/sort/scratch.ts:L14-L52
layout: scrolly
isolation: shadow
summary: "Four-stage radix partition trace confirming O(sqrt(n)) scratch allocation without buffer reallocation."
```

1. **Skip uniform prefixes** when the high byte matches across the sample.
2. **Scatter into cache-local buckets** within `scratch.ts:L14-L52`.
````

- Use `isolation: shadow` when a component injects `<style>` tags so styles never bleed into host prose.
- Use `isolation: iframe` (default for `.html`) for untrusted or experimental agent prototypes (`sandbox="allow-scripts"`).
- Export live interaction state from `mount(el, ctx)` via `{ snapshot: () => ({ ... }) }` so **Copy Frame for Agent** produces a rich `[Loci Context Pointer]`.

## 3. Semantic Tufte Tables (`<!-- table: ... -->`)

Place one GitHub-invisible directive comment directly above any GFM table (stripped automatically from Agent `.md` twins):

```markdown
<!-- table: compare, verdict, highlight="Loci Dual-Track" -->
<!-- table: metrics, bars, sortable, sticky-col, wide -->
<!-- table: compact, highlight-row="last" -->
```

## 4. Authoring `L1` Decisions (`docs/decisions/<slug>.md`)

Every `L1` decision record requires frontmatter (`status: active | superseded | obsolete`, `affects: [...]`, optional `branch` and `cover`) and three canonical `H2` sections (`Decision` / `Rejected Alternatives` / `Obsolete Behavior & Compatibility Boundaries`, or Chinese equivalents), with every `active` decision linked from `docs/decisions/index.md`.

## 5. Pre-Merge `L0 → L1 → L2` Settlement

Before merging to `main`, settle every `docs/drafts/<topic>/` directory and run `loci check --merge-gate`:
1. **Promote to L2:** Move evergreen docs to `docs/` and components/covers/fixtures to `docs/_views/`.
2. **Compress to L1:** Delete one-off prototype UI code and capture rejected alternatives + obsolete boundaries in `docs/decisions/`.
3. **Delete:** Remove temporary scratch drafts cleanly.
