/// <reference path="./virtual.d.ts" />
import { defineRouteMiddleware, type StarlightRouteData } from '@astrojs/starlight/route-data';
import { snapshot as rawSnapshot } from 'virtual:docloop/data';
import type { DocloopSnapshot } from './integration.js';

const snapshot = rawSnapshot as DocloopSnapshot;

type SidebarEntry = {
  type: 'link' | 'group';
  label: string;
  href?: string;
  badge?: { text: string; variant: 'note' | 'tip' | 'caution' | 'danger' | 'success' | 'default'; class?: string };
  entries?: SidebarEntry[];
};

function docIdFromFilePath(filePath: string | undefined, fallbackId: string): string {
  if (filePath) {
    const normalized = filePath.replace(/\\/g, '/');
    const marker = '/content/docs/';
    const idx = normalized.indexOf(marker);
    if (idx !== -1) {
      const rel = normalized.slice(idx + marker.length).replace(/\.(md|mdx|markdown|mdown|mkdn|mkd|mdwn)$/i, '');
      if (rel) return rel;
    }
    const relPlain = normalized
      .replace(/^src\/content\/docs\//, '')
      .replace(/\.(md|mdx|markdown|mdown|mkdn|mkd|mdwn)$/i, '');
    if (relPlain && relPlain !== normalized) return relPlain;
  }
  return fallbackId === '' ? 'index' : fallbackId;
}

function normalizeHref(href: string): string {
  let clean = href.split(/[?#]/)[0].trim();
  if (clean.endsWith('/index.html')) {
    clean = clean.slice(0, -'/index.html'.length) || '/';
  } else if (clean.endsWith('.html')) {
    clean = clean.slice(0, -'.html'.length) || '/';
  }
  if (!clean || clean === '/') return '/';
  const withLead = clean.startsWith('/') ? clean : `/${clean}`;
  return withLead.endsWith('/') ? withLead : `${withLead}/`;
}

function docIdFromHref(href: string, baseUrl = '/'): string {
  let clean = href.split(/[?#]/)[0];
  if (clean.endsWith('/index.html')) {
    clean = clean.slice(0, -'/index.html'.length) || '/';
  } else if (clean.endsWith('.html')) {
    clean = clean.slice(0, -'.html'.length) || '/';
  }
  const base = baseUrl.replace(/^\/+|\/+$/g, '');
  if (base) {
    const prefix = `/${base}`;
    if (clean === prefix || clean === `${prefix}/`) return 'index';
    if (clean.startsWith(`${prefix}/`)) clean = clean.slice(prefix.length);
  }
  clean = clean.replace(/^\/+|\/+$/g, '');
  return clean || 'index';
}

function isEnglishLocale(lang: string | undefined): boolean {
  return (lang ?? '').toLowerCase().startsWith('en');
}

function applyBadges(
  entries: SidebarEntry[],
  docsById: Map<string, DocloopSnapshot['docs'][number]>,
  docsByHref: Map<string, DocloopSnapshot['docs'][number]>,
  baseUrl: string,
  isEn: boolean,
): void {
  for (const entry of entries) {
    if (entry.type === 'group' && Array.isArray(entry.entries)) {
      applyBadges(entry.entries, docsById, docsByHref, baseUrl, isEn);
      continue;
    }
    if (entry.type === 'link' && entry.href) {
      const normalizedHref = normalizeHref(entry.href);
      const docId = docIdFromHref(entry.href, baseUrl);
      const docMeta = docsByHref.get(normalizedHref) ?? docsById.get(docId);
      if (!docMeta) continue;
      if (entry.badge) continue;

      const pendingSuffix = docMeta.pendingCount > 0 ? ` · ${docMeta.pendingCount}` : '';
      if (docMeta.status === 'draft') {
        entry.badge = {
          text: `${isEn ? 'Draft' : '草稿'}${pendingSuffix}`,
          variant: 'caution',
          class: 'docloop-sb-badge docloop-sb-badge--draft',
        };
      } else if (docMeta.status === 'aligned') {
        entry.badge = {
          text: `${isEn ? 'Aligned' : '待对齐'}${pendingSuffix}`,
          variant: 'tip',
          class: 'docloop-sb-badge docloop-sb-badge--aligned',
        };
      } else if (docMeta.status === 'superseded') {
        entry.badge = {
          text: isEn ? 'Superseded' : '已替代',
          variant: 'note',
          class: 'docloop-sb-badge docloop-sb-badge--superseded',
        };
      } else if (docMeta.pendingCount > 0) {
        entry.badge = {
          text: String(docMeta.pendingCount),
          variant: 'caution',
          class: 'docloop-sb-badge',
        };
      }
    }
  }
}

export const onRequest = defineRouteMiddleware((context) => {
  const route = (context.locals as { starlightRoute?: StarlightRouteData }).starlightRoute;
  if (!route) return;
  const docsById = new Map<string, DocloopSnapshot['docs'][number]>(
    snapshot.docs.map((d: DocloopSnapshot['docs'][number]) => [d.id, d]),
  );
  const docsByHref = new Map<string, DocloopSnapshot['docs'][number]>(
    snapshot.docs.map((d: DocloopSnapshot['docs'][number]) => [normalizeHref(d.href), d]),
  );
  const baseUrl = snapshot.baseUrl ?? '/';
  const isEn = isEnglishLocale(route.lang);

  const isProduction = snapshot.buildMode === 'production' || snapshot.mode === 'production';

  applyBadges(route.sidebar as unknown as SidebarEntry[], docsById, docsByHref, baseUrl, isEn);

  const docId = docIdFromFilePath(route.entry.filePath, route.entry.id);
  const currentDoc = docsById.get(docId);

  const isDraftOrAligned = Boolean(
    !isProduction && currentDoc && (currentDoc.status === 'draft' || currentDoc.status === 'aligned'),
  );
  const hasAnyNotes = Boolean(!isProduction && currentDoc && currentDoc.threads.length > 0);
  if (isDraftOrAligned || hasAnyNotes) {
    route.toc = undefined;
  }

  if (!isProduction && currentDoc && !route.entry.data.banner) {
    const dashboardHref = snapshot.dashboardRoute || '/docloop/';
    if (currentDoc.status === 'draft') {
      route.entry.data.banner = {
        content: isEn
          ? `<strong>Draft for review</strong> — ${currentDoc.pendingCount} pending feedback. <a href="${dashboardHref}">Open Review Desk →</a>`
          : `<strong>方案草稿（待对齐）</strong> — 当前有 ${currentDoc.pendingCount} 条待处理反馈，可在标题或 ask 旁直接批注。<a href="${dashboardHref}">前往评审台 →</a>`,
      };
    } else if (currentDoc.status === 'aligned') {
      route.entry.data.banner = {
        content: isEn
          ? `<strong>Aligned</strong> — Ready to implement and promote once remaining feedback (${currentDoc.pendingCount}) is cleared. <a href="${dashboardHref}">Review Desk →</a>`
          : `<strong>待对齐（待沉淀）</strong> — 剩余 ${currentDoc.pendingCount} 条反馈；实现并清理遗留代码后可通过 <code>docloop promote</code> 归档。<a href="${dashboardHref}">前往评审台 →</a>`,
      };
    } else if (currentDoc.status === 'superseded') {
      route.entry.data.banner = {
        content: isEn
          ? `<strong>Superseded</strong> — Kept for historical reference. <a href="${dashboardHref}">View Decision Log →</a>`
          : `<strong>已替代历史文档</strong> — 该方案已被后续决策替代，仅保留追溯参考。<a href="${dashboardHref}">查看决策台账 →</a>`,
      };
    }
  } else if (isProduction && currentDoc?.status === 'superseded' && !route.entry.data.banner) {
    const dashboardHref = snapshot.dashboardRoute || '/docloop/';
    route.entry.data.banner = {
      content: isEn
        ? `<strong>Superseded</strong> — Kept for historical reference. <a href="${dashboardHref}">View Decision Ledger →</a>`
        : `<strong>已替代历史文档</strong> — 该方案已被后续决策替代，仅保留追溯参考。<a href="${dashboardHref}">查看决策台账 →</a>`,
    };
  }

  const pageData = isProduction
    ? {
        docId: currentDoc ? currentDoc.id : null,
        status: currentDoc ? currentDoc.status : 'stable',
        mode: 'production',
        locale: route.lang,
        baseUrl,
        dashboardRoute: snapshot.dashboardRoute,
        anchors: [],
        threads: [],
      }
    : {
        docId: currentDoc ? currentDoc.id : null,
        status: currentDoc ? currentDoc.status : 'stable',
        mode: snapshot.mode,
        locale: route.lang,
        baseUrl,
        dashboardRoute: snapshot.dashboardRoute,
        anchors: currentDoc ? currentDoc.anchors : [],
        threads: currentDoc ? currentDoc.threads : [],
      };

  const safeJson = JSON.stringify(pageData).replace(/</g, '\\u003c');
  route.head.push({
    tag: 'script',
    attrs: {
      type: 'application/json',
      id: 'docloop-page-data',
    },
    content: safeJson,
  });
});
