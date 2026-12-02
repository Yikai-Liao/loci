import type { Context, Fiber, Plugin } from '@deepseek-ai/cordis';
import { isNullable } from '@deepseek-ai/cosmokit';
import {
  HOST_SERVICE_KEYS,
  type ProjectComponentEntry,
  type ProjectComponentInstanceConfig,
  type ProjectComponentPlugin,
} from '../types.js';
import { observeElements } from '../dom-mount.js';

const registeredEntries = new Map<string, ProjectComponentEntry>();
const registryListeners = new Set<() => void>();
const elementFibers = new WeakMap<HTMLElement, Fiber>();

export function registerProjectComponents(entries: readonly ProjectComponentEntry[]): void {
  let added = false;
  for (const entry of entries) {
    if (!entry?.tag || typeof entry.load !== 'function') continue;
    registeredEntries.set(entry.tag, entry);
    added = true;
  }
  if (added) {
    for (const notify of registryListeners) notify();
  }
}

export function clearRegisteredProjectComponentsForTests(): void {
  registeredEntries.clear();
}

export function getComponentFiber(el: HTMLElement): Fiber | undefined {
  return elementFibers.get(el);
}

function readElementInstanceConfig(el: HTMLElement): ProjectComponentInstanceConfig {
  const attrs: Record<string, string> = {};
  for (const attr of Array.from(el.attributes)) {
    if (attr.name.startsWith('data-attr-')) {
      attrs[attr.name.slice('data-attr-'.length)] = attr.value;
    }
  }
  const label = (el.querySelector('.docloop-x__label')?.textContent ?? el.dataset.label ?? '').trim();
  return { el, attrs, label };
}

function createIsolatedComponentContext(
  ctx: Context,
  declaredInject: readonly string[] | undefined,
): Context {
  const allowed = new Set(Array.isArray(declaredInject) ? declaredInject : []);
  let scoped = ctx;
  for (const key of HOST_SERVICE_KEYS) {
    if (!allowed.has(key)) {
      scoped = scoped.isolate(key);
    }
  }
  return scoped;
}

function resolveComponentPlugin(
  raw: { default?: ProjectComponentPlugin } | ProjectComponentPlugin,
  fallbackName: string,
): ProjectComponentPlugin | null {
  const candidate = !isNullable(raw) && 'default' in raw && raw.default ? raw.default : (raw as ProjectComponentPlugin);
  if (candidate && typeof candidate.apply === 'function') {
    return {
      name: candidate.name ?? fallbackName,
      inject: candidate.inject,
      apply: candidate.apply,
    };
  }
  return null;
}

/**
 * Built-in `project-component loader` plugin.
 *
 * Watches registered project custom directives (`<docloop-x-*>`) in the DOM, lazily imports
 * their `element.js` module only when matching elements exist on the page, isolates host
 * services not declared in `inject`, mounts one Cordis fiber per element instance via
 * `ctx.plugin()`, and disposes that fiber when the element leaves the DOM.
 */
export const componentsPlugin: Plugin<void> = {
  name: 'docloop-components-loader',
  apply(ctx) {
    const observedTags = new Map<string, () => void>();
    const loadedModules = new Map<string, Promise<ProjectComponentPlugin | null>>();

    const ensureTagObserved = (entry: ProjectComponentEntry) => {
      if (observedTags.has(entry.tag)) return;

      const loadOnce = (): Promise<ProjectComponentPlugin | null> => {
        let pending = loadedModules.get(entry.tag);
        if (!pending) {
          pending = entry
            .load()
            .then((mod) => resolveComponentPlugin(mod, entry.tag))
            .catch((err) => {
              ctx.logger('components').error(`Failed to load component "${entry.tag}":`, err);
              return null;
            });
          loadedModules.set(entry.tag, pending);
        }
        return pending;
      };

      const stopObserving = observeElements<HTMLElement>(
        ctx,
        entry.tag,
        (el) => {
          let disposed = false;
          let activeFiber: Fiber | undefined;

          void loadOnce().then((pluginSpec) => {
            if (disposed || !pluginSpec || !el.isConnected) return;
            const instanceCfg = readElementInstanceConfig(el);
            const scopedCtx = createIsolatedComponentContext(ctx, pluginSpec.inject);
            activeFiber = scopedCtx.plugin(pluginSpec, instanceCfg);
            elementFibers.set(el, activeFiber);
          });

          return () => {
            disposed = true;
            if (activeFiber) {
              const toDispose = activeFiber;
              activeFiber = undefined;
              elementFibers.delete(el);
              void toDispose.dispose();
            }
          };
        },
        `componentsPlugin.observe(${entry.tag})`,
      );

      observedTags.set(entry.tag, stopObserving);
    };

    const syncRegistry = () => {
      for (const entry of registeredEntries.values()) {
        ensureTagObserved(entry);
      }
    };

    syncRegistry();
    registryListeners.add(syncRegistry);

    ctx.effect(() => {
      return () => {
        registryListeners.delete(syncRegistry);
        for (const stop of Array.from(observedTags.values()).reverse()) {
          stop();
        }
        observedTags.clear();
      };
    }, 'componentsPlugin.registry');
  },
};
