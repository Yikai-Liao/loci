import { loadProject, docHrefFromId, prefixBase } from './project.js';
import { checkProject, collectAllDecisions, getLegacySummary } from './check.js';
import { resolveDocloopMode, type DocloopBuildMode } from './mode.js';
import type { DocloopRepoConfig } from './remark.js';

/** Business projection shared by publishing and review adapters. No Astro runtime dependency. */
export interface SnapshotOptions {
  repo?: DocloopRepoConfig;
  dashboardRoute?: string;
  locale?: string;
  mode?: DocloopBuildMode;
}

export type DocloopSnapshot = Awaited<ReturnType<typeof readProjectSnapshot>>;

export async function readProjectSnapshot(
  siteRoot: string,
  command: 'dev' | 'build' | 'preview' | 'sync',
  options: SnapshotOptions,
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

