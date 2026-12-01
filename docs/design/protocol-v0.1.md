---
cover: ../_views/covers/protocol.cover.svg
owns:
  - v0.1-protocol
  - view-fence-contract
  - context-pointer-format
---

# Loci Protocol Specification (v0.1)

Loci is a repository-native, agent-agnostic visual verification workstation and knowledge compaction protocol for AI-assisted software development.

It separates what **humans** need during review and comprehension (interactive prototypes, step-by-step algorithm traces, A/B audio/visual comparisons, spatial maps) from what **coding agents** need during implementation (noise-free Markdown contracts and explicit boundaries on rejected or deleted legacy behavior).

---

## 1. Architectural Invariants

1. **Agent-Pure Markdown (Zero Inline UI Code)**
   Markdown files MUST NOT contain JSX/TSX, inline HTML/CSS widgets, or raw multi-line SVG markup. Interactive and visual artifacts live in external files referenced through structured `view` fenced blocks containing only semantic metadata (`id`, `kind`, `component`, `fixture`, `targets`, `summary`).
2. **De-Branded, Semantic Repository Paths**
   Git-tracked documentation, decisions, and drafts MUST live in plain, visible directories (`docs/`, `rfcs/`, etc.) so `ripgrep` and bare coding agents discover them without Loci installed. A `.loci/` directory, if created at runtime, MUST appear in `.gitignore` exclusively for local build caches or ephemeral artifacts.
3. **Bidirectional Traceability & Anti-Drift**
   Every rendered `view` links directly to both its **view component source** (`component`) and the **business source code** it verifies or explains (`targets`), and exports its live state as a plain-text `[Loci Context Pointer]`. Static verification (`loci check`) detects broken anchors and warns when `targets` change in Git without corresponding updates to the owning Markdown, component, or fixture.

---

## 2. Directory Layout & Role Mapping (`L0` / `L1` / `L2` / `views`)

### 2.1 Zero-Config Default Layout

Without configuration, Loci resolves four semantic roles under `docs/`:

```text
repo/
└── docs/
    ├── ...                  # [L2 Evergreen] Stable mechanisms, architecture, and maintained views
    ├── decisions/           # [L1 Working Memory] Cross-session decisions & obsolete constraints
    │   └── index.md         # Mandatory index read first by incoming agents
    ├── drafts/              # [L0 Drafts] Branch/topic-scoped prototypes; settled before merge
    └── _views/              # Human UI components & deterministic fixtures (isolated from Markdown)
```

Any `_views/` subdirectory (such as `docs/drafts/<topic>/_views/`) is excluded from Markdown page routing and agent prose indexing so UI implementation code never pollutes document discovery.

### 2.2 Role Mapping Configuration

Existing repositories can map their current directories without moving files via `loci.config.json` at the repository root or a `"loci"` field in root `package.json`:

```json
{
  "paths": {
    "l0": "docs/drafts",
    "l1": "docs/decisions",
    "l2": ["docs"],
    "views": "docs/_views",
    "harness": ["AGENTS.md", "README.md", "ROADMAP.md"],
    "canvases": "docs/canvases"
  },
  "site": {
    "title": "Project Name",
    "description": "One-sentence project summary",
    "repositoryUrl": "https://github.com/org/repo",
    "defaultBranch": "main",
    "base": "/",
    "editorUriTemplate": "vscode://file/{absPath}:{line}"
  }
}
```

**Partition Invariant:** When an `l2` directory encloses `l0`, `l1`, or `views` (as default `docs/` encloses `docs/drafts`, `docs/decisions`, and `docs/_views`), traversal of `l2` automatically excludes `l0`, `l1`, `views`, and all `**/_views/**` subtrees. `l0` documents enter the site graph only in local `dev` mode or explicit PR preview builds (`DOCS_PREVIEW=1`); production builds exclude `l0`.

<!-- table: compare, verdict, highlight="L2 Evergreen" -->

| Memory Role | Default Path | In Production Site | Allowed on `main` | Primary Job |
|---|---|---|---|---|
| **L0 Drafts** | `docs/drafts/` | No | No | Branch-scoped exploration, interactive hypotheses, and PR review plans |
| **L1 Decisions** | `docs/decisions/` | Yes | Yes | Negative guardrails, rejected designs, and retired-path boundaries |
| **L2 Evergreen** | `docs/` | Yes | Yes | Single-owner Memory Palace chapters, covers, and maintained views |
| **Views & Assets** | `docs/_views/` | No | Yes | Isolated UI components, `.cover.svg` landmarks, and deterministic fixtures |

---

## 3. Pure Markdown `view` Fence Contract

Interactive views, traces, prototypes, SVG diagrams, and JSON Canvas maps mount through a YAML-bodied ` ```view ` fenced code block:

````markdown
```view
id: reverb-tail-ab
kind: audio-ab
component: ./_views/ReverbAB.tsx
fixture: ./_views/fixtures/reverb-tail.json
targets:
  - src/rvoice/fluid_rev.c#fluid_revmodel_process
  - src/rvoice/fluid_rev.h:L18-L42
layout: breakout
summary: "Compares 2.4s–4.4s reverb tail on identical MIDI input, confirming the new damping coefficient eliminates high-frequency ringing."
```
````

### 3.1 Schema Fields

<!-- table: compact -->

| Field | Required | Type | Semantics |
|---|---|---|---|
| `id` | Yes | `string` | Unique identifier within the Markdown document (`[a-zA-Z0-9_/-]+`). |
| `kind` | Yes | `string` | Semantic view category (e.g. `interactive`, `algorithm-trace`, `audio-ab`, `prototype`, `diagram`, `canvas`). |
| `component` | Yes | `string` | Relative path from the owning `.md` file to the external component or visual asset (`.ts`, `.tsx`, `.js`, `.html`, `.svg`, `.canvas`). Must resolve inside `repoRoot`. |
| `fixture` | No | `string` | Relative path from the owning `.md` file to deterministic scenario/input data (e.g. `.json`). Must resolve inside `repoRoot`. |
| `targets` | No | `string[]` | Repo-relative paths (from `repoRoot`) to business source files verified or explained by this view, with optional symbol or line-range anchors. |
| `summary` | Yes | `string` | Single-sentence semantic conclusion read directly by coding agents and human reviewers. |
| `layout` | No | `"inline" \| "breakout" \| "scrolly"` | Presentation layout mode (defaults to `"breakout"`). When `"scrolly"`, binds to the immediately following ordered list (optionally preceded by an `###` heading) to drive `updateStep(index)`. |
| `isolation` | No | `"none" \| "shadow" \| "iframe"` | Blast-radius confinement for the stage (defaults to `"iframe"` for `.html` views and `"none"` otherwise). `"shadow"` traps `<style>` rules inside an open `ShadowRoot`; `"iframe"` runs inside an opaque `sandbox="allow-scripts"` frame over a dedicated `MessageChannel`. |

Additional JSON-serializable keys in the YAML mapping are passed through to the mounted component as `ctx.props`. Non-`L0` documents MUST NOT reference `component`, `fixture`, or Markdown link paths inside `paths.l0`, and symlinked paths MUST resolve within `repoRoot`.

### 3.2 `targets` Anchor Grammar

Each entry in `targets` follows `<repo-relative-path>[#<symbol> | :L<start>[-L<end>]]`:

- `src/forms/submit.ts` — whole-file target.
- `src/rvoice/fluid_rev.c#fluid_revmodel_process` — symbol target; `loci check` verifies the file exists and contains the identifier token `fluid_revmodel_process`.
- `src/rvoice/fluid_rev.h:L18` or `src/rvoice/fluid_rev.h:L18-L42` — 1-based inclusive line-range target (`1 <= start <= end <= lineCount`).

### 3.3 Agent Markdown Twins

When exporting `.md` twins (`renderAgentMarkdown`), Loci preserves ` ```view ` YAML contract blocks verbatim (with zero HTML/UI noise), strips presentation-only table comments (`<!-- table: ... -->`), and rewrites relative links to `.md` twin routes or repository URLs. Repository `.md` files and exported Agent `.md` twins therefore carry identical semantic information.

---

## 4. L1 Decisions & Obsolete-Constraint Ledger (`docs/decisions/`)

Codebases record current code, not deleted paths or rejected designs. Without explicit negative boundaries, stateless agents routinely re-introduce discarded fallbacks or unnecessary compatibility shims.

### 4.1 Decision Record Format

Every file in `docs/decisions/*.md` (other than `index.md`) MUST carry YAML frontmatter (`status`, `affects`, optional `branch`) and three required level-2 sections (either Chinese or English canonical headings):

```markdown
---
status: active # active | superseded | obsolete
branch: feat/direct-submit
affects:
  - src/forms/submit.ts
  - src/forms/draft-store.ts
---

# 取消草稿步骤，改为直接提交

## 最终决定
表单验证通过后直接写入正式表，不再经过中间草稿状态机。

## 放弃的候选方案
- 双写本地草稿与远端草稿表：引入跨会话状态同步冲突，且无实际恢复收益。

## 已作废的旧行为与兼容边界
- 原 `src/forms/draft-store.ts` 仅在实验分支存在，无任何存量线上数据，已直接删除；严禁在后续开发中补回旧草稿兼容层或 fallback 分支。
```

*(Accepted English section headings: `## Decision`, `## Rejected Alternatives`, `## Obsolete Behavior & Compatibility Boundaries`.)*

### 4.2 Index & `affects` Semantics

- `docs/decisions/index.md` is the mandatory first-read entrypoint for coding agents. Every decision with `status: active` MUST be linked from `docs/decisions/index.md`.
- Because `affects` frequently names **intentionally deleted files or forbidden legacy directories**, `loci check` MUST NOT require `affects` paths to exist on disk. Instead, when `git diff` touches or re-creates a file matching an `active` decision's `affects` path (exact file or directory prefix) without updating that decision, `loci check` emits a `decision-impact` warning pointing the reviewer and agent to the governing boundary.

---

## 5. `L0 → L1 → L2` Pre-Merge Settlement

Before merging a feature branch into the default branch, every topic under `docs/drafts/` (`L0`) MUST be settled in one of three ways:

1. **Promote to L2:** Move evergreen documentation into `docs/` and reusable interactive views/fixtures into `docs/_views/`, updating relative `component` / `fixture` paths.
2. **Compress to L1:** Delete one-off prototype UI code and record the resulting architectural decision, rejected alternatives, and obsolete constraints in `docs/decisions/` (updating `docs/decisions/index.md`).
3. **Delete:** Remove temporary scratch drafts that introduced no lasting architectural or negative constraints.

Running `loci check --merge-gate` verifies that `L0` (`docs/drafts/`) contains zero remaining Markdown or view files.

---

## 6. Cross-Agent Frame Handoff (`[Loci Context Pointer]`) & View Host

### 6.1 `[Loci Context Pointer]` Format

Clicking **Copy Frame for Agent** in a rendered view serializes the active view contract and component state into deterministic plain text suitable for pasting into any coding agent:

```text
[Loci Context Pointer]
repo: loci @ a654e50
doc: docs/drafts/reverb/plan.md
view: reverb-tail-ab (./_views/ReverbAB.tsx)
targets: src/rvoice/fluid_rev.c#fluid_revmodel_process, src/rvoice/fluid_rev.h:L18-L42
state: { "range": [2.4, 4.4], "mode": "A-B-A", "step": 12 }
```

- `targets:` is omitted only when the `view` declares zero targets.
- `state:` is single-line JSON (`JSON.stringify`) representing the live snapshot returned by `controller.snapshot()` composed with the host-owned scrolly `step` and any captured runtime/sandbox `error`; omitted when empty (`undefined`, `null`, or `{}`). When the working tree has uncommitted edits, `repo:` appends `(dirty)`.

### 6.2 Cordis View Host, Stage Isolation & Toolbar Protocol

`@loci/core/client` provides `ViewsService` (`ctx.views` on `@deepseek-ai/cordis`) and registers the headless `<loci-view>` custom element:

- **Acquire-Time `Fiber` Scope:** Each mounted `<loci-view>` runs in its own child Cordis `Fiber` with `ctx.signal` (`AbortSignal`), `ctx.effect`, and `ctx.onDispose`. Resources registered before a mid-mount throw, disconnect race, or HMR reload unwind in reverse order while isolating individual cleanup errors.
- `<div data-loci-toolbar>` exposes three headless controls outside the stage boundary:
  1. `data-loci-action="open-component"` — opens `component` source.
  2. `data-loci-action="open-target"` — opens each declared `targets` entry at its resolved line.
  3. `data-loci-action="copy-context"` — writes `[Loci Context Pointer]` to the clipboard and dispatches `loci:context-copied`.
- **Environment-Aware Source URIs:**
  - In local `dev` mode, source links use `editorUriTemplate` (default `vscode://file/{absPath}:{line}`), jumping directly into the developer's local editor.
  - In static builds (`DOCS_PREVIEW=1` or production), source links resolve to `${repositoryUrl}/blob/${defaultBranch}/${relPath}#L${line}` so build-machine filesystem paths never leak into static HTML.
- `<div data-loci-stage>` hosts the active driver (`svg-inline`, `json-canvas`, `dom-module` with light or `ShadowRoot` isolation, or `iframe-sandbox` using `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer">` + nonce-bound `MessageChannel`) so component rendering or crashes never overwrite `<div data-loci-toolbar>`.

---

## 7. Static Verification & Anti-Drift CLI (`loci check`)

```sh
loci check [--root <dir>] [--base <git-ref>] [--no-drift] [--merge-gate] [--strict-warnings] [--json]
```

1. **Integrity Errors (exit code `1`):**
   - Invalid `view` YAML or missing `id` / `kind` / `component` / `summary`, invalid `isolation`, duplicate `view.id` in one document, symlink escape outside `repoRoot`, or non-`L0` document referencing `L0` draft paths.
   - Missing `component` or `fixture` file, or malformed JSON in `.json` fixtures.
   - Missing `targets` file, out-of-range `:Lstart-Lend`, or missing `#symbol` identifier in target source.
   - Broken relative Markdown links, broken JSON Canvas `file` nodes, or standing documents exceeding configured `budgets`.
   - Duplicate `owns` fact claims across `L1`/`L2` documents.
   - Malformed frontmatter/sections in `docs/decisions/*.md` or `active` decisions unlinked in `docs/decisions/index.md`.
   - Remaining `L0` files in `docs/drafts/` when `--merge-gate` is enabled.
2. **Drift & Boundary Warnings (exit code `0`, or `1` with `--strict-warnings`; skipped with `--no-drift`):**
   - `target-drift`: `git diff` from `merge-base(<base>, HEAD)` to the working tree modifies a `targets` file (and overlaps `:Lstart-Lend` when a line range is given), while none of `{ docPath, componentPath, fixturePath }` changed in the same diff.
   - `decision-impact`: `git diff` modifies or re-creates a path covered by an `active` decision's `affects` list while that decision file itself is unchanged.

```view
id: anti-drift-trace
kind: algorithm-trace
component: ../_views/AntiDriftTrace.ts
fixture: ../_views/fixtures/drift-trace.json
targets:
  - packages/core/src/check.ts#checkWorkspace
  - packages/core/src/protocol.ts#findSymbolLine
layout: scrolly
isolation: shadow
summary: "Four-scenario interactive trace of merge-base hunk matching, companion co-updates, and L1 decision-impact detection."
```

1. **Resolve branch `merge-base` first** so upstream commits on `main` never trigger false-positive drift warnings on an untouched feature branch.
2. **Intersect diff hunks with `:Lstart-Lend` or `#symbol` targets** and emit `target-drift` when no companion Markdown, component, or fixture changed.
3. **Clear drift automatically** whenever the owning doc, component, or deterministic fixture updates in the same change set.
4. **Flag recreated or modified legacy paths** covered by an active L1 decision's `affects` prefix via `decision-impact`.
