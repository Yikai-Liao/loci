# Loci

**Repo-native, agent-agnostic visual verification workstation, negative-constraint memory, and Memory Palace engine (`@loci/core` + `loci` CLI).**

In AI-assisted development, writing code is cheap; **human comprehension during review** and **preserving rejected/deleted boundaries across stateless agent sessions** are the real bottlenecks. Loci solves both from pure Git files:

- **Coding agents** read pure, zero-JSX Markdown contracts (` ```view `), lossless `.md` twins, `/llms.txt`, and an explicit L1 ledger (`docs/decisions/index.md`) that prevents re-introducing discarded code paths.
- **Humans** inspect live interactive views, algorithm traces, A/B comparisons, scrollytelling stages, and JSON Canvas maps (`95% content, 5% progressive chrome`), jump straight to component or business source code, and hand exact interaction frames back to any agent via `[Loci Context Pointer]`.

## Core Principles

1. **Dual-Track Separation (Zero MDX Noise).** Keep `.md` files 100% free of UI markup. Externalize human visuals and deterministic fixtures into `_views/` and bind them via structured ` ```view ` contracts.
2. **Explicit Negative & Obsolete Knowledge (`L0 → L1 → L2`).**
   - **L0 Drafts (`docs/drafts/`)**: Branch-scoped prototypes and verification plans included in local dev and `DOCS_PREVIEW=1` builds, settled before merge (`loci check --merge-gate`).
   - **L1 Decisions (`docs/decisions/`)**: Cross-session architectural choices, rejected alternatives, and **obsolete compatibility boundaries** (`docs/decisions/index.md` read first by agents).
   - **L2 Evergreen (`docs/`)**: Stable explanations, single-owner facts (`owns: [...]`), co-located `*.cover.svg` landmarks, and maintained interactive views.
3. **Bidirectional Traceability & Anti-Drift (`loci check`).** Views declare `targets` (`src/file.c#symbol` or `src/file.ts:L10-L40`). `loci check --base main` catches broken anchors and warns when business code changes without updating its paired Markdown, component, or fixture.
4. **100% Headless & De-Branded.** Tracked files live in plain semantic directories (`docs/`, never `.loci/`). `@loci/core` ships zero CSS opinions and zero framework lock-in.

## Repository Layout

- [`packages/core`](packages/core/) — `@loci/core` & `loci` CLI: protocol parser, `loci check` integrity & `git diff` anti-drift verifier, Astro 6 headless graph integration (`virtual:loci`), lossless `.md` twin & `/llms.txt` builders, and browser primitives (`view-host`, `viewport`, `wiki-hover`).
- [`docs/design/protocol-v0.1.md`](docs/design/protocol-v0.1.md) — Formal v0.1 specification (`L0/L1/L2` role mapping, `view` schema, L1 decision format, `[Loci Context Pointer]`, and `loci check`).
- [`docs/design/architecture.md`](docs/design/architecture.md) — Three-layer architecture and module boundaries.
- [`docs/decisions/index.md`](docs/decisions/index.md) — Active architectural decisions and obsolete boundaries for incoming agents.
- [`skills/loci-authoring/SKILL.md`](skills/loci-authoring/SKILL.md) — Companion skill for authoring views, L1 decisions, scrollytelling stages, and semantic tables.

## Development

```sh
bun install
bun run typecheck
bun run test
bun run check
```
