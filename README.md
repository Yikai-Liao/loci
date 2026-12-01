---
cover: ./docs/_views/covers/palace-hero.cover.svg
---

# Loci

**Tokens are cheap; human attention is scarce.** Loci is a repository-native, agent-agnostic Memory Palace workstation and negative-constraint engine (`@loci/core` + `loci` CLI).

In AI-assisted software engineering, writing code is no longer the bottleneck—**coaxing cold human reviewers into rapid, high-confidence comprehension** and **preventing stateless coding agents from resurrecting deleted legacy designs** are. Loci resolves both from plain Git-tracked files:

```view
id: dual-track-lens
kind: interactive
component: ./docs/_views/DualTrackInspector.ts
targets:
  - packages/core/src/markdown.ts#renderAgentMarkdown
  - packages/core/src/pointer.ts#formatContextPointer
isolation: shadow
summary: "Interactive dual-track proof comparing the live human verification stage, the zero-JSX Agent Markdown Twin, and the [Loci Context Pointer] handoff."
```

<!-- table: compare, verdict, highlight="Loci Dual-Track" -->

| Capability | Plain Markdown | MDX / Docs Portals | Loci Dual-Track |
|---|---|---|---|
| Noise-free `.md` for coding agents | Yes | No | Yes |
| Live interactive traces, canvases & sandboxes | No | Yes | Yes |
| Animated Memory Palace `.cover.svg` landmarks | No | No | Yes |
| Git `merge-base` Target Drift verification | No | No | Yes |
| Explicit `L1` negative & obsolete-shim ledger | No | No | Yes |
| One-click `[Loci Context Pointer]` frame handoff | No | No | Yes |

## Core Principles

1. **Reward Human Attention (`95% Content, 5% Progressive Chrome`).** Lead every chapter with animated visual landmarks (`*.cover.svg`), interactive proofs, scrollytelling stages, Tufte comparison tables, and inline Wiki hover cards rather than monochrome walls of text.
2. **Dual-Track Separation (Zero MDX Noise).** Keep `.md` prose pure for agents. Externalize human UI code, SVG covers, and deterministic fixtures into `_views/`, bound via structured ` ```view ` contracts and mirrored as lossless Markdown Twins.
3. **Explicit Negative & Obsolete Knowledge (`L0 → L1 → L2`).**
   - **L0 Drafts (`docs/drafts/`)**: Branch-scoped prototypes and verification plans included in local `dev` and `DOCS_PREVIEW=1` builds, settled before merge (`loci check --merge-gate`).
   - **L1 Decisions (`docs/decisions/`)**: Cross-session architectural choices, rejected alternatives, and **obsolete compatibility boundaries** ([`docs/decisions/index.md`](docs/decisions/index.md) read first by agents).
   - **L2 Evergreen (`docs/`)**: Distilled single-owner chapters (`owns: [...]`) with visual covers, backlinks, and maintained views.
4. **Bidirectional Traceability & Anti-Drift (`loci check`).** Views declare `targets` (`src/file.c#symbol` or `src/file.ts:L10-L40`). `loci check --base main` flags broken anchors and warns on Target Drift when business code changes without updating its paired doc, view, or fixture.

## Repository Map

- [`docs/design/protocol-v0.1.md`](docs/design/protocol-v0.1.md) — Formal v0.1 specification (`L0/L1/L2` roles, `view` schema, L1 decision format, Context Pointer, and interactive anti-drift trace).
- [`docs/design/architecture.md`](docs/design/architecture.md) — Cordis dual-runtime kernel, JSON Canvas architecture map, and three-rung sandbox confinement probe.
- [`docs/decisions/index.md`](docs/decisions/index.md) — Active L1 architectural decisions and red-line boundaries against retired shims.
- [`ROADMAP.md`](ROADMAP.md) — Active engine tracks, self-hosting milestones, and explicit v0.1 non-goals.
- [`skills/loci-authoring/SKILL.md`](skills/loci-authoring/SKILL.md) — Authoring skill for Memory Palace covers, interactive views, Tufte tables, and L1 compaction.

## Quick Verification

```sh
bun install
bun run typecheck
bun run test
bun run check
bun run dev
```
