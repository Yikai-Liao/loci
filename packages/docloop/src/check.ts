import fs from 'node:fs/promises';
import path from 'node:path';
import { glob } from 'tinyglobby';
import type { LoadedDoc, LoadedProject } from './project.js';
import { CORE_VOCABULARY, STARLIGHT_ASIDE_NAMES } from './vocabulary.js';
import { detectCustomThemeDir, validateThemeDirectory } from './theme-contract.js';
import { resolveCodeSnippetSync } from './code-ref.js';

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

const STALE_DRAFT_DAYS = 14;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

async function matchRepoGlob(
  repoRoot: string,
  pattern: string,
): Promise<{ matches: string[]; error?: string }> {
  const clean = pattern.replace(/^\/+/, '');
  if (!clean) return { matches: [] };
  try {
    const matches = await glob(clean, {
      cwd: repoRoot,
      onlyFiles: true,
      dot: true,
      ignore: ['**/node_modules/**', '**/.git/**'],
    });
    return { matches };
  } catch (err) {
    return {
      matches: [],
      error: err instanceof Error ? err.message : String(err),
    };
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
  if (!src.startsWith('/embeds/') && !src.startsWith('embeds/')) {
    return false;
  }
  const clean = src.split(/[?#]/)[0].replace(/^\/+/, '');
  if (!clean || clean.includes('\0')) return false;
  const resolved = path.resolve(publicDir, clean);
  const absPublic = path.resolve(publicDir);
  if (!resolved.startsWith(absPublic + path.sep)) return false;
  try {
    const realPublic = await fs.realpath(absPublic);
    const realTarget = await fs.realpath(resolved);
    if (!realTarget.startsWith(realPublic + path.sep)) return false;
    const stat = await fs.stat(realTarget);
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
    const { doc, feedback } = item;
    const isActiveDraft =
      doc.frontmatter.status === 'draft' || doc.frontmatter.status === 'aligned';
    if (isActiveDraft) draftsCount++;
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

    // 1b. Forbid Starlight's `draft` key (D4: hides pages in production preview)
    if (doc.rawFrontmatter.draft !== undefined && doc.rawFrontmatter.draft !== false) {
      issues.push({
        severity: 'error',
        rule: 'frontmatter/starlight-draft-forbidden',
        doc: doc.id,
        line: 1,
        message: '禁止使用 Starlight 的 draft: true 键（会在生产预览构建隐藏草稿）；请使用 status: draft。',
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

    // 3. Active drafts/aligned must start with :::tldr
    if (isActiveDraft && !doc.startsWithTldr) {
      issues.push({
        severity: 'warning',
        rule: 'draft/tldr-first',
        doc: doc.id,
        line: 1,
        message: '草稿应以 :::tldr 结论块开头，让审阅者在第一屏看到结论与待拍板问题。',
      });
    }

    // 4. Drafts/aligned older than 14 days
    if (isActiveDraft) {
      const updatedMs =
        doc.frontmatter.updated instanceof Date
          ? doc.frontmatter.updated.getTime()
          : item.mtimeMs;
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

    const vocabulary = project.vocabulary ?? CORE_VOCABULARY;

    // 5b. Generic vocabulary-driven directive contract check (D2)
    for (const block of doc.blocks) {
      const spec = vocabulary.byName.get(block.kind);
      if (!spec) continue;
      const expectedNodeType = spec.kind === 'leaf' ? 'leafDirective' : 'containerDirective';
      if (block.nodeType !== expectedNodeType) {
        issues.push({
          severity: 'error',
          rule: 'directive/wrong-kind',
          doc: doc.id,
          line: block.line,
          message: `${spec.name} 应为 ${spec.kind} 指令（${spec.syntax}），当前写法类型不匹配。`,
        });
      }
      if (spec.label.required && !block.label) {
        if (spec.name !== 'ask' && spec.name !== 'decision' && spec.name !== 'embed') {
          issues.push({
            severity: 'error',
            rule: `${spec.name}/missing-label`,
            doc: doc.id,
            line: block.line,
            message: `${spec.syntax} 必须提供方括号标签（${spec.label.description}）。`,
          });
        }
      }
      for (const attr of spec.attrs) {
        const val = block.attrs[attr.name];
        const hasVal = typeof val === 'string' && val.trim().length > 0;
        if (attr.required && !hasVal) {
          if (
            !(spec.name === 'ask' && attr.name === 'id') &&
            !(spec.name === 'decision' && attr.name === 'id') &&
            !(spec.name === 'embed' && attr.name === 'src') &&
            !(spec.name === 'code' && attr.name === 'src')
          ) {
            issues.push({
              severity: 'error',
              rule: `${spec.name}/missing-${attr.name}`,
              doc: doc.id,
              line: block.line,
              message: `${spec.syntax} 缺少必填属性 ${attr.syntax}。`,
            });
          }
        }
        if (hasVal && attr.values && !attr.values.includes(val.trim())) {
          if (!(spec.name === 'decision' && attr.name === 'status')) {
            issues.push({
              severity: 'error',
              rule: `${spec.name}/invalid-${attr.name}`,
              doc: doc.id,
              line: block.line,
              message: `${spec.name} 的属性 ${attr.name}="${val}" 非法，允许值：${attr.values.join(' | ')}。`,
            });
          }
        }
      }
    }

    // 5c. Unknown directive warning (ITEM B)
    for (const unknown of doc.unknownDirectives) {
      if (STARLIGHT_ASIDE_NAMES.has(unknown.name)) continue;
      issues.push({
        severity: 'warning',
        rule: 'directive/unknown',
        doc: doc.id,
        line: unknown.line,
        message: `未识别指令 "${unknown.name}"（define docloop/components/${unknown.name}/ or use ::embed）。`,
      });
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

    // 6b. ::::options chosen check on stable docs (ITEM D2)
    if (doc.frontmatter.status === 'stable') {
      for (const group of doc.optionsGroups) {
        if (!group.hasChosen) {
          issues.push({
            severity: 'warning',
            rule: 'options/no-chosen',
            doc: doc.id,
            line: group.line,
            message: `status=stable 的文档中 ::::options${group.title ? `[${group.title}]` : ''} 未标记任何 {chosen} 选项，请标出选定方案并保留被否决项理由。`,
          });
        }
      }
    }

    // 7. :::decision rules (driven by vocabulary values)
    const allowedDecisionStatuses = new Set(
      vocabulary.byName.get('decision')?.attrs.find((a) => a.name === 'status')?.values ?? [
        'proposed',
        'accepted',
        'superseded',
      ],
    );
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

      const rawBlock = doc.blocks.find(
        (b) =>
          b.kind === 'decision' &&
          b.line === dec.line &&
          (typeof b.attrs.id === 'string' && b.attrs.id.trim() ? b.attrs.id.trim() : undefined) ===
            dec.id,
      );
      const rawStatus = rawBlock?.attrs.status;
      if (
        rawStatus !== undefined &&
        rawStatus !== null &&
        !allowedDecisionStatuses.has(rawStatus)
      ) {
        issues.push({
          severity: 'error',
          rule: 'decision/invalid-status',
          doc: doc.id,
          line: dec.line,
          message: `:::decision{#${dec.id}} 的 status="${rawStatus}" 非法，仅支持 ${[...allowedDecisionStatuses].join(' | ')}。`,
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
      } else if (!embed.src.startsWith('/embeds/')) {
        issues.push({
          severity: 'error',
          rule: 'embed/invalid-src',
          doc: doc.id,
          line: embed.line,
          message: `::embed 的 src 必须指向站内 /embeds/... 路径：${embed.src}`,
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

    // 9b. ::code resolution, brittle line refs, and retired source checks (ITEM E1)
    for (const codeRef of doc.codeRefs) {
      const res = resolveCodeSnippetSync(project.repoRoot, {
        src: codeRef.src,
        region: codeRef.region,
        lines: codeRef.lines,
        lang: codeRef.lang,
        retires: doc.frontmatter.retires,
      });
      if (!res.ok) {
        issues.push({
          severity: 'error',
          rule: res.rule,
          doc: doc.id,
          line: codeRef.line,
          message: res.message,
        });
      }
      if (res.usedLinesAttr) {
        issues.push({
          severity: 'warning',
          rule: 'code/line-ref-brittle',
          doc: doc.id,
          line: codeRef.line,
          message: `::code 使用了易碎的行范围 lines="${codeRef.lines}"；建议在源码中添加 #region 并改用 region="<name>"。`,
        });
      }
      if (res.matchesRetires) {
        issues.push({
          severity: 'warning',
          rule: 'code/refs-legacy',
          doc: doc.id,
          line: codeRef.line,
          message: `::code 引用的文件 "${res.relPath ?? codeRef.src}" 命中了 frontmatter.retires 待淘汰列表，请确认是否应迁移或删除。`,
        });
      }
    }

    // 9c. :::agent rules (ITEM E2)
    for (const agentBlock of doc.agentBlocks) {
      for (const nestedLine of agentBlock.nestedAgentLines) {
        issues.push({
          severity: 'error',
          rule: 'agent/nested',
          doc: doc.id,
          line: nestedLine,
          message: ':::agent 块不能嵌套另一个 :::agent 块。',
        });
      }
      for (const hidden of agentBlock.hiddenDecisionDirectives) {
        issues.push({
          severity: 'error',
          rule: 'agent/hides-decision',
          doc: doc.id,
          line: hidden.line,
          message: `需要人拍板或知情的内容不能放进只给 Agent 的块（发现 :::${hidden.kind}）。`,
        });
      }
    }

    // 9d. md/inline-visual-code check (ITEM E3)
    for (const htmlWarn of doc.inlineVisualHtml) {
      issues.push({
        severity: 'warning',
        rule: 'md/inline-visual-code',
        doc: doc.id,
        line: htmlWarn.line,
        message: `${htmlWarn.detail}；Markdown 只保留文字摘要，交互视图或大段图形请抽至 public/embeds/<doc-id>/ 并用 ::embed 引用，或定义为项目组件。`,
      });
    }

    // 10. Frontmatter `retires` legacy check (D5)
    for (const pattern of doc.frontmatter.retires ?? []) {
      const { matches, error } = await matchRepoGlob(project.repoRoot, pattern);
      if (error) {
        issues.push({
          severity: 'error',
          rule: 'legacy/retires-scan-failed',
          doc: doc.id,
          line: 1,
          message: `retires glob "${pattern}" 扫描失败：${error}`,
        });
        continue;
      }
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
      const { matches, error } = await matchRepoGlob(project.repoRoot, pattern);
      if (error) {
        issues.push({
          severity: 'warning',
          rule: 'doc/code-scan-failed',
          doc: doc.id,
          line: 1,
          message: `code glob "${pattern}" 扫描失败：${error}`,
        });
        continue;
      }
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
      if (dec.id && dec.supersedes === dec.id) {
        issues.push({
          severity: 'error',
          rule: 'decision/self-supersede',
          doc: item.doc.id,
          line: dec.line,
          message: `:::decision{#${dec.id}} 不能将 supersedes 指向自身。`,
        });
        continue;
      }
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

  // Orphaned public/embeds/<doc-id>/ directories (ITEM E3 addendum)
  const embedsRoot = path.join(project.publicDir, 'embeds');
  try {
    const embedsStat = await fs.stat(embedsRoot);
    if (embedsStat.isDirectory()) {
      const embedFiles = await glob('**/*', {
        cwd: embedsRoot,
        onlyFiles: true,
        dot: false,
      });
      const dirsWithFiles = new Set<string>();
      for (const relFile of embedFiles) {
        const dirRel = path.posix.dirname(relFile.replace(/\\/g, '/'));
        if (dirRel && dirRel !== '.') {
          dirsWithFiles.add(dirRel);
        }
      }
      const isOwnedByDoc = (dirPath: string): boolean => {
        let cur = dirPath;
        while (cur && cur !== '.') {
          if (project.docsById.has(cur)) return true;
          const next = path.posix.dirname(cur);
          if (next === cur) break;
          cur = next;
        }
        return false;
      };
      for (const dirRel of [...dirsWithFiles].sort()) {
        if (!isOwnedByDoc(dirRel)) {
          issues.push({
            severity: 'warning',
            rule: 'embed/orphan-dir',
            doc: dirRel,
            message: `public/embeds/${dirRel}/ 对应的文档 "${dirRel}" 已不存在，请确认是否应清理过期交互画布。`,
          });
        }
      }
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }

  // Custom theme directory contract validation (warnings only)
  const customThemeDir = await detectCustomThemeDir(project.siteRoot);
  if (customThemeDir) {
    const themeRes = await validateThemeDirectory(customThemeDir);
    const relThemeDir = (path.relative(project.siteRoot, customThemeDir) || '.').replace(/\\/g, '/');
    if (!themeRes.exists) {
      issues.push({
        severity: 'warning',
        rule: 'theme/missing-tokens',
        doc: relThemeDir,
        message: `自定义主题目录 "${relThemeDir}" 缺少 tokens.css，插件加载主题时将会报错。`,
      });
    } else {
      const tokensRel = `${relThemeDir}/tokens.css`;
      if (themeRes.hasImport) {
        issues.push({
          severity: 'warning',
          rule: 'theme/tokens-import-forbidden',
          doc: tokensRel,
          message: `自定义主题 tokens.css 中禁止使用 @import（会影响 /docloop/tokens.css 独立输出）；请把字体 @import 放在 fonts.css 中。`,
        });
      }
      const missingModes = new Map<string, ('light' | 'dark')[]>();
      for (const tok of themeRes.missingLight) {
        missingModes.set(tok, ['light']);
      }
      for (const tok of themeRes.missingDark) {
        const modes = missingModes.get(tok);
        if (modes) modes.push('dark');
        else missingModes.set(tok, ['dark']);
      }
      for (const [tok, modes] of missingModes.entries()) {
        issues.push({
          severity: 'warning',
          rule: 'theme/missing-token',
          doc: tokensRel,
          message: `自定义主题 tokens.css 在 ${modes.join(' / ')} 区块中缺少契约变量 ${tok}。`,
        });
      }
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
