import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildLlmsTxt, buildRepositoryGraph, type DocKitConfig, renderDoc } from "./index.ts";

function withTempRepo(fn: (root: string) => Promise<void> | void): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "doc-kit-test-"));
  const run = async () => {
    try {
      await fn(root);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  };
  return run();
}

function write(root: string, rel: string, content: string): void {
  const full = join(root, rel);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, content, "utf8");
}

describe("@loci/core invariants", () => {
  test("gates L0 playground strictly to dev mode", () =>
    withTempRepo((root) => {
      write(root, "docs/guide/intro.md", "# Intro\n\nHello world.");
      write(root, "docs/_playground/sketch.md", "# Live Sketch\n\nTemporary whiteboard.");
      write(root, "AGENTS.md", "# Working on Repo\n\nAgent instructions.");

      const cfg: DocKitConfig = {
        repoRoot: root,
        site: {
          title: "TestRepo",
          description: "Demo",
          repositoryUrl: "https://github.com/example/test",
        },
        sources: [
          {
            path: "docs/guide",
            routePrefix: "guide",
            section: "Guide",
            tier: "evergreen",
            audience: "reader",
          },
          {
            path: "AGENTS.md",
            routePrefix: "harness",
            section: "Agent Harness",
            tier: "harness",
            audience: "builder",
          },
        ],
        playground: { dir: "docs/_playground" },
      };

      const devGraph = buildRepositoryGraph(cfg, true);
      expect(devGraph.bySlug["_playground/sketch"]).toBeDefined();
      expect(devGraph.nav.playground[0]?.items.map((i) => i.slug)).toEqual(["_playground/sketch"]);

      const prodGraph = buildRepositoryGraph(cfg, false);
      expect(prodGraph.bySlug["_playground/sketch"]).toBeUndefined();
      expect(prodGraph.nav.playground).toEqual([]);
      expect(buildLlmsTxt(prodGraph)).not.toContain("_playground");
      expect(prodGraph.bySlug["harness/agents"]?.title).toBe("Working on Repo");
    }));

  test("detects duplicate decentralized owns claims", () =>
    withTempRepo((root) => {
      write(root, "docs/design/a.md", "---\nowns: [block-size, routing]\n---\n# A");
      write(root, "docs/design/b.md", "---\nowns: [block-size]\n---\n# B");

      const graph = buildRepositoryGraph(
        {
          repoRoot: root,
          site: { title: "T", description: "D", repositoryUrl: "https://github.com/a/b" },
          sources: [
            {
              path: "docs/design",
              routePrefix: "design",
              section: "Design",
              tier: "evergreen",
              audience: "builder",
            },
          ],
        },
        false,
      );

      expect(graph.ownershipIssues).toHaveLength(1);
      expect(graph.ownershipIssues[0]?.kind).toBe("duplicate-owner");
      expect(graph.ownershipIssues[0]?.detail).toContain("block-size");
    }));

  test("rewrites repo-relative links, flags dead links, and compiles figure blocks", () =>
    withTempRepo(async (root) => {
      write(root, "src/lib.rs", "pub fn sort() {}");
      write(root, "docs/guide/start.md", "# Start\n\nOK");
      write(
        root,
        "docs/explain/demo.md",
        [
          "# Demo",
          "",
          "See [start](../guide/start.md#top), [source](../../src/lib.rs), and [missing](./nope.md).",
          "",
          "```figure id=\"block-partition\"",
          "radix: 2",
          "```",
          "",
          "```figure id=\"unregistered\"",
          "```",
        ].join("\n"),
      );

      const cfg: DocKitConfig = {
        repoRoot: root,
        site: {
          title: "T",
          description: "D",
          repositoryUrl: "https://github.com/a/b",
          base: "/sub/",
        },
        sources: [
          {
            path: "docs/guide",
            routePrefix: "guide",
            section: "Guide",
            tier: "evergreen",
            audience: "reader",
          },
          {
            path: "docs/explain",
            routePrefix: "explain",
            section: "Explain",
            tier: "evergreen",
            audience: "reader",
          },
        ],
        knownFigures: ["block-partition"],
      };

      const graph = buildRepositoryGraph(cfg, false);
      const rendered = await renderDoc(graph.bySlug["explain/demo"]!, graph, cfg);

      expect(rendered.html).toContain('href="/sub/guide/start#top"');
      expect(rendered.html).toContain('href="https://github.com/a/b/blob/main/src/lib.rs"');
      expect(rendered.html).toContain('<doc-figure name="block-partition"');
      expect(rendered.issues.map((i) => i.kind).sort()).toEqual(["dead-link", "unknown-figure"]);
    }));

  test("binds layout=scrolly figure to following ordered list while preserving links and math", () =>
    withTempRepo(async (root) => {
      write(root, "docs/explain/detail.md", "# Detail\n\nDone.");
      write(
        root,
        "docs/explain/story.md",
        [
          "# Story",
          "",
          '```figure id="pipeline-map" layout="scrolly"',
          "summary: Four-stage pipeline.",
          "```",
          "",
          "### Four stages",
          "",
          "1. **Skip.** See [detail](detail.md).",
          "2. **Split** in $O(\\sqrt{n})$.",
        ].join("\n"),
      );

      const cfg: DocKitConfig = {
        repoRoot: root,
        site: { title: "T", description: "D", repositoryUrl: "https://github.com/a/b" },
        sources: [
          {
            path: "docs/explain",
            routePrefix: "explain",
            section: "Explain",
            tier: "evergreen",
            audience: "reader",
          },
        ],
        knownFigures: ["pipeline-map"],
      };

      const graph = buildRepositoryGraph(cfg, false);
      const rendered = await renderDoc(graph.bySlug["explain/story"]!, graph, cfg);

      expect(rendered.hasScrolly).toBe(true);
      expect(rendered.html).toContain('data-doc-scrolly');
      expect(rendered.html).toContain('data-scrolly-step="0"');
      expect(rendered.html).toContain('data-scrolly-step="1"');
      expect(rendered.html).toContain('href="/explain/detail"');
      expect(rendered.html).toContain("katex");
      expect(rendered.issues).toHaveLength(0);
    }));

  test("derives doc/canvas backlinks, tags glossary terms, and parses ROADMAP.md", () =>
    withTempRepo(async (root) => {
      write(root, "docs/explain/a.md", "# Chapter A\n\nUses MSD and references [B](b.md).");
      write(root, "docs/explain/a.cover.svg", '<svg viewBox="0 0 10 10"></svg>');
      write(root, "docs/explain/b.md", "# Chapter B\n\nDetails.");
      write(root, "ROADMAP.md", "# Roadmap\n\n## Engine\n\n- **Fast path:** Improve [A](docs/explain/a.md).");
      write(
        root,
        "canvases/map.canvas",
        JSON.stringify({
          title: "Overview Map",
          nodes: [{ id: "n1", type: "file", file: "docs/explain/b.md", x: 0, y: 0, width: 200, height: 100 }],
          edges: [],
        }),
      );

      const cfg: DocKitConfig = {
        repoRoot: root,
        site: { title: "T", description: "D", repositoryUrl: "https://github.com/a/b" },
        sources: [
          { path: "docs/explain", routePrefix: "explain", section: "Explain", tier: "evergreen", audience: "reader" },
          { path: "ROADMAP.md", routePrefix: "planning", section: "Planning", tier: "evergreen", audience: "builder" },
        ],
        canvasesDir: "canvases",
        glossary: [{ term: "MSD", short: "Most Significant Digit sort.", route: "/explain/a" }],
      };

      const graph = buildRepositoryGraph(cfg, false);
      expect(graph.canvases).toHaveLength(1);
      expect(graph.backlinks["explain/b"]?.map((b) => b.sourceKind).sort()).toEqual(["canvas", "doc"]);
      expect(graph.roadmap[0]?.title).toBe("Engine");
      expect(graph.roadmap[0]?.items[0]?.title).toBe("Fast path");
      expect(graph.bySlug["explain/a"]?.coverPath).toBe("docs/explain/a.cover.svg");
      expect(graph.bySlug["explain/a"]?.coverSvg).toContain("<svg");

      const rendered = await renderDoc(graph.bySlug["explain/a"]!, graph, cfg);
      expect(rendered.html).toContain('data-doc-term="MSD"');
    }));

  test("compiles semantic <!-- table: ... --> directives with highlight, verdict, and metric bars", () =>
    withTempRepo(async (root) => {
      write(
        root,
        "docs/explain/tables.md",
        [
          "# Tables",
          "",
          '<!-- table: compare, highlight="Tessera", verdict, sortable -->',
          "| | LSD | Tessera |",
          "|---|---|---|",
          "| Stable | No | Yes |",
          "",
          '<!-- table: metrics, highlight="Tessera", bars, wide -->',
          "| Records | Tessera | LSD |",
          "|---:|---:|---:|",
          "| 10M | 3.5 MiB | 76 MiB |",
        ].join("\n"),
      );

      const cfg: DocKitConfig = {
        repoRoot: root,
        site: { title: "T", description: "D", repositoryUrl: "https://github.com/a/b" },
        sources: [
          { path: "docs/explain", routePrefix: "explain", section: "Explain", tier: "evergreen", audience: "reader" },
        ],
      };

      const graph = buildRepositoryGraph(cfg, false);
      const rendered = await renderDoc(graph.bySlug["explain/tables"]!, graph, cfg);
      expect(rendered.html).toContain('data-table-mode="compare"');
      expect(rendered.html).toContain('data-col-highlight="true"');
      expect(rendered.html).toContain('data-verdict="yes"');
      expect(rendered.html).toContain('data-verdict="no"');
      expect(rendered.html).toContain('data-has-bar="true"');
      expect(rendered.html).toContain('data-table-wide="true"');
      expect(rendered.html).toContain('data-table-sortable="true"');
      expect(rendered.html).not.toContain("<!-- table:");
    }));
});
