/**
 * Cordis host kernel (`LociHostService` at `ctx.loci`), built-in integrity/budget/drift checks,
 * and `"loci/check"` extension dispatch.
 */

import { Context, Service, type Plugin } from "@deepseek-ai/cordis";
import { spawnSync } from "node:child_process";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { basename, relative, resolve } from "node:path";
import { isRealpathInsideRepo, loadLociConfig, toPosix } from "./config.ts";
import { scanWorkspace, statPath } from "./graph.ts";
import { countFileLines } from "./protocol.ts";
import type {
  CheckOptions,
  CheckResult,
  DecisionRecord,
  DiagnosticIssue,
  DriftCheckStatus,
  LociConfig,
  ResolvedLociConfig,
  ViewContract,
} from "./types.ts";

/** Mutable diagnostic payload dispatched to `"loci/check"` listeners. */
export interface CheckHookPayload {
  config: ResolvedLociConfig;
  options: CheckOptions;
  issues: DiagnosticIssue[];
}

declare module "@deepseek-ai/cordis" {
  interface Context {
    loci: LociHostService;
  }
  interface Events {
    "loci/check"(payload: CheckHookPayload): void | Promise<void>;
  }
}

function* walkDraftFiles(path: string): Generator<string> {
  let entry;
  try {
    entry = lstatSync(path, { throwIfNoEntry: false });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOTDIR") return;
    throw error;
  }
  if (entry?.isDirectory()) {
    for (const name of readdirSync(path)) yield* walkDraftFiles(resolve(path, name));
  } else if (entry?.isFile() || entry?.isSymbolicLink()) {
    yield path;
  }
}

type Hunk = { oldStart: number; oldEnd: number; newStart: number; newEnd: number };
type GitChanges = Map<string, Hunk[] | "all">;

const gitPathEscapes: Record<string, string> = {
  a: "\x07", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v", "\"": "\"", "\\": "\\",
};

function readDiffChanges(diff: string): GitChanges {
  const changedFiles: GitChanges = new Map();
  let path: string | undefined;
  let spans: Hunk[] = [];
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      // With rename detection disabled, both sides of this header use the same path.
      const plain = /^diff --git a\/(.+) b\/\1$/.exec(line);
      const quoted = /^diff --git "a\/(.+)" "b\/\1"$/.exec(line);
      path = plain?.[1] ?? quoted?.[1].replace(/\\([0-7]{3}|.)/g, (_, escaped: string) =>
        gitPathEscapes[escaped] ?? String.fromCharCode(parseInt(escaped, 8)));
      spans = [];
      if (path !== undefined) changedFiles.set(path, spans);
    } else if (path !== undefined) {
      if (spans.length === 0 && /^(?:(?:new|deleted) file mode |(?:---|\+\+\+) \/dev\/null$)/.test(line)) {
        changedFiles.set(path, "all");
      }
      const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
      if (hunk) {
        const oldStart = Number(hunk[1]);
        const newStart = Number(hunk[3]);
        spans.push({ oldStart, oldEnd: oldStart + Math.max(0, Number(hunk[2] ?? 1) - 1),
          newStart, newEnd: newStart + Math.max(0, Number(hunk[4] ?? 1) - 1) });
      }
    }
  }
  return changedFiles;
}

function collectGitChanges(repoRoot: string, base?: string): { status: DriftCheckStatus; changes: GitChanges } {
  const git = (args: string[]) => spawnSync("git", args, { cwd: repoRoot, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const worktree = git(["rev-parse", "--is-inside-work-tree"]);
  if (worktree.status !== 0 || worktree.stdout.trim() !== "true") {
    if (base !== undefined) throw new Error(`Cannot run git diff --base ${base}: "${repoRoot}" is not a Git repository.`);
    return { status: "skipped", changes: new Map() };
  }
  const hasHead = git(["rev-parse", "--verify", "HEAD"]).status === 0;
  let diffRef = base ?? "HEAD";
  if (base !== undefined) {
    const commit = git(["rev-parse", "--verify", "--end-of-options", `${base}^{commit}`]);
    if (commit.status !== 0 || !commit.stdout.trim()) {
      throw new Error(`Cannot run git diff --base ${base} in "${repoRoot}". The base does not resolve to a commit.`);
    }
    if (hasHead) {
      const mergeBase = git(["merge-base", commit.stdout.trim(), "HEAD"]);
      if (mergeBase.status === 0 && mergeBase.stdout.trim()) diffRef = mergeBase.stdout.trim();
    }
  } else if (!hasHead) {
    return { status: "skipped", changes: new Map() };
  }

  const diff = git(["-c", "core.quotepath=false", "diff", "--no-renames", "--unified=0", "--relative",
    "--no-color", "--no-ext-diff", "--no-textconv", "--src-prefix=a/", "--dst-prefix=b/", "--end-of-options", diffRef, "--"]);
  if (diff.status !== 0) {
    if (base !== undefined) {
      throw new Error(`Cannot run git diff --base ${base} in "${repoRoot}". ${diff.error?.message ?? diff.stderr.trim()}`);
    }
    return { status: "skipped", changes: new Map() };
  }
  const changedFiles = readDiffChanges(diff.stdout);
  const untracked = git(["-c", "core.quotepath=false", "ls-files", "--others", "--exclude-standard", "-z"]);
  if (untracked.status === 0) {
    for (const path of untracked.stdout.split("\0")) {
      if (path) changedFiles.set(path, "all");
    }
  }
  return { status: "checked", changes: changedFiles };
}

function verifyDrift(changedFiles: GitChanges, views: ViewContract[], decisions: DecisionRecord[], issues: DiagnosticIssue[]) {
  for (const view of views) {
    const companions = [view.docPath, view.componentPath];
    if (view.fixturePath) companions.push(view.fixturePath);
    if (companions.some((path) => changedFiles.has(path))) continue;

    for (const target of view.targets) {
      const change = changedFiles.get(target.path);
      if (!change) continue;
      const { startLine, endLine } = target;
      if (startLine !== undefined && endLine !== undefined && change !== "all") {
        const overlaps = change.some(({ oldStart, oldEnd, newStart, newEnd }) =>
          (oldStart <= endLine && oldEnd >= startLine) || (newStart <= endLine && newEnd >= startLine));
        if (!overlaps) continue;
      }
      issues.push({ severity: "warning", kind: "target-drift", sourcePath: view.docPath, line: view.fenceLine,
        detail: `View "${view.id}" targets changed source "${target.raw}". Review ${companions.join(", ")}.` });
    }
  }

  for (const decision of decisions) {
    if (decision.status !== "active" || changedFiles.has(decision.sourcePath)) continue;
    const affected = [...changedFiles.keys()].filter((path) => decision.affects.some(
      (prefix) => path === prefix || path.startsWith(`${prefix}/`),
    )).sort();
    if (affected.length > 0) {
      issues.push({ severity: "warning", kind: "decision-impact", sourcePath: decision.sourcePath,
        detail: `Decision "${decision.title}" governs changed paths: ${affected.join(", ")}.` });
    }
  }
}

function runBuiltInChecks(config: ResolvedLociConfig, options: CheckOptions) {
  const { repoRoot, paths } = config;
  const { documents, decisions, checkedDecisions, issues } = scanWorkspace(config);
  if (options.mergeGate) {
    for (const path of walkDraftFiles(resolve(repoRoot, paths.l0))) {
      if (basename(path) === ".gitkeep" || basename(path) === ".DS_Store") continue;
      const sourcePath = toPosix(relative(repoRoot, path));
      issues.push({ severity: "error", kind: "unsettled-draft", sourcePath,
        detail: `Settle draft "${sourcePath}" before merging.` });
    }
  }

  const views = [...documents.values()].flatMap((doc) => doc.views);
  let driftStatus: DriftCheckStatus = "skipped";
  if (!options.noDrift) {
    const { status, changes } = collectGitChanges(repoRoot, options.base);
    driftStatus = status;
    verifyDrift(changes, views, decisions, issues);
  }

  return { repoRoot, checkedDocs: documents.size, checkedViews: views.length, checkedDecisions, driftStatus, issues };
}

function finishCheck(run: ReturnType<typeof runBuiltInChecks>, options: CheckOptions): CheckResult {
  const { issues, ...result } = run;
  issues.sort((a, b) => a.sourcePath.localeCompare(b.sourcePath) || (a.line ?? 0) - (b.line ?? 0) || a.kind.localeCompare(b.kind));
  const errors = issues.filter((issue) => issue.severity === "error");
  const warnings = issues.filter((issue) => issue.severity === "warning");
  const ok = errors.length === 0 && (!options.strictWarnings || warnings.length === 0);
  return { ...result, errors, warnings, ok };
}

/** Cordis `Service` at `ctx.loci` executing workspace verification and `"loci/check"` hooks. */
export class LociHostService extends Service {
  constructor(ctx: Context, readonly config: ResolvedLociConfig) {
    super(ctx, "loci");
  }

  /** Registers a `"loci/check"` listener on this service's context and returns an async disposer. */
  registerCheckRule(rule: (payload: CheckHookPayload) => void | Promise<void>): () => Promise<void> {
    const dispose = this.ctx.on("loci/check", rule);
    return async () => { await dispose(); };
  }

  /**
   * Runs built-in workspace and drift checks, awaits all `"loci/check"` listeners, and returns sorted results.
   *
   * @throws {Error} When an explicit `options.base` does not resolve to a Git commit.
   */
  async check(options: CheckOptions = {}): Promise<CheckResult> {
    const run = runBuiltInChecks(this.config, options);
    await this.ctx.parallel("loci/check", { config: this.config, options, issues: run.issues });
    return finishCheck(run, options);
  }

  /**
   * Runs built-in checks and synchronous `"loci/check"` listeners.
   *
   * Async listeners will not finish before the result is returned; use `check()` when rules await.
   *
   * @throws {Error} When an explicit `options.base` does not resolve to a Git commit.
   */
  checkSync(options: CheckOptions = {}): CheckResult {
    const run = runBuiltInChecks(this.config, options);
    this.ctx.emit("loci/check", { config: this.config, options, issues: run.issues });
    return finishCheck(run, options);
  }
}

function docBudgetsPlugin(ctx: Context) {
  ctx.on("loci/check", ({ config, issues }) => {
    for (const [sourcePath, { maxLines, maxWords }] of Object.entries(config.budgets)) {
      const path = resolve(config.repoRoot, sourcePath);
      if (!isRealpathInsideRepo(path, config.repoRoot) || !statPath(path)?.isFile()) continue;
      const content = readFileSync(path, "utf8");
      const exceeded: string[] = [];
      if (maxLines !== undefined) {
        const lines = countFileLines(content);
        if (lines > maxLines) exceeded.push(`${lines} lines, max ${maxLines}`);
      }
      if (maxWords !== undefined) {
        const words = content.match(/\S+/g)?.length ?? 0;
        if (words > maxWords) exceeded.push(`${words} words, max ${maxWords}`);
      }
      if (exceeded.length) {
        issues.push({
          severity: "error", kind: "invalid-decision", sourcePath,
          detail: `Document "${sourcePath}" exceeds budget (${exceeded.join("; ")}).`,
        });
      }
    }
  });
}

/**
 * Creates a Cordis host `Context` with `ctx.loci` and document-budget checks registered synchronously,
 * then starts optional `plugins` (whose fibers initialize asynchronously).
 *
 * @throws {Error} When `configInput` cannot be loaded or validated.
 */
export function createLociHost(configInput?: LociConfig, plugins?: Plugin[]): Context {
  const config = loadLociConfig(configInput?.repoRoot, configInput);
  const ctx = new Context();
  // Cordis starts plugin fibers asynchronously; register core host services synchronously for immediate checkSync() calls.
  new LociHostService(ctx, config);
  docBudgetsPlugin(ctx);
  for (const plugin of plugins ?? []) ctx.plugin(plugin);
  return ctx;
}
