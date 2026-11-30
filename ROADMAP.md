# Roadmap

Initial foundation extracted from the Tessera prototype. Priority order for bringing `loci` to a clean, reusable v0.1 across multiple repositories (`tessera-order`, `symusic`, `pyvec`, `minimid`, and internal apps):

## Core engine (`@loci/core`)

- **Clean package split & API audit:** review whether `viewport`, `wiki-hover`, and `table` directives should remain subpath exports of `@loci/core` or split into `@loci/viewport` / `@loci/workbench` once external consumers stabilize.
- **Git-derived dates & frontmatter metadata:** derive default `created` / `updated` timestamps from Git history with optional YAML frontmatter override, plus first-class `summary` and controlled `tags`.
- **Static search & agent endpoints:** add `/llms-full.txt` emitter, optional Pagefind static indexing hook (`astro:build:done`), and Cloudflare Workers Static Assets `Accept: text/markdown` content-negotiation template.
- **CI templates:** ship reusable GitHub Actions workflows for `DOCS_PREVIEW=1` PR previews, `check-drafts` merge gate, production deploy, and AST-preserving (`mdast`) incremental CI i18n backed by external cache (R2 / S3 / orphan branch).

## Dogfooding & Starter Kit

- **Loci docs site (dogfooding):** build Loci's own Memory Palace site under `site/` demonstrating Scrollytelling, co-located animated `.cover.svg`, native JSON Canvas embedding, Tufte editorial tables, Zen-by-default `/studio`, and isolated `*.localhost` multi-session app preview.
- **Downstream starter template:** minimal `bun create` / template repo showing how any OSS or internal project adopts `@loci/core` with its own bespoke design tokens in < 10 minutes.

## Skills & Review Rules

- **Authoring & Compaction Skills:** refine `skills/loci-authoring/SKILL.md` and add a dedicated `loci-dream` compaction skill + `.agentic-review.md` prose-vs-figure semantic alignment ruleset.
