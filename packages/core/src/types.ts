/**
 * Public data contracts for `@loci/core`.
 *
 * Shared across all three layers of Loci:
 * 1. Host protocol, Cordis check kernel & anti-drift CLI (`config`, `pointer`, `protocol`, `kernel`, `check`, `cli`).
 * 2. Repository knowledge graph & Markdown compiler (`graph`, `markdown`, `index`).
 * 3. Cordis-backed browser `<loci-view>` runtime & sandbox drivers (`client/view-host`, `client/viewport`, `client/wiki-hover`).
 *
 * Contains pure TypeScript types (zero runtime imports) so both Host (`types: ["node"]`)
 * and Client (`types: []`) compiler faces build cleanly.
 */

/** Semantic repository tier assigned to a Markdown document or canvas. */
export type MemoryTier = "l0" | "l1" | "l2" | "harness";

/** Primary reader persona used to group site navigation sections. */
export type Audience = "reader" | "builder";

/** Presentation layout mode for a rendered `<loci-view>` element. */
export type ViewLayout = "inline" | "breakout" | "scrolly";

/**
 * Blast-radius confinement mode for a mounted `<loci-view>` stage:
 * - `"none"`: Mounts into light-DOM `[data-loci-stage]` (inherits host page styles).
 * - `"shadow"`: Mounts inside an open `ShadowRoot` on `[data-loci-stage]` so component `<style>` rules cannot leak into host prose or toolbar.
 * - `"iframe"`: Mounts inside an opaque `<iframe sandbox="allow-scripts">` communicating over a dedicated `MessageChannel` bound to a per-mount nonce; `frame.remove()` reclaims timers, listeners, and styles on teardown.
 */
export type ViewIsolation = "none" | "shadow" | "iframe";

/** Lifecycle status recorded in an L1 decision's YAML frontmatter. */
export type DecisionStatus = "active" | "superseded" | "obsolete";

/** Diagnostic severity emitted by workspace verification and graph compilation. */
export type DiagnosticSeverity = "error" | "warning";

/**
 * Classification of integrity errors and Git drift warnings emitted by `loci check`
 * and repository graph compilation.
 */
export type DiagnosticKind =
  | "invalid-view"
  | "missing-component"
  | "missing-fixture"
  | "broken-target"
  | "dead-link"
  | "duplicate-owner"
  | "invalid-decision"
  | "unsettled-draft"
  | "target-drift"
  | "decision-impact";

/** Whether Git drift verification ran or was bypassed (`--no-drift` or non-Git workspace). */
export type DriftCheckStatus = "checked" | "skipped";

/** Role-mapped repository directory layout (all paths POSIX-normalized relative to `repoRoot`). */
export interface LociPathsConfig {
  /** L0 drafts directory (default: `"docs/drafts"`). */
  l0?: string;
  /** L1 decisions & obsolete constraints directory (default: `"docs/decisions"`). */
  l1?: string;
  /** L2 evergreen documentation root(s) (default: `["docs"]`). Automatically excludes `l0`, `l1`, `views`, and nested `_views/` subtrees. */
  l2?: string | string[];
  /** Primary human UI components & fixtures directory (default: `"docs/_views"`). */
  views?: string;
  /** Repository-root harness files included in the graph when present (default: `["AGENTS.md", "README.md", "ROADMAP.md"]`). */
  harness?: string[];
  /** Optional directory containing standalone JSON Canvas 1.0 (`*.canvas`) maps. */
  canvases?: string;
}

/** Normalized POSIX directory mapping produced by `loadLociConfig`. */
export interface ResolvedLociPaths {
  l0: string;
  l1: string;
  l2: string[];
  views: string;
  harness: string[];
  canvases?: string;
}

/** Display and localization metadata for a configured locale. */
export interface LocaleConfig {
  /** Human-readable switcher label, e.g. `"English"` or `"简体中文"`. */
  label: string;
  /** BCP 47 HTML `lang` attribute, e.g. `"en"` or `"zh-CN"`. */
  lang: string;
  /** Optional localized navigation section titles keyed by canonical section name. */
  sectionLabels?: Record<string, string>;
}

/** Multi-locale overlay configuration keeping canonical Git docs single-source. */
export interface LociI18nConfig {
  /** Canonical locale served at unprefixed routes (default: `"en"`). */
  defaultLocale?: string;
  /** Configured locales keyed by URL/directory code (e.g. `"en"`, `"zh-CN"`, `"ja"`). */
  locales?: Record<string, { label?: string; lang?: string; sectionLabels?: Record<string, string> }>;
  /** Repo-relative directory storing `<dir>/<locale>/<canonicalSourcePath>` overlays (default: `"docs/_i18n"`). */
  dir?: string;
}

/** Normalized multi-locale configuration produced by `loadLociConfig`. */
export interface ResolvedLociI18n {
  defaultLocale: string;
  locales: Record<string, LocaleConfig>;
  dir: string;
}

/** Optional repository and site metadata used for source links and `/llms.txt`. */
export interface LociSiteConfig {
  title?: string;
  description?: string;
  repositoryUrl?: string;
  defaultBranch?: string;
  /** Base URL path when hosted under a subpath (default: `"/"`). */
  base?: string;
  /**
   * Local editor URI template used for source jumps in `dev` mode.
   * Supports `{absPath}`, `{relPath}`, and `{line}` placeholders.
   * Default: `"vscode://file/{absPath}:{line}"`.
   */
  editorUriTemplate?: string;
}

/** Normalized site metadata produced by `loadLociConfig`. */
export interface ResolvedLociSite {
  title: string;
  description: string;
  repositoryUrl: string;
  defaultBranch: string;
  base: string;
  editorUriTemplate: string;
}

/** Optional explicit navigation/routing override for Astro documentation sites. */
export interface SourceRule {
  /** Directory or file path relative to `repoRoot` (POSIX slashes). */
  path: string;
  /** Route prefix under site root, e.g. `"guide"`, `"design"`, `"decisions"`. */
  routePrefix?: string;
  /** Navigation section label. */
  section: string;
  /** Section sort priority (lower renders first). */
  sectionOrder?: number;
  /** Semantic tier (`l0` is managed exclusively via `paths.l0`). */
  tier: Exclude<MemoryTier, "l0">;
  /** Primary target audience for navigation grouping. */
  audience: Audience;
  /** Optional repo-relative file paths to exclude. */
  exclude?: string[];
}

/** Glossary entry rendered as an inline `<abbr>` hover card inside compiled docs. */
export interface GlossaryTerm {
  /** Canonical displayed term, e.g. `"MSD"` or `"Context Pointer"`. */
  term: string;
  /** Optional matching variants or plurals. */
  aliases?: string[];
  /** Concise 1–2 sentence definition shown in the floating Wiki hover card. */
  short: string;
  /** Target doc route (including optional `#anchor`) owning the authoritative definition. */
  route: string;
  /** Optional locale code restricting this entry to matching locale documents (defaults to `site.defaultLocale`). */
  locale?: string;
}

/**
 * Maximum line and word ceilings for a standing document enforced by `loci check`
 * to prevent unbounded instruction growth.
 */
export interface DocBudgetRule {
  maxLines?: number;
  maxWords?: number;
}

/** User-facing configuration loaded from `loci.config.json`, `package.json#loci`, or programmatic overrides. */
export interface LociConfig {
  /** Absolute path to the repository root (defaults to `process.cwd()` when loaded via CLI). */
  repoRoot?: string;
  /** Semantic directory role mapping overrides. */
  paths?: LociPathsConfig;
  /** Site & repository metadata used for links, Context Pointers, and `/llms.txt`. */
  site?: LociSiteConfig;
  /** Optional multi-locale overlay configuration (`docs/_i18n/<locale>/...`). */
  i18n?: LociI18nConfig;
  /** Optional explicit Astro navigation rules; derived automatically from `paths` when omitted. */
  sources?: SourceRule[];
  /** Optional glossary terms for inline Wiki hover popovers. */
  glossary?: GlossaryTerm[];
  /** Optional fence language aliases mapped onto the `view` contract parser. */
  viewFenceAliases?: string[];
  /** Optional standing-document size budgets checked by `loci check`. */
  budgets?: Record<string, DocBudgetRule>;
  /** Fail Astro production builds on integrity errors (default: `true`). */
  strict?: boolean;
}

/** Normalized workspace configuration produced by `loadLociConfig`. */
export interface ResolvedLociConfig {
  repoRoot: string;
  paths: ResolvedLociPaths;
  site: ResolvedLociSite;
  i18n: ResolvedLociI18n;
  sources?: SourceRule[];
  glossary: GlossaryTerm[];
  viewFenceNames: string[];
  budgets: Record<string, DocBudgetRule>;
  strict: boolean;
}

/** Parsed business source code anchor inside a `view` block's `targets` list. */
export interface TargetAnchor {
  /** Raw target string as written in YAML, e.g. `"src/rvoice/fluid_rev.c#fluid_revmodel_process"`. */
  raw: string;
  /** Normalized repo-relative POSIX file path, e.g. `"src/rvoice/fluid_rev.c"`. */
  path: string;
  /** Optional identifier symbol after `#`. */
  symbol?: string;
  /** Optional 1-based inclusive start line from `:L10` or `:L10-L40`. */
  startLine?: number;
  /** Optional 1-based inclusive end line from `:L10-L40` (equals `startLine` for `:L10`). */
  endLine?: number;
  /** Resolved 1-based source line (from `startLine` or lexical symbol lookup) used by editor/blob jump links. */
  resolvedLine?: number;
  /** Pre-computed environment-aware jump URL (`vscode://file/...` in dev, GitHub/GitLab blob URL in static builds). */
  href?: string;
}

/** Validated semantic contract parsed from a Markdown ` ```view ` block. */
export interface ViewContract {
  /** Unique view identifier within the owning Markdown document. */
  id: string;
  /** View archetype, e.g. `"interactive"`, `"algorithm-trace"`, `"audio-ab"`, `"prototype"`, `"diagram"`, `"canvas"`. */
  kind: string;
  /** Resolved client driver key, e.g. `"svg-inline"`, `"json-canvas"`, `"iframe-sandbox"`, or `"dom-module"`. */
  driverId: string;
  /** Raw relative component path as written in the Markdown block, e.g. `"./_views/ReverbAB.tsx"`. */
  component: string;
  /** Normalized repo-relative POSIX path to the component or visual asset. */
  componentPath: string;
  /** Raw relative fixture path if specified, e.g. `"./_views/fixtures/reverb-tail.json"`. */
  fixture?: string;
  /** Normalized repo-relative POSIX path to the fixture file, if specified. */
  fixturePath?: string;
  /** Business source code anchors verified or explained by this view. */
  targets: TargetAnchor[];
  /** Single-sentence semantic takeaway read by coding agents and skimmers. */
  summary: string;
  /** Layout mode in rendered pages (default: `"breakout"`). */
  layout: ViewLayout;
  /** Stage isolation mode (default: `"none"`, or `"iframe"` for `.html` components). */
  isolation: ViewIsolation;
  /** Extra custom JSON-serializable properties from the YAML block (excluding reserved contract keys). */
  props: Record<string, unknown>;
  /** Repo-relative POSIX path of the owning Markdown file. */
  docPath: string;
  /** 1-based starting line of the fenced block in `docPath`. */
  fenceLine: number;
}

/** Serialized attribute payload attached to `<loci-view data-contract="...">` during HTML compilation. */
export interface SerializedViewContract {
  id: string;
  kind: string;
  driverId: string;
  component: string;
  componentPath: string;
  componentHref: string;
  fixture?: string;
  fixturePath?: string;
  targets: TargetAnchor[];
  summary: string;
  layout: ViewLayout;
  isolation: ViewIsolation;
  props: Record<string, unknown>;
  docPath: string;
  repoRef: string;
}

/** Structured L1 decision & obsolete-constraint record parsed from `docs/decisions/*.md`. */
export interface DecisionRecord {
  /** Repo-relative POSIX path, e.g. `"docs/decisions/direct-submit.md"`. */
  sourcePath: string;
  /** Locale code of this decision file (e.g. `"en"` or `"zh"`). */
  locale?: string;
  /** Canonical unlocalized POSIX path used to pair translated decision files. */
  canonicalSourcePath?: string;
  /** Lifecycle state from frontmatter. */
  status: DecisionStatus;
  /** Optional originating feature branch name. */
  branch?: string;
  /** Repo-relative file paths or directory prefixes governed by this decision (may include deleted paths). */
  affects: string[];
  /** H1 heading of the decision document. */
  title: string;
  /** Markdown content under the Obsolete Behavior / Compatibility Boundaries section. */
  obsoleteBoundaries: string;
}

/** Input and parsed representation for `[Loci Context Pointer]` cross-agent handoff blocks. */
export interface ContextPointerPayload {
  /** Repository name and revision, e.g. `"loci @ 4acd29e"` or `"loci @ 4acd29e (dirty)"`. */
  repo: string;
  /** Repo-relative POSIX path to the owning Markdown document. */
  doc: string;
  /** View identifier within `doc`. */
  viewId: string;
  /** Raw relative component path as written in `doc`, e.g. `"./_views/ReverbAB.tsx"`. */
  component: string;
  /** Raw target strings declared on the view. */
  targets?: string[];
  /** Serializable live interaction frame snapshot; omitted when `undefined` or empty `{}`. */
  state?: unknown;
}

/** Single diagnostic reported by workspace integrity checks, drift analysis, or doc rendering. */
export interface DiagnosticIssue {
  severity: DiagnosticSeverity;
  kind: DiagnosticKind;
  /** Repo-relative POSIX path of the file reporting the issue. */
  sourcePath: string;
  /** Optional 1-based line number inside `sourcePath`. */
  line?: number;
  /** Actionable diagnostic naming concrete paths, symbols, or violated boundaries. */
  detail: string;
}

/** Options controlling Git drift comparison, merge-gate enforcement, and warning severity. */
export interface CheckOptions {
  /** Git base revision/branch for drift & decision-impact comparison (compared via `merge-base` against `HEAD`). */
  base?: string;
  /** Disable Git diff drift checks even when uncommitted changes exist against `HEAD`. */
  noDrift?: boolean;
  /** Enforce pre-merge settlement: fail with `unsettled-draft` if `L0` (`paths.l0`) contains any files. */
  mergeGate?: boolean;
  /** Treat warnings (`target-drift`, `decision-impact`) as non-zero exit failures. */
  strictWarnings?: boolean;
}

/** Summary and sorted diagnostics returned by `LociHostService.check` and `checkWorkspace`. */
export interface CheckResult {
  repoRoot: string;
  checkedDocs: number;
  checkedViews: number;
  checkedDecisions: number;
  /** Whether Git drift comparison executed (`"checked"`) or was bypassed (`"skipped"`). */
  driftStatus: DriftCheckStatus;
  errors: DiagnosticIssue[];
  warnings: DiagnosticIssue[];
  /** `true` when `errors.length === 0` and (`!strictWarnings || warnings.length === 0`). */
  ok: boolean;
}

/** Incoming or outgoing reference between compiled documents and spatial canvases. */
export interface BacklinkRef {
  sourceKind: "doc" | "canvas";
  slug: string;
  title: string;
  route: string;
  section: string;
  description: string;
}

/** Open JSON Canvas 1.0 spatial node (https://jsoncanvas.org/). */
export interface CanvasNode {
  id: string;
  type: "file" | "text" | "group" | "embed";
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
  /** For `type === "file"`: repo-relative path to a `.md` doc. */
  file?: string;
  resolvedTitle?: string;
  resolvedRoute?: string;
  resolvedSlug?: string;
  resolvedDescription?: string;
  resolvedTier?: MemoryTier;
  resolvedCoverSvg?: string;
  /** For `type === "text"`. */
  text?: string;
  /** For `type === "group"`. */
  label?: string;
  /** For `type === "embed"`: repo-relative component path. */
  view?: string;
  props?: Record<string, unknown>;
}

/** Directed connector between two nodes in a JSON Canvas 1.0 document. */
export interface CanvasEdge {
  id: string;
  fromNode: string;
  toNode: string;
  fromSide?: "top" | "right" | "bottom" | "left";
  toSide?: "top" | "right" | "bottom" | "left";
  label?: string;
  color?: string;
}

/** Compiled JSON Canvas 1.0 document with file nodes resolved against the doc graph. */
export interface CanvasDocument {
  id: string;
  title: string;
  description: string;
  sourcePath: string;
  tier: MemoryTier;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

/** Single milestone item parsed from `ROADMAP.md`. */
export interface RoadmapItem {
  title: string;
  summary: string;
  subsection?: string;
  links: Array<{ label: string; route: string }>;
}

/** Top-level milestone track derived from an `H2` section of `ROADMAP.md`. */
export interface RoadmapTrack {
  id: string;
  title: string;
  status: "active" | "planned" | "deferred";
  items: RoadmapItem[];
}

/** Indexed Markdown document entry compiled by `buildRepositoryGraph`. */
export interface DocEntry {
  sourcePath: string;
  canonicalSourcePath: string;
  slug: string;
  canonicalSlug: string;
  locale: string;
  isFallbackLocale: boolean;
  translations: Record<string, string>;
  route: string;
  title: string;
  description: string;
  tier: MemoryTier;
  audience: Audience;
  section: string;
  sectionOrder: number;
  order: number;
  owns: string[];
  views: ViewContract[];
  coverSvg?: string;
  coverPath?: string;
  frontmatter: Record<string, unknown>;
  rawMarkdown: string;
  bodyMarkdown: string;
  mtimeMs: number;
}

/** Single page entry inside a site navigation section. */
export interface NavItem {
  title: string;
  slug: string;
  route: string;
  tier: MemoryTier;
  order: number;
}

/** Grouped navigation section sorted by `order` and filtered by audience and tier. */
export interface NavSection {
  section: string;
  audience: Audience;
  tier: MemoryTier;
  order: number;
  items: NavItem[];
}

/** Fact-ownership claim linking a normalized fact string to its single canonical `L1`/`L2` document. */
export interface OwnershipRecord {
  fact: string;
  ownerTitle: string;
  ownerRoute: string;
  ownerSourcePath: string;
  tier: MemoryTier;
}

/** Table-of-contents heading (`h2` or `h3`) extracted during HTML compilation. */
export interface Heading {
  depth: number;
  slug: string;
  text: string;
}

/** Compiled HTML output, extracted headings, diagnostics, and scrolly flag from `renderDoc`. */
export interface RenderedDoc {
  html: string;
  headings: Heading[];
  issues: DiagnosticIssue[];
  hasScrolly: boolean;
}

/** Locale-scoped slice of navigation, L1 decisions, and roadmap tracks. */
export interface LocaleGraphProjection {
  locale: string;
  label: string;
  lang: string;
  homeRoute: string;
  nav: {
    reader: NavSection[];
    builder: NavSection[];
    drafts: NavSection[];
  };
  decisions: DecisionRecord[];
  roadmap: RoadmapTrack[];
}

/** Complete compiled repository knowledge graph produced by `buildRepositoryGraph`. */
export interface RepoDocGraph {
  includeDrafts: boolean;
  isDev: boolean;
  repoRef: string;
  base: string;
  site: ResolvedLociSite;
  paths: ResolvedLociPaths;
  docs: DocEntry[];
  bySlug: Record<string, DocEntry>;
  bySourcePath: Record<string, DocEntry>;
  decisions: DecisionRecord[];
  views: ViewContract[];
  nav: {
    reader: NavSection[];
    builder: NavSection[];
    drafts: NavSection[];
  };
  localized: Record<string, LocaleGraphProjection>;
  ownership: OwnershipRecord[];
  ownershipIssues: DiagnosticIssue[];
  backlinks: Record<string, BacklinkRef[]>;
  outgoingLinks: Record<string, BacklinkRef[]>;
  canvases: CanvasDocument[];
  glossary: GlossaryTerm[];
  roadmap: RoadmapTrack[];
}
