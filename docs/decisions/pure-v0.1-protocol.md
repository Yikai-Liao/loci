---
status: active
branch: main
cover: ../_views/covers/decisions-ledger.cover.svg
affects:
  - packages/core/src
  - skills/loci-authoring
---

# Pure v0.1 Protocol Without Legacy Compatibility Shims

## Decision

Loci v0.1 standardizes exclusively on:
- Semantic role directories under `docs/`: `docs/drafts/` (`L0`), `docs/decisions/` (`L1`), `docs/` (`L2`), and `docs/_views/` (plus local `_views/` subtrees) for UI components and fixtures.
- A single fenced Markdown contract (` ```view `) compiled to the headless `<loci-view>` custom element with `[Loci Context Pointer]` frame export and environment-aware source links.
- A single static verification and anti-drift CLI (`loci check`, including `--base <rev>` drift warnings and `--merge-gate` draft settlement enforcement) decoupled from Astro and Shiki startup overhead.

## Rejected Alternatives

- **Dual `figure` + `view` pipelines and `<doc-figure>` aliases:** Maintaining two fence syntaxes, two custom element names, and VitePress component-tag shims (`figureTagAliases`) duplicates parser, renderer, and test surface without serving any production user.
- **Mixing UI `.tsx` or `.json` fixtures alongside `.md` prose outside `_views/`:** Pollutes `ripgrep` and directory scans performed by coding agents looking for semantic contracts.
- **Central manual `defineFigures` registries as the sole mounting path:** Forces parallel feature branches to edit one shared TypeScript file, creating avoidable merge conflicts.

## Obsolete Behavior & Compatibility Boundaries

- Loci is in pre-release v0.1 with no external production consumers requiring backward compatibility.
- The following pre-v0.1 identifiers and paths are permanently deleted and MUST NOT be reintroduced as aliases, fallbacks, or deprecated shims:
  - Fence language ` ```figure `, custom element `<doc-figure>`, and `figureTagAliases` / VitePress `<script setup>` stripping.
  - Legacy config/API names `DocKitConfig`, `docKit()`, and `packages/core/src/check-drafts.ts` / `packages/core/src/client/figure-host.ts`.
  - Legacy tier and directory names `playground` (`_playground/`) and `working` (`docs/working/`).
