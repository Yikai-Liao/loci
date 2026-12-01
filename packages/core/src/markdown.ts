/**
 * Compiles Markdown documents into headless HTML (`<loci-view>`, scrolly sections, enhanced tables,
 * glossary `<abbr>` tags, KaTeX, and Shiki) and lossless Agent `.md` twins (`renderAgentMarkdown`).
 */

import { readFileSync } from "node:fs";
import rehypeShiki from "@shikijs/rehype";
import rehypeKatex from "rehype-katex";
import rehypeRaw from "rehype-raw";
import rehypeSlug from "rehype-slug";
import rehypeStringify from "rehype-stringify";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import { visit } from "unist-util-visit";
import { formatSourceHref } from "./config.ts";
import { getDocRenderContext, readCanvasJson, resolveCanvasSpec, scanRepoLinks, viewAssetFile, type MarkdownRoot } from "./graph.ts";
import type {
  DocEntry,
  GlossaryTerm,
  Heading,
  LociConfig,
  RenderedDoc,
  RepoDocGraph,
  ResolvedLociConfig,
  SerializedViewContract,
  ViewContract,
} from "./types.ts";

type HtmlRoot = Parameters<ReturnType<typeof rehypeRaw>>[0];
type HtmlNode = HtmlRoot["children"][number];
type HtmlElement = Extract<HtmlNode, { type: "element" }>;

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function viewHtml(view: ViewContract, doc: DocEntry, graph: RepoDocGraph, repoRoot: string): string {
  const { id, kind, driverId, component, componentPath, fixture, fixturePath, targets, summary, layout, isolation, props } = view;
  const serialized: SerializedViewContract = {
    id, kind, driverId, component, componentPath, fixture, fixturePath, targets, summary, layout, isolation, props,
    componentHref: formatSourceHref({ repoRoot, relPath: componentPath, line: 1, isDev: graph.isDev, site: graph.site }),
    docPath: doc.sourcePath,
    repoRef: graph.repoRef,
  };
  const absComponent = viewAssetFile(repoRoot, componentPath, doc.tier, graph.paths.l0);
  let svg: string | undefined;
  if (absComponent) {
    if (driverId === "svg-inline") {
      svg = readFileSync(absComponent, "utf8").trim();
    } else if (driverId === "json-canvas") {
      const rawCanvas = graph.canvases.find((item) => item.sourcePath === componentPath) ?? readCanvasJson(absComponent);
      if (rawCanvas !== undefined) {
        serialized.props = { ...props, canvas: resolveCanvasSpec(rawCanvas, graph, doc.locale) };
      }
    } else if (driverId === "iframe-sandbox" && componentPath.endsWith(".html")) {
      serialized.props = { ...props, __sandboxHtml: readFileSync(absComponent, "utf8") };
    }
  }

  const attrs = [
    `data-view-id="${escapeAttr(id)}"`,
    `data-view-kind="${escapeAttr(kind)}"`,
    `data-driver="${escapeAttr(driverId)}"`,
    `data-isolation="${isolation}"`,
    `data-layout="${layout}"`,
    `data-contract="${escapeAttr(JSON.stringify(serialized))}"`,
  ];
  if (layout === "scrolly") attrs.push('data-scrolly-target=""');
  if (svg !== undefined) attrs.push('data-inline-stage="true"');
  const stage = svg === undefined ? "" : `<div data-loci-stage>${svg}</div>`;
  return `<loci-view ${attrs.join(" ")}>${stage}</loci-view>`;
}

function element(
  tagName: string,
  properties: HtmlElement["properties"],
  children: HtmlElement["children"],
): HtmlElement {
  return { type: "element", tagName, properties, children };
}

function htmlText(node: HtmlNode): string {
  if (node.type === "text") return node.value;
  return "children" in node ? node.children.map(htmlText).join("") : "";
}

function bindScrolly(tree: HtmlRoot): boolean {
  let bound = false;

  const walk = (parent: HtmlRoot | HtmlElement) => {
    const children = parent.children;
    const nextBlock = (index: number) => {
      while (children[index]?.type === "text" && !htmlText(children[index]).trim()) index++;
      return index;
    };
    for (let index = 0; index < children.length; index++) {
      const node = children[index];
      if (node.type !== "element") continue;
      if (node.tagName !== "loci-view" || !("dataScrollyTarget" in node.properties)) {
        walk(node);
        continue;
      }

      const next = nextBlock(index + 1);
      const sibling = children[next];
      const heading = sibling?.type === "element" && sibling.tagName === "h3" ? sibling : undefined;
      const listIndex = heading ? nextBlock(next + 1) : next;
      const list = children[listIndex];
      if (list?.type !== "element" || list.tagName !== "ol") continue;

      const items = list.children.filter((item): item is HtmlElement => item.type === "element" && item.tagName === "li");
      if (items.length === 0) continue;
      const steps = items.map((item, step) => element("div", {
        className: ["loci-scrolly-step"],
        dataScrollyStep: String(step),
        dataActive: String(step === 0),
        role: "button",
        tabIndex: 0,
      }, [
        element("span", { className: ["loci-scrolly-index"] }, [{ type: "text", value: String(step + 1) }]),
        element("div", { className: ["loci-scrolly-body"] }, item.children),
      ]));
      const section = element("section", { className: ["loci-scrolly"], dataLociScrolly: true }, [
        element("div", { className: ["loci-scrolly-stage"] }, [node]),
        element("div", { className: ["loci-scrolly-steps"] }, heading ? [heading, ...steps] : steps),
      ]);
      children.splice(index, listIndex - index + 1, section);
      bound = true;
      for (const step of steps) walk(step);
    }
  };

  walk(tree);
  return bound;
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

  // Matches key="quoted", key='quoted', key=bare, or bare flag tokens.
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
  // Skip power-of-10 notation such as "10^6" so exponents are not parsed as numeric metrics.
  if (/^10\^\d+$/.test(clean)) return null;
  const m = clean.match(/^(-?\d+(?:\.\d+)?)\s*(tib|gib|mib|kib|gb|mb|kb|b|ns|µs|us|ms|s|%|×|x)?$/i);
  if (!m) return null;
  const num = Number(m[1]);
  if (!Number.isFinite(num) || num < 0) return null;
  const unit = (m[2] ?? "").toLowerCase();
  const factor = UNIT_FACTORS[unit] ?? 1;
  return num * factor;
}

function childElements(parent: HtmlElement | undefined, tagName: string): HtmlElement[] {
  return parent?.children.filter((child): child is HtmlElement =>
    child.type === "element" && child.tagName === tagName,
  ) ?? [];
}

function enhanceTable(table: HtmlElement, dir: TableDirective): HtmlElement {
  if (dir.mode) table.properties["data-table-mode"] = dir.mode;
  if (dir.wide) table.properties["data-table-wide"] = "true";
  if (dir.stickyCol) table.properties["data-table-sticky-col"] = "true";
  if (dir.sortable) table.properties["data-table-sortable"] = "true";
  if (dir.bars) table.properties["data-table-bars"] = "true";

  const [thead] = childElements(table, "thead");
  const [tbody] = childElements(table, "tbody");
  const [headerRow] = childElements(thead, "tr");
  const ths = childElements(headerRow, "th");
  const headerLabels = ths.map((th) => htmlText(th).trim());

  // Numeric entries select 1-based columns; strings match header substrings case-insensitively.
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
    if (hiCols.has(colIdx)) th.properties["data-col-highlight"] = "true";
    if (dir.sortable) {
      th.properties["data-sort-col"] = String(colIdx);
      th.properties["tabIndex"] = 0;
      th.properties["role"] = "button";
    }
  });

  const bodyRows = childElements(tbody, "tr");
  bodyRows.forEach((tr, rowIdx) => {
    const tds = childElements(tr, "td");

    if (dir.highlightRow) {
      const matchLast = dir.highlightRow === "last" && rowIdx === bodyRows.length - 1;
      const matchNum = Number(dir.highlightRow) === rowIdx + 1;
      const matchText =
        !matchLast &&
        !Number.isInteger(Number(dir.highlightRow)) &&
        htmlText(tr).toLowerCase().includes(dir.highlightRow.toLowerCase());
      if (matchLast || matchNum || matchText) {
        tr.properties["data-row-highlight"] = "true";
      }
    }

    const metricVals = dir.bars
      ? tds.map((td, idx) => (idx === 0 ? null : parseMetricValue(htmlText(td))))
      : [];
    const rowMax = metricVals.reduce<number>((acc, v) => (v !== null && v > acc ? v : acc), 0);

    tds.forEach((td, colIdx) => {
      if (hiCols.has(colIdx)) td.properties["data-col-highlight"] = "true";
      if (headerLabels[colIdx]) td.properties["data-col-label"] = headerLabels[colIdx];

      const cellText = htmlText(td).trim();
      if (dir.verdict && colIdx > 0) {
        if (/^(yes|pass|passed|true|✓|✔|是|支持|通过|允许)$/i.test(cellText)) {
          td.properties["data-verdict"] = "yes";
        } else if (/^(no|fail|failed|false|✗|✘|否|不支持|不进入|禁止)$/i.test(cellText)) {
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
}

function attachTableDirectives(tree: MarkdownRoot): Map<number, TableDirective> {
  const directives = new Map<number, TableDirective>();
  visit(tree, "table", (node, index, parent) => {
    const previous = index === undefined ? undefined : parent?.children[index - 1];
    const offset = node.position?.start.offset;
    if (previous?.type !== "html" || offset === undefined) return;
    const directive = parseTableDirective(previous.value);
    if (directive) directives.set(offset, directive);
  });
  visit(tree, "html", (node) => {
    if (parseTableDirective(node.value)) node.value = "";
  });
  return directives;
}

function tagGlossaryTerms(tree: HtmlRoot, glossary: GlossaryTerm[]): void {
  const labels = glossary
    .flatMap(({ term, aliases }) => [term, ...(aliases ?? [])].filter(Boolean).map((label) => ({ label, term })))
    .sort((a, b) => b.label.length - a.label.length);
  if (labels.length === 0) return;
  const escaped = labels.map(({ label }) => {
    const raw = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pre = /^[A-Za-z0-9_]/.test(label) ? "(?<![A-Za-z0-9_])" : "";
    const post = /[A-Za-z0-9_]$/.test(label) ? "(?![A-Za-z0-9_])" : "";
    return `${pre}${raw}${post}`;
  });
  const pattern = new RegExp(`(${escaped.join("|")})`, "gi");
  const canonical = new Map(labels.map(({ label, term }) => [label.toLowerCase(), term]));
  const seen = new Map<string, number>();
  const skippedTags = new Set(["a", "code", "pre", "h1", "h2", "h3", "h4", "abbr", "script", "style", "svg"]);

  const walk = (parent: HtmlRoot | HtmlElement) => {
    if (parent.type === "element") {
      if (skippedTags.has(parent.tagName)) return;
      if (String(parent.properties.className ?? "").includes("katex")) return;
    }
    for (let i = 0; i < parent.children.length; i++) {
      const child = parent.children[i];
      if (child.type === "element") walk(child);
      if (child.type !== "text") continue;

      const parts: HtmlElement["children"] = [];
      let end = 0;
      for (const match of child.value.matchAll(pattern)) {
        const term = canonical.get(match[0].toLowerCase());
        if (!term || (seen.get(term) ?? 0) >= 2) continue;
        seen.set(term, (seen.get(term) ?? 0) + 1);

        const start = match.index;
        if (start > end) parts.push({ type: "text", value: child.value.slice(end, start) });
        parts.push(element("abbr", { className: ["doc-term"], dataDocTerm: term, tabIndex: 0 }, [
          { type: "text", value: match[0] },
        ]));
        end = start + match[0].length;
      }
      if (parts.length === 0) continue;
      if (end < child.value.length) parts.push({ type: "text", value: child.value.slice(end) });
      parent.children.splice(i, 1, ...parts);
      i += parts.length - 1;
    }
  };

  walk(tree);
}

const shikiPipeline = unified().use(rehypeShiki, {
  themes: { light: "github-light", dark: "github-dark-dimmed" },
  defaultColor: false,
  langAlias: {
    view: "yaml",
    canvas: "json",
  },
});
const htmlStringifier = unified().use(rehypeStringify, { characterReferences: { useNamedReferences: true } });
const renderedDocCache = new WeakMap<DocEntry, Map<RepoDocGraph, Promise<RenderedDoc>>>();

/**
 * Compiles `doc.bodyMarkdown` into headless HTML with graph-resolved links, `<loci-view>` stages,
 * scrollytelling `<section>` bindings, `<!-- table: ... -->` attributes, glossary tags (up to 2 per term),
 * KaTeX math, and Shiki syntax highlighting.
 */
export async function renderDoc(
  doc: DocEntry,
  graph: RepoDocGraph,
  configInput?: LociConfig | ResolvedLociConfig,
): Promise<RenderedDoc> {
  if (configInput === undefined) {
    let byGraph = renderedDocCache.get(doc);
    if (!byGraph) {
      byGraph = new Map();
      renderedDocCache.set(doc, byGraph);
    }
    const cached = byGraph.get(graph);
    if (cached) return cached;
    const pending = compileDocUncached(doc, graph);
    byGraph.set(graph, pending);
    return pending;
  }
  return compileDocUncached(doc, graph, configInput);
}

async function compileDocUncached(
  doc: DocEntry,
  graph: RepoDocGraph,
  configInput?: LociConfig | ResolvedLociConfig,
): Promise<RenderedDoc> {
  const context = getDocRenderContext(doc, graph, configInput);
  const { repoRoot, lineOffset, tree, links, issues } = context;
  for (const { destination, target } of scanRepoLinks(tree, links.destinations, graph, doc.locale)) {
    if (target.kind !== "missing" && target.href) destination.url = target.href;
  }

  const views = new Map(doc.views.map((view) => [view.fenceLine, view]));
  visit(tree, "code", (node) => {
    const line = node.position?.start.line;
    const view = line === undefined ? undefined : views.get(line + lineOffset);
    if (view) Object.assign(node, { type: "html", value: viewHtml(view, doc, graph, repoRoot) });
  });
  const directives = attachTableDirectives(tree);

  const headings: Heading[] = [];
  let hasScrolly = false;
  const preShiki = unified()
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeRaw)
    .use(rehypeSlug)
    .use(() => (html: HtmlRoot) => {
      hasScrolly = bindScrolly(html);
      visit(html, "element", (node, index, parent) => {
        if (node.tagName === "loci-view" && node.properties.dataInlineStage === "true") {
          for (const stage of childElements(node, "div")) {
            if ("dataLociStage" in stage.properties) stage.properties.dataLociStage = true;
          }
        }
        if ((node.tagName === "h2" || node.tagName === "h3") && typeof node.properties.id === "string") {
          const text = htmlText(node).trim();
          if (text) headings.push({ depth: Number(node.tagName[1]), slug: node.properties.id, text });
        }
        const offset = node.position?.start.offset;
        if (node.tagName === "table" && offset !== undefined && index !== undefined && parent) {
          const directive = directives.get(offset);
          if (directive) parent.children[index] = enhanceTable(node, directive);
        }
      });
    })
    .use(rehypeKatex)
    .use(() => (html: HtmlRoot) => {
      const defaultLocale = Object.keys(graph.localized ?? {})[0] ?? "en";
      const activeGlossary = graph.glossary.filter((g) => (g.locale ?? defaultLocale) === (doc.locale ?? defaultLocale));
      tagGlossaryTerms(html, activeGlossary);
    });

  const hast = await shikiPipeline.run(await preShiki.run(tree));
  const html = htmlStringifier.stringify(hast);
  return { html, headings, issues: [...issues], hasScrolly };
}

/**
 * Emits an agent-facing `.md` twin by patching only validated relative link destinations
 * (to `.md` twin routes or repository URLs) and stripping `<!-- table: ... -->` directive comments
 * in-place, preserving ` ```view ` fences and surrounding prose verbatim.
 */
export function renderAgentMarkdown(
  doc: DocEntry,
  graph: RepoDocGraph,
  configInput?: LociConfig | ResolvedLociConfig,
): string {
  const { tree, links } = getDocRenderContext(doc, graph, configInput);
  const body = doc.bodyMarkdown;
  const edits = new Map<number, { start: number; end: number; replacement: string }>();
  for (const { range, target } of scanRepoLinks(tree, links.destinations, graph, doc.locale)) {
    if (!range || target.kind === "missing" || !target.twinHref) continue;
    const href = target.twinHref.replace(/[<>\r\n]/g, encodeURIComponent);
    const literal = body[range.start] === "<" || /[\s()]/.test(href);
    edits.set(range.start, { ...range, replacement: literal ? `<${href}>` : href });
  }
  visit(tree, "html", (node) => {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (start === undefined || end === undefined || !parseTableDirective(node.value)) return;
    edits.set(start, { start, end, replacement: "" });
  });

  const parts = [`<!-- Source: ${doc.sourcePath} | Route: ${doc.route}.md -->\n\n`];
  let cursor = 0;
  for (const { start, end, replacement } of [...edits.values()].sort((a, b) => a.start - b.start)) {
    parts.push(body.slice(cursor, start), replacement);
    cursor = end;
  }
  parts.push(body.slice(cursor));
  return parts.join("");
}
