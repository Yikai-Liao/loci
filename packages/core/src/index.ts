/**
 * @loci/core — Deep headless Astro 6 integration.
 *
 * Interface contract:
 * - Callers pass one `DocKitConfig` in `astro.config.mjs`.
 * - This integration exposes a single virtual module `virtual:loci` providing:
 *   `getGraph()`, `renderDocBySlug(slug)`, `buildLlmsTxt()`, and `config`.
 * - In `dev`, repository Markdown files and the L0 `_playground` directory are
 *   live-watched so creating/editing files triggers immediate HMR without restart.
 * - In `build`, L0 `_playground` is physically absent, and strict integrity checks
 *   verify duplicate `owns` claims, broken relative links, and unknown figure IDs.
 */

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { AstroIntegration } from "astro";
import { buildRepositoryGraph } from "./graph.ts";
import { renderAgentMarkdown, renderDoc } from "./markdown.ts";
import type { DocKitConfig, RepoDocGraph } from "./types.ts";

export { buildRepositoryGraph } from "./graph.ts";
export { renderAgentMarkdown, renderDoc } from "./markdown.ts";
export * from "./types.ts";

const VIRTUAL_ID = "virtual:loci";
const RESOLVED_VIRTUAL_ID = `\0${VIRTUAL_ID}`;

/** Runtime registry shared in-process between the Vite virtual module and Astro build hooks. */
interface RuntimeSlot {
  config: DocKitConfig;
  isDev: boolean;
  graph: RepoDocGraph;
}

const RUNTIME_KEY = "__LOCI_RUNTIME__";

function setRuntime(slot: RuntimeSlot): void {
  (globalThis as Record<string, unknown>)[RUNTIME_KEY] = slot;
}

export function getRuntime(): RuntimeSlot {
  const slot = (globalThis as Record<string, unknown>)[RUNTIME_KEY] as RuntimeSlot | undefined;
  if (!slot) {
    throw new Error("[@loci/core] Integration has not initialized runtime graph.");
  }
  return slot;
}

export function buildLlmsTxt(graph: RepoDocGraph): string {
  const lines: string[] = [
    `# ${graph.site.title}`,
    "",
    `> ${graph.site.description}`,
    "",
    `Repository: ${graph.site.repositoryUrl}`,
    "",
  ];
  const groups = [...graph.nav.reader, ...graph.nav.builder];
  for (const sec of groups) {
    lines.push(`## ${sec.section} (${sec.audience})`);
    lines.push("");
    for (const item of sec.items) {
      const doc = graph.bySlug[item.slug];
      const desc = doc?.description ? `: ${doc.description}` : "";
      lines.push(`- [${item.title}](${item.route}.md)${desc}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

export function docKit(config: DocKitConfig): AstroIntegration {
  let includePlayground = false;
  let cachedGraph: RepoDocGraph | null = null;

  const refreshGraph = (): RepoDocGraph => {
    cachedGraph = buildRepositoryGraph(config, includePlayground);
    setRuntime({ config, isDev: includePlayground, graph: cachedGraph });
    return cachedGraph;
  };

  return {
    name: "@loci/core",
    hooks: {
      "astro:config:setup"({ command, updateConfig, logger }) {
        // Include L0 drafts/playground in local dev OR explicit PR preview builds (DOCS_PREVIEW=1).
        // Production builds (main) exclude L0 drafts physically.
        const isPreview = process.env.DOCS_PREVIEW === "1" || process.env.DOCS_PREVIEW === "true";
        includePlayground = command === "dev" || isPreview;
        const graph = refreshGraph();
        logger.info(
          `Loaded ${graph.docs.length} repository docs (${
            includePlayground
              ? `${command === "dev" ? "dev" : "PR preview"} mode, drafts/playground=${graph.nav.playground[0]?.items.length ?? 0}`
              : "production mode, drafts/playground excluded"
          }).`,
        );

        const repoRoot = resolve(config.repoRoot);
        const watchDirs: string[] = config.sources
          .map((s) => resolve(repoRoot, s.path))
          .filter((p) => existsSync(p));
        if (includePlayground && config.playground) {
          watchDirs.push(resolve(repoRoot, config.playground.dir));
        }
        if (config.canvasesDir) {
          const absCanvas = resolve(repoRoot, config.canvasesDir);
          if (existsSync(absCanvas)) watchDirs.push(absCanvas);
        }

        updateConfig({
          vite: {
            server: {
              fs: { allow: [repoRoot] },
            },
            plugins: [
              {
                name: "loci-virtual-graph",
                resolveId(id) {
                  if (id === VIRTUAL_ID) return RESOLVED_VIRTUAL_ID;
                },
                load(id) {
                  if (id !== RESOLVED_VIRTUAL_ID) return;
                  return `
                    import { getRuntime, renderDoc, renderAgentMarkdown, buildLlmsTxt, buildRepositoryGraph } from "@loci/core";
                    export function getGraph() {
                      const rt = getRuntime();
                      if (rt.isDev) {
                        rt.graph = buildRepositoryGraph(rt.config, true);
                      }
                      return rt.graph;
                    }
                    export function getConfig() {
                      return getRuntime().config;
                    }
                    export async function renderDocBySlug(slug) {
                      const rt = getRuntime();
                      const graph = getGraph();
                      const doc = graph.bySlug[slug];
                      if (!doc) return null;
                      return renderDoc(doc, graph, rt.config);
                    }
                    export function renderAgentMdBySlug(slug) {
                      const rt = getRuntime();
                      const graph = getGraph();
                      const doc = graph.bySlug[slug];
                      if (!doc) return null;
                      return renderAgentMarkdown(doc, graph, rt.config);
                    }
                    export function getLlmsTxt() {
                      return buildLlmsTxt(getGraph());
                    }
                  `;
                },
                configureServer(server) {
                  for (const dir of watchDirs) {
                    server.watcher.add(dir);
                  }
                  const onFsChange = (changedFile: string) => {
                    if (!changedFile.endsWith(".md") && !changedFile.endsWith(".canvas")) return;
                    refreshGraph();
                    const mod = server.moduleGraph.getModuleById(RESOLVED_VIRTUAL_ID);
                    if (mod) server.moduleGraph.invalidateModule(mod);
                    server.ws.send({ type: "full-reload" });
                  };
                  server.watcher.on("add", onFsChange);
                  server.watcher.on("change", onFsChange);
                  server.watcher.on("unlink", onFsChange);
                },
              },
            ],
          },
        });
      },

      async "astro:build:start"({ logger }) {
        const graph = cachedGraph ?? refreshGraph();
        const strict = config.strict ?? true;
        const allIssues = [...graph.ownershipIssues];

        for (const doc of graph.docs) {
          const rendered = await renderDoc(doc, graph, config);
          allIssues.push(...rendered.issues);
        }

        if (allIssues.length > 0) {
          const summary = allIssues
            .map((i) => `  - [${i.kind}] ${i.sourcePath}: ${i.detail}`)
            .join("\n");
          if (strict) {
            throw new Error(`[@loci/core] Build integrity checks failed:\n${summary}`);
          }
          logger.warn(`Integrity issues detected (non-strict mode):\n${summary}`);
        } else {
          logger.info(
            `Integrity checks passed (${graph.docs.length} pages, ${graph.ownership.length} owned facts, 0 dead links).`,
          );
        }
      },
    },
  };
}
