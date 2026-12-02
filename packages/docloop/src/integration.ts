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
import {
  DOC_EXTENSIONS,
  docHrefFromId,
  docIdFromFilePath,
  findRepoRoot,
  loadProject,
  loadSingleDoc,
} from './project.js';
import { resolveSafeRepoFileSync } from './code-ref.js';
import { parseDoc } from './doc-model.js';
import { checkProject, collectAllDecisions, getLegacySummary } from './check.js';
import {
  FEEDBACK_STANCES,
  appendFeedbackEvent,
  normalizeDocId,
  readDocFeedback,
  type FeedbackStance,
} from './feedback.js';
import { resolveTheme, type ResolvedTheme } from './theme-contract.js';
import { buildThemeFontsBundle, fontContentType, type ThemeFontsBundle } from './theme-fonts.js';
import { loadVocabularySync, type DocloopVocabulary } from './vocabulary.js';
import { resolveDocloopMode, type DocloopBuildMode } from './loaders.js';
import { buildLlmsIndexMarkdown } from './context.js';

export interface DocloopPluginOptions {
  repo?: DocloopRepoConfig;
  dashboardRoute?: string;
  locale?: string;
  theme?: 'sketch' | 'plain' | (string & {});
  mode?: DocloopBuildMode;
  transitions?: boolean;
}

export type DocloopSnapshot = Awaited<ReturnType<typeof readSnapshot>>;

const VIRTUAL_MODULE_ID = 'virtual:docloop/data';
const RESOLVED_VIRTUAL_MODULE_ID = `\0${VIRTUAL_MODULE_ID}`;
const VIRTUAL_COMPONENTS_ID = 'virtual:docloop/components';
const RESOLVED_VIRTUAL_COMPONENTS_ID = `\0${VIRTUAL_COMPONENTS_ID}`;

function getPackageRoot(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
}

function prefixBase(href: string, base: string | undefined): string {
  const b = (base ?? '/').replace(/\/+$/, '');
  if (!b) return href;
  return href === '/' ? `${b}/` : `${b}${href}`;
}

function collectDecisionHrefsSync(siteRoot: string, baseUrl: string | undefined): Map<string, string> {
  const map = new Map<string, string>();
  const docsDir = path.join(siteRoot, 'src/content/docs');
  if (!fsSync.existsSync(docsDir)) return map;

  let docsReal: string;
  try {
    docsReal = fsSync.realpathSync(docsDir);
  } catch {
    return map;
  }

  const extSet = new Set<string>(DOC_EXTENSIONS.map((e) => `.${e}`));

  const walk = (dir: string) => {
    let entries: fsSync.Dirent[];
    try {
      entries = fsSync.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('_')) continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        walk(fullPath);
        continue;
      }
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!extSet.has(ext)) continue;
      try {
        const real = fsSync.realpathSync(fullPath);
        const rel = path.relative(docsReal, real);
        if (rel.startsWith('..') || path.isAbsolute(rel)) continue;
        const raw = fsSync.readFileSync(real, 'utf8');
        const id = docIdFromFilePath(fullPath, docsDir);
        const parsed = parseDoc(raw, { id, path: fullPath });
        const customSlug =
          typeof parsed.rawFrontmatter.slug === 'string' && parsed.rawFrontmatter.slug.trim()
            ? parsed.rawFrontmatter.slug.trim()
            : undefined;
        const baseHref = prefixBase(docHrefFromId(id, customSlug), baseUrl);
        for (const d of parsed.decisions) {
          if (d.id && !map.has(d.id)) {
            map.set(d.id, `${baseHref}#${encodeURIComponent(d.id)}`);
          }
        }
      } catch {
        // skip unreadable doc while building cross-link map
      }
    }
  };

  walk(docsDir);
  return map;
}

async function readSnapshot(
  siteRoot: string,
  command: 'dev' | 'build' | 'preview' | 'sync',
  options: DocloopPluginOptions,
  baseUrl?: string,
) {
  const buildMode = resolveDocloopMode(options.mode, command);
  const isProduction = buildMode === 'production';
  const project = await loadProject(siteRoot);
  const check = await checkProject(project);
  const decisions = collectAllDecisions(project);
  const legacy = getLegacySummary(project.docs);

  const visibleProjectDocs = isProduction
    ? project.docs.filter(
        (item) =>
          item.doc.frontmatter.status !== 'draft' &&
          item.doc.frontmatter.status !== 'aligned',
      )
    : project.docs;
  const visibleDocIds = new Set(visibleProjectDocs.map((item) => item.doc.id));

  const docs = visibleProjectDocs.map((item) => {
    const customSlug =
      typeof item.doc.rawFrontmatter.slug === 'string' && item.doc.rawFrontmatter.slug.trim()
        ? item.doc.rawFrontmatter.slug.trim()
        : undefined;
    const rawUpdated = item.doc.frontmatter.updated;
    const updatedDate =
      rawUpdated instanceof Date && !Number.isNaN(rawUpdated.getTime())
        ? rawUpdated
        : new Date(item.mtimeMs);
    return {
      id: item.doc.id,
      slug: customSlug,
      href: prefixBase(docHrefFromId(item.doc.id, customSlug), baseUrl),
      relPath: item.relPath,
      title: String(item.doc.rawFrontmatter.title ?? item.doc.id),
      description: item.doc.rawFrontmatter.description
        ? String(item.doc.rawFrontmatter.description)
        : undefined,
      status: item.doc.frontmatter.status,
      kind: item.doc.frontmatter.kind,
      updated: updatedDate.toISOString().slice(0, 10),
      retires: item.doc.frontmatter.retires ?? [],
      code: item.doc.frontmatter.code ?? [],
      supersedes: item.doc.frontmatter.supersedes ?? [],
      anchors: isProduction ? [] : [...item.doc.anchors],
      headings: item.doc.headings,
      asks: isProduction ? [] : item.doc.asks,
      decisions: item.doc.decisions,
      rejectedOptions: item.doc.optionsGroups.flatMap((g) =>
        g.options
          .filter((o) => !o.chosen)
          .map((o) => ({
            title: o.title,
            reason: o.bodyText,
            groupTitle: g.title,
            line: o.line,
          })),
      ),
      pendingCount: isProduction ? 0 : item.feedback.pending.length,
      resolvedCount: isProduction ? 0 : item.feedback.resolved.length,
      threads: isProduction ? [] : item.feedback.threads,
    };
  });

  const visibleDecisions = isProduction
    ? decisions.filter((d) => visibleDocIds.has(d.doc))
    : decisions;

  const rawDashboardRoute = (options.dashboardRoute ?? 'docloop').replace(/^\/+|\/+$/g, '') || 'docloop';

  return {
    mode: isProduction ? ('production' as const) : command === 'dev' ? ('dev' as const) : ('static' as const),
    buildMode,
    locale: options.locale ?? 'zh-CN',
    baseUrl: baseUrl ?? '/',
    dashboardRoute: prefixBase(`/${rawDashboardRoute}/`, baseUrl),
    repo: options.repo ?? null,
    summary: isProduction
      ? {
          ...check.summary,
          docs: docs.length,
          drafts: 0,
          pendingFeedback: 0,
          decisions: visibleDecisions.length,
          legacyRemaining: 0,
        }
      : check.summary,
    issues: isProduction ? [] : check.issues,
    decisions: visibleDecisions,
    legacy: isProduction ? [] : legacy,
    docs,
    orphanFeedbackLogs: isProduction
      ? []
      : project.orphanFeedbackLogs.map((o) => ({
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

async function readBody(req: IncomingMessage, maxBytes = 1024 * 1024): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
    total += buf.length;
    if (total > maxBytes) {
      throw new BodyTooLargeError('Request body too large');
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString('utf8');
}

class BodyTooLargeError extends Error {}

function isSameOriginPostRequest(req: IncomingMessage): { ok: true } | { ok: false; status: number; error: string } {
  const secFetchSite = req.headers['sec-fetch-site'];
  if (typeof secFetchSite === 'string' && secFetchSite !== 'same-origin') {
    return { ok: false, status: 403, error: 'Cross-site request rejected' };
  }

  const host = req.headers.host;
  const origin = req.headers.origin;
  if (typeof origin === 'string') {
    try {
      const originUrl = new URL(origin);
      if (!host || originUrl.host !== host) {
        return { ok: false, status: 403, error: 'Cross-origin request rejected' };
      }
    } catch {
      return { ok: false, status: 403, error: 'Invalid Origin header' };
    }
  } else if (typeof req.headers.referer === 'string') {
    try {
      const refererUrl = new URL(req.headers.referer);
      if (!host || refererUrl.host !== host) {
        return { ok: false, status: 403, error: 'Cross-origin referer rejected' };
      }
    } catch {
      return { ok: false, status: 403, error: 'Invalid Referer header' };
    }
  }

  const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
  if (!contentType.includes('application/json')) {
    return { ok: false, status: 415, error: 'Content-Type must be application/json' };
  }

  return { ok: true };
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
        astroConfig: starlightAstroConfig,
      }) {
        const pkgRoot = getPackageRoot();
        const setupSiteRoot = fileURLToPath(starlightAstroConfig.root);
        const docloopMode = resolveDocloopMode(options.mode, command);
        const transitionsEnabled = options.transitions !== false;
        process.env.DOCLOOP_RESOLVED_MODE = docloopMode;
        const resolvedTheme: ResolvedTheme = resolveTheme(setupSiteRoot, pkgRoot, options.theme);
        const initialVocabulary = loadVocabularySync(setupSiteRoot);
        const projectStyleEntries = initialVocabulary.project
          .map((spec) => spec.stylePath)
          .filter((p): p is string => Boolean(p));
        const kitCssPath = path.join(pkgRoot, 'src/styles/kit.css');
        const readEmbedTokensCss = async (): Promise<string> => {
          const tokensCss = await fs.readFile(resolvedTheme.tokensPath, 'utf8');
          const kitCss = fsSync.existsSync(kitCssPath)
            ? await fs.readFile(kitCssPath, 'utf8')
            : '';
          return kitCss ? `${tokensCss}\n${kitCss}` : tokensCss;
        };

        let cachedFontsBundle: { base: string | undefined; promise: Promise<ThemeFontsBundle | null> } | null =
          null;
        const readFontsBundle = (base: string | undefined): Promise<ThemeFontsBundle | null> => {
          const fontsPath = resolvedTheme.fontsPath;
          if (!fontsPath || !fsSync.existsSync(fontsPath)) {
            return Promise.resolve(null);
          }
          if (!cachedFontsBundle || cachedFontsBundle.base !== base) {
            const entry = {
              base,
              promise: buildThemeFontsBundle(fontsPath, pkgRoot, base).catch((err) => {
                if (cachedFontsBundle === entry) cachedFontsBundle = null;
                throw err;
              }),
            };
            cachedFontsBundle = entry;
          }
          return cachedFontsBundle.promise;
        };

        const fontsCustomCssSpec = resolvedTheme.fontsPath
          ? resolvedTheme.isBuiltin
            ? `docloop/themes/${resolvedTheme.name}/fonts.css`
            : resolvedTheme.fontsPath
          : null;

        const customCss = [
          ...resolvedTheme.customCssEntries.filter((entry) => entry !== fontsCustomCssSpec),
          ...projectStyleEntries,
          ...(config.customCss ?? []),
        ];

        const nextHead =
          resolvedTheme.fontsPath && fsSync.existsSync(resolvedTheme.fontsPath)
            ? [
                {
                  tag: 'link' as const,
                  attrs: {
                    rel: 'stylesheet',
                    href: prefixBase('/docloop/fonts.css', starlightAstroConfig.base),
                  },
                },
                ...(config.head ?? []),
              ]
            : undefined;

        const nextComponents = (() => {
          if (!transitionsEnabled) return undefined;
          const overrides: Record<string, string> = {};
          if (!config.components?.Head) {
            overrides.Head = 'docloop/components/DocloopHead.astro';
          }
          if (config.pagefind !== false && !config.components?.Search) {
            overrides.Search = 'docloop/components/DocloopSearch.astro';
          }
          if (Object.keys(overrides).length === 0) return undefined;
          return {
            ...(config.components ?? {}),
            ...overrides,
          };
        })();

        updateConfig({
          customCss,
          ...(nextHead ? { head: nextHead } : {}),
          ...(nextComponents ? { components: nextComponents } : {}),
        });

        addRouteMiddleware({
          entrypoint: 'docloop/route-middleware',
          order: 'pre',
        });

        let decisionHrefDirty = true;
        let decisionHrefCache = new Map<string, string>();
        let cachedSiteRoot = setupSiteRoot;
        let cachedBaseUrl: string | undefined;
        let vocabularyDirty = false;
        let cachedVocabulary: DocloopVocabulary = initialVocabulary;

        const getVocabulary = (): DocloopVocabulary => {
          if (vocabularyDirty && cachedSiteRoot) {
            cachedVocabulary = loadVocabularySync(cachedSiteRoot);
            vocabularyDirty = false;
          }
          return cachedVocabulary;
        };

        const resolveDecisionHref = (decisionId: string): string | undefined => {
          if (!cachedSiteRoot) return undefined;
          if (decisionHrefDirty) {
            decisionHrefCache = collectDecisionHrefsSync(cachedSiteRoot, cachedBaseUrl);
            decisionHrefDirty = false;
          }
          return decisionHrefCache.get(decisionId);
        };

        const integration: AstroIntegration = {
          name: 'docloop-astro-integration',
          hooks: {
            'astro:config:setup': ({ config: astroConfig, injectRoute, injectScript, updateConfig: updateAstroConfig }) => {
              const processor = astroConfig.markdown?.processor as
                | { name?: string; options?: Record<string, unknown> }
                | undefined;

              const defaultLang = astroConfig.i18n?.defaultLocale || 'zh-CN';
              const siteRoot = fileURLToPath(astroConfig.root);
              const repoRoot = findRepoRoot(siteRoot);
              cachedSiteRoot = siteRoot;
              cachedBaseUrl = astroConfig.base;
              decisionHrefDirty = true;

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
                    return {
                      repo: options.repo,
                      repoRoot,
                      buildMode: docloopMode,
                      locale,
                      base: astroConfig.base,
                      resolveDecisionHref,
                      vocabulary: getVocabulary(),
                    };
                  }),
                );
              } else if (
                processor?.name === 'unified' &&
                Array.isArray(processor.options?.remarkPlugins)
              ) {
                processor.options.remarkPlugins.push([
                  remarkDocloop,
                  {
                    repo: options.repo,
                    repoRoot,
                    buildMode: docloopMode,
                    locale: defaultLang,
                    base: astroConfig.base,
                    resolveLocale: (fp: string) => {
                      try {
                        return absolutePathToLang(fp) || defaultLang;
                      } catch {
                        return defaultLang;
                      }
                    },
                    resolveDecisionHref,
                    getVocabulary,
                  },
                ]);
              } else {
                updateAstroConfig({
                  markdown: {
                    remarkPlugins: [
                      [
                        remarkDocloop,
                        {
                          repo: options.repo,
                          repoRoot,
                          buildMode: docloopMode,
                          locale: defaultLang,
                          base: astroConfig.base,
                          resolveLocale: (fp: string) => {
                            try {
                              return absolutePathToLang(fp) || defaultLang;
                            } catch {
                              return defaultLang;
                            }
                          },
                          resolveDecisionHref,
                          getVocabulary,
                        },
                      ],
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

              injectScript('page', "import 'docloop/client';\nimport 'virtual:docloop/components';");

              if (transitionsEnabled && astroConfig.prefetch === undefined) {
                updateAstroConfig({
                  prefetch: { prefetchAll: true, defaultStrategy: 'hover' },
                });
              }

              const prefixedTokensPath = prefixBase('/docloop/tokens.css', astroConfig.base);
              const prefixedGuestPath = prefixBase('/docloop/guest.js', astroConfig.base);
              const prefixedFontsCssPath = prefixBase('/docloop/fonts.css', astroConfig.base);
              const prefixedFontsPrefix = `${prefixBase('/docloop/fonts', astroConfig.base).replace(/\/+$/, '')}/`;
              const guestDistPath = path.join(pkgRoot, 'dist/client/guest.js');

              updateAstroConfig({
                vite: {
                  optimizeDeps:
                    command === 'dev'
                      ? { include: ['docloop > mermaid'] }
                      : undefined,
                  plugins: [
                    {
                      name: 'vite-plugin-docloop-embed-assets',
                      enforce: 'post',
                      configureServer(server) {
                        // Must run in a post-ordered Vite post-hook so it sits ahead of
                        // Astro's vite-plugin-astro-server post-hook (secFetchMiddleware).
                        // Sandboxed embeds (<iframe sandbox="allow-scripts">) have an opaque null origin,
                        // so style/font/script requests carry Sec-Fetch-Site: cross-site.
                        return () => {
                          server.middlewares.stack.unshift({
                            route: '',
                            handle: (
                              req: IncomingMessage,
                              res: ServerResponse,
                              next: (err?: unknown) => void,
                            ) => {
                              if (req.method !== 'GET' && req.method !== 'HEAD') {
                                return next();
                              }
                              const reqUrl = new URL(req.url ?? '/', 'http://localhost');
                              const pathname = reqUrl.pathname;

                              if (
                                pathname.includes('/@fs/') &&
                                /\.(?:woff2?|ttf|otf)$/i.test(pathname)
                              ) {
                                const origWriteHead = res.writeHead.bind(res);
                                res.writeHead = ((statusCode: number, ...rest: unknown[]) => {
                                  if (statusCode >= 200 && statusCode < 300) {
                                    res.setHeader(
                                      'Cache-Control',
                                      'public, max-age=31536000, immutable',
                                    );
                                  }
                                  return (origWriteHead as (...args: unknown[]) => ServerResponse)(
                                    statusCode,
                                    ...rest,
                                  );
                                }) as typeof res.writeHead;
                                return next();
                              }

                              const isTokens =
                                pathname === '/docloop/tokens.css' ||
                                pathname === prefixedTokensPath;
                              const isGuest =
                                pathname === '/docloop/guest.js' ||
                                pathname === prefixedGuestPath;
                              const isFontsCss =
                                pathname === '/docloop/fonts.css' ||
                                pathname === prefixedFontsCssPath;

                              let fontFilename: string | null = null;
                              if (pathname.startsWith('/docloop/fonts/')) {
                                fontFilename = pathname.slice('/docloop/fonts/'.length);
                              } else if (pathname.startsWith(prefixedFontsPrefix)) {
                                fontFilename = pathname.slice(prefixedFontsPrefix.length);
                              }

                              if (fontFilename !== null) {
                                let decodedName = fontFilename;
                                try {
                                  decodedName = decodeURIComponent(fontFilename);
                                } catch {
                                  res.statusCode = 400;
                                  res.end('Bad font path');
                                  return;
                                }
                                if (
                                  !decodedName ||
                                  decodedName.includes('/') ||
                                  decodedName.includes('\\') ||
                                  decodedName.includes('..') ||
                                  decodedName.includes('\0')
                                ) {
                                  return next();
                                }
                                void readFontsBundle(astroConfig.base)
                                  .then(async (bundle) => {
                                    const absFontPath = bundle?.files.get(decodedName);
                                    if (!absFontPath) {
                                      return next();
                                    }
                                    const data = await fs.readFile(absFontPath);
                                    res.statusCode = 200;
                                    res.setHeader('Content-Type', fontContentType(decodedName));
                                    res.setHeader(
                                      'Cache-Control',
                                      'public, max-age=31536000, immutable',
                                    );
                                    res.setHeader('Access-Control-Allow-Origin', '*');
                                    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
                                    if (req.method === 'HEAD') {
                                      res.end();
                                      return;
                                    }
                                    res.end(data);
                                  })
                                  .catch((err) => {
                                    res.statusCode = 500;
                                    res.end(String(err));
                                  });
                                return;
                              }

                              if (!isTokens && !isGuest && !isFontsCss) {
                                return next();
                              }

                              if (isFontsCss) {
                                void readFontsBundle(astroConfig.base)
                                  .then((bundle) => {
                                    if (!bundle) {
                                      return next();
                                    }
                                    res.statusCode = 200;
                                    res.setHeader('Content-Type', 'text/css; charset=utf-8');
                                    res.setHeader('Cache-Control', 'public, max-age=3600');
                                    res.setHeader('Access-Control-Allow-Origin', '*');
                                    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
                                    if (req.method === 'HEAD') {
                                      res.end();
                                      return;
                                    }
                                    res.end(bundle.css);
                                  })
                                  .catch((err) => {
                                    res.statusCode = 500;
                                    res.end(String(err));
                                  });
                                return;
                              }

                              const readAsset = isTokens
                                ? readEmbedTokensCss()
                                : fs.readFile(guestDistPath, 'utf8');
                              const contentType = isTokens
                                ? 'text/css; charset=utf-8'
                                : 'text/javascript; charset=utf-8';
                              void readAsset
                                .then((body) => {
                                  res.statusCode = 200;
                                  res.setHeader('Content-Type', contentType);
                                  res.setHeader('Cache-Control', 'no-cache');
                                  res.setHeader('Access-Control-Allow-Origin', '*');
                                  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
                                  if (req.method === 'HEAD') {
                                    res.end();
                                    return;
                                  }
                                  res.end(body);
                                })
                                .catch((err) => {
                                  res.statusCode = 500;
                                  res.end(String(err));
                                });
                            },
                          });
                        };
                      },
                    },
                    {
                      name: 'vite-plugin-docloop-data',
                      resolveId(id) {
                        if (id === VIRTUAL_MODULE_ID) return RESOLVED_VIRTUAL_MODULE_ID;
                        if (id === VIRTUAL_COMPONENTS_ID) return RESOLVED_VIRTUAL_COMPONENTS_ID;
                      },
                      async load(id) {
                        if (id === RESOLVED_VIRTUAL_COMPONENTS_ID) {
                          const vocab = getVocabulary();
                          if (vocab.project.length === 0) {
                            return 'export {};';
                          }
                          const entries = vocab.project
                            .map(
                              (spec) =>
                                `  { tag: ${JSON.stringify(spec.tagName)}, load: () => import(${JSON.stringify(spec.elementPath)}) }`,
                            )
                            .join(',\n');
                          return [
                            "import { registerProjectComponents } from 'docloop/client';",
                            `registerProjectComponents([\n${entries}\n]);`,
                          ].join('\n');
                        }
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
                        const snapshot = await readSnapshot(
                          siteRoot,
                          command,
                          {
                            ...options,
                            locale: options.locale ?? defaultLocale,
                          },
                          astroConfig.base,
                        );
                        return `export const snapshot = ${JSON.stringify(snapshot)};\nexport default snapshot;`;
                      },
                      configureServer(server) {
                        const feedbackDir = path.join(siteRoot, '.docloop/feedback');
                        const docsDir = path.join(siteRoot, 'src/content/docs');
                        const componentsDir = path.join(siteRoot, 'docloop/components');
                        const watchTargets = [feedbackDir, docsDir, componentsDir];
                        if (!resolvedTheme.isBuiltin) {
                          watchTargets.push(resolvedTheme.dir);
                        }
                        const watchedCodeFiles = new Set<string>();
                        const syncWatchedCodeFiles = () => {
                          void loadProject(siteRoot)
                            .then((proj) => {
                              for (const d of proj.docs) {
                                for (const ref of d.doc.codeRefs) {
                                  if (!ref.src) continue;
                                  const safe = resolveSafeRepoFileSync(repoRoot, ref.src);
                                  const target = safe.ok ? safe.absPath : path.resolve(repoRoot, ref.src);
                                  if (!watchedCodeFiles.has(target)) {
                                    watchedCodeFiles.add(target);
                                    server.watcher.add(target);
                                  }
                                }
                              }
                            })
                            .catch(() => {});
                        };
                        syncWatchedCodeFiles();
                        server.watcher.add(watchTargets);
                        const invalidate = (changedPath: string) => {
                          const resolvedChanged = path.resolve(changedPath);
                          if (changedPath.startsWith(resolvedTheme.dir)) {
                            cachedFontsBundle = null;
                          }
                          if (changedPath.startsWith(docsDir)) {
                            decisionHrefDirty = true;
                            syncWatchedCodeFiles();
                          }
                          if (watchedCodeFiles.has(resolvedChanged)) {
                            const mod = server.moduleGraph.getModuleById(
                              RESOLVED_VIRTUAL_MODULE_ID,
                            );
                            if (mod) server.moduleGraph.invalidateModule(mod);
                            server.ws.send({ type: 'full-reload' });
                          }
                          if (changedPath.startsWith(componentsDir)) {
                            vocabularyDirty = true;
                            const compMod = server.moduleGraph.getModuleById(
                              RESOLVED_VIRTUAL_COMPONENTS_ID,
                            );
                            if (compMod) server.moduleGraph.invalidateModule(compMod);
                          }
                          if (
                            changedPath.startsWith(feedbackDir) ||
                            changedPath.startsWith(docsDir) ||
                            changedPath.startsWith(componentsDir)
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
              const siteRoot = path.resolve(server.config.root);

              server.middlewares.use(async (req, res, next) => {
                const urlStr = req.url ?? '/';
                const reqUrl = new URL(urlStr, 'http://localhost');

                const prefixedLlmsPath = prefixBase('/llms.txt', cachedBaseUrl);
                if (reqUrl.pathname === '/llms.txt' || reqUrl.pathname === prefixedLlmsPath) {
                  try {
                    const project = await loadProject(siteRoot);
                    const llmsTxt = buildLlmsIndexMarkdown(project, docloopMode, options.repo);
                    res.statusCode = 200;
                    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
                    res.setHeader('Cache-Control', 'no-cache');
                    res.end(llmsTxt);
                    return;
                  } catch (err) {
                    res.statusCode = 500;
                    res.end(String(err));
                    return;
                  }
                }

                const prefixedFeedbackPath = prefixBase('/__docloop/feedback', cachedBaseUrl);
                if (reqUrl.pathname !== '/__docloop/feedback' && reqUrl.pathname !== prefixedFeedbackPath) {
                  return next();
                }

                try {
                  if (req.method === 'GET') {
                    const rawDoc = reqUrl.searchParams.get('doc') ?? '';
                    if (!rawDoc || rawDoc.includes('..') || rawDoc.includes('\\') || rawDoc.includes('\0')) {
                      return sendJson(res, 400, { error: 'Invalid doc parameter' });
                    }
                    const docId = normalizeDocId(rawDoc);
                    const single = await loadSingleDoc(siteRoot, docId);
                    if (!single) {
                      return sendJson(res, 404, { error: `Unknown doc: ${docId}` });
                    }
                    return sendJson(res, 200, {
                      doc: docId,
                      anchors: [...single.loaded.doc.anchors],
                      threads: single.loaded.feedback.threads,
                      pendingCount: single.loaded.feedback.pending.length,
                      resolvedCount: single.loaded.feedback.resolved.length,
                    });
                  }

                  if (req.method === 'POST') {
                    const originCheck = isSameOriginPostRequest(req);
                    if (!originCheck.ok) {
                      return sendJson(res, originCheck.status, { error: originCheck.error });
                    }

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
                    const single = await loadSingleDoc(siteRoot, docId);
                    if (!single) {
                      return sendJson(res, 404, { error: `Document not found: ${docId}` });
                    }

                    const kind = payload.kind === 'answer' ? 'answer' : payload.kind === 'comment' ? 'comment' : null;
                    const anchor = typeof payload.anchor === 'string' ? payload.anchor.trim() : '';
                    const text = typeof payload.text === 'string' ? payload.text.trim() : '';
                    const choice = typeof payload.choice === 'string' ? payload.choice.trim() : undefined;
                    const quote = typeof payload.quote === 'string' ? payload.quote.trim() : undefined;
                    let stance: FeedbackStance | undefined;
                    if (payload.stance !== undefined && payload.stance !== null && payload.stance !== '') {
                      if (
                        typeof payload.stance !== 'string' ||
                        !(FEEDBACK_STANCES as readonly string[]).includes(payload.stance)
                      ) {
                        return sendJson(res, 400, { error: 'Invalid stance value' });
                      }
                      stance = payload.stance as FeedbackStance;
                    }

                    if (!kind || !anchor) {
                      return sendJson(res, 400, { error: 'Missing required fields: kind, anchor' });
                    }
                    if (kind === 'comment' && !text && !stance) {
                      return sendJson(res, 400, { error: 'Comment text or stance cannot both be empty' });
                    }
                    if (kind === 'answer' && !choice) {
                      return sendJson(res, 400, { error: 'Answer must include a choice' });
                    }

                    const seen = single.loaded.doc.anchorSections.get(anchor);
                    const event = await appendFeedbackEvent(single.feedbackDir, {
                      doc: docId,
                      anchor,
                      kind,
                      choice,
                      stance,
                      text,
                      quote: quote || undefined,
                      seen,
                      author: 'reviewer',
                    });

                    const mod = server.moduleGraph.getModuleById(RESOLVED_VIRTUAL_MODULE_ID);
                    if (mod) server.moduleGraph.invalidateModule(mod);

                    const folded = await readDocFeedback(
                      single.feedbackDir,
                      docId,
                      single.loaded.doc.anchors,
                      single.loaded.doc.anchorSections,
                    );
                    return sendJson(res, 201, { event, folded });
                  }

                  return sendJson(res, 405, { error: 'Method not allowed' });
                } catch (err) {
                  if (err instanceof BodyTooLargeError) {
                    return sendJson(res, 413, { error: err.message });
                  }
                  return sendJson(res, 400, {
                    error: err instanceof Error ? err.message : String(err),
                  });
                }
              });
            },

            'astro:build:done': async ({ dir }) => {
              const outDir = fileURLToPath(dir);
              const outTokensPath = path.join(outDir, 'docloop/tokens.css');
              if (fsSync.existsSync(resolvedTheme.tokensPath)) {
                const css = await readEmbedTokensCss();
                await fs.mkdir(path.dirname(outTokensPath), { recursive: true });
                await fs.writeFile(outTokensPath, css, 'utf8');
              }

              const guestDistPath = path.join(pkgRoot, 'dist/client/guest.js');
              if (fsSync.existsSync(guestDistPath)) {
                const outGuestPath = path.join(outDir, 'docloop/guest.js');
                await fs.mkdir(path.dirname(outGuestPath), { recursive: true });
                await fs.copyFile(guestDistPath, outGuestPath);
              }

              const fontsBundle = await readFontsBundle(cachedBaseUrl);
              if (fontsBundle) {
                const outFontsCssPath = path.join(outDir, 'docloop/fonts.css');
                const outFontsDir = path.join(outDir, 'docloop/fonts');
                await fs.mkdir(outFontsDir, { recursive: true });
                await fs.writeFile(outFontsCssPath, fontsBundle.css, 'utf8');
                await Promise.all(
                  [...fontsBundle.files.entries()].map(([filename, absFontPath]) =>
                    fs.copyFile(absFontPath, path.join(outFontsDir, filename)),
                  ),
                );
              }

              const project = await loadProject(setupSiteRoot);
              const llmsTxt = buildLlmsIndexMarkdown(project, docloopMode, options.repo);
              await fs.writeFile(path.join(outDir, 'llms.txt'), llmsTxt, 'utf8');
            },
          },
        };

        addIntegration(integration);
      },
    },
  };
}

export default docloop;
