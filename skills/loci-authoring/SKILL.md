---
name: loci-authoring
description: Author pure-Markdown Loci v0.1 documentation, external _views components and fixtures, L1 negative-constraint decision records, scrollytelling stages, and semantic tables.
---

# Loci v0.1 Authoring & Compaction Skill

## 0. Core Rules

1. **Read `docs/decisions/index.md` first** before planning or writing code/docs so you never re-introduce rejected designs or deleted legacy shims.
2. **Keep `.md` 100% pure for Agents.** Never inline JSX/TSX, HTML/CSS widgets, Mermaid blocks, or raw multi-line SVG XML inside `.md`. Place all UI code and deterministic fixtures inside `_views/` (`docs/_views/` for `L2` or `docs/drafts/<topic>/_views/` for `L0`).
3. **Tokens are cheap; human attention is scarce.** Stage one primary focal point per view (`95% content, 5% progressive chrome`), lead `L2` chapters with standalone `<stem>.cover.svg` landmarks when appropriate, and keep scrollytelling beats to ≤ 3 sentences.

## 1. Mounting Interactive Views (` ```view `)

Reference external components, SVGs, or JSON Canvas maps via a YAML ` ```view ` block:

````markdown
```view
id: partition-trace
kind: algorithm-trace
component: ../_views/PartitionTrace.tsx
fixture: ../_views/fixtures/partition-10m.json
targets:
  - src/sort/partition.rs#partition_blocks
  - src/sort/scratch.rs:L24-L68
layout: scrolly
summary: "Four-stage adaptive partition keeps scratch memory at O(√n) (3.5 MiB vs 76 MiB LSD)."
```

1. **Skip uniform prefixes** without allocating scratch buffers.
2. **Partition in $O(\sqrt{n})$ tiles** so active buckets stay inside L2 cache.
````

- Required keys: `id`, `kind`, `component`, `summary`.
- Optional keys: `fixture`, `targets` (`path`, `path#symbol`, `path:Lstart-Lend`), `layout` (`inline | breakout | scrolly`), `isolation` (`none | shadow | iframe`), plus custom JSON-serializable props.
- Components export `mount(stage, ctx)` (registering timers, listeners, or audio/GL handles immediately via `ctx.onDispose` / `ctx.effect` / `ctx.signal`) returning optional `{ updateStep?(i), snapshot?(), destroy?() }`, or register a `ViewFrameworkAdapter` on `ctx.views`. Use `isolation: "shadow"` or `"iframe"` when prototyping aggressive styles or untrusted HTML/scripts, and implement `snapshot()` so **Copy Frame for Agent** emits an accurate `[Loci Context Pointer]`.

## 2. Semantic Tables (`<!-- table: ... -->`)

Place one GitHub-invisible directive comment immediately above a standard GFM table:

```markdown
<!-- table: compare, highlight="Loci", verdict -->
<!-- table: metrics, highlight="Loci", bars, wide, sortable, sticky-col -->
```

## 3. Recording L1 Decisions & Obsolete Boundaries (`docs/decisions/`)

Whenever a branch rejects a candidate design or deletes a legacy code path without a compatibility shim, add a record under `docs/decisions/<slug>.md` and link it in `docs/decisions/index.md`:

```markdown
---
status: active # active | superseded | obsolete
branch: feat/topic
affects:
  - src/module/file.ts
---

# Short Decision Title

## 最终决定
...

## 放弃的候选方案
...

## 已作废的旧行为与兼容边界
- State which legacy paths or formats have no retained data and MUST NOT be shimmed back.
```

*(English equivalents `## Decision`, `## Rejected Alternatives`, `## Obsolete Behavior & Compatibility Boundaries` are equally valid.)*

## 4. Pre-Merge `L0 → L1 → L2` Settlement & Verification

Before merging any branch, settle every draft in `docs/drafts/<topic>/`:
1. **Promote to L2:** Move lasting docs to `docs/` and components/fixtures to `docs/_views/`.
2. **Compress to L1:** Delete one-off prototype UI code and record enduring boundaries in `docs/decisions/`.
3. **Delete:** Remove scratch files that introduce no lasting decisions or documentation.

Always verify with `loci check --base main` (and `loci check --merge-gate` prior to merge) to catch broken anchors, unindexed decisions, and target drift.
