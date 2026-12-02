import fsSync from 'node:fs';
import path from 'node:path';
import { Context, type Fiber, type Plugin } from '@deepseek-ai/cordis';
import { BuilderService } from './services/builder.js';
import { EventStreamService } from './services/events.js';
import { HttpServerService } from './services/http.js';
import { WatcherService } from './services/watcher.js';
import type { DocloopServeConfig } from './types.js';

export * from './types.js';
export { BuilderService } from './services/builder.js';
export { EventStreamService } from './services/events.js';
export { WatcherService } from './services/watcher.js';
export { HttpServerService, injectLiveMetaIntoHtml } from './services/http.js';

const ASTRO_CONFIG_CANDIDATES = [
  'astro.config.mjs',
  'astro.config.ts',
  'astro.config.js',
  'astro.config.cjs',
];

/**
 * Best-effort extraction of `base: '...'` from `astro.config.*` so `docloop serve`
 * works out of the box on sites mounted under a non-root base path.
 */
export function detectAstroBaseUrl(siteRoot: string): string {
  for (const filename of ASTRO_CONFIG_CANDIDATES) {
    const full = path.join(siteRoot, filename);
    if (!fsSync.existsSync(full)) continue;
    try {
      const text = fsSync.readFileSync(full, 'utf8');
      const match = text.match(/\bbase\s*:\s*['"`]([^'"`]+)['"`]/);
      if (match?.[1]) {
        return match[1];
      }
    } catch {
      // ignore unreadable config
    }
  }
  return '/';
}

export const DocloopServerPlugin: Plugin<DocloopServeConfig> = {
  name: 'docloop-server',
  apply(ctx: Context, config: DocloopServeConfig) {
    ctx.plugin(BuilderService, config);
    ctx.plugin(EventStreamService);
    ctx.plugin(WatcherService, config);
    ctx.plugin(HttpServerService, config);
  },
};

export interface RunningDocloopServer {
  ctx: Context;
  fiber: Fiber;
  url: string;
  port: number;
  close: () => Promise<void>;
}

/**
 * Starts the Node Cordis local review server (`docloop serve`).
 *
 * - **What it hides**: Wiring `BuilderService`, `EventStreamService`, `WatcherService`, and
 *   `HttpServerService` in one Cordis root context, performing the initial static build into
 *   an isolated A/B staging slot, and binding the HTTP listener.
 * - **Contract**: Resolves once the initial build finishes (unless `skipInitialBuild` is true)
 *   and the HTTP server is listening. Calling `close()` disposes the Cordis fiber, tearing down
 *   the HTTP server, SSE streams, file watchers, and any in-flight build child process.
 */
export async function startDocloopServer(config: DocloopServeConfig): Promise<RunningDocloopServer> {
  const siteRoot = path.resolve(config.siteRoot);
  const resolvedConfig: DocloopServeConfig = {
    ...config,
    siteRoot,
    baseUrl: config.baseUrl ?? detectAstroBaseUrl(siteRoot),
  };

  const ctx = new Context();
  const ready = new Promise<void>((resolve) => {
    ctx.inject(['builder', 'sse', 'http'], () => {
      resolve();
    });
  });
  const fiber = await ctx.plugin(DocloopServerPlugin, resolvedConfig);
  await ready;

  try {
    const httpService = ctx.http;
    const builderService = ctx.builder;
    await builderService.ensureInitialBuild();
    const { url, port } = await httpService.listen();

    return {
      ctx,
      fiber,
      url,
      port,
      close: async () => {
        await fiber.dispose();
        await httpService.stop();
      },
    };
  } catch (err) {
    await fiber.dispose().catch(() => {});
    throw err;
  }
}
