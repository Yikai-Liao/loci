# Loci

**Git-native Memory Palace documentation, spatial canvases, and interactive project studio for human + AI teams.**

Named after the *Method of Loci* (Memory Palace), Loci resolves the core tension of AI-native repositories:

- **AI agents** need pure, lean, conflict-free Markdown and open JSON files in Git—zero JSX noise, zero duplicated docs, and clean `.md` twins + `/llms.txt`.
- **Humans** have scarce, decaying attention—they need visual landmarks, animated SVG covers, scroll-driven explanations, infinite spatial maps, and live interactive proofs rather than walls of plain text or cluttered multi-panel IDEs.

## Core Principles

1. **Tokens are cheap; human attention is scarce.** Never dump raw agent drafts or stacked sidebars onto a reader. Lead with one calm focal point (`95% content, 5% progressive chrome`).
2. **Single Source of Truth in Git.** Pure `.md` files, open [JSON Canvas 1.0](https://jsoncanvas.org/) (`*.canvas`) spatial maps, and co-located standalone visual assets (`<name>.cover.svg`, `*.fig.ts`) live right beside the documents they serve.
3. **Visual > Text, Motion > Static (Memory Palace).** Every consolidated chapter owns a distinct, standalone animated SVG cover sharing one repository-wide visual grammar—used automatically in page headers and spatial map cards.
4. **Native everywhere, zero tech-stack lock-in.** Scrollytelling stages, JSON Canvas maps, Figma-style read-only layered SVG + motion boards, live `ROADMAP.md` Kanban boards, Three.js / WASM / Remotion / WebAudio artifacts, and isolated multi-session app simulators (`user.localhost` vs `admin.localhost`) embed natively on any page via one minimal `mount(el, ctx)` boundary.
5. **100% Headless.** `@loci/core` ships zero CSS and zero layout lock-in; every downstream repository owns its visual identity.
6. **Divergence → Compaction lifecycle.**
   - **L0 Playground (`_playground/`)**: Wild, unconstrained ideation canvases & PR preview drafts (`DOCS_PREVIEW=1`), physically excluded from `main` production builds and guarded by `check-drafts` CI merge gates.
   - **L1 Working memory**: Conflict-free concurrent proposals & observations digested periodically via `/dream`.
   - **L2 Evergreen Memory Palace**: Distilled, single-owner (`owns: [...]`) hierarchy with auto-derived backlinks and inline Wiki hover glossary popovers.

## Repository Layout

- [`packages/core`](packages/core/) — `@loci/core`: Astro 6 headless integration, repository graph compiler (`.md`, `*.canvas`, co-located `*.cover.svg`, backlinks, `ROADMAP.md` parser, `owns` collision check, semantic `<!-- table: ... -->` & ` ```figure ` / `layout="scrolly"` compiler), `.md` twin & `/llms.txt` generators, plus zero-dep client primitives (`figure-host`, `viewport`, `wiki-hover`).
- [`skills/loci-authoring/SKILL.md`](skills/loci-authoring/SKILL.md) — Companion Agent Skill teaching AI agents how to author Memory Palace docs, co-located visuals, scrollytelling beats, semantic tables, and `/dream` compaction.
- [`docs/design/architecture.md`](docs/design/architecture.md) — Architectural decisions, framework selection, deployment (Cloudflare Workers Static Assets), and CI i18n strategy.
- [`ROADMAP.md`](ROADMAP.md) — Next milestones toward a clean v0.1 release.

## Development

```sh
bun install
bun run typecheck
bun run test
```
