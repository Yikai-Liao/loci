import { Service, type Context } from '@deepseek-ai/cordis';
import type { DocloopPageMode, FeedbackThread, PageData } from '../types.js';
import { buildLabels, isEnLocale, type DocloopLabels } from '../ui-helpers.js';

export interface PageServiceConfig {
  initialData?: PageData | null;
}

/**
 * `page` service (`ctx.page`).
 *
 * - **What it hides**: Reading and parsing the inline `#docloop-page-data` JSON script tag,
 *   resolving Starlight/document locale fallback (`zh-CN` vs `en`), and normalizing build mode.
 * - **Contract**: Exposes immutable page metadata (`docId`, `status`, `mode`, `locale`, `baseUrl`,
 *   `dashboardRoute`, `initialAnchors`, `initialThreads`, `hasPageData`, `isEn`, `labels`).
 * - **Failure semantics**: When `#docloop-page-data` is absent or contains invalid JSON, falls back
 *   safely to an inert `{ docId: null, mode: 'production', hasPageData: false }` snapshot without
 *   throwing, so standalone embeds/mermaid/components still render.
 */
export class PageService extends Service {
  static provide = 'page';

  readonly hasPageData: boolean;
  readonly docId: string | null;
  readonly status: string;
  readonly mode: DocloopPageMode;
  readonly locale: string;
  readonly baseUrl: string | undefined;
  readonly dashboardRoute: string;
  readonly initialAnchors: readonly string[];
  readonly initialThreads: readonly FeedbackThread[];
  readonly isEn: boolean;
  readonly labels: DocloopLabels;

  constructor(ctx: Context, config: PageServiceConfig = {}) {
    super(ctx, 'page');
    const parsed = config.initialData !== undefined ? config.initialData : readPageDataFromDom();
    this.hasPageData = Boolean(parsed);
    this.docId = parsed?.docId ?? null;
    this.status = parsed?.status ?? 'stable';
    this.mode = parsed?.mode ?? 'production';
    this.locale = parsed?.locale ?? (document.documentElement.lang || 'zh-CN');
    this.baseUrl = parsed?.baseUrl;
    this.dashboardRoute = parsed?.dashboardRoute ?? '/docloop/';
    this.initialAnchors = [...(parsed?.anchors ?? [])];
    this.initialThreads = [...(parsed?.threads ?? [])];
    this.isEn = isEnLocale(this.locale);
    this.labels = buildLabels(this.isEn);
  }
}

export function readPageDataFromDom(): PageData | null {
  if (typeof document === 'undefined') return null;
  const el = document.getElementById('docloop-page-data');
  if (!el?.textContent) return null;
  try {
    return JSON.parse(el.textContent) as PageData;
  } catch {
    return null;
  }
}
