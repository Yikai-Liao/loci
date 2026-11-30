---
name: loci-authoring
description: Author and evolve Git-native Memory Palace documentation, spatial JSON Canvas maps, co-located animated SVG covers, scrollytelling stages, and semantic Markdown tables with @loci/core.
---

# Loci Authoring & Memory Palace Skill

## 0. The Iron Law: Tokens Are Cheap, Human Attention Is Scarce

Never dump unprocessed agent drafts, stacked sidebars, or cluttered multi-panel workspaces onto a human reader.
- Humans tolerate their *own* messy desktop because they built spatial memory for it; they have **zero tolerance** for an Agent's messy output.
- Spend cheap LLM tokens to **digest, structure, and stage ONE clear focal point per view** (`95% breathing content, 5% progressive chrome`).
- **Memory Palace Rule (Visual > Text, Motion > Static)**: Every consolidated L2 chapter owns a distinct, standalone animated SVG cover (`<stem>.cover.svg`) sharing one repository-wide visual grammar. Spatial maps and chapter headers lead with visual landmarks—never walls of identical text boxes.
- **Native Everywhere**: Every capability (JSON Canvas, layered SVG motion, Roadmap board, 3D sandbox, live device simulator) embeds natively in any page via ` ```figure `—never trap visuals in a cluttered workbench silo.

## 1. Choose the Right Page Mode

| Page Type | Examples | Human Experience | Rules |
|---|---|---|---|
| **Tier A: Concept / Story** | `README`, `explain/*`, tutorials | Hook-first interactive contrast + `layout="scrolly"` pinned stage + curiosity presets | ≤ 3 sentences per beat; interactive visual above or near the fold; fold deep proofs into `<details>`. |
| **Tier B: Guide / Design** | `design/*`, `development/*`, `guide/*` | Structured scannability + breakout SVG/interactive diagrams + semantic tables | One fact owner per claim (`owns: [...]`); concrete numbers before abstractions. |
| **Tier C: Spec / Harness** | `semantics.md`, `CONTRIBUTING`, `AGENTS.md` | Crisp scannable spec sheet + instant Copy-for-AI | Zero theatrical friction; strict contract clarity. |

## 2. Keep `.md` Pure — Co-locate Standalone Assets

Never embed JSX, inline CSS, Mermaid diagrams, or large raw SVG XML inside `.md` files, and never dump multiple SVGs into one monolithic TypeScript file.

Keep every document's related visual assets **co-located right next to its `.md` file**:
```text
docs/explain/
├── block-partition.md
├── block-partition.cover.svg   # Auto-discovered Memory Palace cover (or `cover:` in frontmatter)
└── block-partition.fig.ts      # Interactive figure module referenced via `src="./block-partition.fig.ts"`
```

### Figures & Scrollytelling
````markdown
```figure src="./block-partition.fig.ts" layout="scrolly"
summary: Four-stage adaptive pipeline comparing 76 MiB LSD scratch vs O(√n) memory.
```

1. **Skip what the data does not need.** ...
2. **Split large inputs in $O(\sqrt{n})$ scratch.** ...
````
- `layout="scrolly"`: Automatically binds the figure to the immediately following ordered list (or `###` + ordered list) into a sticky visual stage + scrolling beats (`updateStep(index)`).
- `src="./atlas.canvas"`: Embeds an open JSON Canvas 1.0 map natively with pan/zoom and 1-click fullscreen expand.
- **Seamless SVG loops**: Ensure animated `stroke-dasharray` periods (e.g., `4 4` = 8 or `6 6` = 12) divide the keyframe `stroke-dashoffset` (e.g., `24`) evenly so loops never jump.

### Semantic Table Control (`<!-- table: ... -->`)
Never write raw HTML tables or inline CSS in `.md`. Place one GitHub-invisible comment directly above any GFM table:
```markdown
<!-- table: compare, highlight="Tessera", verdict -->
<!-- table: metrics, highlight="Tessera", bars, wide, sortable, sticky-col -->
<!-- table: cards -->
<!-- table: compact, highlight-row="last" -->
```
- Prefer open Tufte/editorial tables (zero outer box cage, zero column color-block clutter).

## 3. Evolution Lifecycle (`L0 → L1 → L2`) & Compaction (`/dream`)

- **L0 `_playground/`**: Wide, bold, unconstrained ideation canvases, 3D demos, SVG mockups, and WIP PR preview drafts (`DOCS_PREVIEW=1`). Physically excluded from `main`; CI blocks merge until triaged.
- **L1 `docs/working/`**: Conflict-free concurrent proposals/observations (descriptive slugs, never sequential `0001-` numbers). Digest into L2 and delete once absorbed.
- **L2 Evergreen Memory Palace**: Distilled single-owner chapters with standalone `.cover.svg` landmarks and automatic backlinks.

## 4. Alignment Checklist (`.agentic-review.md`)

1. Does `.md` prose + `summary` accurately match what the referenced `*.fig.ts` / `*.svg` / `*.canvas` computes and displays?
2. Are all numbers derived from code or a shared model instead of duplicated by hand?
3. Does the view respect human attention (zero eyebrow clutter, zero stacked chrome, clean visual anchor)?
