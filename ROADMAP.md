---
cover: ./docs/_views/covers/roadmap.cover.svg
---

# Roadmap

Priority tracks for Loci v0.1 as a repository-native Memory Palace workstation and negative-constraint engine.

## Core Engine (`@loci/core` & `loci check`)

- **Protocol v0.1 & Role Partitioning:** Zero-config `L0` (`docs/drafts`), `L1` (`docs/decisions`), `L2` (`docs`), and `views` (`docs/_views` + `**/_views/**`) discovery governed by [protocol-v0.1.md](docs/design/protocol-v0.1.md).
- **Cordis Host & Anti-Drift CLI (`loci check`):** Fast static verification (`ctx.loci`) for `view` contracts, `#symbol` and `:Lstart-Lend` target anchors, `git merge-base` Target Drift warnings, standing-doc budgets, and `--merge-gate` draft settlement.
- **Cordis Client & Three-Rung Confinement (`<loci-view>`):** Per-mount `Fiber` rollback (`ctx.views`), `none | shadow | iframe` (`sandbox="allow-scripts"`) stage isolation, `ViewFrameworkAdapter` registration, and one-click `[Loci Context Pointer]` export in [architecture.md](docs/design/architecture.md).
- **Memory Palace Landmarks & Wiki Popovers:** Co-located animated `.cover.svg` chapter landmarks, Tufte semantic tables (`<!-- table: ... -->`), JSON Canvas 1.0 pan/zoom maps, and inline glossary/link hover cards.

## Dogfooding & Starter Kit

- **Self-Hosted Memory Palace Workstation:** Live projection (`packages/site/`) of Loci's own chapters, interactive traces, L1 red-line decision cards, and lossless `.md` twins.
- **Downstream Starter & CI Templates:** Reusable GitHub Actions for `loci check --base origin/main`, `loci check --merge-gate`, and `DOCS_PREVIEW=1` PR preview deployments.

## Deferred (Out of Scope for v0.1)

- **Custom Infinite Canvas Editor:** Reuse the open JSON Canvas 1.0 (`*.canvas`) ecosystem rather than building a bespoke editor.
- **Built-in Agent Chat Sidebar:** Stay agent-agnostic via `[Loci Context Pointer]` clipboard handoff.
- **Dedicated VS Code Extension:** Rely on standard `vscode://file/...` URI jumps during v0.1 validation.
- **Automated Audio/Video Recording Pipelines:** Defer until multi-branch dogfooding surfaces concrete bottlenecks.
