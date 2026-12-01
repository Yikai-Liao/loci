/**
 * Shared workspace scanner, link validator, and repository knowledge graph compiler (`RepoDocGraph`)
 * used by both `loci check` and the Astro site integration.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, posix, relative, resolve } from "node:path";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { visit } from "unist-util-visit";
import {
  classifyDocTier,
  formatSourceHref,
  isI18nPath,
  isL0Path,
  isRealpathInsideRepo,
  isViewsPath,
  joinRoute,
  loadLociConfig,
  normalizeRelPosix,
  resolveRepoRef,
  toPosix,
} from "./config.ts";
import {
  countFrontmatterLines,
  frontmatterIssue,
  parseDecisionMarkdown,
  parseDocumentMarkdown,
  parseDocViews,
  verifyViewTargetsAndAssets,
} from "./protocol.ts";
import type {
  BacklinkRef,
  CanvasDocument,
  DecisionRecord,
  DiagnosticIssue,
  DocEntry,
  LocaleGraphProjection,
  LociConfig,
  MemoryTier,
  NavSection,
  OwnershipRecord,
  RepoDocGraph,
  ResolvedLociConfig,
  RoadmapTrack,
  ViewContract,
} from "./types.ts";

interface SourceRange {
  start: number;
  end: number;
}

const destinationRanges = new WeakMap<object, SourceRange>();
const markdown = unified().use(remarkParse).use(remarkGfm).use(remarkMath).use(function () {
  // Record micromark's exact destination span (including optional angle brackets) so
  // renderAgentMarkdown can rewrite URLs in-place without re-serializing surrounding Markdown.
  const extensions = this.data("fromMarkdownExtensions") ?? [];
  extensions.push({
    exit: {
      resourceDestination(token) {
        const node = this.stack.at(-1);
        if (node?.type === "link") {
          destinationRanges.set(node, { start: token.start.offset, end: token.end.offset });
        }
      },
      definitionDestination(token) {
        const node = this.stack.at(-1);
        if (node?.type === "definition") {
          destinationRanges.set(node, { start: token.start.offset, end: token.end.offset });
        }
      },
    },
  });
  this.data("fromMarkdownExtensions", extensions);
});

/** Parsed remark/GFM/math Markdown AST root type. */
export type MarkdownRoot = ReturnType<typeof markdown.parse>;

/** Parses a Markdown body into a remark/GFM/math AST while recording link destination spans. */
export function parseMarkdown(body: string): MarkdownRoot {
  return markdown.parse(body);
}

type MarkdownNode = MarkdownRoot | MarkdownRoot["children"][number];
type LinkDestination = Extract<MarkdownNode, { type: "link" | "definition" }>;
type RepoLinkTarget =
  | { kind: "doc"; doc: DocEntry; href: string; twinHref: string }
  | { kind: "file"; href?: string; twinHref?: string }
  | { kind: "missing"; detail: string };

/**
 * Stats `path`, returning `undefined` when missing or traversing through a regular file (`ENOTDIR`/`ELOOP`).
 *
 * @throws {Error} On unexpected filesystem errors such as `EACCES`.
 */
export function statPath(path: string) {
  try {
    return statSync(path, { throwIfNoEntry: false });
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code !== "ENOTDIR" && code !== "ELOOP") throw error;
  }
}

/**
 * Resolves a view asset path to an absolute regular file within `repoRoot` if allowed by `tier`.
 *
 * Rejects symlink escapes and `L0` draft assets referenced from non-`L0` documents.
 */
export function viewAssetFile(repoRoot: string, path: string, tier: MemoryTier, l0Dir: string): string | undefined {
  const absolute = resolve(repoRoot, path);
  if (isRealpathInsideRepo(absolute, repoRoot) && statPath(absolute)?.isFile()
    && (tier === "l0" || !isL0Path(path, l0Dir, repoRoot))) return absolute;
}

type RelativeLink =
  | { kind: "existing"; path: string; suffix: string; isDirectory: boolean }
  | { kind: "missing"; detail: string };

function resolveRepoRelativeLink(
  href: string,
  sourcePath: string,
  tier: MemoryTier,
  { repoRoot, paths }: Pick<ResolvedLociConfig, "repoRoot" | "paths">,
): RelativeLink | undefined {
  if (/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(href)) return;
  const path = href.split(/[?#]/, 1)[0];
  if (!path) return;

  let decoded: string;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return { kind: "missing", detail: `Relative link "${href}" has invalid URL encoding.` };
  }
  if (decoded.includes("\0")) {
    return { kind: "missing", detail: `Relative link "${href}" has an invalid path.` };
  }

  const targetPath = resolve(repoRoot, dirname(sourcePath), toPosix(decoded));
  const rel = toPosix(relative(repoRoot, targetPath));
  if (!isInsideRepo(targetPath, repoRoot)) {
    return { kind: "missing", detail: `Relative link "${href}" leads outside the repository.` };
  }
  const target = statPath(targetPath);
  if (target && !isRealpathInsideRepo(targetPath, repoRoot)) {
    return { kind: "missing", detail: `Relative link "${href}" resolves through a symlink that escapes the repository root.` };
  }
  if (tier !== "l0" && isL0Path(rel, paths.l0, repoRoot)) {
    return { kind: "missing", detail: `Non-L0 document "${sourcePath}" cannot link to L0 draft path "${rel}".` };
  }
  if (!target) {
    return { kind: "missing", detail: `Broken relative link "${href}" (resolved to "${rel}").` };
  }
  return { kind: "existing", path: rel, suffix: href.slice(path.length), isDirectory: target.isDirectory() };
}

function scanDocumentLinks(
  tree: MarkdownRoot,
  sourcePath: string,
  tier: MemoryTier,
  config: Pick<ResolvedLociConfig, "repoRoot" | "paths">,
  lineOffset: number,
) {
  const destinations = new Map<string, RelativeLink | undefined>();
  const issues: DiagnosticIssue[] = [];
  visit(tree, (node) => {
    if (node.type !== "link" && node.type !== "definition") return;
    const { url } = node;
    if (!destinations.has(url)) {
      destinations.set(url, resolveRepoRelativeLink(url, sourcePath, tier, config));
    }
    const target = destinations.get(url);
    if (target?.kind === "missing") {
      const line = node.position?.start.line;
      issues.push({
        severity: "error", kind: "dead-link", sourcePath,
        line: line === undefined ? undefined : line + lineOffset, detail: target.detail,
      });
    }
  });
  return { destinations, issues };
}

function linkTarget(
  target: RelativeLink,
  graph: Pick<RepoDocGraph, "site" | "bySourcePath"> & Partial<Pick<RepoDocGraph, "docs">>,
  locale?: string,
): RepoLinkTarget {
  if (target.kind === "missing") return target;
  const { path, suffix, isDirectory } = target;
  const canonical = graph.bySourcePath[path];
  if (canonical) {
    const doc = (locale && locale !== canonical.locale
      ? graph.docs?.find((item) => item.canonicalSourcePath === path && item.locale === locale)
      : undefined) ?? canonical;
    return { kind: "doc", doc, href: `${doc.route}${suffix}`, twinHref: `${doc.route}.md${suffix}` };
  }

  const { repositoryUrl, defaultBranch } = graph.site;
  if (!repositoryUrl) return { kind: "file" };
  const kind = isDirectory ? "tree" : "blob";
  const repoPath = path.split("/").map(encodeURIComponent).join("/");
  const rewritten = `${repositoryUrl.replace(/\/+$/, "")}/${kind}/${defaultBranch}${repoPath ? `/${repoPath}` : ""}${suffix}`;
  return { kind: "file", href: rewritten, twinHref: rewritten };
}

function usedLinkDestinations(tree: MarkdownRoot) {
  const definitions = new Map<string, LinkDestination>();
  visit(tree, "definition", (node) => {
    if (!definitions.has(node.identifier)) definitions.set(node.identifier, node);
  });

  const links: Array<{
    node: Extract<MarkdownNode, { type: "link" | "linkReference" }>;
    destination: LinkDestination;
  }> = [];
  visit(tree, (node) => {
    if (node.type !== "link" && node.type !== "linkReference") return;
    const destination = node.type === "link" ? node : definitions.get(node.identifier);
    if (destination) links.push({ node, destination });
  });
  return links;
}

/**
 * Matches AST `link` and `linkReference` nodes against pre-validated relative destinations and resolves
 * target doc routes or repository blob/tree URLs for graph edges, HTML rendering, and `.md` twins.
 */
export function scanRepoLinks(
  tree: MarkdownRoot,
  destinations: ReadonlyMap<string, RelativeLink | undefined>,
  graph: Pick<RepoDocGraph, "site" | "bySourcePath"> & Partial<Pick<RepoDocGraph, "docs">>,
  locale?: string,
) {
  return usedLinkDestinations(tree).flatMap(({ node, destination }) => {
    const target = destinations.get(destination.url);
    return target ? [{ node, destination, range: destinationRanges.get(destination), target: linkTarget(target, graph, locale) }] : [];
  });
}

function isInsideRepo(path: string, repoRoot: string): boolean {
  const rel = toPosix(relative(repoRoot, resolve(repoRoot, path)));
  return rel !== ".." && !rel.startsWith("../") && !isAbsolute(rel);
}

const skippedDirectories = new Set([".git", ".astro", ".loci", "node_modules", "target", "dist"]);

function collectFiles(
  absPath: string,
  extension: string,
  accept: (absPath: string) => boolean,
): string[] {
  if (!accept(absPath)) return [];
  const stat = statPath(absPath);
  if (stat?.isFile()) return absPath.endsWith(extension) ? [absPath] : [];
  if (!stat?.isDirectory()) return [];

  const files: string[] = [];
  for (const entry of readdirSync(absPath, { withFileTypes: true })) {
    const path = resolve(absPath, entry.name);
    if (entry.isDirectory() && !skippedDirectories.has(entry.name)) {
      files.push(...collectFiles(path, extension, accept));
    } else if ((entry.isFile() || entry.isSymbolicLink()) && entry.name.endsWith(extension)
      && accept(path) && statPath(path)?.isFile()) {
      files.push(path);
    }
  }
  return files.sort();
}

function humanize(name: string): string {
  return name.replace(/[-_]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function markdownText(node: MarkdownNode): string {
  if (node.type === "inlineMath") {
    return node.value
      .replace(/\\sqrt\{([^}]+)\}/g, "√$1")
      .replace(/\\cdot\b/g, "·")
      .replace(/\\([a-zA-Z]+)/g, "$1")
      .replace(/[{}]/g, "");
  }
  if (node.type === "text" || node.type === "inlineCode") return node.value;
  if (node.type === "image" || node.type === "imageReference") return node.alt ?? "";
  return "children" in node ? node.children.map(markdownText).join("") : "";
}

type DocPlacement = Pick<DocEntry, "slug" | "tier" | "section" | "sectionOrder" | "audience">;

const decisionsPlacement = { tier: "l1", section: "Decisions", sectionOrder: 40, audience: "builder" } as const;
const harnessPlacement = { tier: "harness", section: "Harness", sectionOrder: 50, audience: "builder" } as const;
const draftsPlacement = { tier: "l0", section: "Drafts", sectionOrder: 0, audience: "builder" } as const;

interface ScannedDocument {
  sourcePath: string;
  tier: MemoryTier;
  rawMarkdown: string;
  bodyMarkdown: string;
  frontmatter: Record<string, unknown>;
  lineOffset: number;
  tree: MarkdownRoot;
  owns: string[];
  views: ViewContract[];
  links: ReturnType<typeof scanDocumentLinks>;
  issues: DiagnosticIssue[];
}

function collectDocumentPaths(config: ResolvedLociConfig, includeDrafts: boolean): Map<string, MemoryTier> {
  const { repoRoot, paths, sources } = config;
  const sourcePaths = new Map<string, MemoryTier>();
  const rel = (path: string) => toPosix(relative(repoRoot, path));
  const accept = (path: string) => isInsideRepo(path, repoRoot) && isRealpathInsideRepo(path, repoRoot)
    && !isViewsPath(rel(path), config) && !isI18nPath(rel(path), config)
    && (includeDrafts || !isL0Path(rel(path), paths.l0, repoRoot));
  const roots = [paths.l1, ...paths.l2, ...paths.harness, ...(includeDrafts ? [paths.l0] : [])];
  for (const root of roots) {
    for (const file of collectFiles(resolve(repoRoot, root), ".md", accept)) {
      const sourcePath = rel(file);
      const tier = classifyDocTier(sourcePath, config);
      if (tier !== "excluded") sourcePaths.set(sourcePath, tier);
    }
  }
  for (const rule of sources ?? []) {
    const excluded = new Set(rule.exclude?.map((path) => rel(resolve(repoRoot, path))));
    for (const file of collectFiles(resolve(repoRoot, rule.path), ".md", (path) => accept(path) && !excluded.has(rel(path)))) {
      const sourcePath = rel(file);
      if (!sourcePaths.has(sourcePath)) sourcePaths.set(sourcePath, rule.tier);
    }
  }
  return new Map([...sourcePaths].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
}

/**
 * Performs a single-pass workspace scan collecting parsed docs, `L1` decisions, duplicate `owns` claims,
 * unindexed active decisions, `.canvas` records, and all integrity diagnostics.
 */
export function scanWorkspace(config: ResolvedLociConfig, includeDrafts = true) {
  const { repoRoot, paths, viewFenceNames } = config;
  const indexPath = posix.join(paths.l1, "index.md");
  const documents = new Map<string, ScannedDocument>();
  const decisions: DecisionRecord[] = [];
  const owners = new Map<string, string>();
  let checkedDecisions = 0;

  for (const [sourcePath, tier] of collectDocumentPaths(config, includeDrafts)) {
    const isDecision = tier === "l1" && sourcePath !== indexPath && classifyDocTier(sourcePath, config) === "l1";
    if (isDecision) checkedDecisions++;
    const rawMarkdown = readFileSync(resolve(repoRoot, sourcePath), "utf8");
    const issues: DiagnosticIssue[] = [];
    let markdown: ReturnType<typeof parseDocumentMarkdown>;
    try {
      markdown = parseDocumentMarkdown(rawMarkdown);
    } catch (error) {
      issues.push(frontmatterIssue(sourcePath, error, isDecision));
      const lineOffset = countFrontmatterLines(rawMarkdown);
      markdown = { frontmatter: {}, bodyMarkdown: rawMarkdown.split(/\r?\n/).slice(lineOffset).join("\n"), lineOffset };
    }

    const { frontmatter, bodyMarkdown, lineOffset } = markdown;
    const tree = parseMarkdown(bodyMarkdown);
    if (isDecision && issues.length === 0) {
      const parsed = parseDecisionMarkdown(sourcePath, markdown, tree);
      if (parsed.record) decisions.push(parsed.record);
      issues.push(...parsed.issues);
    }

    const claims = Array.isArray(frontmatter.owns) ? frontmatter.owns : [frontmatter.owns];
    const owns = [...new Set(claims.flatMap((claim) => typeof claim === "string" && claim.trim() ? [claim.trim()] : []))];
    if (tier !== "l0") {
      for (const fact of owns) {
        const owner = owners.get(fact);
        if (owner === undefined) owners.set(fact, sourcePath);
        else issues.push({ severity: "error", kind: "duplicate-owner", sourcePath,
          detail: `Fact "${fact}" is claimed by both "${owner}" and "${sourcePath}".` });
      }
    }

    const parsed = parseDocViews({ bodyMarkdown, docPath: sourcePath, repoRoot, viewFenceNames, lineOffset }, tree);
    issues.push(...parsed.issues);
    for (const view of parsed.views) {
      issues.push(...verifyViewTargetsAndAssets(view, repoRoot, { docTier: tier, l0Dir: paths.l0 }));
    }
    const links = scanDocumentLinks(tree, sourcePath, tier, config, lineOffset);
    issues.push(...links.issues);
    documents.set(sourcePath, { sourcePath, tier, rawMarkdown, ...markdown, tree, owns, views: parsed.views, links, issues });
  }

  const indexedDecisions = new Set<string>();
  const index = documents.get(indexPath);
  if (index) {
    for (const { destination } of usedLinkDestinations(index.tree)) {
      const target = index.links.destinations.get(destination.url);
      if (target?.kind === "existing") indexedDecisions.add(target.path);
    }
  }
  for (const decision of decisions) {
    if (decision.status === "active" && !indexedDecisions.has(decision.sourcePath)) {
      documents.get(decision.sourcePath)!.issues.push({
        severity: "error", kind: "invalid-decision", sourcePath: decision.sourcePath,
        detail: `Active decision "${decision.sourcePath}" is not linked in "${indexPath}".`,
      });
    }
  }

  const canvases = scanCanvases(config, includeDrafts);
  const issues = [
    ...[...documents.values()].flatMap((doc) => doc.issues),
    ...canvases.issues,
  ];
  return { documents, decisions, checkedDecisions, owners, canvases: canvases.records, issues };
}

function buildDoc(
  source: ScannedDocument,
  placement: DocPlacement,
  config: ResolvedLociConfig,
  isDev: boolean,
  localeInfo?: { locale: string; canonicalSourcePath: string; canonicalSlug: string; isFallbackLocale: boolean },
): DocEntry {
  const { repoRoot, site, i18n } = config;
  const { sourcePath, rawMarkdown, bodyMarkdown, frontmatter, tree, owns, views } = source;
  const canonicalSourcePath = localeInfo?.canonicalSourcePath ?? sourcePath;
  const locale = localeInfo?.locale ?? i18n.defaultLocale;
  const canonicalSlug = localeInfo?.canonicalSlug ?? placement.slug;
  const isFallbackLocale = localeInfo?.isFallbackLocale ?? false;
  const absFile = resolve(repoRoot, sourcePath);
  const absCanonical = resolve(repoRoot, canonicalSourcePath);
  const h1 = tree.children.find((node) => node.type === "heading" && node.depth === 1);
  const paragraph = tree.children.find((node) => node.type === "paragraph");
  const stem = basename(canonicalSourcePath, ".md");
  const title = (typeof frontmatter.title === "string" && frontmatter.title.trim())
    || (h1 && markdownText(h1).trim())
    || humanize(/^(?:index|readme)$/i.test(stem) ? basename(dirname(absCanonical)) : stem);
  const description = (typeof frontmatter.description === "string" && frontmatter.description.trim())
    || (paragraph ? markdownText(paragraph).trim().slice(0, 180) : "");
  const explicitOrder = [frontmatter.order, frontmatter.sidebar_position]
    .find((value): value is number => typeof value === "number" && Number.isFinite(value));
  const headingNumber = /^(\d+)\.\s/.exec(title);
  const order = explicitOrder ?? (stem === "index" || !canonicalSlug.includes("/")
    ? 0
    : headingNumber ? Number(headingNumber[1]) * 10 : 1000);

  const candidates = [
    ...(typeof frontmatter.cover === "string" && frontmatter.cover.trim() ? [frontmatter.cover.trim()] : []),
    `${stem}.cover.svg`,
    ...(stem.toLowerCase() === "index" ? ["cover.svg"] : []),
  ];
  const cover = candidates.map((path) => resolve(dirname(absCanonical), path)).find((path) =>
    path.endsWith(".svg") && isInsideRepo(path, repoRoot) && isRealpathInsideRepo(path, repoRoot) && statPath(path)?.isFile(),
  );

  for (const view of views) {
    for (const target of view.targets) {
      target.href = formatSourceHref({ repoRoot, relPath: target.path, line: target.resolvedLine, isDev, site });
    }
  }

  return {
    ...placement,
    sourcePath,
    canonicalSourcePath,
    canonicalSlug,
    locale,
    isFallbackLocale,
    translations: {},
    route: joinRoute(site.base, placement.slug),
    title,
    description,
    order,
    owns,
    views,
    ...(cover && { coverPath: toPosix(relative(repoRoot, cover)), coverSvg: readFileSync(cover, "utf8").trim() }),
    frontmatter,
    rawMarkdown,
    bodyMarkdown,
    mtimeMs: statSync(absFile).mtimeMs,
  };
}

function buildNavSections(docs: DocEntry[]): NavSection[] {
  const grouped = new Map<string, NavSection>();
  for (const { section, sectionOrder, audience, tier, title, slug, route, order } of docs) {
    const key = JSON.stringify([sectionOrder, section, tier]);
    let group = grouped.get(key);
    if (!group) {
      group = { section, order: sectionOrder, audience, tier, items: [] };
      grouped.set(key, group);
    }
    group.items.push({ title, slug, route, tier, order });
  }
  return [...grouped.values()]
    .sort((a, b) => a.order - b.order || a.section.localeCompare(b.section))
    .map((group) => {
      group.items.sort((a, b) => a.order - b.order || a.title.localeCompare(b.title));
      return group;
    });
}

function buildOwnership(owners: ReadonlyMap<string, string>, bySourcePath: Record<string, DocEntry>): OwnershipRecord[] {
  const ownership: OwnershipRecord[] = [];
  for (const [fact, sourcePath] of owners) {
    const doc = bySourcePath[sourcePath];
    if (doc) ownership.push({
      fact, ownerTitle: doc.title, ownerRoute: doc.route, ownerSourcePath: doc.sourcePath, tier: doc.tier,
    });
  }
  return ownership.sort((a, b) => a.fact.localeCompare(b.fact));
}

function docRef({ slug, title, route, section, description }: DocEntry): BacklinkRef {
  return { sourceKind: "doc", slug, title, route, section, description };
}

function addRef(refs: Record<string, BacklinkRef[]>, slug: string, ref: BacklinkRef): void {
  const list = (refs[slug] ??= []);
  if (!list.some((item) => item.slug === ref.slug && item.sourceKind === ref.sourceKind)) list.push(ref);
}

/** Resolves `file` nodes in any JSON Canvas spec (including `_views/*.canvas`) against localized `graph.docs`. */
export function resolveCanvasSpec(
  rawCanvas: unknown,
  graph: Pick<RepoDocGraph, "bySourcePath" | "docs">,
  locale?: string,
): unknown {
  if (!rawCanvas || typeof rawCanvas !== "object" || Array.isArray(rawCanvas)) return rawCanvas;
  const spec = rawCanvas as { nodes?: CanvasDocument["nodes"] };
  if (!Array.isArray(spec.nodes)) return rawCanvas;
  const resolvedNodes = spec.nodes.map((node) => {
    if (!node || typeof node !== "object" || node.type !== "file" || typeof node.file !== "string") return node;
    const relPath = normalizeRelPosix(node.file);
    const canonical = graph.bySourcePath[relPath];
    if (!canonical) return node;
    const target = (locale && locale !== canonical.locale
      ? graph.docs.find((doc) => doc.canonicalSourcePath === relPath && doc.locale === locale)
      : undefined) ?? canonical;
    return {
      ...node,
      resolvedTitle: target.title,
      resolvedRoute: target.route,
      resolvedSlug: target.slug,
      resolvedDescription: target.description,
      resolvedTier: target.tier,
      resolvedCoverSvg: target.coverSvg,
    };
  });
  return { ...rawCanvas, nodes: resolvedNodes };
}
export function readCanvasJson(absPath: string): unknown {
  try {
    return JSON.parse(readFileSync(absPath, "utf8"));
  } catch {
    return undefined;
  }
}

interface ScannedCanvas {
  canvas: CanvasDocument;
  fileTargets: Map<CanvasDocument["nodes"][number], string>;
}

function scanCanvases(config: ResolvedLociConfig, includeDrafts: boolean) {
  const { repoRoot, paths } = config;
  const records: ScannedCanvas[] = [];
  const issues: DiagnosticIssue[] = [];
  if (!paths.canvases) return { records, issues };
  const canvasRoot = resolve(repoRoot, paths.canvases);
  const files = collectFiles(canvasRoot, ".canvas", (path) => {
    if (!isInsideRepo(path, repoRoot) || !isRealpathInsideRepo(path, repoRoot)) return false;
    const rel = toPosix(relative(repoRoot, path));
    return !isViewsPath(rel, config) && (includeDrafts || !isL0Path(rel, paths.l0, repoRoot));
  });

  for (const file of files) {
    const sourcePath = toPosix(relative(repoRoot, file));
    const issue = (detail: string) => issues.push({ severity: "error", kind: "dead-link", sourcePath, detail });
    const parsed = readCanvasJson(file) as Partial<CanvasDocument> | undefined;
    if (parsed === undefined) {
      issue(`Canvas "${sourcePath}" must contain valid JSON.`);
      continue;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
    const { nodes = [], edges = [] } = parsed;
    const id = toPosix(relative(canvasRoot, file)).slice(0, -".canvas".length);
    const title = typeof parsed.title === "string" ? parsed.title : humanize(basename(id));
    const description = typeof parsed.description === "string" ? parsed.description : "";
    const declaredTier = parsed.tier;
    const tier = isL0Path(sourcePath, paths.l0, repoRoot) ? "l0"
      : declaredTier === "l0" || declaredTier === "l1" || declaredTier === "harness" ? declaredTier : "l2";
    if (tier === "l0" && !includeDrafts) continue;

    const fileTargets: ScannedCanvas["fileTargets"] = new Map();
    if (Array.isArray(nodes)) {
      for (const node of nodes) {
        if (node?.type !== "file") continue;
        const label = `Canvas file node "${node.id ?? "(unnamed)"}"`;
        if (typeof node.file !== "string" || !node.file.trim()) {
          issue(`${label} is missing its file path.`);
          continue;
        }
        const target = resolve(repoRoot, toPosix(node.file));
        const rel = toPosix(relative(repoRoot, target));
        if (!isInsideRepo(target, repoRoot) || !statPath(target)?.isFile()) {
          issue(`${label} points to missing file "${node.file}".`);
        } else if (!isRealpathInsideRepo(target, repoRoot)) {
          issue(`${label} points to "${node.file}" through a symlink that escapes the repository root.`);
        } else {
          fileTargets.set(node, rel);
        }
      }
    }
    if (Array.isArray(nodes) && Array.isArray(edges)) {
      records.push({ canvas: { id, sourcePath, title, description, tier, nodes, edges }, fileTargets });
    }
  }
  return { records, issues };
}

function compileCanvases(
  records: ScannedCanvas[],
  graph: Pick<RepoDocGraph, "base" | "bySourcePath" | "backlinks">,
): CanvasDocument[] {
  return records.map(({ canvas, fileTargets }) => {
    const { id, title, description, nodes } = canvas;
    const ref: BacklinkRef = {
      sourceKind: "canvas",
      slug: `canvas:${id}`,
      title: `${title} (Canvas)`,
      route: joinRoute(graph.base, `canvas/${id}`),
      section: "Spatial Canvas",
      description: description || "Interactive spatial relationship map",
    };
    const resolvedNodes = nodes.flatMap((node) => {
      if (!node || typeof node !== "object") return [];
      if (node.type === "embed") return typeof node.view === "string" && node.view ? [node] : [];
      const path = fileTargets.get(node);
      const target = path === undefined ? undefined : graph.bySourcePath[path];
      if (!target) return [node];
      addRef(graph.backlinks, target.slug, ref);
      return [{
        ...node,
        resolvedTitle: target.title,
        resolvedRoute: target.route,
        resolvedSlug: target.slug,
        resolvedDescription: target.description,
        resolvedTier: target.tier,
        resolvedCoverSvg: target.coverSvg,
      }];
    });
    return { ...canvas, nodes: resolvedNodes };
  });
}

function buildRoadmap(tree: MarkdownRoot, links: ReturnType<typeof scanRepoLinks>): RoadmapTrack[] {
  const destinations = new Map(links.map((link) => [link.node, link.target]));
  const tracks: RoadmapTrack[] = [];
  let track: RoadmapTrack | undefined;
  let subsection: string | undefined;

  for (const node of tree.children) {
    if (node.type === "heading" && node.depth === 2) {
      const title = markdownText(node).trim();
      const lower = title.toLowerCase();
      const status = /deferred|not planned/.test(lower) ? "deferred" : /core|engine/.test(lower) ? "active" : "planned";
      track = { id: lower.replace(/[^a-z0-9]+/g, "-"), title, status, items: [] };
      tracks.push(track);
      subsection = undefined;
    } else if (track && node.type === "heading" && node.depth === 3) {
      subsection = markdownText(node).trim();
    } else if (track && node.type === "list") {
      for (const item of node.children) {
        const paragraph = item.children[0];
        if (paragraph?.type !== "paragraph") continue;
        const bold = paragraph.children[0];
        const text = markdownText(paragraph).trim();
        const title = bold?.type === "strong"
          ? markdownText(bold).replace(/:\s*$/, "").trim()
          : text.length > 72 ? `${text.slice(0, 72)}…` : text;
        const summary = bold?.type === "strong"
          ? paragraph.children.slice(1).map(markdownText).join("").replace(/^\s*:?\s*/, "")
          : text;
        const links: Array<{ label: string; route: string }> = [];
        visit(item, (link) => {
          if (link.type !== "link" && link.type !== "linkReference") return;
          const target = destinations.get(link);
          if (target?.kind === "doc") links.push({ label: markdownText(link), route: target.href });
        });
        track.items.push({ title, summary, subsection, links });
      }
    }
  }
  return tracks;
}

/** Options controlling draft inclusion and dev-mode source links during graph compilation. */
export interface GraphBuildOptions {
  includeDrafts?: boolean;
  isDev?: boolean;
}

const graphRoots = new WeakMap<RepoDocGraph, string>();
const graphIntegrityIssues = new WeakMap<RepoDocGraph, DiagnosticIssue[]>();
const docMetadata = new WeakMap<DocEntry, Pick<ScannedDocument, "issues" | "lineOffset" | "links">>();

/** Returns integrity diagnostics collected while compiling `graph` (empty if compiled externally). */
export function getGraphIntegrityIssues(graph: RepoDocGraph): readonly DiagnosticIssue[] {
  return graphIntegrityIssues.get(graph) ?? [];
}

/**
 * Returns cached parse/link metadata for `doc` when compiled by `buildRepositoryGraph`,
 * or parses `doc.bodyMarkdown` and validates relative links on demand.
 */
export function getDocRenderContext(
  doc: DocEntry,
  graph: RepoDocGraph,
  configInput?: LociConfig | ResolvedLociConfig,
) {
  const repoRoot = graphRoots.get(graph) ?? resolve(configInput?.repoRoot ?? process.cwd());
  const tree = parseMarkdown(doc.bodyMarkdown);
  const metadata = docMetadata.get(doc);
  if (metadata) return { repoRoot, tree, ...metadata };
  const lineOffset = countFrontmatterLines(doc.rawMarkdown);
  const links = scanDocumentLinks(tree, doc.canonicalSourcePath || doc.sourcePath, doc.tier, { repoRoot, paths: graph.paths }, lineOffset);
  return { repoRoot, tree, lineOffset, links, issues: links.issues };
}

/**
 * Compiles the full repository knowledge graph (`docs`, `decisions`, `views`, `nav`, `ownership`,
 * `backlinks`, `canvases`, and `roadmap`).
 *
 * Passing a boolean for `options` sets both `includeDrafts` and `isDev` to that value.
 *
 * @throws {Error} When `configInput` fails to load or two documents produce the same route `slug`.
 */
export function buildRepositoryGraph(
  configInput?: LociConfig | ResolvedLociConfig,
  options?: boolean | GraphBuildOptions,
): RepoDocGraph {
  const config = configInput && "viewFenceNames" in configInput
    ? configInput
    : loadLociConfig(configInput?.repoRoot, configInput);
  const { repoRoot, site, i18n, paths, sources, glossary } = config;
  const { includeDrafts = false, isDev = false } = typeof options === "boolean"
    ? { includeDrafts: options, isDev: options }
    : options ?? {};

  const scan = scanWorkspace(config, includeDrafts);
  const docs: DocEntry[] = [];
  const bySourcePath: Record<string, DocEntry> = Object.create(null);
  const bySlug: Record<string, DocEntry> = Object.create(null);
  const rel = (path: string) => toPosix(relative(repoRoot, path));
  const filesBelow = (root: string) => [...scan.documents.keys()]
    .map((path) => resolve(repoRoot, path)).filter((file) => isInsideRepo(file, root));
  const defaultSectionLabels = i18n.locales[i18n.defaultLocale]?.sectionLabels ?? {};

  const addDoc = (file: string, placement: DocPlacement) => {
    const sourcePath = rel(file);
    if (bySourcePath[sourcePath]) return;
    const source = scan.documents.get(sourcePath)!;
    const localizedPlacement = {
      ...placement,
      section: defaultSectionLabels[placement.section] ?? placement.section,
    };
    const doc = buildDoc(source, localizedPlacement, config, isDev);
    if (bySlug[doc.slug]) {
      throw new Error(`[@loci/core] Duplicate route slug "${doc.slug}" generated from "${sourcePath}".`);
    }
    bySlug[doc.slug] = bySourcePath[sourcePath] = doc;
    docs.push(doc);
    const { issues, lineOffset, links } = source;
    docMetadata.set(doc, { issues, lineOffset, links });
  };

  const slugBelow = (root: string, file: string) => toPosix(relative(root, file)).slice(0, -3);
  if (sources) {
    for (const [index, rule] of sources.entries()) {
      const root = resolve(repoRoot, rule.path);
      const excluded = new Set(rule.exclude?.map((path) => rel(resolve(repoRoot, path))));
      for (const file of filesBelow(root)) {
        if (scan.documents.get(rel(file))?.tier === "l0" || excluded.has(rel(file))) continue;
        const name = root === file ? basename(file, ".md").toLowerCase() : slugBelow(root, file);
        const slug = joinRoute(rule.routePrefix ?? "/", name).slice(1);
        addDoc(file, {
          slug,
          tier: rule.tier,
          audience: rule.audience,
          section: rule.section,
          sectionOrder: rule.sectionOrder ?? (index + 1) * 10,
        });
      }
    }
  } else {
    for (const path of paths.l2) {
      const root = resolve(repoRoot, path);
      for (const file of filesBelow(root)) {
        if (scan.documents.get(rel(file))?.tier !== "l2") continue;
        const slug = slugBelow(root, file);
        const folder = slug.includes("/") ? slug.split("/")[0] : undefined;
        const audience = folder && /^(design|architecture|internals|spec|specs|rfcs)$/i.test(folder) ? "builder" : "reader";
        addDoc(file, {
          slug,
          tier: "l2",
          audience,
          section: folder ? humanize(folder) : "Documentation",
          sectionOrder: !folder ? 10 : audience === "reader" ? 20 : 30,
        });
      }
    }

    const root = resolve(repoRoot, paths.l1);
    for (const file of filesBelow(root)) {
      if (scan.documents.get(rel(file))?.tier === "l1") {
        addDoc(file, { ...decisionsPlacement, slug: `decisions/${slugBelow(root, file)}` });
      }
    }
    for (const path of paths.harness) {
      const file = resolve(repoRoot, path);
      if (scan.documents.get(rel(file))?.tier === "harness") {
        addDoc(file, { ...harnessPlacement, slug: `harness/${basename(file, ".md").toLowerCase()}` });
      }
    }
  }

  if (includeDrafts) {
    const root = resolve(repoRoot, paths.l0);
    for (const file of filesBelow(root)) {
      addDoc(file, { ...draftsPlacement, slug: `drafts/${slugBelow(root, file)}` });
    }
  }

  const canonicalDocs = [...docs];
  const canonicalDecisions = scan.decisions.map((d) => ({
    ...d,
    locale: i18n.defaultLocale,
    canonicalSourcePath: d.sourcePath,
  }));
  const decisionByCanonical = new Map(canonicalDecisions.map((d) => [d.sourcePath, d]));
  const extraTrees = new WeakMap<DocEntry, MarkdownRoot>();

  for (const locale of Object.keys(i18n.locales)) {
    if (locale === i18n.defaultLocale) continue;
    const sectionLabels = i18n.locales[locale]?.sectionLabels ?? {};
    for (const canonical of canonicalDocs) {
      const slug = `${locale}/${canonical.canonicalSlug}`;
      const section = sectionLabels[canonical.section] ?? canonical.section;
      const overlayRel = posix.join(i18n.dir, locale, canonical.sourcePath);
      const overlayAbs = resolve(repoRoot, overlayRel);
      let localizedDoc: DocEntry;

      if (isInsideRepo(overlayAbs, repoRoot) && isRealpathInsideRepo(overlayAbs, repoRoot) && statPath(overlayAbs)?.isFile()) {
        const rawMarkdown = readFileSync(overlayAbs, "utf8");
        const issues: DiagnosticIssue[] = [];
        let parsedMd: ReturnType<typeof parseDocumentMarkdown>;
        try {
          parsedMd = parseDocumentMarkdown(rawMarkdown);
        } catch (error) {
          issues.push(frontmatterIssue(overlayRel, error, false));
          const lineOffset = countFrontmatterLines(rawMarkdown);
          parsedMd = { frontmatter: {}, bodyMarkdown: rawMarkdown.split(/\r?\n/).slice(lineOffset).join("\n"), lineOffset };
        }
        const tree = parseMarkdown(parsedMd.bodyMarkdown);
        const parsedViews = parseDocViews({
          bodyMarkdown: parsedMd.bodyMarkdown,
          docPath: canonical.sourcePath,
          repoRoot,
          viewFenceNames: config.viewFenceNames,
          lineOffset: parsedMd.lineOffset,
        }, tree);
        issues.push(...parsedViews.issues);
        for (const view of parsedViews.views) {
          issues.push(...verifyViewTargetsAndAssets(view, repoRoot, { docTier: canonical.tier, l0Dir: paths.l0 }));
        }
        const links = scanDocumentLinks(tree, canonical.sourcePath, canonical.tier, config, parsedMd.lineOffset);
        issues.push(...links.issues);
        scan.issues.push(...issues);

        localizedDoc = buildDoc(
          {
            sourcePath: overlayRel,
            tier: canonical.tier,
            rawMarkdown,
            ...parsedMd,
            frontmatter: { ...canonical.frontmatter, ...parsedMd.frontmatter },
            tree,
            owns: canonical.owns,
            views: parsedViews.views,
            links,
            issues,
          },
          { slug, tier: canonical.tier, audience: canonical.audience, section, sectionOrder: canonical.sectionOrder },
          config,
          isDev,
          { locale, canonicalSourcePath: canonical.sourcePath, canonicalSlug: canonical.canonicalSlug, isFallbackLocale: false },
        );
        localizedDoc.order = canonical.order;
        docMetadata.set(localizedDoc, { issues, lineOffset: parsedMd.lineOffset, links });
        extraTrees.set(localizedDoc, tree);
      } else {
        localizedDoc = {
          ...canonical,
          slug,
          locale,
          section,
          isFallbackLocale: true,
          translations: {},
          route: joinRoute(site.base, slug),
        };
        const canonicalMeta = docMetadata.get(canonical);
        if (canonicalMeta) docMetadata.set(localizedDoc, canonicalMeta);
      }

      if (bySlug[localizedDoc.slug]) {
        throw new Error(`[@loci/core] Duplicate localized route slug "${localizedDoc.slug}".`);
      }
      bySlug[localizedDoc.slug] = localizedDoc;
      docs.push(localizedDoc);
    }
  }

  for (const canonical of canonicalDocs) {
    const family = docs.filter((d) => d.canonicalSourcePath === canonical.sourcePath);
    const translations: Record<string, string> = {};
    for (const member of family) {
      translations[member.locale] = canonical.sourcePath === "README.md"
        ? (member.locale === i18n.defaultLocale ? site.base : joinRoute(site.base, member.locale))
        : member.route;
    }
    for (const member of family) member.translations = translations;
  }

  const indexes = { site, bySourcePath, docs };
  const backlinks: RepoDocGraph["backlinks"] = Object.create(null);
  const outgoingLinks: RepoDocGraph["outgoingLinks"] = Object.create(null);
  const roadmapsByLocale: Record<string, RoadmapTrack[]> = Object.create(null);
  for (const doc of docs) {
    const tree = scan.documents.get(doc.sourcePath)?.tree ?? extraTrees.get(doc) ?? parseMarkdown(doc.bodyMarkdown);
    const destinations = docMetadata.get(doc)!.links.destinations;
    const links = scanRepoLinks(tree, destinations, indexes, doc.locale);
    for (const { target } of links) {
      if (target.kind !== "doc" || target.doc === doc) continue;
      addRef(outgoingLinks, doc.slug, docRef(target.doc));
      addRef(backlinks, target.doc.slug, docRef(doc));
    }
    if (doc.canonicalSourcePath === "ROADMAP.md") {
      roadmapsByLocale[doc.locale] = buildRoadmap(tree, links);
    }
  }

  let roadmap = roadmapsByLocale[i18n.defaultLocale] ?? [];
  const roadmapPath = resolve(repoRoot, "ROADMAP.md");
  if (!bySourcePath["ROADMAP.md"] && isRealpathInsideRepo(roadmapPath, repoRoot)
    && !isL0Path("ROADMAP.md", paths.l0, repoRoot) && statPath(roadmapPath)?.isFile()) {
    const scanned = scan.documents.get("ROADMAP.md");
    const tree = scanned?.tree ?? parseMarkdown(parseDocumentMarkdown(readFileSync(roadmapPath, "utf8")).bodyMarkdown);
    const destinations = scanned?.links.destinations ?? scanDocumentLinks(tree, "ROADMAP.md", "harness", config, 0).destinations;
    roadmap = buildRoadmap(tree, scanRepoLinks(tree, destinations, indexes, i18n.defaultLocale));
    roadmapsByLocale[i18n.defaultLocale] = roadmap;
  }

  const localized: Record<string, LocaleGraphProjection> = Object.create(null);
  for (const [locale, meta] of Object.entries(i18n.locales)) {
    const localeDocs = docs.filter((doc) => doc.locale === locale);
    const localeDecisions: DecisionRecord[] = [];
    for (const canonicalDec of canonicalDecisions) {
      if (locale === i18n.defaultLocale) {
        localeDecisions.push(canonicalDec);
        continue;
      }
      const member = localeDocs.find((d) => d.canonicalSourcePath === canonicalDec.sourcePath);
      if (member && !member.isFallbackLocale) {
        const parsedMd = parseDocumentMarkdown(member.rawMarkdown);
        const tree = extraTrees.get(member) ?? parseMarkdown(parsedMd.bodyMarkdown);
        const parsed = parseDecisionMarkdown(member.sourcePath, parsedMd, tree);
        if (parsed.record) {
          localeDecisions.push({
            ...parsed.record,
            locale,
            canonicalSourcePath: canonicalDec.sourcePath,
          });
          continue;
        }
      }
      const fallback = decisionByCanonical.get(canonicalDec.sourcePath);
      if (fallback) localeDecisions.push({ ...fallback, locale });
    }
    localized[locale] = {
      locale,
      label: meta.label,
      lang: meta.lang,
      homeRoute: locale === i18n.defaultLocale ? site.base : joinRoute(site.base, locale),
      nav: {
        reader: buildNavSections(localeDocs.filter((doc) => doc.tier !== "l0" && doc.audience === "reader")),
        builder: buildNavSections(localeDocs.filter((doc) => doc.tier !== "l0" && doc.audience === "builder")),
        drafts: buildNavSections(localeDocs.filter((doc) => doc.tier === "l0")),
      },
      decisions: localeDecisions,
      roadmap: roadmapsByLocale[locale] ?? roadmap,
    };
  }

  const defaultProjection = localized[i18n.defaultLocale];
  const graph: RepoDocGraph = {
    site,
    bySourcePath,
    bySlug,
    base: site.base,
    paths,
    isDev,
    includeDrafts,
    repoRef: resolveRepoRef(repoRoot, site),
    docs,
    decisions: canonicalDecisions,
    views: canonicalDocs.flatMap((doc) => doc.views),
    nav: defaultProjection.nav,
    localized,
    ownership: buildOwnership(scan.owners, bySourcePath),
    ownershipIssues: scan.issues.filter((issue) => issue.kind === "duplicate-owner"),
    backlinks,
    outgoingLinks,
    canvases: compileCanvases(scan.canvases, { bySourcePath, base: site.base, backlinks }),
    glossary,
    roadmap,
  };
  graphRoots.set(graph, repoRoot);
  graphIntegrityIssues.set(graph, scan.issues);
  return graph;
}
