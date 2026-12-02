import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkFrontmatter from 'remark-frontmatter';
import remarkGfm from 'remark-gfm';
import remarkDirective from 'remark-directive';
import { visit } from 'unist-util-visit';
import { toString } from 'mdast-util-to-string';
import GithubSlugger from 'github-slugger';
import { parse as parseYaml } from 'yaml';
import type { Root, Content, Heading, List, Paragraph, Code } from 'mdast';
import { docloopSchema, type DocloopFrontmatter } from './schema.js';
import {
  CORE_VOCABULARY,
  STARLIGHT_ASIDE_NAMES,
  type DocloopVocabulary,
} from './vocabulary.js';

export interface DocHeading {
  depth: number;
  slug: string;
  text: string;
  line: number;
}

export interface DocAskOption {
  text: string;
  recommended: boolean;
}

export interface DocAsk {
  id?: string;
  question: string;
  line: number;
  options: DocAskOption[];
}

export interface DocDecision {
  id?: string;
  title: string;
  status: string;
  supersedes?: string;
  line: number;
}

export interface DocOptionItem {
  title: string;
  chosen: boolean;
  bodyText: string;
  line: number;
}

export interface DocOptionsGroup {
  title: string;
  line: number;
  options: DocOptionItem[];
  hasChosen: boolean;
}

export interface DocEmbed {
  summary: string;
  src?: string;
  height?: number;
  line: number;
}

export interface DocFileRef {
  path: string;
  role: string;
  line: number;
}

export interface DocCodeRef {
  caption: string;
  src?: string;
  region?: string;
  lines?: string;
  lang?: string;
  line: number;
}

export interface DocAgentBlock {
  label: string;
  line: number;
  nestedAgentLines: number[];
  hiddenDecisionDirectives: Array<{ kind: string; line: number }>;
}

export interface DocInlineVisualHtml {
  line: number;
  reason: 'forbidden-tag' | 'large-html';
  detail: string;
}

export interface DocBlock {
  kind: string;
  nodeType: 'containerDirective' | 'leafDirective';
  label: string;
  attrs: Record<string, string | null | undefined>;
  line: number;
}

export interface DocUnknownDirective {
  name: string;
  nodeType: 'containerDirective' | 'leafDirective';
  line: number;
}

export interface ParsedDoc {
  id: string;
  path: string;
  raw: string;
  rawFrontmatter: Record<string, unknown>;
  frontmatter: DocloopFrontmatter;
  frontmatterValid: boolean;
  frontmatterErrors: string[];
  headings: DocHeading[];
  blocks: DocBlock[];
  unknownDirectives: DocUnknownDirective[];
  asks: DocAsk[];
  optionsGroups: DocOptionsGroup[];
  decisions: DocDecision[];
  embeds: DocEmbed[];
  files: DocFileRef[];
  codeRefs: DocCodeRef[];
  agentBlocks: DocAgentBlock[];
  inlineVisualHtml: DocInlineVisualHtml[];
  anchorSections: Map<string, string>;
  anchors: Set<string>;
  startsWithTldr: boolean;
  hasMermaid: boolean;
  links: string[];
}

export const MAX_SEEN_BYTES = 4096;
const SEEN_TRUNC_MARKER = '\n... [truncated]';

export function capSectionSnapshot(text: string, maxBytes = MAX_SEEN_BYTES): string {
  const buf = Buffer.from(text, 'utf8');
  if (buf.byteLength <= maxBytes) return text;
  const markerBytes = Buffer.byteLength(SEEN_TRUNC_MARKER, 'utf8');
  const budget = Math.max(0, maxBytes - markerBytes);
  let out = '';
  let used = 0;
  for (const ch of text) {
    const chBytes = Buffer.byteLength(ch, 'utf8');
    if (used + chBytes > budget) break;
    out += ch;
    used += chBytes;
  }
  return out + SEEN_TRUNC_MARKER;
}

export function normalizeSectionWhitespace(text: string): string {
  return text.replace(/\r\n/g, '\n').trim().replace(/\s+/g, ' ');
}

interface DirectiveNodeLike {
  type: 'containerDirective' | 'leafDirective' | 'textDirective';
  name: string;
  attributes?: Record<string, string | null | undefined> | null;
  children: Content[];
  position?: { start?: { line?: number } };
}

function isDirectiveNode(node: unknown): node is DirectiveNodeLike {
  if (!node || typeof node !== 'object') return false;
  const t = (node as { type?: string }).type;
  return t === 'containerDirective' || t === 'leafDirective' || t === 'textDirective';
}

export function extractDirectiveLabel(node: DirectiveNodeLike): {
  label: string;
  labelNode?: Paragraph;
  bodyChildren: Content[];
} {
  if (node.type === 'leafDirective') {
    return {
      label: toString(node as unknown as Content).trim(),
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
    return {
      label: toString(first).trim(),
      labelNode: first,
      bodyChildren: node.children.slice(1),
    };
  }
  return {
    label: '',
    bodyChildren: node.children ?? [],
  };
}

const RECOMMENDED_PREFIX_RE = /^\((?:推荐|recommended)\)\s*/i;

function parseAskOptions(bodyChildren: Content[]): DocAskOption[] {
  const options: DocAskOption[] = [];
  for (const child of bodyChildren) {
    if (child.type === 'list') {
      for (const item of (child as List).children) {
        const rawText = toString(item).trim();
        if (!rawText) continue;
        const recommended = RECOMMENDED_PREFIX_RE.test(rawText);
        const text = recommended ? rawText.replace(RECOMMENDED_PREFIX_RE, '').trim() : rawText;
        options.push({ text, recommended });
      }
    }
  }
  return options;
}

export function parseFilesList(bodyChildren: Content[], fallbackLine: number): DocFileRef[] {
  const refs: DocFileRef[] = [];
  for (const child of bodyChildren) {
    if (child.type !== 'list') continue;
    for (const item of (child as List).children) {
      const line = item.position?.start?.line ?? fallbackLine;
      let filePath = '';
      visit(item, 'inlineCode', (codeNode) => {
        if (!filePath && typeof codeNode.value === 'string') {
          filePath = codeNode.value.trim();
        }
      });
      const fullText = toString(item).trim();
      if (!filePath) {
        const m = fullText.match(/^([^\s—:-]+)\s*(?:—|--|-|:)\s*(.*)$/);
        if (m) {
          refs.push({ path: m[1].trim(), role: m[2].trim(), line });
        }
        continue;
      }
      const escaped = filePath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const role = fullText
        .replace(new RegExp(`^\`?${escaped}\`?\\s*(?:—|--|-|:)?\\s*`), '')
        .trim();
      refs.push({ path: filePath, role, line });
    }
  }
  return refs;
}

function applySmartPunctuationForSlug(text: string): string {
  return text
    .replace(/---/g, '\u2014')
    .replace(/--/g, '\u2013')
    .replace(/\.\.\./g, '\u2026')
    .replace(/["']/g, (ch) => (ch === '"' ? '\u201d' : '\u2019'));
}

function collectHeadingSlugText(node: Content | Heading): string {
  if (node.type === 'inlineCode') return node.value;
  if (node.type === 'text') return applySmartPunctuationForSlug(node.value);
  if ('children' in node && Array.isArray(node.children)) {
    return (node.children as Content[]).map((c) => collectHeadingSlugText(c)).join('');
  }
  return toString(node);
}

export const docMarkdownProcessor = unified()
  .use(remarkParse)
  .use(remarkFrontmatter, ['yaml'])
  .use(remarkGfm)
  .use(remarkDirective);

const FORBIDDEN_VISUAL_TAGS = new Set(['svg', 'script', 'style', 'canvas']);
const ALLOWED_HTML_TAGS = new Set([
  'mark',
  'details',
  'summary',
  'br',
  'kbd',
  'sub',
  'sup',
  'abbr',
]);
const AGENT_FORBIDDEN_INNER = new Set(['ask', 'decision', 'options', 'option', 'tldr', 'risk']);

function inspectInlineVisualHtml(
  rawHtml: string,
  line: number,
): DocInlineVisualHtml | undefined {
  const withoutComments = rawHtml.replace(/<!--[\s\S]*?-->/g, '').trim();
  if (!withoutComments) return undefined;

  const openTags: string[] = [];
  const openTagRe = /<\s*([a-zA-Z][a-zA-Z0-9-]*)(?=[\s/>])/g;
  let m: RegExpExecArray | null;
  while ((m = openTagRe.exec(withoutComments)) !== null) {
    openTags.push(m[1].toLowerCase());
  }

  for (const tag of openTags) {
    if (FORBIDDEN_VISUAL_TAGS.has(tag)) {
      return {
        line,
        reason: 'forbidden-tag',
        detail: `内联 HTML 包含 <${tag}> 标签`,
      };
    }
  }

  const allTags: string[] = [];
  const allTagRe = /<\/?([a-zA-Z][a-zA-Z0-9-]*)(?=[\s/>])/g;
  while ((m = allTagRe.exec(withoutComments)) !== null) {
    allTags.push(m[1].toLowerCase());
  }

  const lineCount = withoutComments.split(/\r?\n/).length;
  if (lineCount > 10) {
    const hasDisallowedTag =
      allTags.length === 0 || allTags.some((t) => !ALLOWED_HTML_TAGS.has(t));
    if (hasDisallowedTag) {
      return {
        line,
        reason: 'large-html',
        detail: `原始 HTML 块共 ${lineCount} 行（超过 10 行）`,
      };
    }
  }
  return undefined;
}

function getGeneratedReferenceOffsetRange(raw: string): { start: number; end: number } | null {
  const startMarker = '<!-- DOCLOOP:REFERENCE:START -->';
  const endMarker = '<!-- DOCLOOP:REFERENCE:END -->';
  const s = raw.indexOf(startMarker);
  const e = raw.indexOf(endMarker);
  if (s === -1 || e === -1 || e <= s) return null;
  return { start: s, end: e + endMarker.length };
}

export function parseDoc(
  raw: string,
  opts: { id: string; path?: string; vocabulary?: DocloopVocabulary },
): ParsedDoc {
  const vocabulary = opts.vocabulary ?? CORE_VOCABULARY;
  const docPath = opts.path ?? opts.id;
  const tree = docMarkdownProcessor.parse(raw) as Root;
  docMarkdownProcessor.runSync(tree);

  let rawFrontmatter: Record<string, unknown> = {};
  const frontmatterErrors: string[] = [];

  for (const child of tree.children) {
    if (child.type === 'yaml') {
      try {
        const parsed = parseYaml(child.value);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          rawFrontmatter = parsed as Record<string, unknown>;
        } else if (parsed != null) {
          frontmatterErrors.push('Frontmatter must be a YAML mapping object.');
        }
      } catch (err) {
        frontmatterErrors.push(
          `Invalid YAML frontmatter: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      break;
    }
  }

  const schemaResult = docloopSchema.safeParse(rawFrontmatter);
  let frontmatter: DocloopFrontmatter;
  let frontmatterValid = false;
  if (schemaResult.success) {
    frontmatter = schemaResult.data;
    frontmatterValid = frontmatterErrors.length === 0;
  } else {
    for (const issue of schemaResult.error.issues) {
      frontmatterErrors.push(
        `frontmatter.${issue.path.join('.') || 'root'}: ${issue.message}`,
      );
    }
    // Keep strictly typed per-field defaults when full schema fails so one bad field doesn't suppress checks on others (e.g. retires)
    const fallbackStatus = docloopSchema.shape.status.safeParse(rawFrontmatter.status);
    const fallbackKind = docloopSchema.shape.kind.safeParse(rawFrontmatter.kind);
    const fallbackRetires = docloopSchema.shape.retires.safeParse(rawFrontmatter.retires);
    const fallbackCode = docloopSchema.shape.code.safeParse(rawFrontmatter.code);
    const fallbackSupersedes = docloopSchema.shape.supersedes.safeParse(rawFrontmatter.supersedes);
    const fallbackUpdated = docloopSchema.shape.updated.safeParse(rawFrontmatter.updated);
    frontmatter = {
      status: fallbackStatus.success ? fallbackStatus.data : 'stable',
      kind: fallbackKind.success ? fallbackKind.data : undefined,
      retires: fallbackRetires.success ? fallbackRetires.data : undefined,
      code: fallbackCode.success ? fallbackCode.data : undefined,
      supersedes: fallbackSupersedes.success ? fallbackSupersedes.data : undefined,
      updated: fallbackUpdated.success ? fallbackUpdated.data : undefined,
    };
  }

  const slugger = new GithubSlugger();
  const headings: DocHeading[] = [];
  const blocks: DocBlock[] = [];
  const unknownDirectives: DocUnknownDirective[] = [];
  const asks: DocAsk[] = [];
  const optionsGroups: DocOptionsGroup[] = [];
  const decisions: DocDecision[] = [];
  const embeds: DocEmbed[] = [];
  const files: DocFileRef[] = [];
  const codeRefs: DocCodeRef[] = [];
  const agentBlocks: DocAgentBlock[] = [];
  const inlineVisualHtml: DocInlineVisualHtml[] = [];
  const anchors = new Set<string>();
  const anchorSections = new Map<string, string>();
  const headingSpans: Array<{ depth: number; slug: string; startOffset: number }> = [];
  const links: string[] = [];
  let hasMermaid = false;
  const generatedRefRange = getGeneratedReferenceOffsetRange(raw);

  const firstBodyNode = tree.children.find((n) => n.type !== 'yaml');
  const startsWithTldr =
    Boolean(firstBodyNode) &&
    isDirectiveNode(firstBodyNode) &&
    firstBodyNode.type === 'containerDirective' &&
    firstBodyNode.name === 'tldr';

  visit(tree, (node) => {
    if (node.type === 'heading') {
      const h = node as Heading;
      const text = toString(h).trim();
      const slugSource = collectHeadingSlugText(h).trim();
      const slug = slugger.slug(slugSource || text);
      const line = h.position?.start?.line ?? 1;
      const startOffset = h.position?.start?.offset;
      headings.push({ depth: h.depth, slug, text, line });
      anchors.add(slug);
      if (startOffset !== undefined) {
        headingSpans.push({ depth: h.depth, slug, startOffset });
      }
      return;
    }

    if (node.type === 'code') {
      const code = node as Code;
      if (code.lang === 'mermaid') {
        hasMermaid = true;
      }
      return;
    }

    if (node.type === 'html') {
      const startOff = node.position?.start?.offset;
      const inGeneratedRef =
        generatedRefRange !== null &&
        startOff !== undefined &&
        startOff >= generatedRefRange.start &&
        startOff <= generatedRefRange.end;
      if (!inGeneratedRef) {
        const htmlText = typeof (node as { value?: unknown }).value === 'string'
          ? (node as { value: string }).value
          : '';
        const found = inspectInlineVisualHtml(htmlText, node.position?.start?.line ?? 1);
        if (found) inlineVisualHtml.push(found);
      }
      return;
    }

    if (node.type === 'link') {
      if (typeof node.url === 'string') {
        links.push(node.url);
      }
      return;
    }

    if (!isDirectiveNode(node) || node.type === 'textDirective') return;
    if (!vocabulary.byName.has(node.name)) {
      if (!STARLIGHT_ASIDE_NAMES.has(node.name)) {
        unknownDirectives.push({
          name: node.name,
          nodeType: node.type,
          line: node.position?.start?.line ?? 1,
        });
      }
      return;
    }

    const line = node.position?.start?.line ?? 1;
    const attrs = { ...(node.attributes ?? {}) };
    const { label, bodyChildren } = extractDirectiveLabel(node);

    blocks.push({
      kind: node.name,
      nodeType: node.type,
      label,
      attrs,
      line,
    });

    if (node.name === 'ask') {
      const id = typeof attrs.id === 'string' && attrs.id.trim() ? attrs.id.trim() : undefined;
      if (id) {
        anchors.add(id);
        const startOffset = (node as { position?: { start?: { offset?: number }; end?: { offset?: number } } }).position?.start?.offset;
        const endOffset = (node as { position?: { start?: { offset?: number }; end?: { offset?: number } } }).position?.end?.offset;
        if (startOffset !== undefined && endOffset !== undefined && !anchorSections.has(id)) {
          anchorSections.set(id, capSectionSnapshot(raw.slice(startOffset, endOffset).trimEnd()));
        }
      }
      asks.push({
        id,
        question: label,
        line,
        options: parseAskOptions(bodyChildren),
      });
    } else if (node.name === 'options') {
      const options: DocOptionItem[] = [];
      for (const child of bodyChildren) {
        visit(child, (inner) => {
          if (!isDirectiveNode(inner) || inner.type !== 'containerDirective' || inner.name !== 'option') {
            return;
          }
          const innerAttrs = inner.attributes ?? {};
          const chosenVal = innerAttrs.chosen;
          const chosen =
            chosenVal !== undefined &&
            chosenVal !== null &&
            String(chosenVal).trim().toLowerCase() !== 'false';
          const { label: optTitle, bodyChildren: optBody } = extractDirectiveLabel(inner);
          const bodyText = optBody
            .map((c) => toString(c))
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim();
          options.push({
            title: optTitle,
            chosen,
            bodyText,
            line: inner.position?.start?.line ?? line,
          });
        });
      }
      optionsGroups.push({
        title: label,
        line,
        options,
        hasChosen: options.some((o) => o.chosen),
      });
    } else if (node.name === 'decision') {
      const id = typeof attrs.id === 'string' && attrs.id.trim() ? attrs.id.trim() : undefined;
      if (id) {
        anchors.add(id);
        const startOffset = (node as { position?: { start?: { offset?: number }; end?: { offset?: number } } }).position?.start?.offset;
        const endOffset = (node as { position?: { start?: { offset?: number }; end?: { offset?: number } } }).position?.end?.offset;
        if (startOffset !== undefined && endOffset !== undefined && !anchorSections.has(id)) {
          anchorSections.set(id, capSectionSnapshot(raw.slice(startOffset, endOffset).trimEnd()));
        }
      }
      decisions.push({
        id,
        title: label,
        status: typeof attrs.status === 'string' && attrs.status.trim() ? attrs.status.trim() : 'proposed',
        supersedes:
          typeof attrs.supersedes === 'string' && attrs.supersedes.trim()
            ? attrs.supersedes.trim()
            : undefined,
        line,
      });
    } else if (node.name === 'embed') {
      const src = typeof attrs.src === 'string' && attrs.src.trim() ? attrs.src.trim() : undefined;
      const rawHeight = typeof attrs.height === 'string' ? Number(attrs.height) : undefined;
      const height = rawHeight && Number.isFinite(rawHeight) && rawHeight > 0 ? rawHeight : undefined;
      embeds.push({
        summary: label,
        src,
        height,
        line,
      });
    } else if (node.name === 'files') {
      files.push(...parseFilesList(bodyChildren, line));
    } else if (node.name === 'code') {
      codeRefs.push({
        caption: label,
        src: typeof attrs.src === 'string' && attrs.src.trim() ? attrs.src.trim() : undefined,
        region: typeof attrs.region === 'string' && attrs.region.trim() ? attrs.region.trim() : undefined,
        lines: typeof attrs.lines === 'string' && attrs.lines.trim() ? attrs.lines.trim() : undefined,
        lang: typeof attrs.lang === 'string' && attrs.lang.trim() ? attrs.lang.trim() : undefined,
        line,
      });
    } else if (node.name === 'agent') {
      const nestedAgentLines: number[] = [];
      const hiddenDecisionDirectives: Array<{ kind: string; line: number }> = [];
      for (const child of bodyChildren) {
        visit(child, (innerNode) => {
          if (!isDirectiveNode(innerNode) || innerNode.type === 'textDirective') return;
          const innerLine = innerNode.position?.start?.line ?? line;
          if (innerNode.name === 'agent') {
            nestedAgentLines.push(innerLine);
          } else if (AGENT_FORBIDDEN_INNER.has(innerNode.name)) {
            hiddenDecisionDirectives.push({ kind: innerNode.name, line: innerLine });
          }
        });
      }
      agentBlocks.push({
        label,
        line,
        nestedAgentLines,
        hiddenDecisionDirectives,
      });
    }
  });

  for (let i = 0; i < headingSpans.length; i++) {
    const cur = headingSpans[i];
    let endOffset = raw.length;
    for (let j = i + 1; j < headingSpans.length; j++) {
      if (headingSpans[j].depth <= cur.depth) {
        endOffset = headingSpans[j].startOffset;
        break;
      }
    }
    if (!anchorSections.has(cur.slug)) {
      anchorSections.set(
        cur.slug,
        capSectionSnapshot(raw.slice(cur.startOffset, endOffset).trimEnd()),
      );
    }
  }

  return {
    id: opts.id,
    path: docPath,
    raw,
    rawFrontmatter,
    frontmatter,
    frontmatterValid,
    frontmatterErrors,
    headings,
    blocks,
    unknownDirectives,
    asks,
    optionsGroups,
    decisions,
    embeds,
    files,
    codeRefs,
    agentBlocks,
    inlineVisualHtml,
    anchorSections,
    anchors,
    startsWithTldr,
    hasMermaid,
    links,
  };
}

/**
 * Single shared extractor for anchored markdown section source (used by middleware, foldFeedback, and CLI).
 */
export function extractAnchorSections(raw: string): Map<string, string> {
  return parseDoc(raw, { id: 'section-extract' }).anchorSections;
}

export function extractAnchorSection(raw: string, anchor: string): string | undefined {
  return extractAnchorSections(raw).get(anchor);
}
