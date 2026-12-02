import path from 'node:path';
import picomatch from 'picomatch';
import type { LoadedDoc, LoadedProject } from './project.js';
import type { DocloopRepoConfig } from './remark.js';
import { resolveCodeSnippetSync } from './code-ref.js';
import type { DocloopBuildMode } from './loaders.js';

const KIND_ORDER = ['architecture', 'decision', 'guide', 'retro', 'reference', 'other'] as const;
type IndexKind = (typeof KIND_ORDER)[number];

const KIND_LABELS: Record<IndexKind, string> = {
  architecture: 'architecture（架构）',
  decision: 'decision（决策）',
  guide: 'guide（指南）',
  retro: 'retro（复盘）',
  reference: 'reference（参考）',
  other: 'other（其他）',
};

function normalizeIndexKind(kind: string | undefined): IndexKind {
  switch (kind) {
    case 'architecture':
    case 'decision':
    case 'guide':
    case 'retro':
    case 'reference':
      return kind;
    default:
      return 'other';
  }
}

function formatDocSourceLoc(
  item: LoadedDoc,
  repoRoot: string,
  repo?: DocloopRepoConfig,
): string {
  const relPath = path.relative(repoRoot, item.filePath).replace(/\\/g, '/');
  if (repo?.url) {
    const base = repo.url.replace(/\/+$/, '');
    const branch = repo.branch ?? 'main';
    return `${base}/blob/${branch}/${relPath}`;
  }
  return relPath;
}

function formatDocIndexLine(
  item: LoadedDoc,
  repoRoot: string,
  repo?: DocloopRepoConfig,
): string {
  const title = String(item.doc.rawFrontmatter.title ?? item.doc.id).replace(/\s+/g, ' ').trim();
  const description = item.doc.rawFrontmatter.description
    ? String(item.doc.rawFrontmatter.description).replace(/\s+/g, ' ').trim()
    : '—';
  const sourceLoc = formatDocSourceLoc(item, repoRoot, repo);
  const status = item.doc.frontmatter.status;
  const decisions =
    item.doc.decisions
      .map((d) => (d.id ? `#${d.id}` : '(missing-id)'))
      .join(', ') || 'none';
  const codeGlobs = (item.doc.frontmatter.code ?? []).join(', ') || 'none';
  return `- ${title} — ${description} — ${sourceLoc} — status:${status} — decisions:${decisions} — code:${codeGlobs}`;
}

export function buildLlmsIndexMarkdown(
  project: LoadedProject,
  mode: DocloopBuildMode = 'production',
  repo?: DocloopRepoConfig,
): string {
  const lines: string[] = [
    '# docloop 文档上下文索引（/llms.txt）',
    '',
    '> 仅索引不内联全文；Agent 可按路径直读原始 `.md` 源码或使用 `npx docloop context --for <file>` 精确召回。',
    '',
  ];

  const stableDocs = project.docs.filter(
    (d) => d.doc.frontmatter.status !== 'draft' && d.doc.frontmatter.status !== 'aligned',
  );
  const draftDocs = project.docs.filter(
    (d) => d.doc.frontmatter.status === 'draft' || d.doc.frontmatter.status === 'aligned',
  );

  for (const kind of KIND_ORDER) {
    const bucket = stableDocs.filter((d) => normalizeIndexKind(d.doc.frontmatter.kind) === kind);
    if (bucket.length === 0) continue;
    lines.push(`## ${KIND_LABELS[kind]}`);
    lines.push('');
    for (const item of bucket) {
      lines.push(formatDocIndexLine(item, project.repoRoot, repo));
    }
    lines.push('');
  }

  if (mode === 'preview' && draftDocs.length > 0) {
    lines.push('## 草稿区（未定稿）');
    lines.push('');
    for (const item of draftDocs) {
      lines.push(formatDocIndexLine(item, project.repoRoot, repo));
    }
    lines.push('');
  }

  return `${lines.join('\n').trimEnd()}\n`;
}

export interface ContextFileMatch {
  docId: string;
  title: string;
  status: string;
  kind?: string;
  docPath: string;
  matchedByCodeGlobs: string[];
  matchedByCodeDirectives: Array<{
    caption: string;
    region?: string;
    lines?: string;
    line: number;
  }>;
}

export interface ContextRetiresWarning {
  docId: string;
  status: string;
  pattern: string;
  docPath: string;
  message: string;
}

export interface ContextQueryResult {
  file: string;
  matches: ContextFileMatch[];
  retiresWarnings: ContextRetiresWarning[];
}

export function normalizeRepoRelativeFile(
  repoRoot: string,
  inputPath: string,
  cwd: string = repoRoot,
): string {
  const trimmed = inputPath.trim();
  const absRepo = path.resolve(repoRoot);
  if (path.isAbsolute(trimmed)) {
    const rel = path.relative(absRepo, trimmed).replace(/\\/g, '/');
    return rel.replace(/^\.\//, '');
  }
  const fromCwd = path.resolve(cwd, trimmed);
  const relFromRepo = path.relative(absRepo, fromCwd).replace(/\\/g, '/');
  if (!relFromRepo.startsWith('..') && !path.isAbsolute(relFromRepo)) {
    return relFromRepo.replace(/^\.\//, '');
  }
  return trimmed.replace(/\\/g, '/').replace(/^\/+|^\.\//g, '');
}

export function queryContextForFile(
  project: LoadedProject,
  rawFilePath: string,
  cwd: string = project.repoRoot,
): ContextQueryResult {
  const relFile = normalizeRepoRelativeFile(project.repoRoot, rawFilePath, cwd);
  const matches: ContextFileMatch[] = [];
  const retiresWarnings: ContextRetiresWarning[] = [];

  for (const item of project.docs) {
    const doc = item.doc;
    const docRelPath = path.relative(project.repoRoot, item.filePath).replace(/\\/g, '/');
    const matchedGlobs: string[] = [];

    for (const rawPattern of doc.frontmatter.code ?? []) {
      const clean = rawPattern.replace(/^\/+/, '').trim();
      if (!clean) continue;
      try {
        if (picomatch.isMatch(relFile, clean, { dot: true })) {
          matchedGlobs.push(rawPattern);
        }
      } catch {
        // ignore invalid glob
      }
    }

    const matchedDirectives: ContextFileMatch['matchedByCodeDirectives'] = [];
    for (const ref of doc.codeRefs) {
      if (!ref.src) continue;
      const resolved = resolveCodeSnippetSync(project.repoRoot, {
        src: ref.src,
        region: ref.region,
        lines: ref.lines,
        lang: ref.lang,
      });
      const candidateRel = resolved.relPath ?? ref.src.replace(/\\/g, '/').replace(/^\/+|^\.\//g, '');
      if (candidateRel === relFile) {
        matchedDirectives.push({
          caption: ref.caption,
          region: ref.region,
          lines: ref.lines,
          line: ref.line,
        });
      }
    }

    if (matchedGlobs.length > 0 || matchedDirectives.length > 0) {
      matches.push({
        docId: doc.id,
        title: String(doc.rawFrontmatter.title ?? doc.id),
        status: doc.frontmatter.status,
        kind: doc.frontmatter.kind,
        docPath: docRelPath,
        matchedByCodeGlobs: matchedGlobs,
        matchedByCodeDirectives: matchedDirectives,
      });
    }

    for (const rawPattern of doc.frontmatter.retires ?? []) {
      const clean = rawPattern.replace(/^\/+/, '').trim();
      if (!clean) continue;
      try {
        if (picomatch.isMatch(relFile, clean, { dot: true })) {
          retiresWarnings.push({
            docId: doc.id,
            status: doc.frontmatter.status,
            pattern: rawPattern,
            docPath: docRelPath,
            message: `文件 "${relFile}" 命中 ${doc.id}（${doc.frontmatter.status}）的 retires 待淘汰路径 "${rawPattern}"，请勿继续向该旧代码追加逻辑。`,
          });
        }
      } catch {
        // ignore invalid glob
      }
    }
  }

  return {
    file: relFile,
    matches,
    retiresWarnings,
  };
}
