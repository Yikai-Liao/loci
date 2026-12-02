import fs from 'node:fs/promises';
import path from 'node:path';
import { glob } from 'tinyglobby';
import type { LoadedDoc, LoadedProject } from './project.js';

export type CheckSeverity = 'error' | 'warning';

export interface CheckIssue {
  severity: CheckSeverity;
  rule: string;
  doc: string;
  line?: number;
  message: string;
}

export interface CheckSummary {
  docs: number;
  drafts: number;
  errors: number;
  warnings: number;
  pendingFeedback: number;
  decisions: number;
  legacyRemaining: number;
}

export interface CheckResult {
  issues: CheckIssue[];
  summary: CheckSummary;
}

const VALID_DECISION_STATUSES = new Set(['proposed', 'accepted', 'superseded']);
const STALE_DRAFT_DAYS = 14;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

async function matchRepoGlob(repoRoot: string, pattern: string): Promise<string[]> {
  const clean = pattern.replace(/^\/+/, '');
  if (!clean) return [];
  try {
    return await glob(clean, {
      cwd: repoRoot,
      onlyFiles: true,
      dot: false,
      ignore: ['**/node_modules/**', '**/.git/**'],
    });
  } catch {
    return [];
  }
}

async function pathExistsInRepo(repoRoot: string, relPath: string): Promise<boolean> {
  const clean = relPath.replace(/^\/+/, '');
  if (!clean || clean.includes('\0')) return false;
  const resolved = path.resolve(repoRoot, clean);
  if (resolved !== repoRoot && !resolved.startsWith(repoRoot + path.sep)) return false;
  try {
    await fs.access(resolved);
    return true;
  } catch {
    return false;
  }
}

async function resolvePublicEmbedFile(publicDir: string, src: string): Promise<boolean> {
  const clean = src.split(/[?#]/)[0].replace(/^\/+/, '');
  if (!clean || clean.includes('\0')) return false;
  const resolved = path.resolve(publicDir, clean);
  if (!resolved.startsWith(path.resolve(publicDir) + path.sep)) return false;
  try {
    const stat = await fs.stat(resolved);
    return stat.isFile();
  } catch {
    return false;
  }
}

export async function checkProject(
  project: LoadedProject,
  now: Date = new Date(),
): Promise<CheckResult> {
  const issues: CheckIssue[] = [];
  const decisionIndex = new Map<string, Array<{ doc: string; status: string; line: number }>>();

  let draftsCount = 0;
  let pendingFeedback = 0;
  let totalDecisions = 0;
  let legacyRemaining = 0;

  for (const item of project.docs) {
    const { doc, isDraftDir, feedback } = item;
    const isDraftDoc = isDraftDir || doc.frontmatter.status === 'draft';
    if (isDraftDoc) draftsCount++;
    pendingFeedback += feedback.pending.length;

    // 1. Frontmatter parse / schema errors
    for (const err of doc.frontmatterErrors) {
      issues.push({
        severity: 'error',
        rule: 'frontmatter/schema',
        doc: doc.id,
        line: 1,
        message: err,
      });
    }

    // 2. Feedback JSONL parse errors
    for (const err of feedback.errors) {
      issues.push({
        severity: 'warning',
        rule: 'feedback/jsonl',
        doc: doc.id,
        message: `反馈日志存在格式异常：${err}`,
      });
    }

    // 3. Drafts directory vs status checks
    if (isDraftDir && doc.frontmatter.status === 'stable') {
      issues.push({
        severity: 'error',
        rule: 'lifecycle/draft-status-stable',
        doc: doc.id,
        line: 1,
        message: '草稿区（drafts/）中的文档 status 不能为 stable；请使用 docloop promote 归档移出草稿区。',
      });
    }

    // 4. Drafts must start with :::tldr
    if (isDraftDoc && !doc.startsWithTldr) {
      issues.push({
        severity: 'warning',
        rule: 'draft/tldr-first',
        doc: doc.id,
        line: 1,
        message: '草稿应以 :::tldr 结论块开头，让审阅者在第一屏看到结论与待拍板问题。',
      });
    }

    // 5. Drafts older than 14 days
    if (isDraftDoc) {
      const updatedMs = doc.frontmatter.updated ? doc.frontmatter.updated.getTime() : item.mtimeMs;
      const ageDays = Math.floor((now.getTime() - updatedMs) / MS_PER_DAY);
      if (ageDays > STALE_DRAFT_DAYS) {
        issues.push({
          severity: 'warning',
          rule: 'draft/stale',
          doc: doc.id,
          line: 1,
          message: `草稿已超过 ${ageDays} 天未更新（阈值 ${STALE_DRAFT_DAYS} 天），请推进对齐并 promote 或清理。`,
        });
      }
    }

    // 6. :::ask rules
    const seenAskIds = new Set<string>();
    if (doc.frontmatter.status === 'stable' && doc.asks.length > 0) {
      issues.push({
        severity: 'error',
        rule: 'ask/forbidden-in-stable',
        doc: doc.id,
        line: doc.asks[0].line,
        message: `status=stable 的文档不能保留 :::ask（共 ${doc.asks.length} 处）；请将已回答的 ask 转为 :::decision。`,
      });
    }
    for (const ask of doc.asks) {
      if (!ask.id) {
        issues.push({
          severity: 'error',
          rule: 'ask/missing-id',
          doc: doc.id,
          line: ask.line,
          message: ':::ask 必须提供 {#id} 属性，例如 :::ask[问题]{#db}。',
        });
      } else if (seenAskIds.has(ask.id)) {
        issues.push({
          severity: 'error',
          rule: 'ask/duplicate-id',
          doc: doc.id,
          line: ask.line,
          message: `文档内 :::ask id "#${ask.id}" 重复。`,
        });
      } else {
        seenAskIds.add(ask.id);
      }

      if (!ask.question) {
        issues.push({
          severity: 'error',
          rule: 'ask/missing-question',
          doc: doc.id,
          line: ask.line,
          message: `:::ask${ask.id ? `{#${ask.id}}` : ''} 必须填写方括号问题文本 [问题]。`,
        });
      }

      if (ask.options.length > 4) {
        issues.push({
          severity: 'warning',
          rule: 'ask/too-many-options',
          doc: doc.id,
          line: ask.line,
          message: `:::ask${ask.id ? `{#${ask.id}}` : ''} 有 ${ask.options.length} 个选项，建议不超过 3 个（最多 4 个）以降低评审认知负担。`,
        });
      }
    }

    // 7. :::decision rules (collect for cross-project uniqueness & supersedes check)
    for (const dec of doc.decisions) {
      totalDecisions++;
      if (!dec.id) {
        issues.push({
          severity: 'error',
          rule: 'decision/missing-id',
          doc: doc.id,
          line: dec.line,
          message: ':::decision 必须提供 {#id} 属性。',
        });
      } else {
        const list = decisionIndex.get(dec.id) ?? [];
        list.push({ doc: doc.id, status: dec.status, line: dec.line });
        decisionIndex.set(dec.id, list);
      }

      if (!dec.title) {
        issues.push({
          severity: 'error',
          rule: 'decision/missing-title',
          doc: doc.id,
          line: dec.line,
          message: `:::decision${dec.id ? `{#${dec.id}}` : ''} 必须填写标题 [标题]。`,
        });
      }

      // Check raw status attribute from doc.blocks if invalid value was passed
      const rawBlock = doc.blocks.find(
        (b) => b.kind === 'decision' && b.line === dec.line && b.attrs.id === dec.id,
      );
      const rawStatus = rawBlock?.attrs.status;
      if (rawStatus !== undefined && rawStatus !== null && !VALID_DECISION_STATUSES.has(rawStatus)) {
        issues.push({
          severity: 'error',
          rule: 'decision/invalid-status',
          doc: doc.id,
          line: dec.line,
          message: `:::decision{#${dec.id}} 的 status="${rawStatus}" 非法，仅支持 proposed | accepted | superseded。`,
        });
      }
    }

    // 8. ::embed rules
    for (const embed of doc.embeds) {
      if (!embed.summary) {
        issues.push({
          severity: 'error',
          rule: 'embed/missing-label',
          doc: doc.id,
          line: embed.line,
          message: '::embed 必须提供文字摘要 [摘要]，供 Agent 与无 JS 环境阅读。',
        });
      }
      if (!embed.src) {
        issues.push({
          severity: 'error',
          rule: 'embed/missing-src',
          doc: doc.id,
          line: embed.line,
          message: '::embed 必须提供 src 属性，例如 {src="/embeds/..."}。',
        });
      } else {
        const exists = await resolvePublicEmbedFile(project.publicDir, embed.src);
        if (!exists) {
          issues.push({
            severity: 'error',
            rule: 'embed/missing-file',
            doc: doc.id,
            line: embed.line,
            message: `::embed 引用的文件不存在：public/${embed.src.replace(/^\/+/, '')}`,
          });
        }
      }
    }

    // 9. :::files existence check
    for (const ref of doc.files) {
      const exists = await pathExistsInRepo(project.repoRoot, ref.path);
      if (!exists) {
        issues.push({
          severity: 'warning',
          rule: 'files/missing-path',
          doc: doc.id,
          line: ref.line,
          message: `:::files 中记录的文件路径在仓库中不存在：${ref.path}`,
        });
      }
    }

    // 10. Frontmatter `retires` legacy check (D5)
    for (const pattern of doc.frontmatter.retires ?? []) {
      const matches = await matchRepoGlob(project.repoRoot, pattern);
      if (matches.length > 0) {
        legacyRemaining += matches.length;
        const severity: CheckSeverity = doc.frontmatter.status === 'stable' ? 'error' : 'warning';
        issues.push({
          severity,
          rule: 'legacy/retires-remaining',
          doc: doc.id,
          line: 1,
          message: `retires glob "${pattern}" 仍匹配 ${matches.length} 个残留文件（如 ${matches.slice(0, 3).join(', ')}）${doc.frontmatter.status === 'stable' ? '；文档已 stable，请删除废弃代码。' : '；归档为 stable 前需删除。'}`,
        });
      }
    }

    // 11. Frontmatter `code` stale-doc check (D5)
    for (const pattern of doc.frontmatter.code ?? []) {
      const matches = await matchRepoGlob(project.repoRoot, pattern);
      if (matches.length === 0) {
        issues.push({
          severity: 'warning',
          rule: 'doc/stale-code-glob',
          doc: doc.id,
          line: 1,
          message: `code glob "${pattern}" 未匹配到任何仓库文件，文档可能已过时。`,
        });
      }
    }

    // 12. Frontmatter `supersedes` doc-id check
    for (const oldDocId of doc.frontmatter.supersedes ?? []) {
      if (!project.docsById.has(oldDocId)) {
        issues.push({
          severity: 'warning',
          rule: 'frontmatter/missing-supersedes-doc',
          doc: doc.id,
          line: 1,
          message: `frontmatter.supersedes 引用的文档 "${oldDocId}" 不存在。`,
        });
      }
    }
  }

  // Cross-project decision checks: uniqueness + supersedes target validity
  for (const [id, occurrences] of decisionIndex.entries()) {
    if (occurrences.length > 1) {
      for (const occ of occurrences) {
        issues.push({
          severity: 'error',
          rule: 'decision/duplicate-id',
          doc: occ.doc,
          line: occ.line,
          message: `决策 ID "#${id}" 在多个位置重复定义（${occurrences.map((o) => `${o.doc}:${o.line}`).join(', ')}）。`,
        });
      }
    }
  }

  for (const item of project.docs) {
    for (const dec of item.doc.decisions) {
      if (!dec.supersedes) continue;
      const targets = decisionIndex.get(dec.supersedes);
      if (!targets || targets.length === 0) {
        issues.push({
          severity: 'error',
          rule: 'decision/supersedes-missing',
          doc: item.doc.id,
          line: dec.line,
          message: `:::decision{#${dec.id ?? '?'}} 的 supersedes="${dec.supersedes}" 目标决策不存在。`,
        });
      } else if (targets.every((t) => t.status !== 'superseded')) {
        issues.push({
          severity: 'error',
          rule: 'decision/supersedes-not-superseded',
          doc: item.doc.id,
          line: dec.line,
          message: `:::decision{#${dec.id ?? '?'}} 声明替代 "#${dec.supersedes}"，但目标决策的状态不是 superseded。`,
        });
      }
    }
  }

  // Orphaned feedback logs (where doc itself was deleted/moved without promote)
  for (const orphan of project.orphanFeedbackLogs) {
    if (orphan.feedback.pending.length > 0) {
      pendingFeedback += orphan.feedback.pending.length;
      issues.push({
        severity: 'warning',
        rule: 'feedback/orphan-log',
        doc: orphan.docId,
        message: `存在未关联文档的待处理反馈日志（.docloop/feedback/${orphan.docId}.jsonl，${orphan.feedback.pending.length} 条）。`,
      });
    }
  }

  const errors = issues.filter((i) => i.severity === 'error').length;
  const warnings = issues.filter((i) => i.severity === 'warning').length;

  return {
    issues,
    summary: {
      docs: project.docs.length,
      drafts: draftsCount,
      errors,
      warnings,
      pendingFeedback,
      decisions: totalDecisions,
      legacyRemaining,
    },
  };
}

export function collectAllDecisions(project: LoadedProject): Array<{
  id: string;
  title: string;
  status: string;
  supersedes?: string;
  doc: string;
  line: number;
}> {
  const out: Array<{
    id: string;
    title: string;
    status: string;
    supersedes?: string;
    doc: string;
    line: number;
  }> = [];
  for (const item of project.docs) {
    for (const dec of item.doc.decisions) {
      out.push({
        id: dec.id ?? '(missing-id)',
        title: dec.title,
        status: dec.status,
        supersedes: dec.supersedes,
        doc: item.doc.id,
        line: dec.line,
      });
    }
  }
  return out;
}

export function getLegacySummary(docs: LoadedDoc[]): Array<{ doc: string; status: string; retires: string[] }> {
  return docs
    .filter((d) => (d.doc.frontmatter.retires?.length ?? 0) > 0)
    .map((d) => ({
      doc: d.doc.id,
      status: d.doc.frontmatter.status,
      retires: d.doc.frontmatter.retires ?? [],
    }));
}
