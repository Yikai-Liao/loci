/**
 * Single authority for Markdown rendering, repo-relative link rewriting,
 * dead-link detection, and GitHub-safe interactive figure compilation.
 *
 * Contract:
 * - Raw `.md` files remain 100% readable on GitHub and by coding agents.
 * - Relative links to other site pages resolve through `RepoDocGraph` (honoring `base`).
 * - Relative links to existing non-page repository files/dirs resolve to GitHub/GitLab URLs.
 * - Missing local targets emit a structured `dead-link` diagnostic (failing strict builds).
 * - Fenced ` ```figure id="..." ` blocks compile to `<doc-figure name="..." data-props="...">`
 *   Web Components without requiring MDX or breaking GitHub rendering.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import rehypeShiki from "@shikijs/rehype";
import rehypeKatex from "rehype-katex";
import rehypeRaw from "rehype-raw";
import rehypeSlug from "rehype-slug";
import rehypeStringify from "rehype-stringify";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import { visit } from "unist-util-visit";
import { parse as parseYaml } from "yaml";
import type {
  DiagnosticIssue,
  DocEntry,
  DocKitConfig,
  FigureLayout,
  Heading,
  RenderedDoc,
  RepoDocGraph,
} from "./types.ts";

function toPosix(p: string): string {
  return p.split(sep).join("/");
}

function escapeAttr(val: string): string {
  return val
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function slugifyHeading(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\w\u4e00-\u9fff\s-]/g, "")
    .replace(/\s+/g, "-");
}

function extractNodeText(node: unknown): string {
  if (!node || typeof node !== "object") return "";
  const n = node as { value?: string; children?: unknown[] };
  if (typeof n.value === "string") return n.value;
  if (Array.isArray(n.children)) return n.children.map(extractNodeText).join("");
  return "";
}

function parseFigureMeta(meta: string | null | undefined): {
  id: string | null;
  src: string | null;
  layout?: FigureLayout;
  caption?: string;
} {
  if (!meta) return { id: null, src: null };
  const idMatch = meta.match(/(?:^|\s)id=["']?([a-zA-Z0-9_/-]+)["']?/);
  const srcMatch = meta.match(/(?:^|\s)src=["']([^"']+)["']/);
  const layoutMatch = meta.match(/(?:^|\s)layout=["']?(inline|breakout|scrolly)["']?/);
  const capMatch = meta.match(/(?:^|\s)caption="([^"]+)"/);
  const bare =
    !idMatch && !srcMatch ? meta.trim().match(/^([a-zA-Z0-9_-]+)(?:\s|$)/) : null;
  return {
    id: idMatch?.[1] ?? bare?.[1] ?? null,
    src: srcMatch?.[1] ?? null,
    layout: layoutMatch?.[1] as FigureLayout | undefined,
    caption: capMatch?.[1],
  };
}

function buildFigureTag(
  name: string,
  props: Record<string, unknown>,
  layout: FigureLayout,
): string {
  const attrs = [
    `name="${escapeAttr(name)}"`,
    `data-props="${escapeAttr(JSON.stringify(props))}"`,
    `data-layout="${layout}"`,
  ];
  if (layout === "scrolly") {
    attrs.push(`data-scrolly-target=""`);
  }
  return `<doc-figure ${attrs.join(" ")}></doc-figure>`;
}

interface TableDirective {
  mode?: "compare" | "metrics" | "compact" | "cards";
  highlights: string[];
  highlightRow?: string;
  verdict: boolean;
  bars: boolean;
  wide: boolean;
  stickyCol: boolean;
  sortable: boolean;
}

function parseTableDirective(rawHtml: string): TableDirective | null {
  const m = rawHtml.trim().match(/^<!--\s*table\s*:\s*([\s\S]*?)-->$/i);
  if (!m) return null;
  const spec = m[1].trim();
  const dir: TableDirective = {
    highlights: [],
    verdict: false,
    bars: false,
    wide: false,
    stickyCol: false,
    sortable: false,
  };

  // Tokenize key="quoted value", key=value, or bare flag separated by commas/spaces
  const tokenRe = /([a-zA-Z0-9_-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s,]+)))?/g;
  for (const tok of spec.matchAll(tokenRe)) {
    const key = tok[1].toLowerCase();
    const val = tok[2] ?? tok[3] ?? tok[4] ?? "";
    if (key === "compare" || key === "metrics" || key === "compact" || key === "cards") {
      dir.mode = key;
    } else if (key === "mode" && (val === "compare" || val === "metrics" || val === "compact" || val === "cards")) {
      dir.mode = val;
    } else if (key === "highlight" || key === "highlight-col") {
      val
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .forEach((s) => dir.highlights.push(s));
    } else if (key === "highlight-row") {
      dir.highlightRow = val.trim();
    } else if (key === "verdict") {
      dir.verdict = val !== "false";
    } else if (key === "bars") {
      dir.bars = val !== "false";
    } else if (key === "wide" || (key === "width" && val === "wide")) {
      dir.wide = true;
    } else if (key === "sticky-col" || key === "sticky") {
      dir.stickyCol = val !== "false";
    } else if (key === "sortable" || key === "sort") {
      dir.sortable = val !== "false";
    }
  }
  return dir;
}

const UNIT_FACTORS: Record<string, number> = {
  b: 1,
  kib: 1024,
  mib: 1024 ** 2,
  gib: 1024 ** 3,
  tib: 1024 ** 4,
  kb: 1000,
  mb: 1000 ** 2,
  gb: 1000 ** 3,
  ns: 1e-9,
  us: 1e-6,
  "µs": 1e-6,
  ms: 1e-3,
  s: 1,
};

function parseMetricValue(text: string): number | null {
  const clean = text.trim().replace(/,/g, "");
  // Skip pure power-of-10 labels like "10^6"
  if (/^10\^\d+$/.test(clean)) return null;
  const m = clean.match(/^(-?\d+(?:\.\d+)?)\s*(tib|gib|mib|kib|gb|mb|kb|b|ns|µs|us|ms|s|%|×|x)?$/i);
  if (!m) return null;
  const num = Number(m[1]);
  if (!Number.isFinite(num) || num < 0) return null;
  const unit = (m[2] ?? "").toLowerCase();
  const factor = UNIT_FACTORS[unit] ?? 1;
  return num * factor;
}

export async function renderDoc(
  doc: DocEntry,
  graph: RepoDocGraph,
  config: DocKitConfig,
): Promise<RenderedDoc> {
  const repoRoot = resolve(config.repoRoot);
  const absSourceDir = dirname(resolve(repoRoot, doc.sourcePath));
  const defaultBranch = config.site.defaultBranch ?? "main";
  const repoUrl = config.site.repositoryUrl.replace(/\/+$/, "");
  const knownFigures = config.knownFigures ? new Set(config.knownFigures) : null;
  const tagAliases = config.figureTagAliases ?? {};

  const issues: DiagnosticIssue[] = [];
  const headings: Heading[] = [];
  const tableDirectives: Array<TableDirective | null> = [];
  let hasScrolly = false;

  const remarkDocKit = () => (tree: unknown) => {
    // 1. Collect headings (h2, h3) for ToC
    visit(tree as never, "heading", (node: { depth: number; children?: unknown[] }) => {
      if (node.depth === 2 || node.depth === 3) {
        const text = extractNodeText(node).trim();
        if (text) {
          headings.push({
            depth: node.depth,
            slug: slugifyHeading(text),
            text,
          });
        }
      }
    });

    // 2. Rewrite relative links & detect dead local links
    visit(tree as never, "link", (node: { url?: string }) => {
      const href = node.url;
      if (
        !href ||
        /^[a-z][a-z0-9+.-]*:/i.test(href) ||
        href.startsWith("#") ||
        href.startsWith("/")
      ) {
        return;
      }
      const [rawPath, hash = ""] = href.split("#", 2);
      const decodedPath = decodeURIComponent(rawPath);
      const absTarget = resolve(absSourceDir, decodedPath);
      const rel = toPosix(relative(repoRoot, absTarget));
      if (rel.startsWith("..")) return;

      const anchor = hash ? `#${hash}` : "";
      const targetDoc = graph.bySourcePath[rel];
      if (targetDoc) {
        node.url = `${targetDoc.route}${anchor}`;
        return;
      }
      if (existsSync(absTarget)) {
        const kind = statSync(absTarget).isDirectory() ? "tree" : "blob";
        node.url = `${repoUrl}/${kind}/${defaultBranch}/${rel}${anchor}`;
        return;
      }
      issues.push({
        sourcePath: doc.sourcePath,
        kind: "dead-link",
        detail: `Broken relative link "${href}" (resolved to "${rel}").`,
      });
    });

    // 3. Transform GitHub-safe ```figure blocks into <doc-figure> or inline SVG.
    visit(
      tree as never,
      "code",
      (node: { lang?: string | null; meta?: string | null; value: string; type: string }) => {
        if (node.lang !== "figure") return;
        const { id, src, layout: metaLayout, caption } = parseFigureMeta(node.meta);
        let parsedProps: Record<string, unknown> = {};
        if (node.value.trim()) {
          try {
            const loaded = parseYaml(node.value);
            if (loaded && typeof loaded === "object") {
              parsedProps = loaded as Record<string, unknown>;
            }
          } catch {
            parsedProps = { raw: node.value };
          }
        }
        const resolvedSrc = src ?? (typeof parsedProps.src === "string" ? parsedProps.src : null);
        const layout: FigureLayout =
          metaLayout ??
          (parsedProps.layout === "scrolly" ||
          parsedProps.layout === "inline" ||
          parsedProps.layout === "breakout"
            ? parsedProps.layout
            : "breakout");
        if (caption && !parsedProps.caption) parsedProps.caption = caption;

        const htmlNode = node as unknown as { type: string; value: string };

        if (resolvedSrc) {
          const absAsset = resolve(absSourceDir, resolvedSrc);
          const relAsset = toPosix(relative(repoRoot, absAsset));
          if (!existsSync(absAsset)) {
            issues.push({
              sourcePath: doc.sourcePath,
              kind: "unknown-figure",
              detail: `Figure source "${resolvedSrc}" does not exist (resolved to "${relAsset}").`,
            });
            return;
          }
          // Static SVG assets inline directly with 0 KB client JS and zero XML pollution in `.md`.
          if (absAsset.endsWith(".svg")) {
            const svgMarkup = readFileSync(absAsset, "utf8").trim();
            const capText =
              typeof parsedProps.caption === "string"
                ? parsedProps.caption
                : typeof parsedProps.summary === "string"
                  ? parsedProps.summary
                  : "";
            htmlNode.type = "html";
            htmlNode.value = `<figure class="fig-stage" data-doc-svg="${escapeAttr(relAsset)}" data-layout="${layout}">${svgMarkup}${
              capText ? `<figcaption class="fig-caption">${escapeAttr(capText)}</figcaption>` : ""
            }</figure>`;
            return;
          }
          // Open JSON Canvas 1.0 (`*.canvas`) files embed natively in ANY Markdown page!
          if (absAsset.endsWith(".canvas")) {
            const canvasDoc = graph.canvases.find((c) => c.sourcePath === relAsset);
            const canvasProps = {
              ...parsedProps,
              canvasId: canvasDoc?.id ?? relAsset,
              canvas: canvasDoc ?? JSON.parse(readFileSync(absAsset, "utf8")),
            };
            htmlNode.type = "html";
            htmlNode.value = buildFigureTag("json-canvas", canvasProps, layout);
            return;
          }
          htmlNode.type = "html";
          htmlNode.value = buildFigureTag(relAsset, parsedProps, layout);
          return;
        }

        const figureId = id ?? (typeof parsedProps.id === "string" ? parsedProps.id : null);
        if (!figureId) {
          issues.push({
            sourcePath: doc.sourcePath,
            kind: "unknown-figure",
            detail: `A \`\`\`figure block requires either src="./path.fig.ts|.svg" or id="name".`,
          });
          return;
        }
        if (knownFigures && !knownFigures.has(figureId)) {
          issues.push({
            sourcePath: doc.sourcePath,
            kind: "unknown-figure",
            detail: `Figure "${figureId}" is not registered in knownFigures.`,
          });
        }

        htmlNode.type = "html";
        htmlNode.value = buildFigureTag(figureId, parsedProps, layout);
      },
    );

    // 4. Adapter-edge compatibility: map explicitly configured standalone legacy tags
    //    (e.g. `<PipelineMap />` in existing unmodified Tessera docs) to `<doc-figure>`,
    //    and strip legacy VitePress `<script setup>` blocks cleanly.
    if (Object.keys(tagAliases).length > 0) {
      visit(tree as never, "html", (node: { value: string }) => {
        const trimmed = node.value.trim();
        if (/^<script\b[\s\S]*<\/script>$/i.test(trimmed)) {
          node.value = "";
          return;
        }
        const match = trimmed.match(/^<([A-Z][A-Za-z0-9]+)\s*\/>$/);
        if (!match) return;
        const mapped = tagAliases[match[1]];
        if (mapped) {
          const id = typeof mapped === "string" ? mapped : mapped.id;
          const layout: FigureLayout =
            typeof mapped === "string" ? "breakout" : (mapped.layout ?? "breakout");
          node.value = buildFigureTag(id, {}, layout);
        } else {
          node.value = `<div data-doc-unported="${escapeAttr(match[1])}">Interactive figure <code>${escapeAttr(match[1])}</code> (pending migration to <code>\`\`\`figure</code> protocol)</div>`;
        }
      });
    }

    // 4b. Bind `<!-- table: ... -->` semantic directives directly to their following GFM table
    //     so agents control table layout/emphasis/bars/verdicts with zero GitHub pollution.
    {
      const rootNode = tree as { children?: Array<{ type: string; value?: string }> };
      if (Array.isArray(rootNode.children)) {
        const filtered: Array<{ type: string; value?: string }> = [];
        let pendingDir: TableDirective | null = null;
        for (const child of rootNode.children) {
          if (child.type === "html" && typeof child.value === "string") {
            const parsed = parseTableDirective(child.value);
            if (parsed) {
              pendingDir = parsed;
              continue; // consume directive comment cleanly
            }
          }
          if (child.type === "table") {
            tableDirectives.push(pendingDir);
            pendingDir = null;
          } else {
            pendingDir = null;
          }
          filtered.push(child);
        }
        rootNode.children = filtered;
      }
    }

    // 5. Pure-Markdown Scrollytelling binding:
    //    When a `<doc-figure ... data-scrolly-target="">` is followed by an ordered list
    //    (optionally preceded by a `###` subheading), bind them into a semantic headless
    //    `<section data-doc-scrolly>` while keeping every mdast node intact for KaTeX & links.
    interface MdastNode {
      type: string;
      value?: string;
      depth?: number;
      ordered?: boolean;
      children?: MdastNode[];
    }
    const root = tree as { children?: MdastNode[] };
    if (Array.isArray(root.children)) {
      const nextChildren: MdastNode[] = [];
      for (let i = 0; i < root.children.length; i++) {
        const cur: MdastNode = root.children[i];
        if (
          cur.type === "html" &&
          typeof cur.value === "string" &&
          cur.value.includes("data-scrolly-target")
        ) {
          const after1 = root.children[i + 1];
          const after2 = root.children[i + 2];
          let introHeading: MdastNode | null = null;
          let stepList: MdastNode | null = null;
          let advance = 0;

          if (after1?.type === "list" && after1.ordered && Array.isArray(after1.children)) {
            stepList = after1;
            advance = 1;
          } else if (
            after1?.type === "heading" &&
            (after1.depth ?? 0) >= 3 &&
            after2?.type === "list" &&
            after2.ordered &&
            Array.isArray(after2.children)
          ) {
            introHeading = after1;
            stepList = after2;
            advance = 2;
          }

          if (stepList && Array.isArray(stepList.children) && stepList.children.length > 0) {
            hasScrolly = true;
            nextChildren.push({
              type: "html",
              value: `<section class="doc-scrolly" data-doc-scrolly><div class="doc-scrolly-stage">${cur.value}</div><div class="doc-scrolly-steps">`,
            });
            if (introHeading) {
              nextChildren.push(introHeading);
            }
            stepList.children.forEach((item: MdastNode, idx: number) => {
              nextChildren.push({
                type: "html",
                value: `<div class="doc-scrolly-step" data-scrolly-step="${idx}" data-active="${idx === 0 ? "true" : "false"}" role="button" tabindex="0"><span class="doc-scrolly-index">${idx + 1}</span><div class="doc-scrolly-body">`,
              });
              if (Array.isArray(item.children)) {
                nextChildren.push(...item.children);
              }
              nextChildren.push({
                type: "html",
                value: `</div></div>`,
              });
            });
            nextChildren.push({
              type: "html",
              value: `</div></section>`,
            });
            i += advance;
            continue;
          }
        }
        nextChildren.push(cur);
      }
      root.children = nextChildren;
    }
  };

  const glossary = config.glossary ?? [];
  const rehypeGlossaryTerms = () => (tree: unknown) => {
    if (glossary.length === 0) return;
    // Build matchers longest-first so "block partition" matches before "block"
    const matchers = glossary
      .flatMap((g) => [g.term, ...(g.aliases ?? [])].map((label) => ({ label, canonical: g.term })))
      .sort((a, b) => b.label.length - a.label.length);
    const pattern = new RegExp(
      `\\b(${matchers.map((m) => m.label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`,
      "gi",
    );
    const labelToCanonical = new Map(matchers.map((m) => [m.label.toLowerCase(), m.canonical]));

    interface HastNode {
      type: string;
      tagName?: string;
      value?: string;
      properties?: Record<string, unknown>;
      children?: HastNode[];
    }

    const SKIP_TAGS = new Set(["a", "code", "pre", "h1", "h2", "h3", "h4", "abbr", "script", "style"]);
    const seenInDoc = new Set<string>();

    const walk = (node: HastNode, blocked: boolean) => {
      if (node.type === "element" && node.tagName && SKIP_TAGS.has(node.tagName)) return;
      if (node.type === "element" && node.properties?.className) {
        const cls = Array.isArray(node.properties.className)
          ? node.properties.className.join(" ")
          : String(node.properties.className);
        if (cls.includes("katex")) return;
      }
      if (!Array.isArray(node.children)) return;

      const next: HastNode[] = [];
      for (const child of node.children) {
        if (!blocked && child.type === "text" && typeof child.value === "string") {
          let lastIdx = 0;
          let matchedAny = false;
          pattern.lastIndex = 0;
          for (const m of child.value.matchAll(pattern)) {
            const raw = m[0];
            const canonical = labelToCanonical.get(raw.toLowerCase());
            if (!canonical) continue;
            // Highlight up to 2 occurrences per term per page to keep prose calm and scannable
            const key = `${canonical}`;
            const count = seenInDoc.has(`${key}#2`) ? 2 : seenInDoc.has(key) ? 1 : 0;
            if (count >= 2) continue;
            seenInDoc.add(count === 0 ? key : `${key}#2`);

            const idx = m.index ?? 0;
            if (idx > lastIdx) {
              next.push({ type: "text", value: child.value.slice(lastIdx, idx) });
            }
            next.push({
              type: "element",
              tagName: "abbr",
              properties: {
                className: ["doc-term"],
                "data-doc-term": canonical,
                tabIndex: 0,
              },
              children: [{ type: "text", value: raw }],
            });
            lastIdx = idx + raw.length;
            matchedAny = true;
          }
          if (matchedAny) {
            if (lastIdx < child.value.length) {
              next.push({ type: "text", value: child.value.slice(lastIdx) });
            }
            continue;
          }
        }
        walk(child, blocked);
        next.push(child);
      }
      node.children = next;
    };

    walk(tree as HastNode, false);
  };

  const rehypeSemanticTables = () => (tree: unknown) => {
    interface HastEl {
      type: string;
      tagName?: string;
      value?: string;
      properties?: Record<string, unknown>;
      children?: HastEl[];
    }

    const hastText = (n: HastEl): string => {
      if (n.type === "text" && typeof n.value === "string") return n.value;
      if (Array.isArray(n.children)) return n.children.map(hastText).join("");
      return "";
    };

    let tableIndex = 0;

    const enhanceTable = (table: HastEl, dir: TableDirective | null): HastEl => {
      if (!dir) return table;
      table.properties = table.properties ?? {};
      if (dir.mode) table.properties["data-table-mode"] = dir.mode;
      if (dir.wide) table.properties["data-table-wide"] = "true";
      if (dir.stickyCol) table.properties["data-table-sticky-col"] = "true";
      if (dir.sortable) table.properties["data-table-sortable"] = "true";
      if (dir.bars) table.properties["data-table-bars"] = "true";

      const thead = table.children?.find((c) => c.type === "element" && c.tagName === "thead");
      const tbody = table.children?.find((c) => c.type === "element" && c.tagName === "tbody");
      const headerRow = thead?.children?.find((c) => c.type === "element" && c.tagName === "tr");
      const ths = (headerRow?.children ?? []).filter((c) => c.type === "element" && c.tagName === "th");
      const headerLabels = ths.map((th) => hastText(th).trim());

      // Resolve highlighted column indices (supports header substring OR 1-based column number)
      const hiCols = new Set<number>();
      for (const h of dir.highlights) {
        const asNum = Number(h);
        if (Number.isInteger(asNum) && asNum >= 1 && asNum <= headerLabels.length) {
          hiCols.add(asNum - 1);
        } else {
          const needle = h.toLowerCase();
          headerLabels.forEach((lbl, idx) => {
            if (lbl.toLowerCase().includes(needle)) hiCols.add(idx);
          });
        }
      }

      ths.forEach((th, colIdx) => {
        th.properties = th.properties ?? {};
        if (hiCols.has(colIdx)) th.properties["data-col-highlight"] = "true";
        if (dir.sortable) {
          th.properties["data-sort-col"] = String(colIdx);
          th.properties["tabIndex"] = 0;
          th.properties["role"] = "button";
        }
      });

      const bodyRows = (tbody?.children ?? []).filter((c) => c.type === "element" && c.tagName === "tr");
      bodyRows.forEach((tr, rowIdx) => {
        tr.properties = tr.properties ?? {};
        const tds = (tr.children ?? []).filter((c) => c.type === "element" && c.tagName === "td");

        if (dir.highlightRow) {
          const matchLast = dir.highlightRow === "last" && rowIdx === bodyRows.length - 1;
          const matchNum = Number(dir.highlightRow) === rowIdx + 1;
          const matchText =
            !matchLast &&
            !Number.isInteger(Number(dir.highlightRow)) &&
            hastText(tr).toLowerCase().includes(dir.highlightRow.toLowerCase());
          if (matchLast || matchNum || matchText) {
            tr.properties["data-row-highlight"] = "true";
          }
        }

        // Optional inline proportional data bars (computed cleanly per row across numeric cells)
        const metricVals = dir.bars
          ? tds.map((td, idx) => (idx === 0 ? null : parseMetricValue(hastText(td))))
          : [];
        const rowMax = metricVals.reduce<number>((acc, v) => (v !== null && v > acc ? v : acc), 0);

        tds.forEach((td, colIdx) => {
          td.properties = td.properties ?? {};
          if (hiCols.has(colIdx)) td.properties["data-col-highlight"] = "true";
          if (headerLabels[colIdx]) td.properties["data-col-label"] = headerLabels[colIdx];

          const cellText = hastText(td).trim();
          if (dir.verdict && colIdx > 0) {
            if (/^(yes|pass|passed|true|✓|✔)$/i.test(cellText)) {
              td.properties["data-verdict"] = "yes";
            } else if (/^(no|fail|failed|false|✗|✘)$/i.test(cellText)) {
              td.properties["data-verdict"] = "no";
            }
          }

          const numVal = metricVals[colIdx];
          if (dir.bars && numVal !== null && numVal !== undefined && rowMax > 0) {
            const frac = Math.max(0.03, Math.min(1, numVal / rowMax));
            td.properties["data-has-bar"] = "true";
            td.properties["data-sort-value"] = String(numVal);
            td.properties["style"] = `--bar-frac: ${frac.toFixed(4)};`;
          }
        });
      });

      return {
        type: "element",
        tagName: "div",
        properties: {
          className: ["doc-table-wrap"],
          "data-table-wrap": dir.mode ?? "default",
          ...(dir.wide ? { "data-table-wide": "true" } : {}),
        },
        children: [table],
      };
    };

    const walk = (node: HastEl) => {
      if (!Array.isArray(node.children)) return;
      for (let i = 0; i < node.children.length; i++) {
        const child = node.children[i];
        if (child.type === "element" && child.tagName === "table") {
          const dir = tableDirectives[tableIndex++] ?? null;
          node.children[i] = enhanceTable(child, dir);
        } else {
          walk(child);
        }
      }
    };

    walk(tree as HastEl);
  };

  const file = await unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkMath)
    .use(remarkDocKit)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeRaw)
    .use(rehypeSlug)
    .use(rehypeKatex)
    .use(rehypeSemanticTables)
    .use(rehypeGlossaryTerms)
    .use(rehypeShiki, {
      themes: {
        light: "github-light",
        dark: "github-dark-dimmed",
      },
      defaultColor: false,
    })
    .use(rehypeStringify)
    .process(doc.bodyMarkdown);

  return {
    html: String(file),
    headings,
    issues,
    hasScrolly,
  };
}

/**
 * Produces a clean, self-contained Markdown twin for external agents and one-click copy:
 * - Rewrites repo-relative links to `.md` twin routes (for docs) or GitHub blob/tree URLs (for code).
 * - Replaces ` ```figure ` blocks with a compact text note (`summary` + source pointer) so agents
 *   never wade through UI markup or raw YAML noise.
 */
export function renderAgentMarkdown(
  doc: DocEntry,
  graph: RepoDocGraph,
  config: DocKitConfig,
): string {
  const repoRoot = resolve(config.repoRoot);
  const absSourceDir = dirname(resolve(repoRoot, doc.sourcePath));
  const defaultBranch = config.site.defaultBranch ?? "main";
  const repoUrl = config.site.repositoryUrl.replace(/\/+$/, "");

  const header = [
    `<!-- Source: ${doc.sourcePath} | Route: ${doc.route}.md -->`,
    "",
  ].join("\n");

  // 1. Strip presentation-only `<!-- table: ... -->` directives and condense ```figure blocks
  let md = doc.bodyMarkdown
    .replace(/^\s*<!--\s*table\s*:[\s\S]*?-->\s*\n?/gim, "")
    .replace(
    /```figure([^\n]*)\n([\s\S]*?)```/g,
    (_full, meta: string, body: string) => {
      const { id, src, caption } = parseFigureMeta(meta);
      let props: Record<string, unknown> = {};
      if (body.trim()) {
        try {
          const parsed = parseYaml(body);
          if (parsed && typeof parsed === "object") props = parsed as Record<string, unknown>;
        } catch {
          // ignore
        }
      }
      const resolvedSrc = src ?? (typeof props.src === "string" ? props.src : null);
      const summary =
        (typeof props.summary === "string" && props.summary) ||
        caption ||
        (typeof props.caption === "string" && props.caption) ||
        "";
      if (resolvedSrc) {
        const rel = toPosix(relative(repoRoot, resolve(absSourceDir, resolvedSrc)));
        const srcUrl = `${repoUrl}/blob/${defaultBranch}/${rel}`;
        return `> **[Interactive Figure]** ${summary ? `${summary} ` : ""}(source: [${rel}](${srcUrl}))`;
      }
      const figId = id ?? (typeof props.id === "string" ? props.id : "figure");
      return `> **[Interactive Figure: \`${figId}\`]**${summary ? ` ${summary}` : ""}`;
    },
  );

  // 2. Rewrite relative Markdown links outside fenced code blocks
  const segments = md.split(/(```[\s\S]*?```)/g);
  md = segments
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg; // keep code blocks untouched
      return seg.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (match, label: string, href: string) => {
        if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("#") || href.startsWith("/")) {
          return match;
        }
        const [rawPath, hash = ""] = href.split("#", 2);
        const absTarget = resolve(absSourceDir, decodeURIComponent(rawPath));
        const rel = toPosix(relative(repoRoot, absTarget));
        if (rel.startsWith("..")) return match;
        const anchor = hash ? `#${hash}` : "";
        const targetDoc = graph.bySourcePath[rel];
        if (targetDoc) {
          return `[${label}](${targetDoc.route}.md${anchor})`;
        }
        if (existsSync(absTarget)) {
          const kind = statSync(absTarget).isDirectory() ? "tree" : "blob";
          return `[${label}](${repoUrl}/${kind}/${defaultBranch}/${rel}${anchor})`;
        }
        return match;
      });
    })
    .join("");

  return `${header}${md.trim()}\n`;
}
