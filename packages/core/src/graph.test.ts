import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { checkWorkspace } from "./check.ts";
import { getGraphIntegrityIssues } from "./graph.ts";
import {
  buildLlmsTxt,
  buildRepositoryGraph,
  lociIntegration,
  renderAgentMarkdown,
  renderDoc,
  type LociConfig,
  type SerializedViewContract,
} from "./index.ts";

async function withTempRepo(run: (root: string) => Promise<void> | void): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "loci-graph-"));
  try {
    await run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function write(root: string, path: string, content: string): void {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, "utf8");
}

function viewFence(...lines: string[]): string {
  return ["```view", ...lines, "```"].join("\n");
}

function contracts(html: string): SerializedViewContract[] {
  const entities: Record<string, string> = {
    "&quot;": '"', "&#x22;": '"', "&lt;": "<", "&#x3C;": "<",
    "&gt;": ">", "&#x3E;": ">", "&amp;": "&", "&#x26;": "&",
  };
  return [...html.matchAll(/data-contract="([^"]+)"/g)].map((match) =>
    JSON.parse(match[1].replace(/&(?:#x[\da-f]+|quot|lt|gt|amp);/gi, (entity) => entities[entity] ?? entity)),
  );
}

const site = { repositoryUrl: "https://github.com/a/b", base: "/handbook/" };
const decision = [
  "---",
  "status: active",
  "branch: feature/direct",
  "affects: [src/retired.ts]",
  "---",
  "# Direct submit",
  "",
  "## Decision",
  "Submit directly.",
  "",
  "## Rejected Alternatives",
  "Keep two stores in sync.",
  "",
  "## Obsolete Behavior & Compatibility Boundaries",
  "The intermediate store was removed.",
].join("\n");

test("discovers document tiers by default and gates drafts independently of editor links", () =>
  withTempRepo((repoRoot) => {
    write(repoRoot, "docs/index.md", "# Overview");
    write(repoRoot, "docs/design/protocol-v0.1.md", "# Protocol");
    write(repoRoot, "docs/guide/getting-started.md", "# Getting started");
    write(repoRoot, "docs/decisions/index.md", "# Decisions");
    write(repoRoot, "docs/decisions/direct.md", decision);
    write(repoRoot, "docs/drafts/topic/plan.md", "---\ntier: l2\n---\n# Draft plan");
    write(repoRoot, "docs/_views/notes.md", "# UI notes");
    write(repoRoot, "docs/guide/_views/nested/notes.md", "# Nested UI notes");
    write(repoRoot, "docs/drafts/_views/notes.md", "# Draft UI notes");
    write(repoRoot, "AGENTS.md", "# Agent instructions");
    write(repoRoot, "ROADMAP.md", "# Roadmap");

    const config = { repoRoot, site };
    const graph = buildRepositoryGraph(config);
    expect(graph.docs.map(({ slug, tier }) => [slug, tier])).toEqual([
      ["design/protocol-v0.1", "l2"],
      ["guide/getting-started", "l2"],
      ["index", "l2"],
      ["decisions/direct", "l1"],
      ["decisions/index", "l1"],
      ["harness/agents", "harness"],
      ["harness/roadmap", "harness"],
    ]);
    expect(graph.bySlug.index).toMatchObject({ section: "Documentation", sectionOrder: 10, audience: "reader" });
    expect(graph.bySlug["guide/getting-started"]).toMatchObject({ section: "Guide", sectionOrder: 20, audience: "reader" });
    expect(graph.bySlug["design/protocol-v0.1"]).toMatchObject({ section: "Design", sectionOrder: 30, audience: "builder" });
    expect(graph.nav.reader.map(({ section }) => section)).toEqual(["Documentation", "Guide"]);
    expect(graph.nav.builder.map(({ section }) => section)).toEqual(["Design", "Decisions", "Harness"]);
    expect(graph.nav.drafts).toEqual([]);
    expect(buildLlmsTxt(graph)).toContain("[Protocol](/handbook/design/protocol-v0.1.md)");

    const devWithoutDrafts = buildRepositoryGraph(config, { isDev: true, includeDrafts: false });
    expect(devWithoutDrafts.bySlug["drafts/topic/plan"]).toBeUndefined();
    const preview = buildRepositoryGraph(config, { includeDrafts: true });
    expect(preview.isDev).toBe(false);
    expect(preview.bySlug["drafts/topic/plan"]).toMatchObject({ tier: "l0", sectionOrder: 0 });
    expect(preview.nav.drafts.flatMap(({ items }) => items.map(({ slug }) => slug))).toEqual(["drafts/topic/plan"]);
    expect(preview.docs.some(({ sourcePath }) => sourcePath.includes("_views"))).toBe(false);
    expect(preview.nav.builder).toEqual(graph.nav.builder);
    expect(buildLlmsTxt(preview)).toBe(buildLlmsTxt(graph));
    expect(buildRepositoryGraph(config, true)).toMatchObject({ isDev: true, includeDrafts: true });
  }));

test("honors explicit source rules and still discovers decisions and gates draft paths", () =>
  withTempRepo((repoRoot) => {
    write(repoRoot, "guide/start.md", "# Start");
    write(repoRoot, "guide/private.md", "# Private");
    write(repoRoot, "guide/_views/notes.md", "# Assets");
    write(repoRoot, "guide/visuals/notes.md", "# Configured assets");
    write(repoRoot, "guide/scratch/plan.md", "# Plan");
    write(repoRoot, "memory/direct.md", decision);
    const config: LociConfig = {
      repoRoot,
      paths: { l0: "guide/scratch", l1: "memory", views: "guide/visuals" },
      sources: [
        { path: "guide/start.md", routePrefix: "first", tier: "l2", section: "First", audience: "builder" },
        { path: "guide", routePrefix: "intro", tier: "l2", section: "Intro", audience: "reader", exclude: ["guide/private.md"] },
      ],
    };
    const graph = buildRepositoryGraph(config, false);
    expect(graph.docs.map(({ slug }) => slug)).toEqual(["first/start"]);
    expect(graph.decisions).toEqual([expect.objectContaining({
      sourcePath: "memory/direct.md",
      title: "Direct submit",
      status: "active",
      branch: "feature/direct",
      affects: ["src/retired.ts"],
      obsoleteBoundaries: "The intermediate store was removed.",
    })]);
    expect(buildRepositoryGraph(config, { includeDrafts: true }).docs.map(({ slug }) => slug))
      .toEqual(["first/start", "drafts/plan"]);
    expect(buildRepositoryGraph({ ...config, sources: [] }).docs).toEqual([]);
  }));

test("uses graph-parsed view contracts and emits environment-aware source links", () =>
  withTempRepo(async (repoRoot) => {
    write(repoRoot, "src/demo.ts", "// run is defined below\nconst prior = run();\n\nexport function run() {}\n");
    write(repoRoot, "docs/_views/demo.ts", "export function mount() {}");
    write(repoRoot, "docs/_views/data.json", '{"value":2}');
    write(repoRoot, "docs/demo.md", [
      "---\ntitle: Demo\n---\n",
      "# Demo",
      "",
      viewFence(
        "id: demo",
        'kind: "trace & compare"',
        "component: ./_views/demo.ts",
        "fixture: ./_views/data.json",
        'summary: \'Shows "run" < 3 & active.\'',
        "targets:",
        "  - src/demo.ts#run",
        "  - src/demo.ts:L2-L3",
        "speed: 2",
      ),
    ].join("\n"));

    for (const isDev of [true, false]) {
      const graph = buildRepositoryGraph({ repoRoot, site }, { isDev, includeDrafts: true });
      const doc = graph.bySlug.demo;
      expect(doc.views[0].fenceLine).toBe(7);
      expect(graph.views[0]).toBe(doc.views[0]);
      const rendered = await renderDoc(doc, graph);
      expect(rendered.issues).toEqual([]);
      expect(rendered.html).toContain('<loci-view data-view-id="demo"');
      expect(rendered.html).toContain('data-layout="breakout"');
      const [contract] = contracts(rendered.html);
      expect(contract).toMatchObject({
        id: "demo",
        kind: "trace & compare",
        driverId: "dom-module",
        isolation: "none",
        component: "./_views/demo.ts",
        componentPath: "docs/_views/demo.ts",
        fixture: "./_views/data.json",
        fixturePath: "docs/_views/data.json",
        summary: 'Shows "run" < 3 & active.',
        docPath: "docs/demo.md",
        repoRef: graph.repoRef,
        props: { speed: 2 },
        componentHref: isDev
          ? `vscode://file/${repoRoot}/docs/_views/demo.ts:1`
          : "https://github.com/a/b/blob/main/docs/_views/demo.ts#L1",
      });
      expect(contract.targets).toMatchObject([
        {
          path: "src/demo.ts",
          symbol: "run",
          resolvedLine: 4,
          href: isDev ? `vscode://file/${repoRoot}/src/demo.ts:4` : "https://github.com/a/b/blob/main/src/demo.ts#L4",
        },
        {
          startLine: 2,
          endLine: 3,
          resolvedLine: 2,
          href: isDev ? `vscode://file/${repoRoot}/src/demo.ts:2` : "https://github.com/a/b/blob/main/src/demo.ts#L2",
        },
      ]);
      if (!isDev) expect(rendered.html).not.toContain(repoRoot);
    }
  }));

test("surfaces graph validation issues with source lines alongside broken links", () =>
  withTempRepo(async (repoRoot) => {
    write(repoRoot, "docs/file.ts", "export {}");
    write(repoRoot, "docs/bad.md", [
      "---", "title: Bad", "---", "", "# Bad", "",
      viewFence("id: incomplete", "kind: trace"),
      "",
      viewFence("id: missing", "kind: trace", "component: ./_views/missing.ts",
        "fixture: ./_views/missing.json", "summary: Missing assets.", "targets: [src/missing.ts#run]"),
      "",
      "[Missing](nowhere.md)",
      "[Not a directory](file.ts/child.md)",
    ].join("\n"));
    const graph = buildRepositoryGraph({ repoRoot, site });
    const rendered = await renderDoc(graph.bySlug.bad, graph);
    expect(rendered.issues.map(({ kind, line, severity }) => ({ kind, line, severity }))).toEqual([
      { kind: "invalid-view", line: 7, severity: "error" },
      { kind: "missing-component", line: 12, severity: "error" },
      { kind: "missing-fixture", line: 12, severity: "error" },
      { kind: "broken-target", line: 12, severity: "error" },
      { kind: "dead-link", line: 21, severity: "error" },
      { kind: "dead-link", line: 22, severity: "error" },
    ]);
    expect(rendered.html).not.toContain('data-view-id="incomplete"');
  }));

test("inlines SVG stages and includes JSON Canvas data with custom props", () =>
  withTempRepo(async (repoRoot) => {
    const svg = '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>';
    const position = { x: 0, y: 0, width: 100, height: 50 };
    const canvas = {
      nodes: [
        { id: "n1", type: "text", text: "Canvas node", ...position },
        { id: "n2", type: "embed", view: "diagram", props: { scale: 2 }, ...position },
      ],
      edges: [{ id: "e1", fromNode: "n1", toNode: "n2" }],
    };
    write(repoRoot, "docs/_views/diagram.svg", svg);
    write(repoRoot, "docs/_views/board.canvas", JSON.stringify(canvas));
    write(repoRoot, "docs/assets.md", [
      "# Assets",
      "",
      viewFence("id: diagram", "kind: diagram", "component: ./_views/diagram.svg", "summary: Shows a circle."),
      "",
      viewFence("id: board", "kind: canvas", "component: ./_views/board.canvas", "summary: Shows two nodes.", "zoom: 1.5"),
    ].join("\n"));
    const graph = buildRepositoryGraph({ repoRoot, site });
    const { html, issues } = await renderDoc(graph.bySlug.assets, graph);
    expect(issues).toEqual([]);
    expect(html).toContain('data-inline-stage="true"><div data-loci-stage><svg');
    expect(html).toContain('viewBox="0 0 10 10"');
    const [diagramContract, canvasContract] = contracts(html);
    expect(diagramContract.driverId).toBe("svg-inline");
    expect(canvasContract).toMatchObject({ driverId: "json-canvas", props: { zoom: 1.5, canvas } });
  }));

test("serializes HTML for sandbox srcdoc and keeps it out of the page DOM", () =>
  withTempRepo(async (repoRoot) => {
    const sandboxHtml = '<!doctype html>\n<p id="frame-only">A &amp; B</p>\n<script>console.log("<ready>")</script>';
    write(repoRoot, "docs/_views/preview.html", sandboxHtml);
    write(repoRoot, "docs/preview.md", viewFence(
      "id: preview", "kind: prototype", "component: ./_views/preview.html", "summary: Shows a preview.", "zoom: 2",
    ));
    const graph = buildRepositoryGraph({ repoRoot, site });
    const { html, issues } = await renderDoc(graph.bySlug.preview, graph);
    expect(issues).toEqual([]);
    expect(html).toContain('data-driver="iframe-sandbox"');
    expect(html).toContain('data-isolation="iframe"');
    expect(html).not.toContain('<p id="frame-only">');
    expect(contracts(html)[0]).toMatchObject({
      driverId: "iframe-sandbox", isolation: "iframe", props: { zoom: 2, __sandboxHtml: sandboxHtml },
    });
  }));

test("uses the same integrity diagnostics for the graph, CLI, and Astro build", () =>
  withTempRepo(async (repoRoot) => {
    write(repoRoot, "docs/drafts/wip.md", "# Draft");
    write(repoRoot, "docs/drafts/_views/proto.html", "<p>Draft-only markup</p>");
    write(repoRoot, "docs/guide.md", [
      "[Draft](drafts/wip.md)",
      "",
      viewFence("id: demo", "kind: prototype", "component: ./drafts/_views/proto.html", "summary: Shows the prototype."),
    ].join("\n"));
    write(repoRoot, "docs/canvases/map.canvas", JSON.stringify({ nodes: [{ id: "gone", type: "file", file: "docs/gone.md" }] }));
    write(repoRoot, "docs/decisions/direct.md", decision);
    const config = { repoRoot, site };
    const graph = buildRepositoryGraph(config);
    const issues = getGraphIntegrityIssues(graph);
    const { errors } = checkWorkspace(config, { noDrift: true });
    expect(issues).toHaveLength(4);
    expect(errors).toEqual(expect.arrayContaining([...issues]));

    const rendered = await renderDoc(graph.bySlug.guide, graph);
    expect(rendered.issues.map(({ kind }) => kind)).toEqual(["invalid-view", "dead-link"]);
    expect(contracts(rendered.html)[0].props).toEqual({});

    const build = lociIntegration(config).hooks["astro:build:start"]!;
    const runBuild = () => build({ logger: { info() {}, warn() {} } } as Parameters<typeof build>[0]);
    expect(runBuild).toThrow(/Canvas file node "gone"/);
    expect(runBuild).toThrow(/cannot link to L0 draft path/);
  }));

test("binds a scrolly view to the following ordered list while rendering links and math", () =>
  withTempRepo(async (repoRoot) => {
    write(repoRoot, "docs/explain/detail.md", "# Details");
    write(repoRoot, "docs/_views/trace.ts", "export function mount() {}");
    const scrolly = (id: string) => viewFence(
      `id: ${id}`, "kind: trace", "component: ../_views/trace.ts", "layout: scrolly", "summary: Shows the stages.",
    );
    write(repoRoot, "docs/explain/story.md", [
      "# Story",
      "",
      scrolly("with-heading"),
      "",
      "### Two stages",
      "",
      "1. **Inspect.** See [details](detail.md).",
      "2. Split in $O(\\sqrt{n})$.",
      "",
      scrolly("direct"),
      "",
      "3. Continue.",
      "",
      scrolly("separated"),
      "",
      "#### Different heading depth",
      "",
      "1. Stay a list.",
    ].join("\n"));
    const graph = buildRepositoryGraph({ repoRoot, site });
    const rendered = await renderDoc(graph.bySlug["explain/story"], graph);
    expect(rendered.issues).toEqual([]);
    expect(rendered.hasScrolly).toBe(true);
    expect(rendered.html.match(/<section class="loci-scrolly" data-loci-scrolly>/g)).toHaveLength(2);
    expect(rendered.html).toContain('data-scrolly-target=""');
    expect(rendered.html).toContain('data-scrolly-step="0" data-active="true" role="button" tabindex="0"');
    expect(rendered.html).toContain('data-scrolly-step="1" data-active="false"');
    expect(rendered.html).toContain('href="/handbook/explain/detail"');
    expect(rendered.html).toContain("katex");
    expect(rendered.html).toContain("<ol>");
    expect(rendered.headings).toContainEqual({ depth: 3, slug: "two-stages", text: "Two stages" });
  }));

test("uses the same Markdown links for graph edges, HTML, and lossless Markdown twins", () =>
  withTempRepo(async (repoRoot) => {
    write(repoRoot, "docs/spec.md", "# Spec");
    write(repoRoot, "docs/ignored.md", "# Ignored outside code");
    write(repoRoot, "src/api (v2).ts", "export {}");
    write(repoRoot, "docs/_views/demo.ts", "export function mount() {}");
    const fence = [
      "~~~~view",
      "id: demo",
      "kind: trace",
      "component: ./_views/demo.ts",
      'summary: "Keeps [literal](ignored.md) and YAML spacing."',
      "# Preserve this comment.",
      "~~~~",
    ].join("\n");
    const code = ['```md', '<!-- table: compare -->', '[literal](ignored.md)', '```'].join("\n");
    const body = [
      "# Demo",
      "",
      "<!-- table: sortable -->",
      "",
      '[**Spec**](spec.md?raw=1#alpha "Keep my title") and [again][spec].',
      "[API](<../src/api (v2).ts#L1>) and [source directory](../src/).",
      "",
      "`[literal](ignored.md)` [remote](https://example.com/nowhere.md).",
      "",
      fence,
      "",
      code,
      "",
      '[spec]: ./spec.md#beta "Reference title"',
      "",
    ].join("\n");
    write(repoRoot, "docs/demo.md", body);

    const graph = buildRepositoryGraph({ repoRoot, site });
    const doc = graph.bySlug.demo;
    expect(graph.outgoingLinks.demo.map(({ slug }) => slug)).toEqual(["spec"]);
    expect(graph.backlinks.spec.map(({ slug }) => slug)).toEqual(["demo"]);
    expect(graph.backlinks.ignored).toBeUndefined();
    const rendered = await renderDoc(doc, graph);
    expect(rendered.issues).toEqual([]);
    expect(rendered.html).toContain('href="/handbook/spec?raw=1#alpha" title="Keep my title"');
    expect(rendered.html).toContain('href="/handbook/spec#beta" title="Reference title"');

    const twin = renderAgentMarkdown(doc, graph);
    expect(twin).toStartWith("<!-- Source: docs/demo.md | Route: /handbook/demo.md -->\n\n");
    expect(twin).toContain('[**Spec**](/handbook/spec.md?raw=1#alpha "Keep my title") and [again][spec].');
    expect(twin).toContain('[spec]: /handbook/spec.md#beta "Reference title"');
    expect(twin).toContain("[API](<https://github.com/a/b/blob/main/src/api%20(v2).ts#L1>)");
    expect(twin).toContain("[source directory](https://github.com/a/b/tree/main/src)");
    expect(twin).toContain("`[literal](ignored.md)`");
    expect(twin).toContain(fence);
    expect(twin).toContain(code);
    expect(twin).not.toContain("<!-- table: sortable -->");
    expect(twin).not.toContain("<loci-view");

    const noRemote = buildRepositoryGraph({ repoRoot, site: { repositoryUrl: "" } });
    expect(renderAgentMarkdown(noRemote.bySlug.demo, noRemote)).toContain("[API](<../src/api (v2).ts#L1>)");
  }));

test("tracks ownership, resolves canvas backlinks, and derives roadmap tracks", () =>
  withTempRepo((repoRoot) => {
    write(repoRoot, "docs/design/a.md", "---\nowns: [routing, routing]\n---\n# A\n\n[Open B](b.md).");
    write(repoRoot, "docs/design/b.md", "---\nowns: [routing]\n---\n# B\n\nRoutes.");
    write(repoRoot, "docs/design/b.cover.svg", '<svg viewBox="0 0 10 10"></svg>');
    write(repoRoot, "docs/drafts/plan.md", "---\nowns: [routing, draft-only]\n---\n# Draft");
    write(repoRoot, "ROADMAP.md", [
      "# Roadmap", "", "## Core", "", "### Discovery", "",
      "- **Fast path:** Improve [B](docs/design/b.md#routes).", "",
      "## Engine", "", "- Tighten verification.", "",
      "## Features", "", "- Add examples.", "",
      "## Not planned for the core", "", "- Central database.", "",
      "## Deferred", "", "- Hosted service.",
    ].join("\n"));
    const position = { x: 0, y: 0, width: 200, height: 100 };
    write(repoRoot, "docs/canvases/map.canvas", JSON.stringify({
      title: "Overview Map",
      nodes: [
        { id: "file", type: "file", file: "docs/design/b.md", ...position },
        { id: "embed", type: "embed", view: "docs/_views/trace.ts", props: { step: 1 }, ...position },
      ],
      edges: [],
    }));

    const graph = buildRepositoryGraph({ repoRoot, site, paths: { canvases: "docs/canvases" } }, true);
    expect(graph.ownership.map(({ fact }) => fact)).toEqual(["routing"]);
    expect(graph.ownershipIssues).toEqual([expect.objectContaining({
      kind: "duplicate-owner", severity: "error", sourcePath: "docs/design/b.md",
      detail: expect.stringContaining("docs/design/a.md"),
    })]);
    expect(graph.canvases[0].nodes).toMatchObject([
      { resolvedTitle: "B", resolvedRoute: "/handbook/design/b", resolvedTier: "l2", resolvedCoverSvg: expect.stringContaining("<svg") },
      { type: "embed", view: "docs/_views/trace.ts", props: { step: 1 } },
    ]);
    expect(graph.backlinks["design/b"]).toContainEqual(expect.objectContaining({
      sourceKind: "canvas", route: "/handbook/canvas/map",
    }));
    expect(graph.roadmap.map(({ status }) => status)).toEqual(["active", "active", "planned", "deferred", "deferred"]);
    expect(graph.roadmap[0].items[0]).toEqual({
      title: "Fast path", summary: "Improve B.", subsection: "Discovery",
      links: [{ label: "B", route: "/handbook/design/b#routes" }],
    });
  }));

test("renders semantic table directives and glossary hover tags", () =>
  withTempRepo(async (repoRoot) => {
    write(repoRoot, "docs/tables.md", [
      "# Tables",
      "",
      "MSD and MSD sort, then MSD again. `MSD` remains code.",
      "",
      "| Plain | Table |",
      "|---|---|",
      "| None | Yes |",
      "",
      '<!-- table: compare, highlight="Loci", verdict, sortable -->',
      "| Feature | A | Loci |",
      "|---|---|---|",
      "| Stable | No | Yes |",
      "",
      '<!-- table: metrics, highlight="Loci", bars, wide -->',
      "| Records | Loci | A |",
      "|---:|---:|---:|",
      "| 10M | 3.5 MiB | 76 MiB |",
    ].join("\n"));
    const graph = buildRepositoryGraph({
      repoRoot, site, glossary: [{ term: "MSD", aliases: ["MSD sort"], short: "Most Significant Digit.", route: "/tables" }],
    });
    const { html } = await renderDoc(graph.bySlug.tables, graph);
    expect(html).toContain('<abbr class="doc-term" data-doc-term="MSD" tabindex="0">MSD sort</abbr>');
    expect(html.match(/data-doc-term="MSD"/g)).toHaveLength(2);
    for (const attr of [
      'data-table-mode="compare"', 'data-table-mode="metrics"', 'data-col-highlight="true"',
      'data-verdict="yes"', 'data-verdict="no"', 'data-has-bar="true"',
      'data-table-wide="true"', 'data-table-sortable="true"', 'data-sort-col="0"',
    ]) expect(html).toContain(attr);
    expect(html.match(/data-verdict="yes"/g)).toHaveLength(1);
    expect(html).not.toContain("<!-- table:");
  }));

test("refreshes virtual registries on watched changes and keeps integration instances isolated", () =>
  withTempRepo((repoRoot) => withTempRepo((otherRoot) => {
    const start = (root: string, command: "dev" | "build") => {
      const integration = lociIntegration({ repoRoot: root, site });
      const setup = integration.hooks["astro:config:setup"]!;
      let plugin: {
        resolveId(id: string): string;
        load(id: string, options?: { ssr: boolean }): string;
        configureServer(server: unknown): void;
      } | undefined;
      setup({
        command,
        logger: { info() {} },
        updateConfig(config: { vite: { plugins: [typeof plugin] } }) {
          [plugin] = config.vite.plugins;
        },
      } as unknown as Parameters<typeof setup>[0]);
      if (!plugin) throw new Error("Loci did not register its Vite plugin");
      return plugin;
    };
    const makeView = (id: string, component: string, ...fields: string[]) => viewFence(
      `id: ${id}`, "kind: trace", `component: ${component}`, "summary: Traces execution.",
      ...fields,
    );
    write(repoRoot, "docs/doc.md", [
      makeView("demo", "./_views/demo.ts", "fixture: ./_views/scenario.json"),
      makeView("frame", "./_views/frame.ts", "isolation: iframe"),
      makeView("html", "./_views/embedded.html"),
      makeView("svg", "./_views/diagram.svg"),
      makeView("canvas", "./_views/map.canvas"),
      makeView("late", "./_views/late.ts"),
    ].join("\n\n"));
    write(repoRoot, "docs/_views/demo.ts", "export {}");
    write(repoRoot, "docs/_views/frame.ts", "export {}");
    write(repoRoot, "docs/_views/embedded.html", "<p>Preview</p>");
    write(repoRoot, "docs/_views/scenario.json", "{}");
    write(repoRoot, "docs/_views/diagram.svg", "<svg/>");
    write(repoRoot, "docs/_views/map.canvas", '{"nodes":[],"edges":[]}');
    write(otherRoot, "docs/drafts/draft.md", makeView("preview", "../_views/preview.ts"));
    write(otherRoot, "docs/_views/preview.ts", "export {}");

    const dev = start(repoRoot, "dev");
    const previousPreview = process.env.DOCS_PREVIEW;
    let preview: ReturnType<typeof start>;
    try {
      process.env.DOCS_PREVIEW = "true";
      preview = start(otherRoot, "build");
    } finally {
      if (previousPreview === undefined) delete process.env.DOCS_PREVIEW;
      else process.env.DOCS_PREVIEW = previousPreview;
    }
    const virtualId = dev.resolveId("virtual:loci");
    const initial = dev.load(virtualId);
    expect(initial).toContain("includeDrafts: true, isDev: true");
    expect(initial).toContain(`"docs/_views/demo.ts": () => import("${repoRoot}/docs/_views/demo.ts")`);
    expect(initial).toContain(`"docs/_views/frame.ts": () => import("${repoRoot}/docs/_views/frame.ts")`);
    expect(initial).not.toContain("embedded.html");
    expect(initial).toContain(`"docs/_views/scenario.json": () => import("${repoRoot}/docs/_views/scenario.json")`);
    expect(initial).not.toContain("diagram.svg");
    expect(initial).not.toContain("map.canvas");
    expect(initial).not.toContain("late.ts");
    expect(dev.load(virtualId, { ssr: false })).not.toContain("getGraph");
    const previewModule = preview.load(virtualId);
    expect(previewModule).toContain("includeDrafts: true, isDev: false");
    expect(previewModule).toContain("docs/_views/preview.ts");
    expect(previewModule).not.toContain(repoRoot);

    const watcher = Object.assign(new EventEmitter(), { add() {} });
    const invalidated: string[] = [];
    const reloaded: string[] = [];
    dev.configureServer({
      watcher,
      moduleGraph: {
        getModuleById: (id: string) => id,
        invalidateModule: (id: string) => invalidated.push(id),
      },
      ws: { send: ({ type }: { type: string }) => reloaded.push(type) },
    });

    write(repoRoot, "docs/_views/late.ts", "export {}");
    watcher.emit("add", join(repoRoot, "docs/_views/late.ts"));
    expect(dev.load(virtualId)).toContain("docs/_views/late.ts");
    write(repoRoot, "docs/second.md", makeView("new-view", "./_views/new.ts"));
    write(repoRoot, "docs/_views/new.ts", "export {}");
    watcher.emit("add", join(repoRoot, "docs/second.md"));
    expect(dev.load(virtualId)).toContain("docs/_views/new.ts");
    write(repoRoot, "docs/second.md", "# No view");
    watcher.emit("change", join(repoRoot, "docs/second.md"));
    expect(dev.load(virtualId)).not.toContain("docs/_views/new.ts");
    rmSync(join(repoRoot, "docs/_views/late.ts"));
    watcher.emit("unlink", join(repoRoot, "docs/_views/late.ts"));
    expect(dev.load(virtualId)).not.toContain("docs/_views/late.ts");
    expect(invalidated).toEqual([virtualId, virtualId, virtualId, virtualId]);
    expect(reloaded).toEqual(["full-reload", "full-reload", "full-reload", "full-reload"]);
  })));

test("projects N-locale i18n overlays, falls back cleanly for untranslated locales, and resolves _views canvases", async () => {
  await withTempRepo(async (repoRoot) => {
    write(repoRoot, "README.md", "# Overview\n\nRead the [Spec](docs/design/spec.md).");
    write(repoRoot, "docs/_views/arch.canvas", JSON.stringify({
      nodes: [{ id: "n1", type: "file", file: "docs/design/spec.md", x: 0, y: 0, width: 200, height: 100 }],
      edges: [],
    }));
    write(
      repoRoot,
      "docs/design/spec.md",
      "---\nowns:\n  - core-spec\n---\n\n# Core Spec\n\nDefines Target Drift.\n\n```view\nid: map\nkind: canvas\ncomponent: ../_views/arch.canvas\nsummary: \"Map\"\n```",
    );
    write(repoRoot, "docs/_i18n/zh-CN/README.md", "# 总览\n\n请阅读[规范](docs/design/spec.md)。");
    write(
      repoRoot,
      "docs/_i18n/zh-CN/docs/design/spec.md",
      "# 核心规范\n\n定义目标漂移检查。\n\n```view\nid: map\nkind: canvas\ncomponent: ../_views/arch.canvas\nsummary: \"架构图\"\n```",
    );

    const graph = buildRepositoryGraph({
      repoRoot,
      i18n: {
        defaultLocale: "en",
        locales: {
          en: { label: "English", lang: "en" },
          "zh-CN": { label: "简体中文", lang: "zh-CN", sectionLabels: { Design: "架构设计", Harness: "工程入口" } },
          ja: { label: "日本語", lang: "ja" },
        },
      },
      glossary: [
        { term: "Target Drift", short: "English drift def", route: "/design/spec" },
        { term: "目标漂移", short: "中文漂移释义", route: "/zh-CN/design/spec", locale: "zh-CN" },
      ],
    });

    expect(graph.ownershipIssues).toEqual([]);
    expect(Object.keys(graph.localized)).toEqual(["en", "zh-CN", "ja"]);
    expect(graph.localized["zh-CN"].nav.builder[0].section).toBe("架构设计");

    const zhSpec = graph.bySlug["zh-CN/design/spec"]!;
    expect(zhSpec.isFallbackLocale).toBe(false);
    expect(zhSpec.translations).toEqual({
      en: "/design/spec",
      "zh-CN": "/zh-CN/design/spec",
      ja: "/ja/design/spec",
    });

    const jaSpec = graph.bySlug["ja/design/spec"]!;
    expect(jaSpec.isFallbackLocale).toBe(true);
    expect(jaSpec.title).toBe("Core Spec");

    const zhReadmeHtml = (await renderDoc(graph.bySlug["zh-CN/harness/readme"]!, graph)).html;
    expect(zhReadmeHtml).toContain('href="/zh-CN/design/spec"');
    expect(renderAgentMarkdown(graph.bySlug["zh-CN/harness/readme"]!, graph)).toContain("(/zh-CN/design/spec.md)");

    const zhSpecHtml = (await renderDoc(zhSpec, graph)).html;
    expect(zhSpecHtml).toContain('data-doc-term="目标漂移"');
    expect(zhSpecHtml).toContain("resolvedTitle");
    expect(zhSpecHtml).toContain("核心规范");
  });
});
