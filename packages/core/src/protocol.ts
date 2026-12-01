/**
 * Host protocol parser and static validator for Markdown `view` fences, `targets` anchors,
 * and `L1` decision records. Runs directly over Markdown ASTs without Astro or Shiki.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, posix, relative, resolve, win32 } from "node:path";
import matter from "gray-matter";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { visit } from "unist-util-visit";
import { parse as parseYaml } from "yaml";
import { isL0Path, isPlainObject, isRealpathInsideRepo, normalizeRelPosix, toPosix } from "./config.ts";
import { parseTargetAnchorSyntax } from "./pointer.ts";
import type { DecisionRecord, DiagnosticIssue, MemoryTier, TargetAnchor, ViewContract, ViewIsolation } from "./types.ts";

const markdown = unified().use(remarkParse);

/** Counts non-empty-trailing lines in `content` (`0` for empty strings). */
export function countFileLines(content: string): number {
  return content.length === 0 ? 0 : content.replace(/\r?\n$/, "").split(/\r?\n/).length;
}

const commentPrefix = /^(?:\/\/|\*(?:\s|$)|\/\*|--|;(?:;|\s)|#(?!include\b|define\b|pragma\b|if\b|ifdef\b|ifndef\b))/;
const declarationPrefix = /^\s*(?:export\s+)?(?:default\s+)?(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:function|class|interface|type|const|let|var|enum|struct|trait|fn|def|func)\s+/;
const controlFlowPrefix = /^(?:if|for|while|switch|return|else)\b/;

/**
 * Resolves the 1-based line number of `symbol` in `sourceContent` using whole-token matching.
 *
 * Precedence: first declaration > first function-like call > first non-comment occurrence > first comment occurrence.
 *
 * @returns 1-based line number, or `null` when the identifier does not appear.
 */
export function findSymbolLine(sourceContent: string, symbol: string): number | null {
  const escaped = symbol.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const tokenPattern = `(?<![A-Za-z0-9_$])${escaped}(?![A-Za-z0-9_$])`;
  const token = new RegExp(tokenPattern);
  const call = new RegExp(`${tokenPattern}\\s*\\(`);
  let functionLine: number | undefined;
  let codeLine: number | undefined;
  let anyLine: number | undefined;

  for (const [index, line] of sourceContent.split(/\r?\n/).entries()) {
    if (!token.test(line)) continue;
    anyLine ??= index + 1;
    const trimmed = line.trimStart();
    if (commentPrefix.test(trimmed)) continue;
    codeLine ??= index + 1;

    const prefix = declarationPrefix.exec(line)?.[0];
    const declared = prefix !== undefined && token.exec(line.slice(prefix.length))?.index === 0;
    const resemblesFunction = line.length - trimmed.length <= 2 && call.test(line) && !controlFlowPrefix.test(trimmed);
    if (declared) return index + 1;
    if (resemblesFunction) functionLine ??= index + 1;
  }
  return functionLine ?? codeLine ?? anyLine ?? null;
}

/** Counts lines occupied by a leading `---` YAML frontmatter block so body AST lines map back to source lines. */
export function countFrontmatterLines(rawMarkdown: string): number {
  if (!/^---\r?\n/.test(rawMarkdown)) return 0;
  const closingDelimiter = rawMarkdown.indexOf("\n---", 3);
  if (closingDelimiter === -1) return countFileLines(rawMarkdown);
  return countFileLines(rawMarkdown.slice(0, closingDelimiter + 4));
}

/**
 * Splits a Markdown document into normalized frontmatter, body text, and frontmatter `lineOffset`.
 *
 * @throws {Error} When the leading YAML frontmatter is malformed.
 */
export function parseDocumentMarkdown(rawMarkdown: string) {
  const lineOffset = countFrontmatterLines(rawMarkdown);
  const parsed = lineOffset ? matter(rawMarkdown, {}) : undefined;
  return {
    frontmatter: isPlainObject(parsed?.data) ? parsed.data : {},
    bodyMarkdown: parsed?.content ?? rawMarkdown,
    lineOffset,
  };
}

function isNonemptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isRegularFile(path: string): boolean {
  return existsSync(path) && statSync(path, { throwIfNoEntry: false })?.isFile() === true;
}

function resolveAssetPath(path: string, docDir: string, repoRoot: string): string | null {
  if (isAbsolute(path) || win32.isAbsolute(path) || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(path)) return null;
  const relPath = toPosix(relative(repoRoot, resolve(docDir, toPosix(path))));
  return !relPath || relPath === ".." || relPath.startsWith("../") || isAbsolute(relPath) ? null : relPath;
}

const reservedViewKeys = new Set(["id", "kind", "component", "fixture", "targets", "summary", "layout", "isolation"]);

/** Maps a component file path and isolation mode to its client driver ID (`svg-inline`, `json-canvas`, `iframe-sandbox`, or `dom-module`). */
export function resolveViewDriverId(componentPath: string, isolation: ViewIsolation): string {
  if (componentPath.endsWith(".svg")) return "svg-inline";
  if (componentPath.endsWith(".canvas")) return "json-canvas";
  if (isolation === "iframe" || componentPath.endsWith(".html")) return "iframe-sandbox";
  return "dom-module";
}

/**
 * Parses `view` fenced code blocks (plus any `viewFenceNames` aliases) from a Markdown body.
 *
 * Validates YAML schema, unique `id`, `isolation` compatibility, and relative path/anchor syntax
 * without reading referenced files on disk.
 */
export function parseDocViews(opts: {
  bodyMarkdown: string;
  docPath: string;
  repoRoot: string;
  viewFenceNames?: string[];
  lineOffset?: number;
}, tree = markdown.parse(opts.bodyMarkdown)): { views: ViewContract[]; issues: DiagnosticIssue[] } {
  const { docPath } = opts;
  const repoRoot = resolve(opts.repoRoot);
  const docDir = dirname(resolve(repoRoot, docPath));
  const fenceNames = new Set(opts.viewFenceNames ?? ["view"]);
  const views: ViewContract[] = [];
  const issues: DiagnosticIssue[] = [];
  const ids = new Set<string>();

  visit(tree, "code", (node) => {
    if (!node.lang || !fenceNames.has(node.lang)) return;
    const fenceLine = (node.position?.start.line ?? 1) + (opts.lineOffset ?? 0);
    const issue = (detail: string, kind: "invalid-view" | "broken-target" = "invalid-view") => {
      issues.push({ severity: "error", kind, sourcePath: docPath, line: fenceLine, detail });
    };

    let raw: unknown;
    try {
      raw = parseYaml(node.value);
    } catch (error) {
      issue(`Invalid view YAML. ${error instanceof Error ? error.message : error}`);
      return;
    }
    if (!isPlainObject(raw)) {
      issue("View YAML must be a mapping.");
      return;
    }

    const { id, kind, component, fixture, targets: rawTargets, summary } = raw;
    if (typeof id !== "string" || !/^[A-Za-z0-9_/-]+$/.test(id)) {
      return issue('View field "id" must match [A-Za-z0-9_/-]+.');
    }
    if (ids.has(id)) return issue(`Duplicate view "id" "${id}".`);
    ids.add(id);
    if (!isNonemptyString(kind)) return issue('View field "kind" must be a non-empty string.');
    if (!isNonemptyString(component)) return issue('View field "component" must be a non-empty string.');
    if (!isNonemptyString(summary)) return issue('View field "summary" must be a non-empty string.');

    const componentPath = resolveAssetPath(component, docDir, repoRoot);
    if (componentPath === null) return issue(`View field "component" (${component}) must be a relative path within the repository.`);

    const isolation = raw.isolation === undefined
      ? componentPath.endsWith(".html") ? "iframe" : "none"
      : raw.isolation;
    if (isolation !== "none" && isolation !== "shadow" && isolation !== "iframe") {
      return issue('View field "isolation" must be none, shadow, or iframe.');
    }
    const driverId = resolveViewDriverId(componentPath, isolation);
    if (isolation === "iframe" && (driverId === "svg-inline" || driverId === "json-canvas")) {
      return issue(`Component "${componentPath}" does not support iframe isolation.`);
    }

    let fixturePath: string | undefined;
    if (fixture !== undefined) {
      if (!isNonemptyString(fixture)) return issue('View field "fixture" must be a non-empty string.');
      const relPath = resolveAssetPath(fixture, docDir, repoRoot);
      if (relPath === null) return issue(`View field "fixture" (${fixture}) must be a relative path within the repository.`);
      fixturePath = relPath;
    }

    const layout = raw.layout === undefined
      ? node.meta?.match(/(?:^|\s)layout=["']?(inline|breakout|scrolly)["']?/)?.[1] ?? "breakout"
      : raw.layout;
    if (layout !== "inline" && layout !== "breakout" && layout !== "scrolly") {
      return issue('View field "layout" must be inline, breakout, or scrolly.');
    }

    if (rawTargets !== undefined && (!Array.isArray(rawTargets) || rawTargets.some((target) => typeof target !== "string"))) {
      return issue('View field "targets" must be an array of strings.');
    }
    const targets: TargetAnchor[] = [];
    for (const rawTarget of rawTargets ?? []) {
      const parsed = parseTargetAnchorSyntax(rawTarget);
      if (!parsed.ok) {
        issue(parsed.error, "broken-target");
        continue;
      }

      const path = toPosix(parsed.rawPath);
      const baseDir = path.startsWith("./") || path.startsWith("../") ? docDir : repoRoot;
      const relPath = toPosix(relative(repoRoot, resolve(baseDir, path)));
      if (relPath === ".." || relPath.startsWith("../") || isAbsolute(relPath)
        || isAbsolute(path) || win32.isAbsolute(parsed.rawPath)) {
        issue(`Target "${parsed.raw}" escapes the repository root.`, "broken-target");
        continue;
      }
      targets.push({ raw: parsed.raw, path: relPath, symbol: parsed.symbol, startLine: parsed.startLine, endLine: parsed.endLine });
    }

    const props = Object.fromEntries(Object.entries(raw).filter(([key]) => !reservedViewKeys.has(key)));
    views.push({
      id, kind, driverId, component, componentPath, summary, layout, isolation, targets, props, docPath, fenceLine,
      ...(typeof fixture === "string" ? { fixture, fixturePath } : {}),
    });
  });

  return { views, issues };
}

/**
 * Verifies referenced component, fixture, and target files on disk.
 *
 * Enforces non-`L0` draft isolation, symlink containment within `repoRoot`, JSON validity for `.canvas`/`.json`
 * assets, target line bounds, and `#symbol` presence, mutating `target.resolvedLine` on valid targets.
 */
export function verifyViewTargetsAndAssets(
  view: ViewContract,
  repoRoot: string,
  opts?: { docTier?: MemoryTier; l0Dir?: string },
): DiagnosticIssue[] {
  const absRoot = resolve(repoRoot);
  const issues: DiagnosticIssue[] = [];
  const issue = (kind: DiagnosticIssue["kind"], detail: string) => {
    issues.push({ severity: "error", kind, sourcePath: view.docPath, line: view.fenceLine, detail });
  };

  const verifyAsset = (role: "component" | "fixture", path: string, jsonExtension: string) => {
    const label = role === "component" ? "Component" : "Fixture";
    const draftLeak = opts?.docTier && opts.docTier !== "l0" && opts.l0Dir && isL0Path(path, opts.l0Dir, absRoot);
    if (draftLeak) {
      issue("invalid-view", `Non-L0 document "${view.docPath}" cannot reference L0 draft ${role} "${path}".`);
    }
    const absolute = resolve(absRoot, path);
    if (existsSync(absolute) && !isRealpathInsideRepo(absolute, absRoot)) {
      issue("invalid-view", `${label} "${path}" resolves through a symlink that escapes the repository root.`);
      return;
    }
    if (draftLeak) return;
    if (!isRegularFile(absolute)) {
      issue(`missing-${role}`, `${label} "${path}" is missing or is not a file.`);
    } else if (path.endsWith(jsonExtension)) {
      try {
        JSON.parse(readFileSync(absolute, "utf8"));
      } catch {
        issue(role === "component" ? "invalid-view" : "missing-fixture", `${label} "${path}" must contain valid JSON.`);
      }
    }
  };
  verifyAsset("component", view.componentPath, ".canvas");
  if (view.fixturePath) verifyAsset("fixture", view.fixturePath, ".json");

  for (const target of view.targets) {
    delete target.resolvedLine;
    const absTarget = resolve(absRoot, target.path);
    if (existsSync(absTarget) && !isRealpathInsideRepo(absTarget, absRoot)) {
      issue("broken-target", `Target "${target.path}" resolves through a symlink that escapes the repository root.`);
      continue;
    }
    if (!isRegularFile(absTarget)) {
      issue("broken-target", `Target "${target.path}" is missing or is not a file.`);
      continue;
    }

    const content = readFileSync(absTarget, "utf8");
    if (target.startLine !== undefined && target.endLine !== undefined) {
      const total = countFileLines(content);
      if (target.endLine > total) {
        issue("broken-target", `Line range :L${target.startLine}-L${target.endLine} in "${target.path}" exceeds file length (${total} lines).`);
      } else {
        target.resolvedLine = target.startLine;
      }
    } else if (target.symbol !== undefined) {
      const line = findSymbolLine(content, target.symbol);
      if (line === null) {
        issue("broken-target", `Symbol #${target.symbol} was not found in "${target.path}".`);
      } else {
        target.resolvedLine = line;
      }
    } else {
      target.resolvedLine = 1;
    }
  }
  return issues;
}

const decisionSections = [
  ["最终决定", "Decision"],
  ["放弃的候选方案", "Rejected Alternatives"],
  ["已作废的旧行为与兼容边界", "Obsolete Behavior & Compatibility Boundaries"],
] as const;

/**
 * Reads and validates an `L1` decision record from disk, returning `"invalid-decision"` diagnostics
 * for malformed frontmatter or missing required sections.
 *
 * @throws {Error} When reading `absFile` from disk fails.
 */
export function parseDecisionFile(absFile: string, repoRoot: string): { record?: DecisionRecord; issues: DiagnosticIssue[] } {
  const sourcePath = toPosix(relative(resolve(repoRoot), absFile));
  const raw = readFileSync(absFile, "utf8");
  let doc: ReturnType<typeof parseDocumentMarkdown>;
  try {
    doc = parseDocumentMarkdown(raw);
  } catch (error) {
    return { issues: [frontmatterIssue(sourcePath, error, true)] };
  }
  return parseDecisionMarkdown(sourcePath, doc);
}

/** Builds an error `DiagnosticIssue` for malformed YAML frontmatter in a decision or document file. */
export function frontmatterIssue(sourcePath: string, error: unknown, isDecision: boolean): DiagnosticIssue {
  return {
    severity: "error",
    kind: isDecision ? "invalid-decision" : "invalid-view",
    sourcePath,
    ...(isDecision ? {} : { line: 1 }),
    detail: `Invalid ${isDecision ? "decision" : "document"} frontmatter. ${error instanceof Error ? error.message : error}`,
  };
}

/**
 * Validates parsed decision frontmatter (`status`, non-empty repo-relative `affects`) and required
 * `H1` + three `H2` sections (Chinese or English headings), extracting `obsoleteBoundaries`.
 */
export function parseDecisionMarkdown(
  sourcePath: string,
  { frontmatter, bodyMarkdown }: ReturnType<typeof parseDocumentMarkdown>,
  tree = markdown.parse(bodyMarkdown),
): { record?: DecisionRecord; issues: DiagnosticIssue[] } {
  const issues: DiagnosticIssue[] = [];
  const issue = (detail: string) => {
    issues.push({ severity: "error", kind: "invalid-decision", sourcePath, detail });
  };

  const { status, branch, affects: rawAffects } = frontmatter;
  if (status !== "active" && status !== "superseded" && status !== "obsolete") {
    issue('Decision field "status" must be active, superseded, or obsolete.');
    return { issues };
  }
  if (!Array.isArray(rawAffects) || rawAffects.length === 0 || !rawAffects.every(isNonemptyString)) {
    issue('Decision field "affects" must be a non-empty array of non-empty paths.');
    return { issues };
  }
  const affects = rawAffects.map((path) => posix.normalize(normalizeRelPosix(path.trim())));
  if (affects.some((path) => path === ".." || path.startsWith("../") || /^[A-Za-z]:/.test(path))) {
    issue('Decision field "affects" must name paths within the repository.');
    return { issues };
  }

  let title = "";
  const sections: { title: string; start: number; end: number }[] = [];
  visit(tree, "heading", (node) => {
    if (node.depth !== 1 && node.depth !== 2) return;
    const parts: string[] = [];
    visit(node, (child) => {
      if (child.type === "text" || child.type === "inlineCode") parts.push(child.value);
    });
    const heading = parts.join("").trim();
    if (node.depth === 1) title ||= heading;
    else sections.push({ title: heading, start: node.position!.start.offset!, end: node.position!.end.offset! });
  });
  if (!title) issue("Decision is missing an H1 title.");
  const sectionIndices = decisionSections.map((names) => sections.findIndex(({ title }) => names.some((name) => name === title)));
  const missingSections = decisionSections.filter((_, index) => sectionIndices[index] === -1);
  if (missingSections.length > 0) {
    issue(`Decision is missing required sections: ${missingSections.map((names) => names.join(" / ")).join(", ")}.`);
  }
  if (issues.length > 0) return { issues };

  const obsoleteSectionIndex = sectionIndices[2];
  const obsoleteBoundaries = bodyMarkdown.slice(sections[obsoleteSectionIndex].end, sections[obsoleteSectionIndex + 1]?.start).trim();
  const record: DecisionRecord = {
    sourcePath, status, affects, title, obsoleteBoundaries,
    ...(typeof branch === "string" ? { branch } : {}),
  };
  return { record, issues };
}
