#!/usr/bin/env node
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stringify as stringifyYaml } from 'yaml';
import {
  appendFeedbackEvent,
  assertSafePathWithinRoot,
  listFeedbackDocIds,
  normalizeDocId,
  readDocFeedback,
} from './feedback.js';
import { findRepoRoot, loadProject, resolveSiteRoot } from './project.js';
import { checkProject } from './check.js';
import { promoteDoc } from './promote.js';
import { startDocloopServer } from './server/index.js';
import { BUILTIN_THEMES, isBuiltinTheme } from './theme-contract.js';
import { buildLlmsIndexMarkdown, queryContextForFile } from './context.js';
import {
  DIRECTIVE_BY_NAME,
  STARLIGHT_ASIDE_NAMES,
  generateVocabularyMarkdown,
  loadVocabulary,
} from './vocabulary.js';

function getPackageRoot(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, '..');
}

const BOOLEAN_FLAGS = new Set(['json', 'all', 'help', 'no-build', 'no-watch']);

function parseArgs(argv: string[]): {
  command?: string;
  positionals: string[];
  flags: Record<string, string | boolean>;
} {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};
  let command: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const eqIdx = arg.indexOf('=');
      if (eqIdx !== -1) {
        flags[arg.slice(2, eqIdx)] = arg.slice(eqIdx + 1);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (!BOOLEAN_FLAGS.has(key) && next !== undefined && !next.startsWith('--')) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else if (arg === '-h') {
      flags.help = true;
    } else if (!command) {
      command = arg;
    } else {
      positionals.push(arg);
    }
  }
  return { command, positionals, flags };
}

function getStringFlag(flags: Record<string, string | boolean>, key: string): string | undefined {
  const val = flags[key];
  return typeof val === 'string' ? val : undefined;
}

function printHelp(): void {
  console.log(`docloop — 把项目文档站变成“沟通→对齐→沉淀→展示”的平台

用法：
  docloop init [--dir docs] [--docloop <spec>]   初始化 Starlight+docloop 站点并安装 skill
  docloop serve [--dir docs] [--port 4399] [--host 127.0.0.1] [--mode preview|production] [--no-build] [--no-watch]
                                                 启动本地静态预览 + 评审服务（含 Pagefind 搜索与 SSE 实时同步）
  docloop new <topic-path>/<slug> [--title "..."] [--dir <dir>]
                                                 在主题目录下创建新草稿（status: draft）
  docloop feedback [doc] [--json] [--all]        列出待处理反馈（或指定文档）
  docloop resolve <feedback-id> [--note "..."]   标记某条反馈为已处理（追加 resolve 事件）
  docloop check [--json]                         检查指令完整性、legacy 遗留与草稿寿命
  docloop promote <doc-id> [--to <new-path>]     门禁通过后将草稿升为 stable（传入 --to 时同时迁移路径）
  docloop context [--for <file>] [--json] [--dir <dir>]
                                                 输出文档上下文索引，或查询某源码文件的关联设计/淘汰告警
  docloop components [--json] [--dir <dir>]      输出当前项目完整组件词表（核心 + 自定义）
  docloop component new <name> [--kind container|leaf] [--dir <dir>]
                                                 生成自定义指令组件骨架
  docloop theme init [--from sketch|plain] [--dir docloop-theme] [--site <dir>]
                                                 复制内置主题作为自定义主题起点
`);
}

async function listRelativeFiles(dir: string, prefix = ''): Promise<string[]> {
  const out: string[] = [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const rel = prefix ? path.join(prefix, entry.name) : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await listRelativeFiles(full, rel)));
    } else {
      out.push(rel);
    }
  }
  return out;
}

async function copyDir(src: string, dest: string): Promise<void> {
  await fs.mkdir(dest, { recursive: true });
  const entries = await fs.readdir(src, { withFileTypes: true });
  for (const entry of entries) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      await copyDir(s, d);
    } else {
      await fs.copyFile(s, d);
    }
  }
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.lstat(p);
    return true;
  } catch {
    return false;
  }
}

async function hasExistingStarlight(siteDir: string): Promise<boolean> {
  const configs = ['astro.config.mjs', 'astro.config.ts', 'astro.config.js', 'astro.config.mts'];
  for (const c of configs) {
    if (await exists(path.join(siteDir, c))) return true;
  }
  const pkgPath = path.join(siteDir, 'package.json');
  if (await exists(pkgPath)) {
    try {
      const pkg = JSON.parse(await fs.readFile(pkgPath, 'utf8'));
      const deps = { ...pkg.dependencies, ...pkg.devDependencies };
      if (deps['@astrojs/starlight']) return true;
    } catch {
      // ignore malformed package.json
    }
  }
  return false;
}

async function writeExclusiveFile(targetPath: string, content: string): Promise<void> {
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  const flags = fsSync.constants.O_WRONLY | fsSync.constants.O_CREAT | fsSync.constants.O_EXCL | fsSync.constants.O_NOFOLLOW;
  const handle = await fs.open(targetPath, flags, 0o644);
  try {
    await handle.writeFile(content, 'utf8');
  } finally {
    await handle.close();
  }
}

async function cmdInit(flags: Record<string, string | boolean>, cwd: string): Promise<number> {
  const pkgRoot = getPackageRoot();
  const dirFlag = getStringFlag(flags, 'dir') ?? 'docs';
  const siteDir = path.resolve(cwd, dirFlag);
  const repoRoot = findRepoRoot(cwd);
  const repoName = path.basename(repoRoot) || 'project';
  const docloopDep = getStringFlag(flags, 'docloop') ?? '^0.1.0';

  const alreadyExists = await hasExistingStarlight(siteDir);
  if (!alreadyExists) {
    const initTmplDir = path.join(pkgRoot, 'templates/init');
    const relTemplateFiles = await listRelativeFiles(initTmplDir);

    // Compute exact destination paths & abort before writing if any non-.gitkeep file collides
    const plannedWrites: Array<{ src: string; dest: string; transform?: (raw: string) => string }> = [];
    const conflicts: string[] = [];

    for (const rel of relTemplateFiles) {
      const src = path.join(initTmplDir, rel);
      let destRel = rel;
      let transform: ((raw: string) => string) | undefined;

      if (rel === 'package.json.tmpl') {
        destRel = 'package.json';
        const safePkgName = JSON.stringify(`${repoName}-docs`).slice(1, -1);
        const safeDep = JSON.stringify(docloopDep).slice(1, -1);
        transform = (raw) =>
          raw
            .replaceAll('{{pkgName}}', safePkgName)
            .replaceAll('{{docloopDep}}', safeDep);
      } else if (rel === 'astro.config.mjs.tmpl') {
        destRel = 'astro.config.mjs';
        const safeTitle = `${repoName} Docs`.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
        transform = (raw) => raw.replaceAll('{{title}}', safeTitle);
      }

      const dest = path.join(siteDir, destRel);
      if (path.basename(dest) !== '.gitkeep' && (await exists(dest))) {
        conflicts.push(destRel);
      }
      plannedWrites.push({ src, dest, transform });
    }

    if (conflicts.length > 0) {
      console.error(
        `错误：目标目录 ${siteDir} 已存在未安装 Starlight 的同名文件（${conflicts.join(', ')}），已中止初始化以避免覆盖现有内容。请先清理冲突文件或指定新目录 --dir。`,
      );
      return 1;
    }

    await fs.mkdir(siteDir, { recursive: true });
    for (const item of plannedWrites) {
      await assertSafePathWithinRoot(siteDir, item.dest);
      if (path.basename(item.dest) === '.gitkeep' && (await exists(item.dest))) continue;
      const raw = await fs.readFile(item.src, 'utf8');
      const finalContent = item.transform ? item.transform(raw) : raw;
      await writeExclusiveFile(item.dest, finalContent);
    }

    console.log(`✓ 已初始化 Starlight + docloop 站点于：${siteDir}`);
    console.log(`  下一步：cd ${path.relative(cwd, siteDir) || '.'} && pnpm install && pnpm dev`);
  } else {
    console.log(`ℹ 检测到 ${siteDir} 已存在 Astro/Starlight 配置，未修改原有配置文件。`);
    console.log(`\n请手动按如下方式接入 docloop：`);
    console.log(`\n1) astro.config.mjs:`);
    console.log(`   import docloop from 'docloop';`);
    console.log(`   // 在 starlight({ plugins: [docloop({ theme: 'sketch' })], ... }) 中注册插件（可选 theme: 'sketch' | 'plain' | './docloop-theme'）`);
    console.log(`\n2) src/content.config.ts:`);
    console.log(`   import { docloopDocsLoader } from 'docloop/loaders';`);
    console.log(`   import { docloopSchema } from 'docloop/schema';`);
    console.log(`   // loader: docloopDocsLoader(), schema: docsSchema({ extend: docloopSchema })`);
    console.log(`\n3) 在 starlight sidebar 中配置评审台与按主题折叠的目录分组：`);
    console.log(`   { label: '评审台 · Review Desk', link: '/docloop/' },`);
    console.log(`   { label: '架构与设计', items: [{ autogenerate: { directory: 'design', collapsed: true } }] },`);
    console.log(`   { label: '指南', items: [{ autogenerate: { directory: 'guides', collapsed: true } }] }`);
  }

  // Install skill into <repoRoot>/.agents/skills/docloop/
  const skillSrc = path.join(pkgRoot, 'skill');
  const skillDest = path.join(repoRoot, '.agents/skills/docloop');
  await copyDir(skillSrc, skillDest);
  console.log(`\n✓ 已安装 Agent skill 到：${skillDest}`);

  const agentsSnippet = await fs.readFile(
    path.join(pkgRoot, 'templates/AGENTS.md.snippet.md'),
    'utf8',
  );
  console.log(`\n可将以下片段加入仓库 AGENTS.md：\n\n${agentsSnippet}`);
  return 0;
}

async function listTopicDirectories(docsDir: string, maxDepth = 3): Promise<string[]> {
  const dirs: string[] = [];
  async function walk(dir: string, rel: string, depth: number): Promise<void> {
    if (depth > maxDepth) return;
    let entries: fsSync.Dirent[];
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name.startsWith('_')) {
        continue;
      }
      const nextRel = rel ? `${rel}/${entry.name}` : entry.name;
      dirs.push(nextRel);
      await walk(path.join(dir, entry.name), nextRel, depth + 1);
    }
  }
  await walk(docsDir, '', 1);
  return dirs.sort((a, b) => a.localeCompare(b));
}

async function cmdNew(
  positionals: string[],
  flags: Record<string, string | boolean>,
  cwd: string,
): Promise<number> {
  const slugRaw = positionals[0];
  if (!slugRaw) {
    console.error(
      '错误：请提供带主题路径的文档 ID，例如 `docloop new design/feedback/pr-sync`',
    );
    return 1;
  }
  const slug = slugRaw
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .replace(/\.(md|mdx|markdown|mdown|mkdn|mkd|mdwn)$/i, '');
  const segments = slug.split('/');
  if (!slug || segments.some((s) => !s || s === '.' || s === '..')) {
    console.error(`错误：非法的文档路径 "${slugRaw}"`);
    return 1;
  }

  const siteRoot = await resolveSiteRoot(getStringFlag(flags, 'dir'), cwd);
  const docsDir = path.join(siteRoot, 'src/content/docs');

  if (segments.length < 2) {
    const topics = await listTopicDirectories(docsDir);
    console.error(
      `错误：请为文档指定主题目录（格式：<topic-path>/<slug>，收到 "${slug}"）；不再默认写入 drafts/ 目录。`,
    );
    if (topics.length > 0) {
      console.error('当前已有的主题目录（建议选择其一或新建子主题）：');
      for (const topic of topics) {
        console.error(`  - ${topic}/${slug}`);
      }
    } else {
      console.error(`示例：docloop new design/${slug}`);
    }
    return 1;
  }

  const target = path.resolve(docsDir, `${slug}.md`);

  await fs.mkdir(path.dirname(target), { recursive: true });
  await assertSafePathWithinRoot(docsDir, target);

  if (await exists(target)) {
    console.error(`错误：文档已存在：${target}`);
    return 1;
  }

  const title = getStringFlag(flags, 'title') ?? segments[segments.length - 1];
  const description = getStringFlag(flags, 'description') ?? `${title} 设计提案草稿`;
  const today = new Date().toISOString().slice(0, 10);

  const tmpl = await fs.readFile(path.join(getPackageRoot(), 'templates/draft.md.tmpl'), 'utf8');
  const bodyOnly = tmpl.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n+/, '');
  const yamlFrontmatter = stringifyYaml({
    title,
    description,
    status: 'draft',
    kind: 'proposal',
    updated: today,
    code: [],
    retires: [],
  }).trimEnd();
  const content = `---\n${yamlFrontmatter}\n---\n\n${bodyOnly}`;

  await writeExclusiveFile(target, content);

  const port = getStringFlag(flags, 'port') ?? '4321';
  console.log(`✓ 已创建草稿：${target}`);
  console.log(`  预览 URL：http://localhost:${port}/${slug}/`);
  return 0;
}

function formatCompactLineDiff(seen: string, current: string, maxOps = 24): string {
  const a = seen.replace(/\r\n/g, '\n').split('\n');
  const b = current.replace(/\r\n/g, '\n').split('\n');
  const m = a.length;
  const n = b.length;

  // LCS matrix for compact diff; fallback to full before/after if unusually large
  if (m * n > 20000) {
    const out = [
      ...a.slice(0, 8).map((l) => `- ${l}`),
      ...(a.length > 8 ? ['  ...'] : []),
      ...b.slice(0, 8).map((l) => `+ ${l}`),
      ...(b.length > 8 ? ['  ...'] : []),
    ];
    return out.join('\n');
  }

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] =
        a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const ops: Array<{ type: ' ' | '-' | '+'; line: string }> = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      ops.push({ type: ' ', line: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: '-', line: a[i] });
      i++;
    } else {
      ops.push({ type: '+', line: b[j] });
      j++;
    }
  }
  while (i < m) ops.push({ type: '-', line: a[i++] });
  while (j < n) ops.push({ type: '+', line: b[j++] });

  const changedIdx = new Set<number>();
  for (let idx = 0; idx < ops.length; idx++) {
    if (ops[idx].type !== ' ') {
      if (idx > 0) changedIdx.add(idx - 1);
      changedIdx.add(idx);
      if (idx + 1 < ops.length) changedIdx.add(idx + 1);
    }
  }

  const lines: string[] = [];
  let prevIncluded = -1;
  for (let idx = 0; idx < ops.length; idx++) {
    if (!changedIdx.has(idx)) continue;
    if (prevIncluded !== -1 && idx - prevIncluded > 1) {
      lines.push('@@ ... @@');
    }
    lines.push(`${ops[idx].type} ${ops[idx].line}`);
    prevIncluded = idx;
    if (lines.length >= maxOps) {
      lines.push('... (diff truncated)');
      break;
    }
  }
  return lines.join('\n');
}

async function cmdFeedback(
  positionals: string[],
  flags: Record<string, string | boolean>,
  cwd: string,
): Promise<number> {
  const siteRoot = await resolveSiteRoot(getStringFlag(flags, 'dir'), cwd);
  const project = await loadProject(siteRoot);
  const targetDoc = positionals[0] ? normalizeDocId(positionals[0]) : undefined;
  const includeResolved = Boolean(flags.all);
  const asJson = Boolean(flags.json);

  const docsData: Array<{
    doc: string;
    title: string;
    items: Array<{
      id: string;
      ts: string;
      anchor: string;
      headingText?: string;
      kind: string;
      choice?: string;
      stance?: string;
      text: string;
      quote?: string;
      seen?: string;
      current?: string;
      author: string;
      status: string;
      orphaned: boolean;
      stale: boolean;
      resolution?: { id: string; ts: string; text: string; author: string };
    }>;
  }> = [];

  for (const loaded of project.docs) {
    if (targetDoc && loaded.doc.id !== targetDoc) continue;
    const list = includeResolved ? loaded.feedback.threads : loaded.feedback.pending;
    if (list.length === 0) continue;
    const headingMap = new Map(loaded.doc.headings.map((h) => [h.slug, h.text]));
    const askMap = new Map(loaded.doc.asks.filter((a) => a.id).map((a) => [a.id!, a.question]));
    const decMap = new Map(loaded.doc.decisions.filter((d) => d.id).map((d) => [d.id!, d.title]));

    docsData.push({
      doc: loaded.doc.id,
      title: String(loaded.doc.rawFrontmatter.title ?? loaded.doc.id),
      items: list.map((item) => ({
        id: item.id,
        ts: item.ts,
        anchor: item.anchor,
        headingText:
          headingMap.get(item.anchor) ?? askMap.get(item.anchor) ?? decMap.get(item.anchor),
        kind: item.kind,
        choice: item.choice,
        stance: item.stance,
        text: item.text,
        quote: item.quote,
        seen: item.seen,
        current: loaded.doc.anchorSections.get(item.anchor),
        author: item.author,
        status: item.status,
        orphaned: item.orphaned,
        stale: item.stale,
        resolution: item.resolution,
      })),
    });
  }

  for (const orphan of project.orphanFeedbackLogs) {
    if (targetDoc && orphan.docId !== targetDoc) continue;
    const list = includeResolved ? orphan.feedback.threads : orphan.feedback.pending;
    if (list.length === 0) continue;
    docsData.push({
      doc: orphan.docId,
      title: `${orphan.docId} (文档已不存在)`,
      items: list.map((item) => ({
        id: item.id,
        ts: item.ts,
        anchor: item.anchor,
        kind: item.kind,
        choice: item.choice,
        stance: item.stance,
        text: item.text,
        quote: item.quote,
        seen: item.seen,
        current: undefined,
        author: item.author,
        status: item.status,
        orphaned: true,
        stale: false,
        resolution: item.resolution,
      })),
    });
  }

  if (asJson) {
    console.log(JSON.stringify({ siteRoot: project.siteRoot, docs: docsData }, null, 2));
    return 0;
  }

  if (docsData.length === 0) {
    console.log(includeResolved ? '暂无任何反馈记录。' : '✓ 当前没有待处理的反馈。');
    return 0;
  }

  for (const group of docsData) {
    console.log(`## ${group.title} (\`${group.doc}\`)\n`);
    for (const item of group.items) {
      const orphanTag = item.orphaned ? ' **[ORPHANED 锚点已失效]**' : '';
      const staleTag = item.stale ? ' **[内容已改动]**' : '';
      const statusTag = item.status === 'resolved' ? ' [已解决]' : '';
      const anchorCtx = item.headingText ? `${item.headingText} (#${item.anchor})` : `#${item.anchor}`;
      console.log(`- **\`${item.id}\`** · ${item.kind}${statusTag}${orphanTag}${staleTag} @ ${anchorCtx}`);
      if (item.choice) console.log(`  - 选择：${item.choice}`);
      if (item.stance) {
        const stanceLabel =
          item.stance === 'agree'
            ? '同意 (agree)'
            : item.stance === 'push-back'
              ? '反对 (push-back)'
              : item.stance === 'need-proof'
                ? '要证据 (need-proof)'
                : item.stance;
        console.log(`  - 立场：${stanceLabel}`);
      }
      if (item.quote) console.log(`  - 引用：> ${item.quote}`);
      if (item.text) console.log(`  - 内容：${item.text}`);
      if (item.stale && item.seen !== undefined && item.current !== undefined) {
        const diff = formatCompactLineDiff(item.seen, item.current);
        if (diff) {
          console.log('  - 章节变更（提交时 → 当前）：');
          console.log('    ```diff');
          for (const dline of diff.split('\n')) {
            console.log(`    ${dline}`);
          }
          console.log('    ```');
        }
      }
      if (item.resolution) {
        console.log(`  - 处理结论（${item.resolution.author}）：${item.resolution.text}`);
      }
    }
    console.log('');
  }
  return 0;
}

async function cmdResolve(
  positionals: string[],
  flags: Record<string, string | boolean>,
  cwd: string,
): Promise<number> {
  const feedbackId = positionals[0];
  if (!feedbackId) {
    console.error('错误：请提供要处理的 feedback-id，例如 docloop resolve fb_xxx --note "已采纳并更新方案"');
    return 1;
  }
  const siteRoot = await resolveSiteRoot(getStringFlag(flags, 'dir'), cwd);
  const feedbackDir = path.join(siteRoot, '.docloop/feedback');
  const note = getStringFlag(flags, 'note') ?? '已处理';
  const docIds = await listFeedbackDocIds(feedbackDir);

  for (const docId of docIds) {
    const folded = await readDocFeedback(feedbackDir, docId);
    const match = folded.threads.find((t) => t.id === feedbackId);
    if (!match) continue;
    if (match.status === 'resolved') {
      console.error(`错误：反馈 ${feedbackId}（位于 ${docId}）此前已处理过。`);
      return 1;
    }
    const ev = await appendFeedbackEvent(feedbackDir, {
      doc: docId,
      anchor: match.anchor,
      kind: 'resolve',
      text: note,
      ref: feedbackId,
      author: 'agent',
    });
    console.log(`✓ 已标记处理 ${feedbackId}（文档：${docId}，事件：${ev.id}）`);
    return 0;
  }

  console.error(`错误：未找到反馈 ID "${feedbackId}"`);
  return 1;
}

async function cmdCheck(flags: Record<string, string | boolean>, cwd: string): Promise<number> {
  const siteRoot = await resolveSiteRoot(getStringFlag(flags, 'dir'), cwd);
  const project = await loadProject(siteRoot);
  const result = await checkProject(project);

  if (flags.json) {
    console.log(JSON.stringify(result, null, 2));
    return result.summary.errors > 0 ? 1 : 0;
  }

  for (const issue of result.issues) {
    const prefix = issue.severity === 'error' ? 'ERROR' : 'WARN ';
    const loc = issue.line ? `${issue.doc}:${issue.line}` : issue.doc;
    console.log(`${prefix} [${issue.rule}] ${loc} — ${issue.message}`);
  }

  const s = result.summary;
  console.log(
    `\ndocloop check: ${s.docs} docs (${s.drafts} drafts), ${s.decisions} decisions, ${s.pendingFeedback} pending feedback, ${s.legacyRemaining} legacy files remaining | ${s.errors} error(s), ${s.warnings} warning(s)`,
  );

  return s.errors > 0 ? 1 : 0;
}

async function cmdPromote(
  positionals: string[],
  flags: Record<string, string | boolean>,
  cwd: string,
): Promise<number> {
  const docId = positionals[0];
  const toSlug = getStringFlag(flags, 'to');
  if (!docId) {
    console.error('错误：用法为 docloop promote <doc-id> [--to <new-path>]');
    return 1;
  }
  const siteRoot = await resolveSiteRoot(getStringFlag(flags, 'dir'), cwd);
  try {
    const res = await promoteDoc(siteRoot, docId, toSlug);
    if (res.fromId === res.toId) {
      console.log(`✓ 已原地转为 stable：${res.toId}`);
    } else {
      console.log(`✓ 已迁移并归档为 stable：${res.fromId} → ${res.toId}`);
    }
    console.log(`  目标文件：${res.toPath}`);
    if (res.movedEmbedDir) console.log(`  已迁移 embeds：/embeds/${res.fromId}/ → /embeds/${res.toId}/`);
    if (res.rewrittenDocs.length > 0) {
      console.log(`  已重写引用链接的文档：${res.rewrittenDocs.join(', ')}`);
    }
    if (res.deletedFeedbackLog) console.log(`  已清理反馈日志（历史保留于 Git）`);
    for (const w of res.warnings) console.log(`⚠ ${w}`);
    return 0;
  } catch (err) {
    console.error(`✗ promote 失败：${err instanceof Error ? err.message : String(err)}`);
    return 1;
  }
}

async function cmdTheme(
  positionals: string[],
  flags: Record<string, string | boolean>,
  cwd: string,
): Promise<number> {
  const sub = positionals[0];
  if (sub !== 'init') {
    console.error(
      '错误：仅支持 `docloop theme init [--from sketch|plain] [--dir docloop-theme] [--site <dir>]`',
    );
    return 1;
  }

  const from = getStringFlag(flags, 'from') ?? 'sketch';
  if (!isBuiltinTheme(from)) {
    console.error(`错误：未知内置主题 "${from}"，可选值：${BUILTIN_THEMES.join(', ')}`);
    return 1;
  }

  const dirFlag = getStringFlag(flags, 'dir') ?? 'docloop-theme';
  if (dirFlag.includes('\0')) {
    console.error('错误：--dir 包含非法字符。');
    return 1;
  }

  const siteFlag = getStringFlag(flags, 'site');
  const siteRoot = await resolveSiteRoot(siteFlag, cwd);
  const targetDir = path.resolve(siteRoot, dirFlag);

  const pkgRoot = getPackageRoot();
  const srcThemeDir = path.join(pkgRoot, 'themes', from);
  const relFiles = await listRelativeFiles(srcThemeDir);

  const plannedWrites: Array<{ dest: string; content: string }> = [];
  const conflicts: string[] = [];

  for (const rel of relFiles) {
    const dest = path.join(targetDir, rel);
    if (await exists(dest)) {
      conflicts.push(rel);
    }
    let content: string;
    if (from === 'sketch' && rel === 'fonts.css') {
      content =
        '/* Re-exports built-in sketch fonts; replace or remove to use your own typography. */\n' +
        "@import 'docloop/themes/sketch/fonts.css';\n";
    } else {
      content = await fs.readFile(path.join(srcThemeDir, rel), 'utf8');
    }
    plannedWrites.push({ dest, content });
  }

  if (conflicts.length > 0) {
    console.error(
      `错误：目标目录 ${targetDir} 已存在同名主题文件（${conflicts.join(', ')}），已中止操作以避免覆盖。请删除冲突文件或通过 --dir 指定新目录。`,
    );
    return 1;
  }

  await fs.mkdir(targetDir, { recursive: true });
  for (const item of plannedWrites) {
    await assertSafePathWithinRoot(targetDir, item.dest);
    await writeExclusiveFile(item.dest, item.content);
  }

  const relFromSite = path.relative(siteRoot, targetDir).replace(/\\/g, '/');
  const themeConfigValue =
    relFromSite && !relFromSite.startsWith('..') && !path.isAbsolute(relFromSite)
      ? `./${relFromSite.replace(/^\.\//, '')}`
      : targetDir;

  console.log(`✓ 已基于 "${from}" 主题生成自定义主题目录：${targetDir}`);
  for (const rel of relFiles) {
    console.log(`  - ${path.join(targetDir, rel)}`);
  }
  console.log(`\n请在 astro.config.mjs 中配置：`);
  console.log(`  docloop({ theme: '${themeConfigValue}' })`);
  return 0;
}

const COMPONENT_NAME_RE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

async function cmdContext(flags: Record<string, string | boolean>, cwd: string): Promise<number> {
  const siteRoot = await resolveSiteRoot(getStringFlag(flags, 'dir'), cwd);
  const project = await loadProject(siteRoot);
  const forFile = getStringFlag(flags, 'for');
  const asJson = Boolean(flags.json);

  if (!forFile) {
    if (asJson) {
      console.log(
        JSON.stringify(
          {
            siteRoot: project.siteRoot,
            repoRoot: project.repoRoot,
            docs: project.docs.map((item) => ({
              id: item.doc.id,
              title: String(item.doc.rawFrontmatter.title ?? item.doc.id),
              description: item.doc.rawFrontmatter.description
                ? String(item.doc.rawFrontmatter.description)
                : undefined,
              status: item.doc.frontmatter.status,
              kind: item.doc.frontmatter.kind,
              docPath: path.relative(project.repoRoot, item.filePath).replace(/\\/g, '/'),
              decisions: item.doc.decisions.map((d) => d.id).filter(Boolean),
              code: item.doc.frontmatter.code ?? [],
            })),
          },
          null,
          2,
        ),
      );
      return 0;
    }
    console.log(buildLlmsIndexMarkdown(project, 'preview'));
    return 0;
  }

  const result = queryContextForFile(project, forFile, cwd);
  if (asJson) {
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }

  console.log(`# 文档上下文查询：\`${result.file}\`\n`);
  if (result.retiresWarnings.length > 0) {
    for (const w of result.retiresWarnings) {
      console.log(`⚠ ${w.message}`);
    }
    console.log('');
  }
  if (result.matches.length === 0) {
    console.log('未找到直接覆盖该文件的 `code` glob 或 `::code` 文档引用。');
    return 0;
  }
  for (const match of result.matches) {
    console.log(`- **${match.title}** (\`${match.docPath}\` · ${match.status})`);
    if (match.matchedByCodeGlobs.length > 0) {
      console.log(`  - \`code\` 映射：${match.matchedByCodeGlobs.map((g) => `\`${g}\``).join(', ')}`);
    }
    for (const ref of match.matchedByCodeDirectives) {
      const loc = ref.region ? `region="${ref.region}"` : ref.lines ? `lines="${ref.lines}"` : '整文件';
      console.log(`  - \`::code\` 引用（${loc}，第 ${ref.line} 行）${ref.caption ? `：${ref.caption}` : ''}`);
    }
  }
  return 0;
}

async function cmdComponents(flags: Record<string, string | boolean>, cwd: string): Promise<number> {
  const siteRoot = await resolveSiteRoot(getStringFlag(flags, 'dir'), cwd);
  const vocabulary = await loadVocabulary(siteRoot);
  if (flags.json) {
    console.log(
      JSON.stringify(
        {
          core: vocabulary.core,
          project: vocabulary.project.map((spec) => ({
            name: spec.name,
            kind: spec.kind,
            tagName: spec.tagName,
            syntax: spec.syntax,
            summary: spec.summary,
            label: spec.label,
            attrs: spec.attrs,
            textEquivalent: spec.textEquivalent,
            checkRule: spec.checkRule,
            exampleSource: spec.exampleSource,
            componentDir: path.relative(siteRoot, spec.componentDir).replace(/\\/g, '/'),
            hasStyle: Boolean(spec.stylePath),
          })),
        },
        null,
        2,
      ),
    );
    return 0;
  }
  console.log(generateVocabularyMarkdown(vocabulary));
  return 0;
}

async function cmdComponent(
  positionals: string[],
  flags: Record<string, string | boolean>,
  cwd: string,
): Promise<number> {
  const sub = positionals[0];
  const rawName = positionals[1];
  if (sub !== 'new' || !rawName) {
    console.error(
      '错误：用法为 `docloop component new <name> [--kind container|leaf] [--dir <site>]`',
    );
    return 1;
  }
  const name = rawName.trim();
  if (!COMPONENT_NAME_RE.test(name)) {
    console.error(
      `错误：组件名 "${name}" 必须为小写 kebab-case（例如 timeline、arch-card）。`,
    );
    return 1;
  }
  if (DIRECTIVE_BY_NAME.has(name) || STARLIGHT_ASIDE_NAMES.has(name)) {
    console.error(`错误：组件名 "${name}" 与内置指令冲突，请换用其他名称。`);
    return 1;
  }

  const kindRaw = getStringFlag(flags, 'kind') ?? 'container';
  if (kindRaw !== 'container' && kindRaw !== 'leaf') {
    console.error(`错误：--kind 仅支持 container 或 leaf（收到 "${kindRaw}"）。`);
    return 1;
  }

  const siteRoot = await resolveSiteRoot(getStringFlag(flags, 'dir'), cwd);
  const componentsRoot = path.join(siteRoot, 'docloop', 'components');
  const targetDir = path.join(componentsRoot, name);
  await assertSafePathWithinRoot(siteRoot, targetDir);

  if (await exists(targetDir)) {
    console.error(`错误：目录已存在 ${targetDir}，已中止以避免覆盖。`);
    return 1;
  }

  const tagName = `docloop-x-${name}`;
  const classPrefix = `docloop-x-${name}`;
  const syntaxPrefix = kindRaw === 'container' ? ':::' : '::';
  const example =
    kindRaw === 'container'
      ? `${syntaxPrefix}${name}[示例标题]\n- 条目一：补充关键说明\n- 条目二：补充验证依据\n:::`
      : `${syntaxPrefix}${name}[示例标题]`;

  const componentJson = {
    name,
    kind: kindRaw,
    label: {
      required: true,
      description: '组件卡片标题（显示于头部并作为纯文本回退标题）',
    },
    attrs: [],
    description: `项目自定义 ${name} 组件。`,
    textEquivalent:
      kindRaw === 'container'
        ? `以标题和列表/段落形式表达 ${name} 结构化内容。`
        : `以行内或单块摘要形式展示 ${name} 标签信息。`,
    example,
  };

  const elementJs = `export default {
  name: '${name}',
  inject: ['theme'],
  apply(ctx, { el, attrs, label }) {
    return ctx.effect(() => {
      el.dataset.upgraded = 'true';
      el.dataset.theme = ctx.theme.current();
      el.classList.add('${classPrefix}--ready');
      const offTheme = ctx.on('theme/change', (nextTheme) => {
        el.dataset.theme = nextTheme;
      });
      void attrs;
      void label;
      return () => {
        offTheme();
        delete el.dataset.upgraded;
        delete el.dataset.theme;
        el.classList.remove('${classPrefix}--ready');
      };
    });
  },
};
`;

  const styleCss = `/* Custom styles for <${tagName}> using docloop theme tokens */
${tagName}.${classPrefix} {
  border-color: var(--dl-border-strong);
  background: var(--dl-surface);
  border-radius: var(--dl-radius-sm);
}

${tagName}.${classPrefix}[data-upgraded='true'] .docloop-x__eyebrow {
  color: var(--dl-accent);
}
`;

  await fs.mkdir(targetDir, { recursive: true });
  await writeExclusiveFile(
    path.join(targetDir, 'component.json'),
    `${JSON.stringify(componentJson, null, 2)}\n`,
  );
  await writeExclusiveFile(path.join(targetDir, 'element.js'), elementJs);
  await writeExclusiveFile(path.join(targetDir, 'style.css'), styleCss);

  console.log(`✓ 已生成自定义组件：${targetDir}`);
  console.log(`  - ${path.join(targetDir, 'component.json')}`);
  console.log(`  - ${path.join(targetDir, 'element.js')}`);
  console.log(`  - ${path.join(targetDir, 'style.css')}`);
  console.log(`\n在 Markdown 中使用：`);
  console.log(example);
  console.log(`\n运行 \`npx docloop components\` 或 \`npx docloop check\` 验证词表与用法。`);
  return 0;
}

async function cmdServe(flags: Record<string, string | boolean>, cwd: string): Promise<number> {
  const siteRoot = await resolveSiteRoot(getStringFlag(flags, 'dir'), cwd);
  const host = getStringFlag(flags, 'host') ?? '127.0.0.1';
  const portRaw = getStringFlag(flags, 'port');
  const port = portRaw !== undefined ? Number(portRaw) : 4399;
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error(`无效端口：${portRaw}`);
    return 1;
  }

  const modeRaw = getStringFlag(flags, 'mode') ?? 'preview';
  if (modeRaw !== 'preview' && modeRaw !== 'production') {
    console.error(`无效模式：${modeRaw}（仅支持 preview | production）`);
    return 1;
  }

  const outDir = getStringFlag(flags, 'out');
  const skipInitialBuild = flags['no-build'] === true;
  const watch = flags['no-watch'] !== true;

  console.log(`[docloop] starting local review server for ${siteRoot} (mode=${modeRaw})...`);
  const running = await startDocloopServer({
    siteRoot,
    host,
    port,
    mode: modeRaw,
    outDir: outDir ? path.resolve(cwd, outDir) : undefined,
    skipInitialBuild,
    watch,
    log: (msg) => console.log(msg),
  });

  console.log(`✓ docloop serve ready at ${running.url}`);
  console.log(`  - mode: ${modeRaw} | search: Pagefind enabled | watch: ${watch ? 'on' : 'off'}`);
  console.log(`  - press Ctrl+C to stop`);

  await new Promise<void>((resolve) => {
    let closing = false;
    const shutdown = () => {
      if (closing) return;
      closing = true;
      process.off('SIGINT', shutdown);
      process.off('SIGTERM', shutdown);
      void running.close().finally(resolve);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  });

  return 0;
}

export async function runCli(argv: string[], cwd = process.cwd()): Promise<number> {
  const { command, positionals, flags } = parseArgs(argv);
  if (!command || flags.help) {
    printHelp();
    return 0;
  }

  switch (command) {
    case 'init':
      return cmdInit(flags, cwd);
    case 'serve':
      return cmdServe(flags, cwd);
    case 'new':
      return cmdNew(positionals, flags, cwd);
    case 'feedback':
      return cmdFeedback(positionals, flags, cwd);
    case 'resolve':
      return cmdResolve(positionals, flags, cwd);
    case 'check':
      return cmdCheck(flags, cwd);
    case 'promote':
      return cmdPromote(positionals, flags, cwd);
    case 'context':
      return cmdContext(flags, cwd);
    case 'components':
      return cmdComponents(flags, cwd);
    case 'component':
      return cmdComponent(positionals, flags, cwd);
    case 'theme':
      return cmdTheme(positionals, flags, cwd);
    default:
      console.error(`未知命令：${command}`);
      printHelp();
      return 1;
  }
}

// Run when executed directly as CLI binary (resolve symlinks for npx/pnpm bin)
function isMainEntry(): boolean {
  if (!process.argv[1]) return false;
  try {
    return (
      fsSync.realpathSync(process.argv[1]) ===
      fsSync.realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return false;
  }
}

if (isMainEntry()) {
  runCli(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    },
  );
}
