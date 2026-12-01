---
cover: ./docs/_views/covers/agents-harness.cover.svg
---

# Working on Loci

Loci is a repository-native, agent-agnostic visual verification workstation and knowledge compaction engine (`@loci/core` + `loci` CLI).

## Mandatory Agent Reading Order

Before proposing designs or writing code in this repository, read in this exact order:

1. [`docs/decisions/index.md`](docs/decisions/index.md) — **Read first.** Lists active architectural decisions and **constraints on obsolete or deleted paths** that MUST NOT be reintroduced.
2. `docs/drafts/<topic>/` (if present on the current branch) — Active `L0` branch prototypes and verification plans.
3. [`docs/design/protocol-v0.1.md`](docs/design/protocol-v0.1.md) and [`docs/design/architecture.md`](docs/design/architecture.md) — Formal v0.1 protocol contracts and module boundaries.

## Architectural Red Lines

- **Keep Markdown pure for agents (Zero MDX / Zero Inline UI).** Never embed JSX/TSX, HTML/CSS widget markup, or raw multi-line SVG code inside `.md` files. Mount all interactive visuals, traces, prototypes, SVGs, and canvases via ` ```view ` YAML contract blocks pointing to external files under `_views/`.
- **De-branded Git paths.** Never store Git-tracked docs, drafts, or memory inside `.loci/`. Tracked artifacts live in standard semantic directories (`docs/`, `docs/decisions/`, `docs/drafts/`, `docs/_views/`); `.loci/` is strictly reserved in `.gitignore` for local caches.
- **Zero CSS & zero framework lock-in inside `@loci/core`.** Core owns protocol parsing, repository graph compilation, `loci check` anti-drift verification, headless `<loci-view>` DOM hooks (`data-loci-*`), and `.md` twins. Downstream shells own all visual styling and UI framework adapters.
- **Zero speculative legacy shims.** Follow `docs/decisions/index.md`—never add backward-compatibility aliases for retired pre-v0.1 concepts.
- **Authoring discipline.** Follow [`skills/loci-authoring/SKILL.md`](skills/loci-authoring/SKILL.md) when authoring documentation, views, or tables to keep human review focused.

## Verification Gates

Run all three gates before finishing any task:

```sh
bun run typecheck
bun run test
bun run check
```
