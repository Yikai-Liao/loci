/**
 * Server-side `@loci/core` entrypoint exporting the repository graph compiler, Markdown renderer,
 * Cordis host factory, public data types, and Astro integration (`lociIntegration`).
 */

import { relative, resolve } from "node:path";
import type { AstroIntegration } from "astro";
import { isI18nPath, isViewsPath, loadLociConfig, toPosix } from "./config.ts";
import { buildRepositoryGraph, getGraphIntegrityIssues, viewAssetFile } from "./graph.ts";
import type { LociConfig, RepoDocGraph, ViewContract } from "./types.ts";

export { buildRepositoryGraph } from "./graph.ts";
export { createLociHost, LociHostService } from "./kernel.ts";
export { renderAgentMarkdown, renderDoc } from "./markdown.ts";
export * from "./types.ts";

const VIRTUAL_ID = "virtual:loci";
const RESOLVED_VIRTUAL_ID = `\0${VIRTUAL_ID}`;

/** Formats an `llms.txt` index of non-draft reader and builder routes linking to `.md` twins. */
export function buildLlmsTxt(graph: RepoDocGraph): string {
  const lines = [`# ${graph.site.title}`, ""];
  if (graph.site.description) lines.push(`> ${graph.site.description}`, "");
  if (graph.site.repositoryUrl) lines.push(`Repository: ${graph.site.repositoryUrl}`, "");

  for (const section of [...graph.nav.reader, ...graph.nav.builder]) {
    lines.push(`## ${section.section} (${section.audience})`, "");
    for (const item of section.items) {
      const description = graph.bySlug[item.slug]?.description;
      lines.push(`- [${item.title}](${item.route}.md)${description ? `: ${description}` : ""}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

function loaderRegistry(
  name: string,
  graph: RepoDocGraph,
  repoRoot: string,
  assetPath: (view: ViewContract) => string | undefined,
): string {
  const entries = new Map<string, string>();
  for (const view of graph.views) {
    const path = assetPath(view);
    if (!path || entries.has(path)) continue;
    const tier = graph.bySourcePath[view.docPath].tier;
    const absolute = viewAssetFile(repoRoot, path, tier, graph.paths.l0);
    if (absolute) {
      entries.set(path, `  ${JSON.stringify(path)}: () => import(${JSON.stringify(toPosix(absolute))})`);
    }
  }
  return `export const ${name} = {\n${[...entries.values()].join(",\n")}\n};`;
}

/**
 * Astro integration exposing `virtual:loci` (`getGraph`, `getConfig`, `renderDocBySlug`,
 * `renderAgentMdBySlug`, `getLlmsTxt`, `viewRegistry`, `fixtureRegistry`) scoped per integration instance.
 *
 * Watches `.md`, `.canvas`, and `_views/` changes in dev mode, and fails production builds on
 * integrity errors when `strict` is enabled.
 *
 * @throws {Error} When `configInput` is invalid or `astro:build:start` detects integrity errors with `strict: true`.
 */
export function lociIntegration(configInput?: LociConfig): AstroIntegration {
  let resolved = loadLociConfig(configInput?.repoRoot, configInput);
  const { repoRoot } = resolved;
  let graph: RepoDocGraph | undefined;

  return {
    name: "@loci/core",
    hooks: {
      "astro:config:setup"({ command, updateConfig, logger }) {
        const isDev = command === "dev";
        const isPreview = process.env.DOCS_PREVIEW === "1" || process.env.DOCS_PREVIEW === "true";
        const includeDrafts = isDev || isPreview;
        const options = { includeDrafts, isDev };
        const refreshGraph = () => {
          if (isDev) resolved = loadLociConfig(configInput?.repoRoot, configInput);
          return (graph = buildRepositoryGraph(resolved, options));
        };
        const initial = refreshGraph();
        logger.info(`Loaded ${initial.docs.length} repository docs and ${initial.views.length} views.`);

        updateConfig({
          vite: {
            server: { fs: { allow: [repoRoot] } },
            plugins: [{
              name: "loci-virtual-graph",
              resolveId(id) {
                if (id === VIRTUAL_ID) return RESOLVED_VIRTUAL_ID;
              },
              load(id, loadOptions) {
                if (id !== RESOLVED_VIRTUAL_ID) return;
                const snapshot = graph ?? refreshGraph();
                const registries = [
                  loaderRegistry("viewRegistry", snapshot, repoRoot, (view) => {
                    if (view.driverId === "dom-module"
                      || (view.driverId === "iframe-sandbox" && !view.componentPath.endsWith(".html"))) {
                      return view.componentPath;
                    }
                  }),
                  loaderRegistry("fixtureRegistry", snapshot, repoRoot, (view) => view.fixturePath),
                ].join("\n");
                // Client bundles receive only lazy loader registries; server APIs depend on Node modules.
                if (loadOptions?.ssr === false || this.environment?.config.consumer === "client") return registries;

                return `
import { renderDoc, renderAgentMarkdown, buildLlmsTxt, buildRepositoryGraph } from "@loci/core";
const config = ${JSON.stringify(resolved)};
const options = { includeDrafts: ${includeDrafts}, isDev: ${isDev} };
let graph;
export function getGraph() {
  if (!graph) graph = buildRepositoryGraph(config, options);
  return graph;
}
export function getConfig() {
  return config;
}
export async function renderDocBySlug(slug) {
  const graph = getGraph();
  const doc = graph.bySlug[slug];
  return doc ? renderDoc(doc, graph) : null;
}
export function renderAgentMdBySlug(slug) {
  const graph = getGraph();
  const doc = graph.bySlug[slug];
  return doc ? renderAgentMarkdown(doc, graph) : null;
}
export function getLlmsTxt() {
  return buildLlmsTxt(getGraph());
}
${registries}`;
              },
              configureServer(server) {
                server.watcher.add(repoRoot);
                const onFsChange = (file: string) => {
                  const path = toPosix(relative(repoRoot, resolve(file)));
                  if (path === ".." || path.startsWith("../")) return;
                  const isConfig = path === "loci.config.json" || path === "package.json";
                  if (!isConfig && !path.endsWith(".md") && !path.endsWith(".canvas")
                    && !isViewsPath(path, resolved) && !isI18nPath(path, resolved)) return;

                  refreshGraph();
                  const graphs = new Set([
                    server.moduleGraph,
                    ...Object.values((server as unknown as { environments?: Record<string, { moduleGraph?: typeof server.moduleGraph }> }).environments ?? {})
                      .flatMap((env) => env?.moduleGraph ? [env.moduleGraph] : []),
                  ]);
                  for (const mg of graphs) {
                    const mod = mg.getModuleById(RESOLVED_VIRTUAL_ID);
                    if (mod) mg.invalidateModule(mod);
                  }
                  server.ws.send({ type: "full-reload" });
                };
                server.watcher.on("add", onFsChange);
                server.watcher.on("change", onFsChange);
                server.watcher.on("unlink", onFsChange);
              },
            }],
          },
        });
      },

      "astro:build:start"({ logger }) {
        const snapshot = graph ?? buildRepositoryGraph(resolved);
        const issues = getGraphIntegrityIssues(snapshot);
        if (issues.length === 0) {
          logger.info(`Integrity checks passed (${snapshot.docs.length} pages, ${snapshot.ownership.length} owned facts).`);
          return;
        }

        const summary = issues.map((issue) => {
          const location = issue.line === undefined ? issue.sourcePath : `${issue.sourcePath}:${issue.line}`;
          return `  - [${issue.kind}] ${location}: ${issue.detail}`;
        }).join("\n");
        if (resolved.strict && issues.some((issue) => issue.severity === "error")) {
          throw new Error(`[@loci/core] Build integrity checks failed:\n${summary}`);
        }
        logger.warn(`Integrity issues detected:\n${summary}`);
      },
    },
  };
}
