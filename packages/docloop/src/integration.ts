import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { StarlightPlugin } from '@astrojs/starlight/types';
import type { AstroIntegration } from 'astro';
import {
  remarkDocloop,
  satteriDocloopPlugin,
  type DocloopRepoConfig,
} from './remark.js';
import { loadProject } from './project.js';
import { checkProject, collectAllDecisions, getLegacySummary } from './check.js';
import {
  appendFeedbackEvent,
  normalizeDocId,
  readDocFeedback,
} from './feedback.js';

export interface DocloopPluginOptions {
  repo?: DocloopRepoConfig;
  dashboardRoute?: string;
  locale?: string;
}

export type DocloopSnapshot = Awaited<ReturnType<typeof readSnapshot>>;

const VIRTUAL_MODULE_ID = 'virtual:docloop/data';
const RESOLVED_VIRTUAL_MODULE_ID = `\0${VIRTUAL_MODULE_ID}`;

function getPackageRoot(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
}

async function readSnapshot(
  siteRoot: string,
  command: 'dev' | 'build' | 'preview' | 'sync',
  options: DocloopPluginOptions,
) {
  const project = await loadProject(siteRoot);
  const check = await checkProject(project);
  const decisions = collectAllDecisions(project);
  const legacy = getLegacySummary(project.docs);

  const docs = project.docs.map((item) => ({
    id: item.doc.id,
    relPath: item.relPath,
    title: String(item.doc.rawFrontmatter.title ?? item.doc.id),
    description: item.doc.rawFrontmatter.description
      ? String(item.doc.rawFrontmatter.description)
      : undefined,
    status: item.doc.frontmatter.status,
    kind: item.doc.frontmatter.kind,
    isDraftDir: item.isDraftDir,
    updated: item.doc.frontmatter.updated
      ? item.doc.frontmatter.updated.toISOString().slice(0, 10)
      : new Date(item.mtimeMs).toISOString().slice(0, 10),
    retires: item.doc.frontmatter.retires ?? [],
    code: item.doc.frontmatter.code ?? [],
    supersedes: item.doc.frontmatter.supersedes ?? [],
    anchors: [...item.doc.anchors],
    headings: item.doc.headings,
    asks: item.doc.asks,
    decisions: item.doc.decisions,
    pendingCount: item.feedback.pending.length,
    resolvedCount: item.feedback.resolved.length,
    threads: item.feedback.threads,
  }));

  return {
    mode: command === 'dev' ? 'dev' : 'static',
    locale: options.locale ?? 'zh-CN',
    dashboardRoute: options.dashboardRoute ?? '/docloop/',
    repo: options.repo ?? null,
    summary: check.summary,
    issues: check.issues,
    decisions,
    legacy,
    docs,
    orphanFeedbackLogs: project.orphanFeedbackLogs.map((o) => ({
      docId: o.docId,
      pendingCount: o.feedback.pending.length,
      threads: o.feedback.threads,
    })),
  };
}

function sendJson(res: ServerResponse, status: number, data: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function docloop(options: DocloopPluginOptions = {}): StarlightPlugin {
  return {
    name: 'docloop',
    hooks: {
      'config:setup'({
        config,
        updateConfig,
        addIntegration,
        addRouteMiddleware,
        absolutePathToLang,
        command,
      }) {
        const customCss = [
          'docloop/styles/tokens.css',
          'docloop/styles/components.css',
          ...(config.customCss ?? []),
        ];
        updateConfig({ customCss });

        addRouteMiddleware({
          entrypoint: 'docloop/route-middleware',
          order: 'pre',
        });

        const integration: AstroIntegration = {
          name: 'docloop-astro-integration',
          hooks: {
            'astro:config:setup': ({ config: astroConfig, injectRoute, injectScript, updateConfig: updateAstroConfig }) => {
              const processor = astroConfig.markdown?.processor as
                | { name?: string; options?: Record<string, unknown> }
                | undefined;

              const defaultLang = astroConfig.i18n?.defaultLocale || 'zh-CN';

              if (processor?.name === 'satteri' && Array.isArray(processor.options?.mdastPlugins)) {
                processor.options.mdastPlugins.push(
                  satteriDocloopPlugin((fileURL) => {
                    let locale = defaultLang;
                    if (fileURL && fileURL.protocol === 'file:') {
                      try {
                        locale = absolutePathToLang(fileURLToPath(fileURL)) || defaultLang;
                      } catch {
                        // fallback to defaultLang
                      }
                    }
                    return { repo: options.repo, locale };
                  }),
                );
              } else if (
                processor?.name === 'unified' &&
                Array.isArray(processor.options?.remarkPlugins)
              ) {
                processor.options.remarkPlugins.push([
                  remarkDocloop,
                  { repo: options.repo, locale: defaultLang },
                ]);
              } else {
                updateAstroConfig({
                  markdown: {
                    remarkPlugins: [
                      [remarkDocloop, { repo: options.repo, locale: defaultLang }],
                    ],
                  },
                });
              }

              const routePattern = (options.dashboardRoute ?? 'docloop').replace(/^\/+|\/+$/g, '') || 'docloop';
              injectRoute({
                pattern: routePattern,
                entrypoint: 'docloop/pages/docloop.astro',
                prerender: true,
              });

              injectScript('page', "import 'docloop/client';");

              const siteRoot = fileURLToPath(astroConfig.root);
              updateAstroConfig({
                vite: {
                  optimizeDeps:
                    command === 'dev'
                      ? { include: ['docloop > mermaid'] }
                      : undefined,
                  plugins: [
                    {
                      name: 'vite-plugin-docloop-data',
                      resolveId(id) {
                        if (id === VIRTUAL_MODULE_ID) return RESOLVED_VIRTUAL_MODULE_ID;
                      },
                      async load(id) {
                        if (id !== RESOLVED_VIRTUAL_MODULE_ID) return;
                        const defaultLocaleKey = config.defaultLocale ?? 'root';
                        const configuredLocale = config.locales?.[defaultLocaleKey];
                        const defaultLocale =
                          (configuredLocale && typeof configuredLocale === 'object'
                            ? configuredLocale.lang
                            : undefined) ||
                          (config.defaultLocale && config.defaultLocale !== 'root'
                            ? config.defaultLocale
                            : undefined) ||
                          astroConfig.i18n?.defaultLocale ||
                          'zh-CN';
                        const snapshot = await readSnapshot(siteRoot, command, {
                          ...options,
                          locale: options.locale ?? defaultLocale,
                        });
                        return `export const snapshot = ${JSON.stringify(snapshot)};\nexport default snapshot;`;
                      },
                      configureServer(server) {
                        const feedbackDir = path.join(siteRoot, '.docloop/feedback');
                        const docsDir = path.join(siteRoot, 'src/content/docs');
                        server.watcher.add([feedbackDir, docsDir]);
                        const invalidate = (changedPath: string) => {
                          if (
                            changedPath.startsWith(feedbackDir) ||
                            changedPath.startsWith(docsDir)
                          ) {
                            const mod = server.moduleGraph.getModuleById(
                              RESOLVED_VIRTUAL_MODULE_ID,
                            );
                            if (mod) server.moduleGraph.invalidateModule(mod);
                          }
                        };
                        server.watcher.on('add', invalidate);
                        server.watcher.on('change', invalidate);
                        server.watcher.on('unlink', invalidate);
                      },
                    },
                  ],
                },
              });
            },

            'astro:server:setup': ({ server }) => {
              const pkgRoot = getPackageRoot();
              const tokensPath = path.join(pkgRoot, 'src/styles/tokens.css');
              const siteRoot = path.resolve(server.config.root);

              server.middlewares.use(async (req, res, next) => {
                const urlStr = req.url ?? '/';
                const reqUrl = new URL(urlStr, 'http://localhost');

                if (reqUrl.pathname === '/docloop/tokens.css') {
                  try {
                    const css = await fs.readFile(tokensPath, 'utf8');
                    res.statusCode = 200;
                    res.setHeader('Content-Type', 'text/css; charset=utf-8');
                    res.setHeader('Cache-Control', 'no-cache');
                    res.end(css);
                    return;
                  } catch (err) {
                    res.statusCode = 500;
                    res.end(String(err));
                    return;
                  }
                }

                if (reqUrl.pathname !== '/__docloop/feedback') {
                  return next();
                }

                try {
                  if (req.method === 'GET') {
                    const docParam = reqUrl.searchParams.get('doc') ?? '';
                    const docId = normalizeDocId(docParam);
                    const project = await loadProject(siteRoot);
                    const target = project.docsById.get(docId);
                    if (!target) {
                      return sendJson(res, 404, { error: `Unknown doc: ${docId}` });
                    }
                    const folded = await readDocFeedback(
                      project.feedbackDir,
                      docId,
                      target.doc.anchors,
                    );
                    return sendJson(res, 200, {
                      doc: docId,
                      anchors: [...target.doc.anchors],
                      threads: folded.threads,
                      pendingCount: folded.pending.length,
                      resolvedCount: folded.resolved.length,
                    });
                  }

                  if (req.method === 'POST') {
                    const rawBody = await readBody(req);
                    let payload: Record<string, unknown>;
                    try {
                      payload = JSON.parse(rawBody) as Record<string, unknown>;
                    } catch {
                      return sendJson(res, 400, { error: 'Invalid JSON body' });
                    }

                    const rawDoc = typeof payload.doc === 'string' ? payload.doc : '';
                    if (!rawDoc || rawDoc.includes('..') || rawDoc.includes('\\') || rawDoc.includes('\0')) {
                      return sendJson(res, 400, { error: 'Invalid doc parameter' });
                    }
                    const docId = normalizeDocId(rawDoc);
                    const project = await loadProject(siteRoot);
                    const target = project.docsById.get(docId);
                    if (!target) {
                      return sendJson(res, 404, { error: `Document not found: ${docId}` });
                    }

                    const kind = payload.kind === 'answer' ? 'answer' : payload.kind === 'comment' ? 'comment' : null;
                    const anchor = typeof payload.anchor === 'string' ? payload.anchor.trim() : '';
                    const text = typeof payload.text === 'string' ? payload.text.trim() : '';
                    const choice = typeof payload.choice === 'string' ? payload.choice.trim() : undefined;
                    const quote = typeof payload.quote === 'string' ? payload.quote.trim() : undefined;

                    if (!kind || !anchor) {
                      return sendJson(res, 400, { error: 'Missing required fields: kind, anchor' });
                    }
                    if (kind === 'comment' && !text) {
                      return sendJson(res, 400, { error: 'Comment text cannot be empty' });
                    }
                    if (kind === 'answer' && !choice) {
                      return sendJson(res, 400, { error: 'Answer must include a choice' });
                    }

                    const event = await appendFeedbackEvent(project.feedbackDir, {
                      doc: docId,
                      anchor,
                      kind,
                      choice,
                      text: text || (choice ? `选择：${choice}` : ''),
                      quote: quote || undefined,
                      author: 'reviewer',
                    });

                    const mod = server.moduleGraph.getModuleById(RESOLVED_VIRTUAL_MODULE_ID);
                    if (mod) server.moduleGraph.invalidateModule(mod);

                    const folded = await readDocFeedback(
                      project.feedbackDir,
                      docId,
                      target.doc.anchors,
                    );
                    return sendJson(res, 201, { event, folded });
                  }

                  return sendJson(res, 405, { error: 'Method not allowed' });
                } catch (err) {
                  return sendJson(res, 400, {
                    error: err instanceof Error ? err.message : String(err),
                  });
                }
              });
            },

            'astro:build:done': async ({ dir }) => {
              const pkgRoot = getPackageRoot();
              const tokensPath = path.join(pkgRoot, 'src/styles/tokens.css');
              const outTokensPath = path.join(fileURLToPath(dir), 'docloop/tokens.css');
              if (fsSync.existsSync(tokensPath)) {
                await fs.mkdir(path.dirname(outTokensPath), { recursive: true });
                await fs.copyFile(tokensPath, outTokensPath);
              }
            },
          },
        };

        addIntegration(integration);
      },
    },
  };
}

export default docloop;
