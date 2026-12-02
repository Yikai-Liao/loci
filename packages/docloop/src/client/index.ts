import { Context, type Fiber, type Plugin } from '@deepseek-ai/cordis';
import { PageService, type PageServiceConfig } from './services/page.js';
import { ThemeService } from './services/theme.js';
import { FeedbackService } from './services/feedback.js';
import { AnchorsService } from './services/anchors.js';
import { SandboxService } from './services/sandbox.js';
import { marginNotesPlugin } from './plugins/margin-notes.js';
import { composerPlugin } from './plugins/composer.js';
import { reviewDrawerPlugin } from './plugins/review-drawer.js';
import { askPlugin } from './plugins/ask.js';
import { mermaidPlugin } from './plugins/mermaid.js';
import { embedPlugin } from './plugins/embed.js';
import {
  componentsPlugin,
  registerProjectComponents,
  getComponentFiber,
  clearRegisteredProjectComponentsForTests,
} from './plugins/components.js';

export * from './types.js';
export * from './ui-helpers.js';
export { PageService } from './services/page.js';
export { ThemeService } from './services/theme.js';
export { FeedbackService } from './services/feedback.js';
export { AnchorsService } from './services/anchors.js';
export { SandboxService, parseDeclaredCaps } from './services/sandbox.js';
export { marginNotesPlugin } from './plugins/margin-notes.js';
export { composerPlugin } from './plugins/composer.js';
export { reviewDrawerPlugin } from './plugins/review-drawer.js';
export { askPlugin } from './plugins/ask.js';
export { mermaidPlugin } from './plugins/mermaid.js';
export { embedPlugin } from './plugins/embed.js';
export {
  componentsPlugin,
  registerProjectComponents,
  getComponentFiber,
  clearRegisteredProjectComponentsForTests,
} from './plugins/components.js';

export const DocloopHostPlugin: Plugin<PageServiceConfig> = {
  name: 'docloop-host',
  apply(ctx, config = {}) {
    ctx.plugin(PageService, config);
    ctx.plugin(ThemeService);
    ctx.plugin(FeedbackService);
    ctx.plugin(AnchorsService);
    ctx.plugin(SandboxService);

    ctx.plugin(marginNotesPlugin);
    ctx.plugin(composerPlugin);
    ctx.plugin(reviewDrawerPlugin);
    ctx.plugin(askPlugin);
    ctx.plugin(mermaidPlugin);
    ctx.plugin(embedPlugin);
    ctx.plugin(componentsPlugin);
  },
};

export interface MountedDocloopHost {
  ctx: Context;
  fiber: Fiber;
  dispose: () => Promise<void>;
  reapply: () => Promise<MountedDocloopHost>;
}

let activeHost: MountedDocloopHost | null = null;
let mountQueue: Promise<unknown> = Promise.resolve();

export function getActiveHost(): MountedDocloopHost | null {
  return activeHost;
}

export function mountDocloopHost(config: PageServiceConfig = {}): Promise<MountedDocloopHost> {
  const task = mountQueue.then(async () => {
    if (activeHost) {
      const prev = activeHost;
      activeHost = null;
      await prev.fiber.dispose();
    }

    const root = new Context();
    const fiber = await root.plugin(DocloopHostPlugin, config);

    const handle: MountedDocloopHost = {
      ctx: root,
      fiber,
      dispose: async () => {
        if (activeHost === handle) activeHost = null;
        await fiber.dispose();
      },
      reapply: () => mountDocloopHost(config),
    };
    activeHost = handle;
    return handle;
  });

  mountQueue = task.catch(() => {});
  return task;
}

function scheduleBootstrap(): void {
  void mountDocloopHost();
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', scheduleBootstrap);
  } else {
    scheduleBootstrap();
  }
  document.addEventListener('astro:page-load', scheduleBootstrap);
}
