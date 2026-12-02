import { visit } from 'unist-util-visit';
import { toString } from 'mdast-util-to-string';
import type { Root, Content, Paragraph, Code, List, ListItem, Link, Text, InlineCode } from 'mdast';
import {
  CORE_VOCABULARY,
  isProjectComponentSpec,
  type DocloopVocabulary,
} from './vocabulary.js';
import { resolveCodeSnippetSync } from './code-ref.js';
import { findRepoRoot } from './project.js';

export interface DocloopRepoConfig {
  url: string;
  branch?: string;
}

export interface DocloopRemarkOptions {
  repo?: DocloopRepoConfig;
  repoRoot?: string;
  buildMode?: 'preview' | 'production';
  locale?: string;
  base?: string;
  resolveLocale?: (filePath: string) => string;
  resolveDecisionHref?: (decisionId: string) => string | undefined;
  vocabulary?: DocloopVocabulary;
  getVocabulary?: () => DocloopVocabulary;
}

function sanitizeEmbedSrc(rawSrc: string): string {
  const trimmed = rawSrc.trim();
  if (!trimmed || trimmed.includes('\\') || trimmed.includes('\0')) return '';
  const qIdx = trimmed.search(/[?#]/);
  const pathPart = qIdx === -1 ? trimmed : trimmed.slice(0, qIdx);
  const suffix = qIdx === -1 ? '' : trimmed.slice(qIdx);
  if (!pathPart.startsWith('/')) return '';
  const segments = pathPart.split('/');
  const resolved: string[] = [];
  for (const seg of segments) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (resolved.length === 0) return '';
      resolved.pop();
    } else {
      resolved.push(seg);
    }
  }
  const normalized = `/${resolved.join('/')}`;
  if (!normalized.startsWith('/embeds/') || normalized === '/embeds/') return '';
  return `${normalized}${suffix}`;
}

function prefixRemarkBase(href: string, base: string | undefined): string {
  const b = (base ?? '/').replace(/\/+$/, '');
  if (!b) return href;
  return href === '/' ? `${b}/` : `${b}${href}`;
}

interface DirectiveLike {
  type: 'containerDirective' | 'leafDirective' | 'textDirective';
  name: string;
  attributes?: Record<string, string | null | undefined> | null;
  children: Content[];
  data?: Record<string, unknown>;
}

interface CustomMdastNode {
  type: string;
  data: {
    hName: string;
    hProperties: Record<string, unknown>;
  };
  children: Array<Content | CustomMdastNode>;
}

function el(
  tagName: string,
  properties: Record<string, unknown>,
  children: Array<Content | CustomMdastNode> = [],
): CustomMdastNode {
  return {
    type: `docloop_${tagName.replace(/[^a-z0-9_]/gi, '_')}`,
    data: {
      hName: tagName,
      hProperties: properties,
    },
    children,
  };
}

function textNode(value: string): Text {
  return { type: 'text', value };
}

function isDirectiveLike(node: unknown): node is DirectiveLike {
  if (!node || typeof node !== 'object') return false;
  const t = (node as { type?: string }).type;
  return t === 'containerDirective' || t === 'leafDirective' || t === 'textDirective';
}

function extractLabel(
  node: DirectiveLike,
  textContentFn?: (n: Content) => string,
): {
  labelText: string;
  labelChildren: Content[];
  bodyChildren: Content[];
} {
  if (node.type === 'leafDirective') {
    const labelText = (
      textContentFn
        ? textContentFn(node as unknown as Content)
        : toString(node as unknown as Content)
    ).trim();
    return {
      labelText,
      labelChildren: (node.children ?? []) as Content[],
      bodyChildren: [],
    };
  }
  const first = node.children?.[0];
  if (
    first &&
    first.type === 'paragraph' &&
    first.data &&
    'directiveLabel' in first.data &&
    first.data.directiveLabel
  ) {
    const labelText = (textContentFn ? textContentFn(first) : toString(first)).trim();
    return {
      labelText,
      labelChildren: first.children as Content[],
      bodyChildren: node.children.slice(1),
    };
  }
  return {
    labelText: '',
    labelChildren: [],
    bodyChildren: node.children ?? [],
  };
}

function buildRepoFileHref(repo: DocloopRepoConfig, filePath: string): string {
  const base = repo.url.replace(/\/+$/, '');
  const branch = repo.branch || 'main';
  const cleanPath = filePath.replace(/^\/+/, '');
  if (base.includes('gitlab')) {
    return `${base}/-/blob/${branch}/${cleanPath}`;
  }
  return `${base}/blob/${branch}/${cleanPath}`;
}

function transformFilesBody(
  bodyChildren: Content[],
  repo?: DocloopRepoConfig,
  textContentFn?: (n: Content) => string,
): Array<Content | CustomMdastNode> {
  const out: Array<Content | CustomMdastNode> = [];
  for (const child of bodyChildren) {
    if (child.type !== 'list') {
      out.push(child);
      continue;
    }
    const items: CustomMdastNode[] = [];
    for (const item of (child as List).children as ListItem[]) {
      let filePath = '';
      visit(item, 'inlineCode', (codeNode: InlineCode) => {
        if (!filePath && typeof codeNode.value === 'string') {
          filePath = codeNode.value.trim();
        }
      });
      const fullText = (textContentFn ? textContentFn(item) : toString(item)).trim();
      if (!filePath) {
        const m = fullText.match(/^([^\s—:-]+)\s*(?:—|--|-|:)\s*(.*)$/);
        if (m) {
          filePath = m[1].trim();
        }
      }
      if (!filePath) {
        items.push(el('li', { className: 'docloop-files__item' }, item.children as Content[]));
        continue;
      }
      const escaped = filePath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const role = fullText
        .replace(new RegExp(`^\`?${escaped}\`?\\s*(?:—|--|-|:)?\\s*`), '')
        .trim();

      const codeEl = el('code', { className: 'docloop-files__path-code' }, [textNode(filePath)]);
      const pathEl = repo?.url
        ? el(
            'a',
            {
              className: 'docloop-files__link',
              href: buildRepoFileHref(repo, filePath),
              target: '_blank',
              rel: 'noopener noreferrer',
            },
            [codeEl],
          )
        : el('span', { className: 'docloop-files__path' }, [codeEl]);

      const itemChildren: CustomMdastNode[] = [pathEl];
      if (role) {
        itemChildren.push(el('span', { className: 'docloop-files__sep', 'aria-hidden': 'true' }, [textNode(' — ')]));
        itemChildren.push(el('span', { className: 'docloop-files__role' }, [textNode(role)]));
      }
      items.push(el('li', { className: 'docloop-files__item' }, itemChildren));
    }
    out.push(el('ul', { className: 'docloop-files__list' }, items));
  }
  return out;
}

function decisionStatusLabel(status: string, isEn: boolean): string {
  if (isEn) return status;
  switch (status) {
    case 'accepted':
      return '已采纳';
    case 'superseded':
      return '已替代';
    default:
      return '提议中';
  }
}

export function buildDirectiveElement(
  node: DirectiveLike,
  options: DocloopRemarkOptions = {},
  textContentFn?: (n: Content) => string,
): CustomMdastNode | undefined {
  const vocabulary = options.vocabulary ?? options.getVocabulary?.() ?? CORE_VOCABULARY;
  const spec = vocabulary.byName.get(node.name);
  if (!spec) return undefined;
  const attrs = node.attributes ?? {};
  const isEn = (options.locale ?? '').toLowerCase().startsWith('en');
  const { labelText, labelChildren, bodyChildren } = extractLabel(node, textContentFn);

  switch (node.name) {
    case 'tldr': {
      const titleChildren =
        labelChildren.length > 0
          ? labelChildren
          : [textNode(isEn ? 'Key Takeaway & Decisions' : '结论与待决')];
      return el('section', { className: 'docloop-block docloop-tldr', 'data-docloop': 'tldr' }, [
        el('header', { className: 'docloop-block__head docloop-tldr__head' }, [
          el('span', { className: 'docloop-eyebrow' }, [textNode('TL;DR')]),
          el('span', { className: 'docloop-tldr__title' }, titleChildren),
        ]),
        el('div', { className: 'docloop-tldr__body' }, bodyChildren),
      ]);
    }

    case 'ask': {
      const id = typeof attrs.id === 'string' && attrs.id.trim() ? attrs.id.trim() : '';
      const headerChildren: Array<Content | CustomMdastNode> = [
        el('span', { className: 'docloop-eyebrow' }, [
          textNode(
            id
              ? `${isEn ? '→ Decision needed' : '→ 需要拍板'} · #${id}`
              : isEn
                ? '→ Decision needed (missing #id)'
                : '→ 需要拍板（缺少 #id）',
          ),
        ]),
        el(
          'p',
          { className: 'docloop-ask__question' },
          labelChildren.length > 0
            ? labelChildren
            : [textNode(isEn ? 'Untitled question' : '未填写问题描述')],
        ),
      ];
      const props: Record<string, unknown> = {
        className: id
          ? 'docloop-block docloop-ask'
          : 'docloop-block docloop-ask docloop-ask--invalid',
        'data-docloop': 'ask',
        'data-ask-id': id,
        'data-question': labelText,
      };
      if (id) {
        props.id = id;
      } else {
        props['data-missing-id'] = 'true';
      }
      return el('docloop-ask', props, [
        el('header', { className: 'docloop-block__head docloop-ask__head' }, headerChildren),
        el('div', { className: 'docloop-ask__body' }, bodyChildren),
      ]);
    }

    case 'options': {
      const children: Array<Content | CustomMdastNode> = [];
      if (labelChildren.length > 0) {
        children.push(el('p', { className: 'docloop-options__title' }, labelChildren));
      }
      children.push(...bodyChildren);
      return el(
        'div',
        { className: 'docloop-block docloop-options', 'data-docloop': 'options' },
        children,
      );
    }

    case 'option': {
      const chosen =
        'chosen' in attrs && attrs.chosen !== null && attrs.chosen !== 'false';
      const headChildren: Array<Content | CustomMdastNode> = [
        el(
          'span',
          { className: 'docloop-option__title' },
          labelChildren.length > 0 ? labelChildren : [textNode(isEn ? 'Option' : '候选方案')],
        ),
      ];
      if (chosen) {
        headChildren.push(
          el('span', { className: 'docloop-badge docloop-badge--chosen' }, [
            textNode(isEn ? '★ Chosen' : '★ 选定'),
          ]),
        );
      }
      return el(
        'section',
        {
          className: chosen
            ? 'docloop-option docloop-option--chosen'
            : 'docloop-option',
          'data-docloop': 'option',
          'data-chosen': String(chosen),
        },
        [
          el('header', { className: 'docloop-option__head' }, headChildren),
          el('div', { className: 'docloop-option__body' }, bodyChildren),
        ],
      );
    }

    case 'decision': {
      const id = typeof attrs.id === 'string' && attrs.id.trim() ? attrs.id.trim() : '';
      const rawStatus =
        typeof attrs.status === 'string' && attrs.status.trim()
          ? attrs.status.trim()
          : 'proposed';
      const status =
        rawStatus === 'proposed' || rawStatus === 'accepted' || rawStatus === 'superseded'
          ? rawStatus
          : 'proposed';
      const supersedes =
        typeof attrs.supersedes === 'string' && attrs.supersedes.trim()
          ? attrs.supersedes.trim()
          : '';

      const headChildren: Array<Content | CustomMdastNode> = [
        el(
          'span',
          { className: `docloop-decision__stamp docloop-decision__stamp--${status}`, 'data-status': status },
          [textNode(decisionStatusLabel(status, isEn))],
        ),
      ];
      if (id) {
        headChildren.push(
          el('span', { className: 'docloop-decision__id' }, [textNode(`#${id}`)]),
        );
      }
      headChildren.push(
        el(
          'p',
          { className: 'docloop-decision__title' },
          labelChildren.length > 0 ? labelChildren : [textNode(isEn ? 'Untitled decision' : '未命名决策')],
        ),
      );
      if (supersedes) {
        const href = options.resolveDecisionHref?.(supersedes) ?? `#${supersedes}`;
        const linkNode: Link = {
          type: 'link',
          url: href,
          children: [textNode(`${isEn ? 'Supersedes' : '替代'} #${supersedes}`)],
        };
        headChildren.push(
          el('span', { className: 'docloop-decision__supersedes' }, [linkNode]),
        );
      }
      const props: Record<string, unknown> = {
        className: `docloop-block docloop-decision docloop-decision--${status}`,
        'data-docloop': 'decision',
        'data-decision-id': id,
        'data-status': status,
      };
      if (id) props.id = id;
      if (supersedes) props['data-supersedes'] = supersedes;

      return el('section', props, [
        el('header', { className: 'docloop-block__head docloop-decision__head' }, headChildren),
        el('div', { className: 'docloop-decision__body' }, bodyChildren),
      ]);
    }

    case 'risk': {
      const titleChildren =
        labelChildren.length > 0
          ? labelChildren
          : [textNode(isEn ? 'Cost & Uncertainty' : '代价与不确定性')];
      return el('aside', { className: 'docloop-block docloop-risk', 'data-docloop': 'risk' }, [
        el('header', { className: 'docloop-block__head docloop-risk__head' }, [
          el('span', { className: 'docloop-eyebrow' }, [textNode(isEn ? '⚠ RISK' : '⚠ 风险与代价')]),
          el('span', { className: 'docloop-risk__title' }, titleChildren),
        ]),
        el('div', { className: 'docloop-risk__body' }, bodyChildren),
      ]);
    }

    case 'embed': {
      const rawSrc = typeof attrs.src === 'string' && attrs.src.trim() ? attrs.src.trim() : '';
      const cleanEmbedSrc = sanitizeEmbedSrc(rawSrc);
      const safeSrc = cleanEmbedSrc ? prefixRemarkBase(cleanEmbedSrc, options.base) : '';
      const rawHeight = typeof attrs.height === 'string' ? Number(attrs.height) : 480;
      const height =
        Number.isFinite(rawHeight) && rawHeight > 0 ? Math.round(rawHeight) : 480;
      const hasExplicitCaps =
        'caps' in attrs && attrs.caps !== undefined && attrs.caps !== null;
      const capsAttr = hasExplicitCaps ? String(attrs.caps).trim() : 'theme,frame';
      const summary = labelText || (isEn ? 'Interactive embed' : '交互演示画布');
      const barChildren: Array<Content | CustomMdastNode> = [
        el('span', { className: 'docloop-eyebrow' }, [textNode('INTERACTIVE')]),
        el(
          'span',
          { className: 'docloop-embed__summary' },
          labelChildren.length > 0 ? labelChildren : [textNode(summary)],
        ),
      ];
      if (safeSrc) {
        barChildren.push(
          el(
            'a',
            {
              className: 'docloop-embed__open',
              href: safeSrc,
              target: '_blank',
              rel: 'noopener noreferrer',
              title: isEn ? 'Open in new tab' : '在新标签页打开',
            },
            [textNode('↗')],
          ),
        );
      }

      const children: Array<Content | CustomMdastNode> = [
        el('div', { className: 'docloop-embed__bar' }, barChildren),
      ];
      if (safeSrc) {
        children.push(
          el('iframe', {
            className: 'docloop-embed__frame',
            src: safeSrc,
            title: summary,
            height: String(height),
            sandbox: 'allow-scripts',
            style: `height:${height}px`,
          }),
        );
      } else {
        children.push(
          el('p', { className: 'docloop-embed__missing' }, [
            textNode(
              rawSrc
                ? isEn
                  ? `Blocked non-/embeds/ src: ${rawSrc}`
                  : `已拦截非站内 /embeds/ 路径：${rawSrc}`
                : isEn
                  ? 'Missing embed src attribute.'
                  : '缺少 embed 的 src 属性。',
            ),
          ]),
        );
      }

      return el(
        'docloop-embed',
        {
          className: 'docloop-block docloop-embed',
          'data-docloop': 'embed',
          'data-src': safeSrc,
          'data-height': String(height),
          'data-caps': capsAttr,
          'data-summary': summary,
        },
        children,
      );
    }

    case 'files': {
      const titleChildren =
        labelChildren.length > 0
          ? labelChildren
          : [textNode(isEn ? 'Code Map' : '关联代码地图')];
      const transformed = transformFilesBody(bodyChildren, options.repo, textContentFn);
      return el('section', { className: 'docloop-block docloop-files', 'data-docloop': 'files' }, [
        el('header', { className: 'docloop-block__head docloop-files__head' }, [
          el('span', { className: 'docloop-eyebrow' }, [textNode('FILES')]),
          el('span', { className: 'docloop-files__title' }, titleChildren),
        ]),
        el('div', { className: 'docloop-files__body' }, transformed),
      ]);
    }

    case 'code': {
      const effectiveRepoRoot = options.repoRoot ?? findRepoRoot(process.cwd());
      const resolved = resolveCodeSnippetSync(effectiveRepoRoot, {
        src: typeof attrs.src === 'string' ? attrs.src : undefined,
        region: typeof attrs.region === 'string' ? attrs.region : undefined,
        lines: typeof attrs.lines === 'string' ? attrs.lines : undefined,
        lang: typeof attrs.lang === 'string' ? attrs.lang : undefined,
      });

      if (!resolved.ok) {
        return el(
          'figure',
          { className: 'docloop-block docloop-code docloop-code--error', 'data-docloop': 'code' },
          [
            ...(labelChildren.length > 0
              ? [el('figcaption', { className: 'docloop-code__caption' }, labelChildren)]
              : []),
            el('p', { className: 'docloop-code__error' }, [textNode(resolved.message)]),
          ],
        );
      }

      const lineFrag =
        resolved.startLine === resolved.endLine
          ? `L${resolved.startLine}`
          : `L${resolved.startLine}-L${resolved.endLine}`;
      const displayLoc = `${resolved.relPath}#${lineFrag}`;

      let sourceLinkNode: Content | CustomMdastNode;
      if (options.repo?.url) {
        const repoUrl = options.repo.url.replace(/\/+$/, '');
        const branch = options.repo.branch ?? 'main';
        const href = `${repoUrl}/blob/${branch}/${resolved.relPath}#${lineFrag}`;
        sourceLinkNode = {
          type: 'link',
          url: href,
          children: [{ type: 'inlineCode', value: displayLoc }],
        } as Link;
      } else {
        sourceLinkNode = { type: 'inlineCode', value: displayLoc } as InlineCode;
      }

      const captionChildren: Array<Content | CustomMdastNode> = [
        el('span', { className: 'docloop-eyebrow docloop-code__eyebrow' }, [textNode('CODE')]),
      ];
      if (labelChildren.length > 0) {
        captionChildren.push(el('span', { className: 'docloop-code__label' }, labelChildren));
      }
      captionChildren.push(el('span', { className: 'docloop-code__source' }, [sourceLinkNode]));

      const codeMdastNode = {
        type: 'code',
        lang: resolved.lang,
        meta: null,
        value: resolved.value,
      } as unknown as Content;

      return el('figure', { className: 'docloop-block docloop-code', 'data-docloop': 'code' }, [
        codeMdastNode,
        el('figcaption', { className: 'docloop-code__caption' }, captionChildren),
      ]);
    }

    case 'agent': {
      if (options.buildMode === 'production') {
        return {
          type: 'html',
          value: '',
        } as unknown as CustomMdastNode;
      }
      const prefixLabel = isEn ? 'Notes for Agent' : '给 Agent 的备注';
      const summaryChildren: Array<Content | CustomMdastNode> = [
        el('span', { className: 'docloop-eyebrow docloop-agent__eyebrow' }, [textNode('AGENT')]),
        el('span', { className: 'docloop-agent__title' }, [
          textNode(labelChildren.length > 0 ? `${prefixLabel} · ` : prefixLabel),
          ...labelChildren,
        ]),
      ];
      return el('details', { className: 'docloop-block docloop-agent', 'data-docloop': 'agent' }, [
        el('summary', { className: 'docloop-agent__summary' }, summaryChildren),
        el('div', { className: 'docloop-agent__body' }, bodyChildren),
      ]);
    }

    default: {
      if (!isProjectComponentSpec(spec)) return undefined;
      const hProps: Record<string, unknown> = {
        className: `docloop-block docloop-x docloop-x-${spec.name}`,
        'data-docloop': `x-${spec.name}`,
      };
      for (const [rawKey, rawVal] of Object.entries(attrs)) {
        if (rawVal === undefined || rawVal === null) continue;
        const cleanKey = rawKey.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
        if (!cleanKey) continue;
        if (cleanKey === 'id') {
          hProps.id = String(rawVal);
        }
        hProps[`data-attr-${cleanKey}`] = String(rawVal);
      }

      const inner: Array<Content | CustomMdastNode> = [];
      if (labelChildren.length > 0 || spec.label.required) {
        inner.push(
          el('header', { className: 'docloop-block__head docloop-x__head' }, [
            el('span', { className: 'docloop-eyebrow docloop-x__eyebrow' }, [
              textNode(spec.name),
            ]),
            ...(labelChildren.length > 0
              ? [el('span', { className: 'docloop-x__label' }, labelChildren)]
              : []),
          ]),
        );
      }
      if (spec.kind === 'container' && bodyChildren.length > 0) {
        inner.push(el('div', { className: 'docloop-x__body' }, bodyChildren));
      }
      return el(spec.tagName, hProps, inner);
    }
  }
}

function escapeHtmlText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function buildMermaidElement(codeValue: string): CustomMdastNode {
  return el(
    'docloop-mermaid',
    {
      className: 'docloop-block docloop-mermaid',
      'data-docloop': 'mermaid',
    },
    [
      el('div', { className: 'docloop-mermaid__stage', 'aria-live': 'polite' }, []),
      // Use raw html <pre> without <code> child so indentation stays intact and astro-expressive-code ignores it
      {
        type: 'html',
        value: `<pre class="docloop-mermaid__source">${escapeHtmlText(codeValue)}</pre>`,
      } as unknown as Content,
    ],
  );
}

function transformChildren(
  children: Content[],
  options: DocloopRemarkOptions,
): Content[] {
  const out: Content[] = [];
  for (const child of children) {
    if ('children' in child && Array.isArray(child.children)) {
      (child as { children: Content[] }).children = transformChildren(
        child.children as Content[],
        options,
      );
    }
    if (child.type === 'code' && (child as Code).lang === 'mermaid') {
      out.push(buildMermaidElement((child as Code).value) as unknown as Content);
      continue;
    }
    if (isDirectiveLike(child) && child.type !== 'textDirective') {
      if (child.name === 'agent' && options.buildMode === 'production') {
        continue;
      }
      const built = buildDirectiveElement(child, options);
      if (built) {
        out.push(built as unknown as Content);
        continue;
      }
    }
    out.push(child);
  }
  return out;
}

/**
 * Unified / remark plugin for docloop directives and mermaid fences.
 * Must run BEFORE Starlight's remarkDirectivesRestoration.
 */
export function remarkDocloop(options: DocloopRemarkOptions = {}) {
  return function transformer(tree: Root, file?: { path?: string; history?: string[] }) {
    const filePath = file?.path ?? file?.history?.[0];
    const vocabulary = options.vocabulary ?? options.getVocabulary?.() ?? CORE_VOCABULARY;
    const effectiveOptions: DocloopRemarkOptions = {
      ...options,
      vocabulary,
      locale:
        options.resolveLocale && filePath
          ? options.resolveLocale(String(filePath)) || options.locale
          : options.locale,
    };
    tree.children = transformChildren(
      tree.children as Content[],
      effectiveOptions,
    ) as Root['children'];
  };
}

/**
 * Sätteri mdast plugin factory (used by Astro 7.4's default satteri markdown processor).
 * Registered before starlightDirectivesRestoration.
 */
export function satteriDocloopPlugin(
  resolveOptions?:
    | DocloopRemarkOptions
    | ((fileURL: URL | undefined) => DocloopRemarkOptions),
) {
  return function satteriPluginFactory(ctx: { fileURL?: URL }) {
    const opts =
      typeof resolveOptions === 'function'
        ? resolveOptions(ctx.fileURL)
        : resolveOptions ?? {};

    return {
      name: 'docloop-directives',
      containerDirective(node: DirectiveLike, visitorCtx: { textContent: (n: Content) => string }) {
        return buildDirectiveElement(node, opts, (n) => visitorCtx.textContent(n));
      },
      leafDirective(node: DirectiveLike, visitorCtx: { textContent: (n: Content) => string }) {
        return buildDirectiveElement(node, opts, (n) => visitorCtx.textContent(n));
      },
      code(node: Code) {
        if (node.lang === 'mermaid') {
          return buildMermaidElement(node.value);
        }
        return undefined;
      },
    };
  };
}
