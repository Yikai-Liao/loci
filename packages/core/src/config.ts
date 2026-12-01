/**
 * Host configuration loader, POSIX path normalization, role-tier classification,
 * and environment-aware source link formatting.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, isAbsolute, posix, relative, resolve, sep, win32 } from "node:path";
import type { DocBudgetRule, LocaleConfig, LociConfig, MemoryTier, ResolvedLociConfig, ResolvedLociSite } from "./types.ts";

/** Converts platform path separators to POSIX forward slashes. */
export function toPosix(p: string): string {
  return p.replaceAll("\\", "/").replaceAll(sep, "/");
}

/** Strips leading `./` or `/` and trailing `/` segments, returning `"."` when empty. */
export function normalizeRelPosix(p: string): string {
  return toPosix(p).replace(/^(?:\.\/|\/)+|\/+$/g, "") || ".";
}

/**
 * Verifies symlink containment within the repository root via `realpathSync`.
 *
 * @returns `false` when either path cannot be resolved on disk or `absTarget` escapes `absRepoRoot`.
 */
export function isRealpathInsideRepo(absTarget: string, absRepoRoot: string): boolean {
  try {
    const realRoot = realpathSync(absRepoRoot);
    const realTarget = realpathSync(absTarget);
    const rel = toPosix(relative(realRoot, realTarget));
    return rel === "" || (!rel.startsWith("../") && rel !== ".." && !isAbsolute(rel));
  } catch {
    return false;
  }
}

/** Normalizes a site base path to `"/"` or `"/<segment>/"`. */
export function normalizeBase(base = "/"): string {
  const path = base.trim().replace(/^\/+|\/+$/g, "");
  return path ? `/${path}/` : "/";
}

/** Joins a site `base` path and document `slug` without duplicate slashes. */
export function joinRoute(base: string, slug: string): string {
  return normalizeBase(base) + slug.replace(/^\/+|\/+$/g, "");
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Returns `true` only for plain `{}` or `Object.create(null)` objects. */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!isObject(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function resolveBudgets(value: unknown): Record<string, DocBudgetRule> {
  if (value === undefined) return {};
  if (!isPlainObject(value)) throw new Error('Config "budgets" must be a plain object.');

  return Object.fromEntries(Object.entries(value).map(([path, rule]) => {
    const relPath = posix.normalize(normalizeRelPosix(path));
    if (!path.trim() || path.includes("\0") || win32.isAbsolute(path) || isAbsolute(path)
      || /^[A-Za-z]:/.test(path) || relPath === "." || relPath === ".." || relPath.startsWith("../")) {
      throw new Error(`Budget path "${path}" must name a repo-relative file.`);
    }
    if (!isPlainObject(rule)) throw new Error(`Budget for "${path}" must be a plain object.`);
    for (const [key, limit] of Object.entries(rule)) {
      if ((key !== "maxLines" && key !== "maxWords")
        || (limit !== undefined && (typeof limit !== "number" || !Number.isInteger(limit) || limit < 0))) {
        throw new Error(`Budget for "${path}" must specify non-negative integer maxLines or maxWords limits.`);
      }
    }
    return [relPath, { ...rule }];
  }));
}

function readPackage(root: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
    return isObject(value) ? value : {};
  } catch {
    return {};
  }
}

function packageRepositoryUrl(repository: unknown): string | undefined {
  const url = isObject(repository) ? repository.url : repository;
  if (typeof url !== "string") return undefined;
  return url.trim()
    .replace(/^git\+/, "")
    .replace(/^github:/, "https://github.com/")
    .replace(/\/+$/, "")
    .replace(/\.git$/, "");
}

/**
 * Resolves workspace defaults merged with `loci.config.json` (or `package.json#loci`) and caller overrides.
 *
 * Auto-detects `docs/canvases` when `paths.canvases` is omitted.
 *
 * @throws {Error} When `loci.config.json` is unreadable/non-object or `budgets` contains invalid paths or limits.
 */
export function loadLociConfig(repoRoot?: string, overrides?: LociConfig): ResolvedLociConfig {
  const resolvedRoot = resolve(overrides?.repoRoot ?? repoRoot ?? process.cwd());
  const pkg = readPackage(resolvedRoot);
  const configPath = resolve(resolvedRoot, "loci.config.json");
  let fileConfig: LociConfig = {};
  if (existsSync(configPath)) {
    try {
      const value: unknown = JSON.parse(readFileSync(configPath, "utf8"));
      if (!isObject(value)) throw new Error("Expected a JSON object.");
      fileConfig = value;
    } catch (error) {
      throw new Error(`Could not load "${configPath}". ${error instanceof Error ? error.message : error}`);
    }
  } else if (isObject(pkg.loci)) {
    fileConfig = pkg.loci;
  }

  const merged = { ...fileConfig, ...overrides };
  const paths = { ...fileConfig.paths, ...overrides?.paths };
  const site = { ...fileConfig.site, ...overrides?.site };
  const i18nRaw = { ...fileConfig.i18n, ...overrides?.i18n };
  const defaultLocale = i18nRaw.defaultLocale?.trim() || "en";
  const rawLocales = isPlainObject(i18nRaw.locales) ? i18nRaw.locales : {};
  const locales: Record<string, LocaleConfig> = {};
  for (const code of new Set([defaultLocale, ...Object.keys(rawLocales)])) {
    const entry = isPlainObject(rawLocales[code]) ? rawLocales[code] : {};
    locales[code] = {
      label: typeof entry.label === "string" && entry.label.trim() ? entry.label.trim() : code.toUpperCase(),
      lang: typeof entry.lang === "string" && entry.lang.trim() ? entry.lang.trim() : code,
      ...(isPlainObject(entry.sectionLabels)
        ? {
            sectionLabels: Object.fromEntries(
              Object.entries(entry.sectionLabels).filter(([, v]) => typeof v === "string"),
            ) as Record<string, string>,
          }
        : {}),
    };
  }
  const l2 = paths.l2 ?? ["docs"];
  const defaultCanvasDir = resolve(resolvedRoot, "docs/canvases");
  const canvases = paths.canvases !== undefined
    ? normalizeRelPosix(paths.canvases)
    : existsSync(defaultCanvasDir) && statSync(defaultCanvasDir, { throwIfNoEntry: false })?.isDirectory()
      ? "docs/canvases"
      : undefined;
  const pkgName = typeof pkg.name === "string" ? pkg.name : undefined;
  const pkgDescription = typeof pkg.description === "string" ? pkg.description : undefined;

  return {
    repoRoot: resolvedRoot,
    paths: {
      l0: normalizeRelPosix(paths.l0 ?? "docs/drafts"),
      l1: normalizeRelPosix(paths.l1 ?? "docs/decisions"),
      l2: (Array.isArray(l2) ? l2 : [l2]).map(normalizeRelPosix),
      views: normalizeRelPosix(paths.views ?? "docs/_views"),
      harness: (paths.harness ?? ["AGENTS.md", "README.md", "ROADMAP.md"]).map(normalizeRelPosix),
      canvases,
    },
    site: {
      title: site.title?.trim() || pkgName || basename(resolvedRoot),
      description: site.description?.trim() ?? pkgDescription ?? "",
      repositoryUrl: (site.repositoryUrl?.trim() ?? packageRepositoryUrl(pkg.repository) ?? "").replace(/\/+$/, ""),
      defaultBranch: site.defaultBranch?.trim() || "main",
      base: normalizeBase(site.base ?? "/"),
      editorUriTemplate: site.editorUriTemplate?.trim() || "vscode://file/{absPath}:{line}",
    },
    i18n: {
      defaultLocale,
      locales,
      dir: normalizeRelPosix(i18nRaw.dir ?? "docs/_i18n"),
    },
    sources: merged.sources,
    glossary: merged.glossary ?? [],
    budgets: resolveBudgets(merged.budgets),
    viewFenceNames: [...new Set(["view", ...(merged.viewFenceAliases ?? [])].filter(
      (name) => typeof name === "string" && name.trim().length > 0,
    ))],
    strict: merged.strict ?? true,
  };
}

function isAtOrBelow(path: string, directory: string): boolean {
  return path === directory || path.startsWith(`${directory}/`);
}

/** Checks lexical prefix and symlink `realpath` containment under `l0Dir` so symlinks cannot leak drafts. */
export function isL0Path(relPath: string, l0Dir: string, repoRoot: string): boolean {
  return isAtOrBelow(relPath, l0Dir)
    || isRealpathInsideRepo(resolve(repoRoot, relPath), resolve(repoRoot, l0Dir));
}

/** Returns `true` for paths inside `config.paths.views` or any `_views` subdirectory. */
export function isViewsPath(relPosixPath: string, config: Pick<ResolvedLociConfig, "paths">): boolean {
  return isAtOrBelow(relPosixPath, config.paths.views) || /(?:^|\/)_views(?:\/|$)/.test(relPosixPath);
}

/** Returns `true` for paths inside `config.i18n.dir` or any `_i18n` overlay directory. */
export function isI18nPath(relPosixPath: string, config: Pick<ResolvedLociConfig, "i18n">): boolean {
  return isAtOrBelow(relPosixPath, config.i18n.dir) || /(?:^|\/)_i18n(?:\/|$)/.test(relPosixPath);
}

/** Classifies a repo-relative path using precedence: `_views` / `_i18n` (`"excluded"`) > `l0` > `l1` > `harness` > `l2`. */
export function classifyDocTier(relPosixPath: string, config: ResolvedLociConfig): MemoryTier | "excluded" {
  if (isViewsPath(relPosixPath, config) || isI18nPath(relPosixPath, config)) return "excluded";
  if (isAtOrBelow(relPosixPath, config.paths.l0)) return "l0";
  if (isAtOrBelow(relPosixPath, config.paths.l1)) return "l1";
  if (config.paths.harness.includes(relPosixPath)) return "harness";
  if (config.paths.l2.some((dir) => dir === "." || isAtOrBelow(relPosixPath, dir))) return "l2";
  return "excluded";
}

/**
 * Formats `<repo> @ <shortSha>[ (dirty)]`, falling back to the checked-out branch or `site.defaultBranch`
 * when `HEAD` is unborn or Git metadata is unavailable.
 */
export function resolveRepoRef(repoRoot: string, site: ResolvedLociSite): string {
  const repoName = site.repositoryUrl.replace(/\/+$/, "").split("/").at(-1) || site.title || basename(repoRoot);
  const git = (args: string[]) => spawnSync("git", args, { cwd: repoRoot, encoding: "utf8" });
  const rev = git(["rev-parse", "--short", "HEAD"]);
  if (rev.status === 0 && rev.stdout.trim()) {
    const status = git(["status", "--porcelain"]);
    const dirty = status.status === 0 && status.stdout.trim().length > 0;
    return `${repoName} @ ${rev.stdout.trim()}${dirty ? " (dirty)" : ""}`;
  }
  const branch = git(["symbolic-ref", "--short", "HEAD"]);
  return `${repoName} @ ${(branch.status === 0 && branch.stdout.trim()) || site.defaultBranch}`;
}

/**
 * Formats a target or component jump URI: `editorUriTemplate` in `isDev` mode,
 * `${repositoryUrl}/blob/${defaultBranch}/...` in static builds, or a `#relPath` fallback.
 */
export function formatSourceHref(opts: { repoRoot: string; relPath: string; line?: number; isDev: boolean; site: ResolvedLociSite }): string {
  const { repoRoot, relPath, isDev, site } = opts;
  const line = opts.line && opts.line >= 1 ? opts.line : 1;
  if (isDev) {
    const values = { absPath: toPosix(resolve(repoRoot, relPath)), relPath, line: String(line) };
    return site.editorUriTemplate.replace(/\{(absPath|relPath|line)\}/g, (_, key: keyof typeof values) => values[key]);
  }
  if (site.repositoryUrl) {
    return `${site.repositoryUrl}/blob/${site.defaultBranch}/${relPath}${opts.line ? `#L${opts.line}` : ""}`;
  }
  return `#${relPath}${opts.line ? `:L${opts.line}` : ""}`;
}
