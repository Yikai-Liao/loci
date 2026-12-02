import fs from 'node:fs/promises';
import path from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { loadProject } from './project.js';
import { normalizeDocId, resolveFeedbackLogPath } from './feedback.js';

export interface PromoteResult {
  fromId: string;
  toId: string;
  fromPath: string;
  toPath: string;
  movedEmbedDir: boolean;
  rewrittenDocs: string[];
  deletedFeedbackLog: boolean;
  warnings: string[];
}

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)/;

function updateFrontmatterForPromote(raw: string, todayIso: string): string {
  const match = raw.match(FRONTMATTER_RE);
  if (!match) {
    const fm = stringifyYaml({ status: 'stable', updated: todayIso }).trimEnd();
    return `---\n${fm}\n---\n\n${raw}`;
  }
  const parsed = (parseYaml(match[1]) as Record<string, unknown>) ?? {};
  parsed.status = 'stable';
  parsed.updated = todayIso;
  const serialized = stringifyYaml(parsed).trimEnd();
  const rest = raw.slice(match[0].length);
  return `---\n${serialized}\n---${match[2]}${rest}`;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function rewriteDocLinks(content: string, fromId: string, toId: string): string {
  const escapedFrom = escapeRegExp(fromId);
  let next = content;

  // Rewrite /embeds/<fromId>/... -> /embeds/<toId>/...
  next = next.replace(
    new RegExp(`(/embeds/)${escapedFrom}(/)`, 'g'),
    `$1${toId}$2`,
  );

  // Rewrite markdown link targets & HTML hrefs pointing to /<fromId> or /<fromId>/ (with optional #anchor)
  // Handles: ](/drafts/foo), ](/drafts/foo/), ](/drafts/foo#bar), href="/drafts/foo/"
  next = next.replace(
    new RegExp(`(\\]\\(|href=["'])/${escapedFrom}(/?(?:#[^)\\s"']*)?)([)\\s"'])`, 'g'),
    `$1/${toId}$2$3`,
  );

  return next;
}

async function removeEmptyParents(dir: string, stopAt: string): Promise<void> {
  let current = path.resolve(dir);
  const boundary = path.resolve(stopAt);
  while (current !== boundary && current.startsWith(boundary + path.sep)) {
    const entries = await fs.readdir(current);
    if (entries.length > 0) break;
    await fs.rmdir(current);
    current = path.dirname(current);
  }
}

export async function promoteDoc(
  siteRootInput: string,
  fromDocInput: string,
  toSlugInput: string,
  now: Date = new Date(),
): Promise<PromoteResult> {
  const project = await loadProject(siteRootInput);
  const fromId = normalizeDocId(fromDocInput);
  const toId = normalizeDocId(toSlugInput);

  if (!toId || toId.split('/').some((s) => s === '..' || s === '.' || !s)) {
    throw new Error(`Invalid --to target slug: "${toSlugInput}"`);
  }
  if (fromId === toId) {
    throw new Error(`Source and destination doc ids are identical: "${fromId}"`);
  }
  if (toId === 'drafts' || toId.startsWith('drafts/')) {
    throw new Error(`Target "--to ${toId}" cannot stay inside drafts/.`);
  }

  const source = project.docsById.get(fromId);
  if (!source) {
    throw new Error(`Document "${fromId}" not found under ${project.docsDir}`);
  }

  // Gate 1: No pending feedback
  if (source.feedback.pending.length > 0) {
    const ids = source.feedback.pending.map((p) => p.id).join(', ');
    throw new Error(
      `Cannot promote "${fromId}": ${source.feedback.pending.length} pending feedback item(s) remain (${ids}). Resolve them first with "docloop resolve <id>".`,
    );
  }

  // Gate 2: No :::ask blocks
  if (source.doc.asks.length > 0) {
    throw new Error(
      `Cannot promote "${fromId}": ${source.doc.asks.length} :::ask block(s) still exist. Convert answered asks into :::decision blocks first.`,
    );
  }

  const ext = path.extname(source.filePath) || '.md';
  const targetPath = path.resolve(project.docsDir, `${toId}${ext}`);
  if (!targetPath.startsWith(path.resolve(project.docsDir) + path.sep)) {
    throw new Error(`Target path escapes docs dir: "${targetPath}"`);
  }
  try {
    await fs.access(targetPath);
    throw new Error(`Target document already exists: ${targetPath}`);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }

  const todayIso = now.toISOString().slice(0, 10);
  let updatedContent = updateFrontmatterForPromote(source.doc.raw, todayIso);
  updatedContent = rewriteDocLinks(updatedContent, fromId, toId);

  // Move doc file
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  await fs.writeFile(targetPath, updatedContent, 'utf8');
  await fs.unlink(source.filePath);
  await removeEmptyParents(path.dirname(source.filePath), path.join(project.docsDir, 'drafts'));

  // Move public/embeds/<fromId>/ if it exists
  const fromEmbedDir = path.join(project.publicDir, 'embeds', fromId);
  const toEmbedDir = path.join(project.publicDir, 'embeds', toId);
  let movedEmbedDir = false;
  try {
    const stat = await fs.stat(fromEmbedDir);
    if (stat.isDirectory()) {
      await fs.mkdir(path.dirname(toEmbedDir), { recursive: true });
      await fs.rename(fromEmbedDir, toEmbedDir);
      await removeEmptyParents(path.dirname(fromEmbedDir), path.join(project.publicDir, 'embeds'));
      movedEmbedDir = true;
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }

  // Rewrite links in all other docs
  const rewrittenDocs: string[] = [];
  for (const other of project.docs) {
    if (other.doc.id === fromId) continue;
    const rewritten = rewriteDocLinks(other.doc.raw, fromId, toId);
    if (rewritten !== other.doc.raw) {
      await fs.writeFile(other.filePath, rewritten, 'utf8');
      rewrittenDocs.push(other.doc.id);
    }
  }

  // Delete feedback log (history stays in git)
  const logPath = resolveFeedbackLogPath(project.feedbackDir, fromId);
  let deletedFeedbackLog = false;
  try {
    await fs.unlink(logPath);
    await removeEmptyParents(path.dirname(logPath), project.feedbackDir);
    deletedFeedbackLog = true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }

  const warnings: string[] = [];
  if ((source.doc.frontmatter.retires?.length ?? 0) > 0) {
    warnings.push(
      `该文档声明了 retires (${source.doc.frontmatter.retires!.join(', ')})；请确认已删除残留代码并运行 docloop check。`,
    );
  }

  return {
    fromId,
    toId,
    fromPath: source.filePath,
    toPath: targetPath,
    movedEmbedDir,
    rewrittenDocs,
    deletedFeedbackLog,
    warnings,
  };
}
