import fs from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { glob } from 'tinyglobby';
import { parseDoc, type ParsedDoc } from './doc-model.js';
import {
  listFeedbackDocIds,
  normalizeDocId,
  readDocFeedback,
  type FoldedFeedback,
} from './feedback.js';

export interface LoadedDoc {
  doc: ParsedDoc;
  filePath: string;
  relPath: string;
  isDraftDir: boolean;
  mtimeMs: number;
  feedback: FoldedFeedback & { errors: string[] };
}

export interface LoadedProject {
  siteRoot: string;
  repoRoot: string;
  docsDir: string;
  publicDir: string;
  feedbackDir: string;
  docs: LoadedDoc[];
  docsById: Map<string, LoadedDoc>;
  orphanFeedbackLogs: Array<{ docId: string; feedback: FoldedFeedback & { errors: string[] } }>;
}

const DOC_EXTENSIONS = ['md', 'mdx', 'markdown', 'mdown', 'mkdn', 'mkd', 'mdwn'];

export function findRepoRoot(startDir: string): string {
  try {
    const out = execFileSync('git', ['rev-parse', '--show-toplevel'], {
      cwd: startDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (out) return path.resolve(out);
  } catch {
    // Fallback to cwd / startDir when not inside a git repository
  }
  return path.resolve(startDir);
}

/**
 * Resolves the Starlight site root directory from an optional `--dir` flag or cwd.
 */
export async function resolveSiteRoot(dirOption?: string, cwd = process.cwd()): Promise<string> {
  if (dirOption) {
    return path.resolve(cwd, dirOption);
  }
  const candidates = [
    cwd,
    path.join(cwd, 'docs'),
    path.join(cwd, 'site'),
  ];
  for (const candidate of candidates) {
    try {
      const stat = await fs.stat(path.join(candidate, 'src/content/docs'));
      if (stat.isDirectory()) return path.resolve(candidate);
    } catch {
      // keep probing
    }
  }
  return path.resolve(cwd);
}

export function docIdFromFilePath(filePath: string, docsDir: string): string {
  const rel = path.relative(docsDir, filePath).replace(/\\/g, '/');
  return normalizeDocId(rel);
}

export async function loadProject(siteRootInput: string): Promise<LoadedProject> {
  const siteRoot = path.resolve(siteRootInput);
  const repoRoot = findRepoRoot(siteRoot);
  const docsDir = path.join(siteRoot, 'src/content/docs');
  const publicDir = path.join(siteRoot, 'public');
  const feedbackDir = path.join(siteRoot, '.docloop/feedback');

  let docFiles: string[] = [];
  try {
    const stat = await fs.stat(docsDir);
    if (stat.isDirectory()) {
      docFiles = await glob(`**/[^_]*.{${DOC_EXTENSIONS.join(',')}}`, {
        cwd: docsDir,
        absolute: true,
        onlyFiles: true,
      });
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  docFiles.sort();

  const docs: LoadedDoc[] = [];
  const docsById = new Map<string, LoadedDoc>();

  for (const filePath of docFiles) {
    const [raw, stat] = await Promise.all([
      fs.readFile(filePath, 'utf8'),
      fs.stat(filePath),
    ]);
    const relPath = path.relative(docsDir, filePath).replace(/\\/g, '/');
    const id = docIdFromFilePath(filePath, docsDir);
    const parsed = parseDoc(raw, { id, path: filePath });
    const feedback = await readDocFeedback(feedbackDir, id, parsed.anchors);
    const isDraftDir = id === 'drafts' || id.startsWith('drafts/');
    const loaded: LoadedDoc = {
      doc: parsed,
      filePath,
      relPath,
      isDraftDir,
      mtimeMs: stat.mtimeMs,
      feedback,
    };
    docs.push(loaded);
    docsById.set(id, loaded);
  }

  const allFeedbackDocIds = await listFeedbackDocIds(feedbackDir);
  const orphanFeedbackLogs: LoadedProject['orphanFeedbackLogs'] = [];
  for (const fid of allFeedbackDocIds) {
    if (!docsById.has(fid)) {
      const feedback = await readDocFeedback(feedbackDir, fid, new Set());
      orphanFeedbackLogs.push({ docId: fid, feedback });
    }
  }

  return {
    siteRoot,
    repoRoot,
    docsDir,
    publicDir,
    feedbackDir,
    docs,
    docsById,
    orphanFeedbackLogs,
  };
}
