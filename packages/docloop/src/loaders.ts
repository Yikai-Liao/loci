import { docsLoader } from '@astrojs/starlight/loaders';
import type { Loader } from 'astro/loaders';

export type DocloopBuildMode = 'preview' | 'production';

/**
 * Resolves effective docloop build mode:
 * explicit plugin option > DOCLOOP_MODE env > DOCLOOP_RESOLVED_MODE (set by plugin setup) > command default.
 */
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

/**
 * Wraps any Starlight-compatible `Loader` so `status: draft | aligned` entries are excluded
 * at the Astro Content Layer in `production` mode.
 */
export function wrapDocsLoader(base: Loader): Loader {
  return {
    name: 'docloop-docs-loader',
    async load(context) {
      await base.load(context);
      const mode = resolveModeForLoader();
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
 * at the Astro Content Layer in `production` mode so zero HTML/search/sidebar artifacts are emitted.
 */
export function docloopDocsLoader(
  options?: Parameters<typeof docsLoader>[0],
): Loader {
  return wrapDocsLoader(docsLoader(options));
}
