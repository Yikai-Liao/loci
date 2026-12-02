import crypto from 'node:crypto';
import fsSync from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { docsLoader } from '@astrojs/starlight/loaders';
import type { Loader } from 'astro/loaders';
import { parseDoc } from './doc-model.js';
import { findRepoRoot } from './project.js';
import { resolveSafeRepoFileSync } from './code-ref.js';

export type DocloopBuildMode = 'preview' | 'production';

export function resolveDocloopMode(
  optionMode?: DocloopBuildMode,
  command?: string,
): DocloopBuildMode {
  if (optionMode === 'preview' || optionMode === 'production') {
    return optionMode;
  }
  const envMode = process.env.DOCLOOP_MODE;
  if (envMode === 'preview' || envMode === 'production') {
    return envMode;
  }
  const resolved = process.env.DOCLOOP_RESOLVED_MODE;
  if (resolved === 'preview' || resolved === 'production') {
    return resolved;
  }
  return command === 'dev' ? 'preview' : 'production';
}

function resolveModeForLoader(): DocloopBuildMode {
  const resolved = process.env.DOCLOOP_RESOLVED_MODE;
  if (resolved === 'preview' || resolved === 'production') {
    return resolved;
  }
  const envMode = process.env.DOCLOOP_MODE;
  if (envMode === 'preview' || envMode === 'production') {
    return envMode;
  }
  return 'production';
}

interface CodeDepRecord {
  absPath: string;
  digest: string;
}

const CODE_DEPS_META_KEY = 'docloop-code-deps';
const BUILD_MODE_META_KEY = 'docloop-last-build-mode';

function digestFileSync(absPath: string): string {
  try {
    if (!fsSync.existsSync(absPath) || !fsSync.statSync(absPath).isFile()) {
      return '<missing>';
    }
    return crypto.createHash('sha1').update(fsSync.readFileSync(absPath)).digest('hex');
  } catch {
    return '<missing>';
  }
}

/**
 * Wraps any Starlight-compatible `Loader` so:
 * 1) docs containing `::code` invalidate Astro's content cache whenever referenced source files change (build & dev), and
 * 2) `status: draft | aligned` entries are excluded at the Content Layer in `production` mode.
 */
export function wrapDocsLoader(base: Loader): Loader {
  return {
    name: 'docloop-docs-loader',
    async load(context) {
      const siteRoot = context.config?.root
        ? fileURLToPath(context.config.root)
        : undefined;
      const repoRoot = siteRoot ? findRepoRoot(siteRoot) : undefined;
      const mode = resolveModeForLoader();

      // Clear stale rendered HTML (e.g. :::agent visibility) whenever build mode flips between preview and production
      const prevMode = context.meta?.get?.(BUILD_MODE_META_KEY);
      if (prevMode && prevMode !== mode) {
        context.store.clear?.();
      }
      context.meta?.set?.(BUILD_MODE_META_KEY, mode);

      // Invalidate cached entries whose ::code referenced source files changed since last build
      if (repoRoot && context.meta?.get) {
        try {
          const prevRaw = context.meta.get(CODE_DEPS_META_KEY);
          if (prevRaw) {
            const prevDeps = JSON.parse(prevRaw) as Record<string, CodeDepRecord[]>;
            for (const [docId, deps] of Object.entries(prevDeps)) {
              if (!Array.isArray(deps) || deps.length === 0) continue;
              const stale = deps.some((dep) => digestFileSync(dep.absPath) !== dep.digest);
              if (stale) {
                context.store.delete(docId);
              }
            }
          }
        } catch {
          // ignore corrupted cache metadata
        }
      }

      await base.load(context);

      // Track ::code dependencies for future builds and watch them in dev mode
      if (siteRoot && repoRoot) {
        const nextDeps: Record<string, CodeDepRecord[]> = {};
        const depToDocs = new Map<string, Set<{ id: string; absDocPath: string }>>();

        for (const [id, entry] of [...context.store.entries()]) {
          const relFile = (entry as { filePath?: string }).filePath;
          let raw = typeof (entry as { body?: unknown }).body === 'string'
            ? ((entry as { body: string }).body)
            : '';
          const absDocPath = relFile ? path.resolve(siteRoot, relFile) : '';
          if (!raw && absDocPath && fsSync.existsSync(absDocPath)) {
            try {
              raw = fsSync.readFileSync(absDocPath, 'utf8');
            } catch {
              raw = '';
            }
          }
          if (!raw || !raw.includes('::code')) continue;

          try {
            const parsed = parseDoc(raw, { id, path: absDocPath || id });
            if (parsed.codeRefs.length === 0) continue;
            const records: CodeDepRecord[] = [];
            for (const ref of parsed.codeRefs) {
              if (!ref.src) continue;
              const safe = resolveSafeRepoFileSync(repoRoot, ref.src);
              const absPath = safe.ok ? safe.absPath : path.resolve(repoRoot, ref.src);
              records.push({ absPath, digest: digestFileSync(absPath) });
              if (absDocPath) {
                let docsSet = depToDocs.get(absPath);
                if (!docsSet) {
                  docsSet = new Set();
                  depToDocs.set(absPath, docsSet);
                }
                docsSet.add({ id, absDocPath });
              }
            }
            if (records.length > 0) {
              nextDeps[id] = records;
            }
          } catch {
            // ignore parse error; check will report
          }
        }

        context.meta?.set?.(CODE_DEPS_META_KEY, JSON.stringify(nextDeps));

        if (context.watcher && depToDocs.size > 0) {
          for (const absPath of depToDocs.keys()) {
            context.watcher.add(absPath);
          }
          const handleDepEvent = (changedPath: string) => {
            const resolved = path.resolve(changedPath);
            const affected = depToDocs.get(resolved);
            if (!affected) return;
            for (const item of affected) {
              context.store.delete(item.id);
              (context.watcher as { emit?: (ev: string, p: string) => void } | undefined)?.emit?.(
                'change',
                item.absDocPath,
              );
            }
          };
          context.watcher.on('change', handleDepEvent);
          context.watcher.on('add', handleDepEvent);
          context.watcher.on('unlink', handleDepEvent);
        }
      }

      if (mode === 'production') {
        for (const [id, entry] of [...context.store.entries()]) {
          const status = (entry?.data as { status?: unknown } | undefined)?.status;
          if (status === 'draft' || status === 'aligned') {
            context.store.delete(id);
          }
        }
      }
    },
  };
}

/**
 * Starlight `docsLoader()` wrapper that excludes `status: draft | aligned` entries
 * at the Astro Content Layer in `production` mode and invalidates `::code` cache entries.
 */
export function docloopDocsLoader(
  options?: Parameters<typeof docsLoader>[0],
): Loader {
  return wrapDocsLoader(docsLoader(options));
}
