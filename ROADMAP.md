# Roadmap

Priority tracks for Loci v0.1 as a repo-native visual verification workstation and knowledge compaction engine.

## Core Engine (`@loci/core` & `loci check`)

- **Protocol v0.1 & Role Partitioning:** Zero-config `L0` (`docs/drafts`), `L1` (`docs/decisions`), `L2` (`docs`), and `views` (`docs/_views` + `**/_views/**`) discovery with `loci.config.json` / `package.json#loci` overrides.
- **Anti-Drift & Integrity CLI (`loci check`):** Static verification (decoupled from Astro/Shiki startup) for `view` contracts, `#symbol` and `:Lstart-Lend` target anchors, `git diff` drift warnings (`--base`), L1 `decisions/index.md` sync, and `--merge-gate` draft settlement.
- **Headless `<loci-view>` Toolbar & Frame Handoff:** Environment-aware source links (`vscode://file/...` in dev, repository blob URLs in static builds), isolated mount stage, optional `.tsx` `mountAdapter`, and one-click `[Loci Context Pointer]` export.
- **Zero-Registry Vite Auto-Discovery:** Automatic lazy loader generation for `view.component` and `view.fixture` inside `virtual:loci`.

## Dogfooding & Starter Kit

- **Self-Hosted Dogfooding Site:** Minimal preview shell demonstrating `view` traces, `layout: scrolly`, JSON Canvas 1.0 maps, Tufte semantic tables, and `[Loci Context Pointer]` handoff.
- **Downstream Starter & CI Templates:** Reusable GitHub Actions for `loci check --base origin/main`, `loci check --merge-gate`, and `DOCS_PREVIEW=1` PR preview deployments.

## Deferred (Out of Scope for v0.1)

- **Custom Infinite Canvas Editor:** Reuse the open JSON Canvas 1.0 (`*.canvas`) ecosystem rather than building a bespoke editor.
- **Built-in Agent Chat Sidebar:** Stay agent-agnostic via `[Loci Context Pointer]` clipboard handoff.
- **Dedicated VS Code Extension:** Rely on standard `vscode://file/...` URI jumps during v0.1 validation.
- **Automated Audio/Video Screen-Recording Pipelines & Studio Theme Suites:** Defer until multi-branch dogfooding surfaces concrete bottlenecks.
