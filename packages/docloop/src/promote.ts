import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { visit } from 'unist-util-visit';
import type { Content, Definition, Link, Root } from 'mdast';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { checkProject } from './check.js';
import { docMarkdownProcessor, parseDoc } from './doc-model.js';
import {
  assertSafePathWithinRoot,
  normalizeDocId,
  readDocFeedback,
  resolveFeedbackLogPath,
  withDocloopLock,
} from './feedback.js';
import { docHrefFromId, loadProject } from './project.js';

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
  delete parsed.draft;
  parsed.status = 'stable';
  parsed.updated = todayIso;
  const serialized = stringifyYaml(parsed).trimEnd();
  const rest = raw.slice(match[0].length);
  return `---\n${serialized}\n---${match[2]}${rest}`;
}

function splitUrlSuffix(url: string): { pathPart: string; suffix: string } {
  const idx = url.search(/[?#]/);
  if (idx === -1) return { pathPart: url, suffix: '' };
  return { pathPart: url.slice(0, idx), suffix: url.slice(idx) };
}

function matchesDocTarget(
  urlPath: string,
  fromDocId: string,
  sourceDocId: string,
): boolean {
  if (!urlPath || /^[a-z][a-z0-9+.-]*:/i.test(urlPath) || urlPath.startsWith('//')) {
    return false;
  }
  if (urlPath.startsWith('/')) {
    const normalized = normalizeDocId(urlPath);
    return normalized === fromDocId;
  }
  // Relative markdown link from sourceDocId directory
  const baseDir = path.posix.dirname(sourceDocId === 'index' ? '' : sourceDocId);
  const resolved = path.posix.normalize(
    baseDir && baseDir !== '.' ? `${baseDir}/${urlPath}` : urlPath,
  );
  return normalizeDocId(resolved) === fromDocId;
}

/**
 * Rewrites markdown links, reference definitions, and ::embed src attributes using the
 * remark AST + exact source offsets so fenced code blocks and inline code are never altered.
 */
export function rewriteDocLinksAst(
  content: string,
  fromId: string,
  toId: string,
  sourceDocId: string,
  targetCustomSlug?: string,
): string {
  const tree = docMarkdownProcessor.parse(content) as Root;
  docMarkdownProcessor.runSync(tree);

  const edits: Array<{ start: number; end: number; replacement: string }> = [];
  const toHref = docHrefFromId(toId, targetCustomSlug);
  const oldEmbedPrefix = `/embeds/${fromId}/`;
  const newEmbedPrefix = `/embeds/${toId}/`;

  visit(tree, (node) => {
    if (node.type === 'link' || node.type === 'definition') {
      const linkNode = node as Link | Definition;
      const url = linkNode.url;
      const startOffset = linkNode.position?.start?.offset;
      const endOffset = linkNode.position?.end?.offset;
      if (!url || startOffset === undefined || endOffset === undefined) return;
      const { pathPart, suffix } = splitUrlSuffix(url);
      if (!matchesDocTarget(pathPart, fromId, sourceDocId)) return;

      const slice = content.slice(startOffset, endOffset);
      const newUrl =
        toHref === '/' ? `/${suffix}` : `${toHref.replace(/\/$/, '')}${pathPart.endsWith('/') || !suffix ? '/' : ''}${suffix}`;
      const sep = linkNode.type === 'link' ? slice.lastIndexOf('](') : slice.indexOf(':');
      const pos = sep !== -1 ? slice.indexOf(url, sep) : slice.lastIndexOf(url);
      if (pos !== -1) {
        edits.push({
          start: startOffset + pos,
          end: startOffset + pos + url.length,
          replacement: newUrl,
        });
      }
      return;
    }

    if (
      node.type === 'leafDirective' &&
      (node as Content & { name?: string }).name === 'embed'
    ) {
      const dirNode = node as Content & {
        attributes?: Record<string, string | null | undefined>;
      };
      const src = dirNode.attributes?.src;
      const startOffset = dirNode.position?.start?.offset;
      const endOffset = dirNode.position?.end?.offset;
      if (!src || !src.startsWith(oldEmbedPrefix) || startOffset === undefined || endOffset === undefined) return;
      const slice = content.slice(startOffset, endOffset);
      const newSrc = `${newEmbedPrefix}${src.slice(oldEmbedPrefix.length)}`;
      const attrStart = slice.lastIndexOf('{');
      const pos = attrStart !== -1 ? slice.indexOf(src, attrStart) : slice.lastIndexOf(src);
      if (pos !== -1) {
        edits.push({
          start: startOffset + pos,
          end: startOffset + pos + src.length,
          replacement: newSrc,
        });
      }
    }
  });

  if (edits.length === 0) return content;
  edits.sort((a, b) => b.start - a.start);
  let result = content;
  for (const edit of edits) {
    result = result.slice(0, edit.start) + edit.replacement + result.slice(edit.end);
  }
  return result;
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
  toSlugInput?: string,
  now: Date = new Date(),
): Promise<PromoteResult> {
  const resolvedSite = path.resolve(siteRootInput);
  const lockRoot = path.join(resolvedSite, '.docloop');

  return withDocloopLock(lockRoot, async () => {
    const project = await loadProject(resolvedSite);
    const fromId = normalizeDocId(fromDocInput);
    const hasDestination = Boolean(toSlugInput && toSlugInput.trim().length > 0);
    const toId = hasDestination ? normalizeDocId(toSlugInput!) : fromId;

    if (hasDestination && (!toId || toId.split('/').some((s) => s === '..' || s === '.' || !s))) {
      throw new Error(`Invalid --to target slug: "${toSlugInput}"`);
    }
    const moving = hasDestination && toId !== fromId;

    const source = project.docsById.get(fromId);
    if (!source) {
      throw new Error(`Document "${fromId}" not found under ${project.docsDir}`);
    }

    // Re-read feedback inside the lock to avoid race with concurrent feedback POST
    const latestFeedback = await readDocFeedback(
      project.feedbackDir,
      fromId,
      source.doc.anchors,
    );

    if (latestFeedback.errors.length > 0) {
      throw new Error(
        `Cannot promote "${fromId}": feedback log contains malformed line(s) (${latestFeedback.errors[0]}). Fix or preserve the log before promoting.`,
      );
    }

    // Gate 1: No pending feedback
    if (latestFeedback.pending.length > 0) {
      const ids = latestFeedback.pending.map((p) => p.id).join(', ');
      throw new Error(
        `Cannot promote "${fromId}": ${latestFeedback.pending.length} pending feedback item(s) remain (${ids}). Resolve them first with "docloop resolve <id>".`,
      );
    }

    // Gate 2: No :::ask blocks
    if (source.doc.asks.length > 0) {
      throw new Error(
        `Cannot promote "${fromId}": ${source.doc.asks.length} :::ask block(s) still exist. Convert answered asks into :::decision blocks first.`,
      );
    }

    const todayIso = now.toISOString().slice(0, 10);
    let updatedContent = updateFrontmatterForPromote(source.doc.raw, todayIso);
    const customSlug =
      typeof source.doc.rawFrontmatter.slug === 'string'
        ? source.doc.rawFrontmatter.slug
        : undefined;

    if (!moving) {
      await assertSafePathWithinRoot(project.docsDir, source.filePath);
      const simulatedParsed = parseDoc(updatedContent, {
        id: fromId,
        path: source.filePath,
        vocabulary: project.vocabulary,
      });
      const simulatedDocs = project.docs.map((d) =>
        d.doc.id === fromId ? { ...d, doc: simulatedParsed } : d,
      );
      const simulatedProject = {
        ...project,
        docs: simulatedDocs,
        docsById: new Map(simulatedDocs.map((d) => [d.doc.id, d])),
      };
      const simulatedCheck = await checkProject(simulatedProject, now);
      const blockingErrors = simulatedCheck.issues.filter(
        (i) => i.severity === 'error' && i.doc === fromId,
      );
      if (blockingErrors.length > 0) {
        throw new Error(
          `Cannot promote "${fromId}": post-promote check failed: ${blockingErrors.map((e) => `[${e.rule}] ${e.message}`).join('; ')}`,
        );
      }

      await fs.writeFile(source.filePath, updatedContent, 'utf8');

      const logPath = resolveFeedbackLogPath(project.feedbackDir, fromId);
      let deletedFeedbackLog = false;
      try {
        await assertSafePathWithinRoot(project.feedbackDir, logPath);
        await fs.unlink(logPath);
        await removeEmptyParents(path.dirname(logPath), project.feedbackDir);
        deletedFeedbackLog = true;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      }

      const warnings: string[] = [];
      const embedSources = source.doc.embeds.map((e) => e.src).filter((s): s is string => Boolean(s));
      const sameEmbedDir = path.join(project.publicDir, 'embeds', fromId);
      const hasEmbedFiles = fsSync.existsSync(sameEmbedDir);
      if (embedSources.length > 0 || hasEmbedFiles) {
        const listStr =
          embedSources.length > 0 ? embedSources.join(', ') : `public/embeds/${fromId}/`;
        warnings.push(
          `该文档关联了交互画布（embeds: ${listStr}）。若仅为草稿推演用的一次性演示，升格为 stable 后建议确认保留或手动删除并移除对应 ::embed 引用。`,
        );
      }

      return {
        fromId,
        toId: fromId,
        fromPath: source.filePath,
        toPath: source.filePath,
        movedEmbedDir: false,
        rewrittenDocs: [],
        deletedFeedbackLog,
        warnings,
      };
    }

    const ext = path.extname(source.filePath) || '.md';
    const targetPath = path.resolve(project.docsDir, `${toId}${ext}`);
    await assertSafePathWithinRoot(project.docsDir, targetPath);
    await assertSafePathWithinRoot(project.docsDir, source.filePath);

    try {
      await fs.lstat(targetPath);
      throw new Error(`Target document already exists: ${targetPath}`);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }

    const fromEmbedDir = path.join(project.publicDir, 'embeds', fromId);
    const toEmbedDir = path.join(project.publicDir, 'embeds', toId);
    let hasEmbedDir = false;
    try {
      await assertSafePathWithinRoot(project.publicDir, fromEmbedDir);
      const stat = await fs.lstat(fromEmbedDir);
      if (stat.isSymbolicLink()) {
        throw new Error(`Refusing to move symlinked embed directory: ${fromEmbedDir}`);
      }
      if (stat.isDirectory()) {
        hasEmbedDir = true;
        await assertSafePathWithinRoot(project.publicDir, toEmbedDir);
        try {
          await fs.lstat(toEmbedDir);
          throw new Error(`Target embed directory already exists: ${toEmbedDir}`);
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
        }
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }

    updatedContent = rewriteDocLinksAst(updatedContent, fromId, toId, fromId, customSlug);

    // Gate 3: Simulate post-promote check (status: stable) before mutating disk (enforces D5 retires, embeds, decisions)
    const simulatedParsed = parseDoc(updatedContent, {
      id: toId,
      path: targetPath,
      vocabulary: project.vocabulary,
    });
    const simulatedDocs = project.docs.map((d) =>
      d.doc.id === fromId
        ? { ...d, doc: simulatedParsed, filePath: targetPath }
        : d,
    );
    const simulatedProject = {
      ...project,
      docs: simulatedDocs,
      docsById: new Map(simulatedDocs.map((d) => [d.doc.id, d])),
    };
    const simulatedCheck = await checkProject(simulatedProject, now);
    const blockingErrors = simulatedCheck.issues.filter(
      (i) => i.severity === 'error' && i.doc === toId,
    );
    if (blockingErrors.length > 0) {
      // Allow embed/missing-file ONLY when the exact referenced file exists under fromEmbedDir and will be moved
      const movableEmbedFiles = new Set<string>();
      if (hasEmbedDir) {
        const prefix = `/embeds/${toId}/`;
        for (const emb of simulatedParsed.embeds) {
          if (!emb.src || !emb.src.startsWith(prefix)) continue;
          const relPart = emb.src.split(/[?#]/)[0].slice(prefix.length);
          const candidateOldFile = path.resolve(fromEmbedDir, relPart);
          try {
            await assertSafePathWithinRoot(fromEmbedDir, candidateOldFile);
            const st = await fs.stat(candidateOldFile);
            if (st.isFile()) {
              movableEmbedFiles.add(`public/embeds/${toId}/${relPart}`);
            }
          } catch {
            // missing under fromEmbedDir -> keep blocking error
          }
        }
      }
      const realBlockers = blockingErrors.filter((err) => {
        if (err.rule === 'embed/missing-file' && hasEmbedDir) {
          for (const movable of movableEmbedFiles) {
            if (err.message.endsWith(movable)) return false;
          }
        }
        return true;
      });
      if (realBlockers.length > 0) {
        throw new Error(
          `Cannot promote "${fromId}": post-promote check failed: ${realBlockers.map((e) => `[${e.rule}] ${e.message}`).join('; ')}`,
        );
      }
    }

    // Track mutations for rollback if any later I/O step fails
    const originalOtherDocs = new Map<string, string>();
    let wroteTarget = false;
    let unlinkedSource = false;
    let movedEmbedDir = false;

    try {
      // 1. Exclusive create target file
      await fs.mkdir(path.dirname(targetPath), { recursive: true });
      await assertSafePathWithinRoot(project.docsDir, targetPath);
      const flags = fsSync.constants.O_WRONLY | fsSync.constants.O_CREAT | fsSync.constants.O_EXCL | fsSync.constants.O_NOFOLLOW;
      const handle = await fs.open(targetPath, flags, 0o644);
      try {
        await handle.writeFile(updatedContent, 'utf8');
      } finally {
        await handle.close();
      }
      wroteTarget = true;

      // 2. Move embed dir before removing source
      if (hasEmbedDir) {
        await fs.mkdir(path.dirname(toEmbedDir), { recursive: true });
        await assertSafePathWithinRoot(project.publicDir, toEmbedDir);
        await fs.rename(fromEmbedDir, toEmbedDir);
        movedEmbedDir = true;
      }

      // 3. Rewrite links in other docs (backup originals first for rollback)
      const rewrittenDocs: string[] = [];
      for (const other of project.docs) {
        if (other.doc.id === fromId) continue;
        const rewritten = rewriteDocLinksAst(
          other.doc.raw,
          fromId,
          toId,
          other.doc.id,
          customSlug,
        );
        if (rewritten !== other.doc.raw) {
          await assertSafePathWithinRoot(project.docsDir, other.filePath);
          originalOtherDocs.set(other.filePath, other.doc.raw);
          await fs.writeFile(other.filePath, rewritten, 'utf8');
          rewrittenDocs.push(other.doc.id);
        }
      }

      // 4. Remove source doc
      await fs.unlink(source.filePath);
      unlinkedSource = true;
      await removeEmptyParents(path.dirname(source.filePath), project.docsDir);
      if (movedEmbedDir) {
        await removeEmptyParents(path.dirname(fromEmbedDir), path.join(project.publicDir, 'embeds'));
      }

      // 5. Delete feedback log (history stays in git)
      const logPath = resolveFeedbackLogPath(project.feedbackDir, fromId);
      let deletedFeedbackLog = false;
      try {
        await assertSafePathWithinRoot(project.feedbackDir, logPath);
        await fs.unlink(logPath);
        await removeEmptyParents(path.dirname(logPath), project.feedbackDir);
        deletedFeedbackLog = true;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      }

      const warnings: string[] = [];
      const embedSources = source.doc.embeds
        .map((e) => e.src?.replace(`/embeds/${fromId}/`, `/embeds/${toId}/`))
        .filter((s): s is string => Boolean(s));
      if (embedSources.length > 0 || movedEmbedDir) {
        const listStr =
          embedSources.length > 0 ? embedSources.join(', ') : `public/embeds/${toId}/`;
        warnings.push(
          `该文档关联了交互画布（embeds: ${listStr}）。若仅为草稿推演用的一次性演示，归档为 stable 后建议确认保留或手动删除并移除对应 ::embed 引用。`,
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
    } catch (err) {
      // Best-effort rollback in reverse order
      for (const [filePath, origRaw] of originalOtherDocs.entries()) {
        await fs.writeFile(filePath, origRaw, 'utf8').catch(() => {});
      }
      if (movedEmbedDir) {
        await fs.mkdir(path.dirname(fromEmbedDir), { recursive: true }).catch(() => {});
        await fs.rename(toEmbedDir, fromEmbedDir).catch(() => {});
      }
      if (unlinkedSource) {
        await fs.mkdir(path.dirname(source.filePath), { recursive: true }).catch(() => {});
        await fs.writeFile(source.filePath, source.doc.raw, 'utf8').catch(() => {});
      }
      if (wroteTarget) {
        await fs.unlink(targetPath).catch(() => {});
      }
      throw err;
    }
  });
}
