/**
 * Public contract types for @loci/core.
 *
 * The package owns repository-to-knowledge-graph compilation, lifecycle gating
 * (L0 dev-only playground, L1 working memory, L2 evergreen + harness), relative
 * link rewriting, integrity checks, and Markdown rendering. It intentionally
 * owns zero CSS, zero layout markup, and zero domain visual widgets.
 */

export type MemoryTier = "playground" | "working" | "evergreen" | "harness";
export type Audience = "reader" | "builder";
export type FigureLayout = "inline" | "breakout" | "scrolly";

export interface FigureTagAliasConfig {
  id: string;
  layout?: FigureLayout;
}

export interface SourceRule {
  /** Directory or single file path relative to repoRoot (POSIX slashes). */
  path: string;
  /** Route prefix under site root, e.g. "guide", "explain", "design", "harness". */
  routePrefix?: string;
  /** High-level navigation group name derived automatically for this source. */
  section: string;
  /** Section display priority (lower appears first). */
  sectionOrder?: number;
  /** Memory tier governing visual badges and compaction lifecycle. */
  tier: Exclude<MemoryTier, "playground">;
  /** Reader = primary external user entry; Builder = internals & agent layer. */
  audience: Audience;
  /** Optional explicit files to skip (relative to repoRoot). */
  exclude?: string[];
}

export interface PlaygroundConfig {
  /** Directory (relative to repoRoot) for L0 dev-only scratch canvases. */
  dir: string;
  /** Route prefix in dev mode (default: "_playground"). */
  routePrefix?: string;
}

export interface GlossaryTerm {
  /** Primary displayed term, e.g. "MSD" or "block partition". */
  term: string;
  /** Optional matching variants/plurals, e.g. ["tiles", "tile-local"]. */
  aliases?: string[];
  /** Concise 1–2 sentence definition shown in the floating Wiki hover card. */
  short: string;
  /** Target doc route (including optional #anchor) owning the full explanation. */
  route: string;
}

export interface BacklinkRef {
  sourceKind: "doc" | "canvas";
  slug: string;
  title: string;
  route: string;
  section: string;
  description: string;
}

/** Open JSON Canvas 1.0 compatible spatial node (https://jsoncanvas.org/) */
export interface CanvasNode {
  id: string;
  type: "file" | "text" | "group" | "embed";
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
  /** For type === "file": repo-relative path to a `.md` doc */
  file?: string;
  /** Resolved doc metadata populated by buildRepositoryGraph */
  resolvedTitle?: string;
  resolvedRoute?: string;
  resolvedSlug?: string;
  resolvedDescription?: string;
  resolvedTier?: MemoryTier;
  resolvedCoverSvg?: string;
  /** For type === "text" */
  text?: string;
  /** For type === "group" */
  label?: string;
  /** For type === "embed": interactive figure ID or repo-relative module */
  figure?: string;
  props?: Record<string, unknown>;
}

export interface CanvasEdge {
  id: string;
  fromNode: string;
  toNode: string;
  fromSide?: "top" | "right" | "bottom" | "left";
  toSide?: "top" | "right" | "bottom" | "left";
  label?: string;
  color?: string;
}

export interface CanvasDocument {
  id: string;
  title: string;
  description: string;
  sourcePath: string;
  tier: MemoryTier;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

export interface RoadmapItem {
  title: string;
  summary: string;
  subsection?: string;
  links: Array<{ label: string; route: string }>;
}

export interface RoadmapTrack {
  id: string;
  title: string;
  status: "active" | "planned" | "deferred";
  items: RoadmapItem[];
}

export interface DocKitConfig {
  /** Repository root directory (absolute path). Single source of truth for all relative links. */
  repoRoot: string;
  /** Site title & summary used in metadata and llms.txt generation. */
  site: {
    title: string;
    description: string;
    repositoryUrl: string;
    defaultBranch?: string;
    /** Base URL path when hosted under a subpath, e.g. "/tessera-order/" or "/". */
    base?: string;
  };
  /** Ordered repository sources mapped into the knowledge graph. */
  sources: SourceRule[];
  /**
   * Optional L0 Session Playground directory.
   * Invariant: included ONLY in Astro dev mode; completely excluded from production builds,
   * routes, navigation, search, and llms.txt.
   */
  playground?: PlaygroundConfig;
  /**
   * Registered figure IDs owned by the consuming repository.
   * When provided, referencing an unregistered figure ID fails the production build.
   */
  knownFigures?: string[];
  /**
   * Optional adapter-edge alias map from standalone legacy component tags in existing
   * Markdown (e.g. `{ BlockPartitionDemo: "block-partition" }`) to canonical figure IDs
   * or `{ id, layout }` directives (e.g. `layout: "scrolly"`).
   */
  figureTagAliases?: Record<string, string | FigureTagAliasConfig>;
  /**
   * Optional directory (relative to repoRoot) containing JSON Canvas 1.0 (`*.canvas`) spatial maps.
   */
  canvasesDir?: string;
  /**
   * Optional glossary terms for inline Wiki hover popovers inside rendered documentation.
   */
  glossary?: GlossaryTerm[];
  /**
   * Whether to fail `astro build` on dead local links or unknown figure IDs (default: true).
   */
  strict?: boolean;
}

export interface DocEntry {
  /** Stable repo-relative POSIX path, e.g. "docs/explain/block-partition.md" or "AGENTS.md". */
  sourcePath: string;
  /** Normalized route slug without leading/trailing slash, e.g. "explain/block-partition". */
  slug: string;
  /** Full site path including base, e.g. "/explain/block-partition". */
  route: string;
  title: string;
  description: string;
  tier: MemoryTier;
  audience: Audience;
  section: string;
  sectionOrder: number;
  order: number;
  /** Decentralized single-owner fact keys claimed via frontmatter `owns: [...]`. */
  owns: string[];
  /** Optional co-located Memory Palace cover SVG (from `frontmatter.cover` or sibling `<name>.cover.svg`). */
  coverSvg?: string;
  /** Repo-relative path to the cover SVG if discovered. */
  coverPath?: string;
  frontmatter: Record<string, unknown>;
  /** Original raw file contents (for `.md` twin output). */
  rawMarkdown: string;
  /** Markdown body with YAML frontmatter stripped. */
  bodyMarkdown: string;
  /** Last modified timestamp in ms (from filesystem stat). */
  mtimeMs: number;
}

export interface NavItem {
  title: string;
  slug: string;
  route: string;
  tier: MemoryTier;
  order: number;
}

export interface NavSection {
  section: string;
  audience: Audience;
  tier: MemoryTier;
  order: number;
  items: NavItem[];
}

export interface OwnershipRecord {
  fact: string;
  ownerTitle: string;
  ownerRoute: string;
  ownerSourcePath: string;
  tier: MemoryTier;
}

export interface Heading {
  depth: number;
  slug: string;
  text: string;
}

export interface DiagnosticIssue {
  sourcePath: string;
  kind: "dead-link" | "unknown-figure" | "duplicate-owner";
  detail: string;
}

export interface RenderedDoc {
  html: string;
  headings: Heading[];
  issues: DiagnosticIssue[];
  hasScrolly: boolean;
}

export interface RepoDocGraph {
  isDev: boolean;
  base: string;
  site: DocKitConfig["site"];
  docs: DocEntry[];
  bySlug: Record<string, DocEntry>;
  bySourcePath: Record<string, DocEntry>;
  nav: {
    reader: NavSection[];
    builder: NavSection[];
    playground: NavSection[];
  };
  ownership: OwnershipRecord[];
  ownershipIssues: DiagnosticIssue[];
  /** Auto-derived backlinks keyed by target doc slug (includes docs & spatial canvases). */
  backlinks: Record<string, BacklinkRef[]>;
  /** Auto-derived outgoing doc links keyed by source doc slug. */
  outgoingLinks: Record<string, BacklinkRef[]>;
  /** Loaded JSON Canvas 1.0 spatial canvases. */
  canvases: CanvasDocument[];
  /** Configured hoverable Wiki glossary terms. */
  glossary: GlossaryTerm[];
  /** Structured milestone tracks parsed directly from ROADMAP.md (SSoT). */
  roadmap: RoadmapTrack[];
}
