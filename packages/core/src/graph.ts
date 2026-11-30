/**
 * Single authority for repository-to-knowledge-graph compilation.
 *
 * Decisions hidden here:
 * - Traverses configured repo directories and standalone files without copying them.
 * - Enforces the L0 Playground invariant: playground files enter the graph ONLY when `isDev` is true.
 * - Derives slugs, routes, fallback titles (H1 -> filename), and automatic navigation from
 *   filesystem structure + per-file frontmatter (zero central sidebar config).
 * - Aggregates decentralized `owns: [...]` claims and detects duplicate-owner collisions.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import matter from "gray-matter";
import type {
  Audience,
  BacklinkRef,
  CanvasDocument,
  CanvasEdge,
  CanvasNode,
  DiagnosticIssue,
  DocEntry,
  DocKitConfig,
  MemoryTier,
  NavSection,
  OwnershipRecord,
  RepoDocGraph,
  RoadmapItem,
  RoadmapTrack,
} from "./types.ts";

function toPosix(p: string): string {
  return p.split(sep).join("/");
}

export function normalizeBase(base = "/"): string {
  let out = base.trim();
  if (!out.startsWith("/")) out = `/${out}`;
  if (!out.endsWith("/")) out = `${out}/`;
  return out;
}

export function joinRoute(base: string, slug: string): string {
  const b = normalizeBase(base);
  const clean = slug.replace(/^\/+|\/+$/g, "");
  return clean ? `${b}${clean}` : b;
}

function collectMarkdownFiles(absPath: string, out: string[] = []): string[] {
  if (!existsSync(absPath)) return out;
  const stat = statSync(absPath);
  if (stat.isFile()) {
    if (absPath.endsWith(".md")) out.push(absPath);
    return out;
  }
  for (const entry of readdirSync(absPath)) {
    if (
      entry === "node_modules" ||
      entry === "target" ||
      entry === "dist" ||
      entry === ".git" ||
      entry === ".vitepress" ||
      entry === ".astro"
    ) {
      continue;
    }
    const full = join(absPath, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      collectMarkdownFiles(full, out);
    } else if (entry.endsWith(".md")) {
      out.push(full);
    }
  }
  return out;
}

function extractH1(body: string): string | null {
  const match = body.match(/^\s*#\s+(.+?)\s*$/m);
  return match ? match[1].replace(/`([^`]+)`/g, "$1").trim() : null;
}

function extractDescription(body: string): string {
  const lines = body
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(
      (l) =>
        l.length > 0 &&
        !l.startsWith("#") &&
        !l.startsWith("```") &&
        !l.startsWith(">") &&
        !l.startsWith("|") &&
        !l.startsWith("<") &&
        !l.startsWith("<!--"),
    );
  const first = lines[0] ?? "";
  return first
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\$([^$]+)\$/g, (_m, expr: string) =>
      expr
        .replace(/\\sqrt\{([^}]+)\}/g, "√$1")
        .replace(/\\log\b/g, "log")
        .replace(/\\cdot\b/g, "·")
        .replace(/\\text\{([^}]+)\}/g, "$1")
        .replace(/\\([a-zA-Z]+)/g, "$1")
        .replace(/[{}]/g, ""),
    )
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .slice(0, 180);
}

function humanizeFileName(filePath: string): string {
  const name = basename(filePath, ".md");
  if (name.toLowerCase() === "index" || name.toLowerCase() === "readme") {
    const parent = basename(resolve(filePath, ".."));
    return parent.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  }
  return name.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function deriveSlug(
  sourceRelPath: string,
  rulePath: string,
  routePrefix: string | undefined,
  isSingleFile: boolean,
): string {
  const prefix = (routePrefix ?? "").replace(/^\/+|\/+$/g, "");
  let sub: string;
  if (isSingleFile) {
    sub = basename(sourceRelPath, ".md").toLowerCase();
  } else {
    const cleanRule = rulePath.replace(/^\/+|\/+$/g, "");
    const stripped = sourceRelPath.startsWith(`${cleanRule}/`)
      ? sourceRelPath.slice(cleanRule.length + 1)
      : sourceRelPath;
    sub = stripped
      .replace(/(^|\/)(index|README)\.md$/i, "")
      .replace(/\.md$/i, "")
      .replace(/^\/+|\/+$/g, "");
  }
  const parts = [prefix, sub].filter(Boolean);
  return parts.join("/") || "index";
}

function parseOwns(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((v) => String(v).trim()).filter(Boolean);
  }
  if (typeof raw === "string" && raw.trim()) {
    return [raw.trim()];
  }
  return [];
}

function parseOrder(fm: Record<string, unknown>, title: string, slug: string): number {
  if (typeof fm.order === "number" && Number.isFinite(fm.order)) return fm.order;
  if (typeof fm.sidebar_position === "number" && Number.isFinite(fm.sidebar_position)) {
    return fm.sidebar_position;
  }
  // Index / overview pages naturally sort first within a section.
  if (slug.endsWith("/index") || !slug.includes("/")) return 0;
  // Support existing numeric prefixes in headings like "# 4. The block partition" without requiring numbered filenames.
  const headingNum = title.match(/^(\d+)\.\s+/);
  if (headingNum) return Number(headingNum[1]) * 10;
  return 1000;
}

function buildNavSections(docs: DocEntry[], audience: Audience, tierFilter?: MemoryTier): NavSection[] {
  const grouped = new Map<string, NavSection>();
  for (const doc of docs) {
    if (tierFilter) {
      if (doc.tier !== tierFilter) continue;
    } else {
      if (doc.tier === "playground") continue;
      if (doc.audience !== audience) continue;
    }
    const key = `${doc.sectionOrder}:${doc.section}`;
    let sec = grouped.get(key);
    if (!sec) {
      sec = {
        section: doc.section,
        audience: doc.audience,
        tier: doc.tier,
        order: doc.sectionOrder,
        items: [],
      };
      grouped.set(key, sec);
    }
    sec.items.push({
      title: doc.title,
      slug: doc.slug,
      route: doc.route,
      tier: doc.tier,
      order: doc.order,
    });
  }
  const sections = [...grouped.values()].sort(
    (a, b) => a.order - b.order || a.section.localeCompare(b.section),
  );
  for (const sec of sections) {
    sec.items.sort((a, b) => a.order - b.order || a.title.localeCompare(b.title));
  }
  return sections;
}

export function buildRepositoryGraph(config: DocKitConfig, isDev: boolean): RepoDocGraph {
  const repoRoot = resolve(config.repoRoot);
  const base = normalizeBase(config.site.base ?? "/");
  const docs: DocEntry[] = [];
  const seenSource = new Set<string>();
  const seenSlug = new Set<string>();

  const addFile = (
    absFile: string,
    opts: {
      rulePath: string;
      routePrefix?: string;
      isSingleFile: boolean;
      section: string;
      sectionOrder: number;
      tier: MemoryTier;
      audience: Audience;
    },
  ) => {
    const sourcePath = toPosix(relative(repoRoot, absFile));
    if (seenSource.has(sourcePath)) return;
    seenSource.add(sourcePath);

    const rawMarkdown = readFileSync(absFile, "utf8");
    const parsed = matter(rawMarkdown);
    const fm = (parsed.data ?? {}) as Record<string, unknown>;
    const bodyMarkdown = parsed.content;

    // Allow per-file frontmatter overrides for lifecycle/audience without touching central config.
    const tier = (typeof fm.tier === "string" ? fm.tier : opts.tier) as MemoryTier;
    const audience = (typeof fm.audience === "string" ? fm.audience : opts.audience) as Audience;
    const section = typeof fm.section === "string" ? fm.section : opts.section;
    const title =
      (typeof fm.title === "string" && fm.title.trim()) ||
      extractH1(bodyMarkdown) ||
      humanizeFileName(absFile);
    const description =
      (typeof fm.description === "string" && fm.description.trim()) ||
      extractDescription(bodyMarkdown);

    const slug =
      typeof fm.slug === "string" && fm.slug.trim()
        ? fm.slug.replace(/^\/+|\/+$/g, "")
        : deriveSlug(sourcePath, opts.rulePath, opts.routePrefix, opts.isSingleFile);

    if (seenSlug.has(slug)) {
      throw new Error(
        `[@loci/core] Duplicate route slug "${slug}" generated from "${sourcePath}".`,
      );
    }
    seenSlug.add(slug);

    const order = parseOrder(fm, title, slug);
    const owns = parseOwns(fm.owns);
    const mtimeMs = statSync(absFile).mtimeMs;

    // Co-located Memory Palace cover SVG discovery:
    // 1. Explicit frontmatter `cover: ./my-cover.svg` (relative to the `.md` file)
    // 2. Sibling `<stem>.cover.svg` (or `cover.svg` for `index.md`) right next to the `.md` file
    let coverSvg: string | undefined;
    let coverPath: string | undefined;
    const absDir = dirname(absFile);
    const stem = basename(absFile, ".md");
    const candidates: string[] = [];
    if (typeof fm.cover === "string" && fm.cover.trim()) {
      candidates.push(resolve(absDir, fm.cover.trim()));
    }
    candidates.push(join(absDir, `${stem}.cover.svg`));
    if (stem.toLowerCase() === "index") {
      candidates.push(join(absDir, "cover.svg"));
    }
    for (const cand of candidates) {
      if (cand.endsWith(".svg") && existsSync(cand) && statSync(cand).isFile()) {
        coverSvg = readFileSync(cand, "utf8").trim();
        coverPath = toPosix(relative(repoRoot, cand));
        break;
      }
    }

    docs.push({
      sourcePath,
      slug,
      route: joinRoute(base, slug),
      title,
      description,
      tier,
      audience,
      section,
      sectionOrder: opts.sectionOrder,
      order,
      owns,
      coverSvg,
      coverPath,
      frontmatter: fm,
      rawMarkdown,
      bodyMarkdown,
      mtimeMs,
    });
  };

  // 1. Ingest committed L1 & L2 sources
  for (const [idx, rule] of config.sources.entries()) {
    const absTarget = resolve(repoRoot, rule.path);
    if (!existsSync(absTarget)) continue;
    const isSingleFile = statSync(absTarget).isFile();
    const excludeSet = new Set((rule.exclude ?? []).map((p) => toPosix(p)));
    const files = collectMarkdownFiles(absTarget).sort();
    for (const file of files) {
      const rel = toPosix(relative(repoRoot, file));
      if (excludeSet.has(rel)) continue;
      addFile(file, {
        rulePath: toPosix(rule.path),
        routePrefix: rule.routePrefix,
        isSingleFile,
        section: rule.section,
        sectionOrder: rule.sectionOrder ?? (idx + 1) * 10,
        tier: rule.tier,
        audience: rule.audience,
      });
    }
  }

  // 2. Single authority gate for L0 Session Playground: strictly DEV-ONLY.
  if (isDev && config.playground) {
    const absPg = resolve(repoRoot, config.playground.dir);
    if (existsSync(absPg)) {
      const files = collectMarkdownFiles(absPg).sort();
      for (const file of files) {
        addFile(file, {
          rulePath: toPosix(config.playground.dir),
          routePrefix: config.playground.routePrefix ?? "_playground",
          isSingleFile: false,
          section: "Session Playground",
          sectionOrder: 0,
          tier: "playground",
          audience: "builder",
        });
      }
    }
  }

  // 3. Build decentralized Single-Owner Fact table + detect collisions
  const ownership: OwnershipRecord[] = [];
  const ownershipIssues: DiagnosticIssue[] = [];
  const factOwner = new Map<string, DocEntry>();
  for (const doc of docs) {
    if (doc.tier === "playground") continue;
    for (const fact of doc.owns) {
      const existing = factOwner.get(fact);
      if (existing) {
        ownershipIssues.push({
          sourcePath: doc.sourcePath,
          kind: "duplicate-owner",
          detail: `Fact "${fact}" is claimed by both "${existing.sourcePath}" and "${doc.sourcePath}".`,
        });
      } else {
        factOwner.set(fact, doc);
        ownership.push({
          fact,
          ownerTitle: doc.title,
          ownerRoute: doc.route,
          ownerSourcePath: doc.sourcePath,
          tier: doc.tier,
        });
      }
    }
  }
  ownership.sort((a, b) => a.fact.localeCompare(b.fact));

  const bySlug: Record<string, DocEntry> = {};
  const bySourcePath: Record<string, DocEntry> = {};
  for (const doc of docs) {
    bySlug[doc.slug] = doc;
    bySourcePath[doc.sourcePath] = doc;
  }

  // 4. Derive automatic backlinks & outgoing links from standard relative Markdown links
  const backlinks: Record<string, BacklinkRef[]> = {};
  const outgoingLinks: Record<string, BacklinkRef[]> = {};
  const pushUniqueRef = (map: Record<string, BacklinkRef[]>, key: string, ref: BacklinkRef) => {
    const list = (map[key] ??= []);
    if (!list.some((r) => r.slug === ref.slug && r.sourceKind === ref.sourceKind)) {
      list.push(ref);
    }
  };

  for (const doc of docs) {
    const absDir = dirname(resolve(repoRoot, doc.sourcePath));
    const segments = doc.bodyMarkdown.split(/(```[\s\S]*?```)/g);
    for (let i = 0; i < segments.length; i += 2) {
      const seg = segments[i];
      const linkRe = /\[([^\]]+)\]\(([^)\s]+)\)/g;
      for (const m of seg.matchAll(linkRe)) {
        const href = m[2];
        if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("#") || href.startsWith("/")) {
          continue;
        }
        const rawPath = href.split("#", 1)[0];
        if (!rawPath) continue;
        const absTarget = resolve(absDir, decodeURIComponent(rawPath));
        const rel = toPosix(relative(repoRoot, absTarget));
        const target = bySourcePath[rel];
        if (!target || target.slug === doc.slug) continue;

        pushUniqueRef(outgoingLinks, doc.slug, {
          sourceKind: "doc",
          slug: target.slug,
          title: target.title,
          route: target.route,
          section: target.section,
          description: target.description,
        });
        pushUniqueRef(backlinks, target.slug, {
          sourceKind: "doc",
          slug: doc.slug,
          title: doc.title,
          route: doc.route,
          section: doc.section,
          description: doc.description,
        });
      }
    }
  }

  // 5. Load open JSON Canvas 1.0 (`*.canvas`) spatial maps & register canvas backlinks
  const canvases: CanvasDocument[] = [];
  if (config.canvasesDir) {
    const absCanvasDir = resolve(repoRoot, config.canvasesDir);
    if (existsSync(absCanvasDir)) {
      const entries = readdirSync(absCanvasDir)
        .filter((f) => f.endsWith(".canvas"))
        .sort();
      for (const fileName of entries) {
        const absFile = join(absCanvasDir, fileName);
        const relPath = toPosix(relative(repoRoot, absFile));
        try {
          const parsed = JSON.parse(readFileSync(absFile, "utf8")) as {
            title?: string;
            description?: string;
            tier?: MemoryTier;
            nodes?: CanvasNode[];
            edges?: CanvasEdge[];
          };
          const id = basename(fileName, ".canvas");
          const title = parsed.title ?? humanizeFileName(absFile);
          const description = parsed.description ?? "";
          const tier: MemoryTier = parsed.tier ?? "evergreen";
          const nodes: CanvasNode[] = (parsed.nodes ?? []).map((n) => {
            if (n.type === "file" && n.file) {
              const target = bySourcePath[toPosix(n.file)];
              if (target) {
                pushUniqueRef(backlinks, target.slug, {
                  sourceKind: "canvas",
                  slug: `canvas:${id}`,
                  title: `${title} (Canvas)`,
                  route: `${base}studio?tab=canvas:${id}`,
                  section: "Spatial Canvas",
                  description: description || "Interactive spatial relationship map",
                });
                return {
                  ...n,
                  resolvedTitle: target.title,
                  resolvedRoute: target.route,
                  resolvedSlug: target.slug,
                  resolvedDescription: target.description,
                  resolvedTier: target.tier,
                  resolvedCoverSvg: target.coverSvg,
                };
              }
            }
            return n;
          });
          canvases.push({
            id,
            title,
            description,
            sourcePath: relPath,
            tier,
            nodes,
            edges: parsed.edges ?? [],
          });
        } catch {
          // Ignore malformed canvas file during draft edits
        }
      }
    }
  }

  // 6. Parse ROADMAP.md directly into structured tracks (SSoT, zero separate Jira/Kanban file)
  const roadmap: RoadmapTrack[] = [];
  const roadmapDoc = bySourcePath["ROADMAP.md"];
  if (roadmapDoc) {
    let currentTrack: RoadmapTrack | null = null;
    let currentSub: string | undefined;
    const roadmapDir = dirname(resolve(repoRoot, roadmapDoc.sourcePath));
    for (const rawLine of roadmapDoc.bodyMarkdown.split(/\r?\n/)) {
      const h2 = rawLine.match(/^##\s+(.+?)\s*$/);
      if (h2) {
        const heading = h2[1].trim();
        const lower = heading.toLowerCase();
        const status: RoadmapTrack["status"] =
          lower.includes("not planned") || lower.includes("deferred")
            ? "deferred"
            : lower.includes("engine") || lower.includes("benchmark") || lower.includes("figure")
              ? "active"
              : "planned";
        currentTrack = {
          id: heading.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
          title: heading,
          status,
          items: [],
        };
        currentSub = undefined;
        roadmap.push(currentTrack);
        continue;
      }
      const h3 = rawLine.match(/^###\s+(.+?)\s*$/);
      if (h3 && currentTrack) {
        currentSub = h3[1].trim();
        continue;
      }
      const bullet = rawLine.match(/^(?:-|\d+\.)\s+(.+)$/);
      if (bullet && currentTrack) {
        const body = bullet[1].trim();
        const links: Array<{ label: string; route: string }> = [];
        for (const lm of body.matchAll(/\[([^\]]+)\]\(([^)\s]+)\)/g)) {
          const href = lm[2];
          if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("#")) continue;
          const [rawPath, hash = ""] = href.split("#", 2);
          const rel = toPosix(relative(repoRoot, resolve(roadmapDir, decodeURIComponent(rawPath))));
          const target = bySourcePath[rel];
          if (target) {
            links.push({ label: lm[1], route: `${target.route}${hash ? `#${hash}` : ""}` });
          }
        }
        const cleaned = body
          .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
          .replace(/`([^`]+)`/g, "$1");
        const boldMatch = cleaned.match(/^\*\*([^*]+?)\*\*:?\s*(.*)$/);
        const item: RoadmapItem = boldMatch
          ? {
              title: boldMatch[1].replace(/:$/, "").trim(),
              summary: boldMatch[2].trim(),
              subsection: currentSub,
              links,
            }
          : {
              title: cleaned.slice(0, 72) + (cleaned.length > 72 ? "…" : ""),
              summary: cleaned,
              subsection: currentSub,
              links,
            };
        currentTrack.items.push(item);
      }
    }
  }

  return {
    isDev,
    base,
    site: config.site,
    docs,
    bySlug,
    bySourcePath,
    nav: {
      reader: buildNavSections(docs, "reader"),
      builder: buildNavSections(docs, "builder"),
      playground: isDev ? buildNavSections(docs, "builder", "playground") : [],
    },
    ownership,
    ownershipIssues,
    backlinks,
    outgoingLinks,
    canvases,
    glossary: config.glossary ?? [],
    roadmap,
  };
}
