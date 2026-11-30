# Working on Loci

Loci is a headless Git-native spatial knowledge and Memory Palace documentation engine (`@loci/core`) paired with Agent authoring skills.

## Design Boundaries

- **Zero CSS and zero visual opinions in `@loci/core`.** The core package compiles repository files into a typed graph, semantic HTML (`data-*` hooks), `.md` twins, and headless client primitives (`figure-host`, `viewport`, `wiki-hover`). Consuming repositories own 100% of styling and shells.
- **Pure Markdown & open Git formats first.** Never require MDX or proprietary syntax that breaks GitHub rendering. Prefer standard Markdown, GitHub-invisible comments (`<!-- table: ... -->`), fenced ` ```figure ` blocks, and open JSON Canvas 1.0 (`*.canvas`).
- **Co-location over central registries.** Keep each document's cover SVG (`<stem>.cover.svg`), interactive figure (`*.fig.ts`), and spatial assets right next to its `.md` file so parallel agents never collide on central registries.
- **Deep, orthogonal primitives.** Avoid special-case flags and bloated dependencies (no Mermaid, no commercial-watermarked canvas editors like `tldraw`, no heavy framework lock-in inside figure/canvas hosts).
- **Respect human attention.** Follow [`skills/loci-authoring/SKILL.md`](skills/loci-authoring/SKILL.md) for any example sites or documentation authored in this repo.

## Verification

```sh
bun run typecheck
bun run test
```
