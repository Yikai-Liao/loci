import { Context, Service, type Fiber, type Plugin } from '@deepseek-ai/cordis';
import { deduplicate, isNullable } from '@deepseek-ai/cosmokit';
import * as Comlink from 'comlink';
import type {
  EmbedCapability,
  HostFrameApi,
  HostSandboxApi,
  HostThemeApi,
  SandboxHelloMessage,
  SandboxPortMessage,
  ThemeMode,
} from './types.js';

export type { EmbedCapability, ThemeMode };

export interface GuestThemeHandle {
  readonly current: ThemeMode;
  get(): Promise<ThemeMode>;
}

export interface GuestFrameHandle {
  resize(height?: number): Promise<void>;
}

// Reserved capability slot (deferred with C2):
// export interface GuestReviewHandle { ... }

export type GuestContext = Omit<Context, 'theme' | 'frame'> & {
  theme: GuestThemeService;
  frame: GuestFrameService;
};

declare module '@deepseek-ai/cordis' {
  interface Events {
    /** @mode emit */
    'sandbox/rejected'(detail: { cap: string; message: string }): void;
  }
}

function initialDocumentTheme(): ThemeMode {
  if (typeof document !== 'undefined') {
    const explicit = document.documentElement.dataset.theme;
    if (explicit === 'dark' || explicit === 'light') return explicit;
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'light';
}

/**
 * Guest-side proxy for the host `theme` capability (`ctx.theme`).
 *
 * Hides Comlink proxy calls and subscription proxy callbacks over the transferred `MessagePort`.
 * Only registered when `'theme'` is included in `grantedCaps`.
 */
export class GuestThemeService extends Service {
  static provide = 'theme';

  current: ThemeMode;
  get!: () => Promise<ThemeMode>;

  constructor(
    ctx: Context,
    config: {
      remote: Comlink.Remote<HostThemeApi>;
      initial: ThemeMode;
    },
  ) {
    super(ctx, 'theme');
    // Keep Comlink Remote proxy strictly in closure rather than a property on `this`,
    // because Cordis's Service Proxy probes `value[symbols.tracker]` on property reads.
    const remote = config.remote;
    this.current = config.initial;

    this.get = async (): Promise<ThemeMode> => {
      const next = await remote.get();
      this.current = next;
      return next;
    };

    let disposed = false;
    let releaseSub: Comlink.Remote<() => void> | (() => void) | null = null;

    ctx.effect(() => {
      void remote
        .subscribe(
          Comlink.proxy((next: ThemeMode) => {
            if (disposed || next === this.current) return;
            this.current = next;
            ctx.emit('theme/change', next);
          }),
        )
        .then((unsub) => {
          if (disposed) {
            void Promise.resolve(unsub?.()).catch(() => {});
          } else {
            releaseSub = unsub;
          }
        })
        .catch(() => {});

      return () => {
        disposed = true;
        if (releaseSub) {
          void Promise.resolve(releaseSub()).catch(() => {});
          releaseSub = null;
        }
      };
    }, 'GuestThemeService.subscribe');
  }
}

/**
 * Guest-side proxy for the host `frame` capability (`ctx.frame`).
 *
 * Forwards explicit resize requests over the transferred `MessagePort` via Comlink.
 * Only registered when `'frame'` is included in `grantedCaps`.
 */
export class GuestFrameService extends Service {
  static provide = 'frame';

  resize!: (height?: number) => Promise<void>;

  constructor(
    ctx: Context,
    config: { remote: Comlink.Remote<HostFrameApi> },
  ) {
    super(ctx, 'frame');
    // Keep Comlink Remote proxy strictly in closure (avoid Cordis Service Proxy probing symbols.tracker).
    const remote = config.remote;
    this.resize = async (height?: number): Promise<void> => {
      const target =
        !isNullable(height) && Number.isFinite(height)
          ? height
          : typeof document !== 'undefined'
            ? document.body.scrollHeight
            : 0;
      if (target > 0) {
        await remote.resize(target);
      }
    };
  }
}

export interface ConnectGuestOptions {
  caps?: readonly string[];
  autoTheme?: boolean;
  autoResize?: boolean;
  timeoutMs?: number;
}

export interface GuestConnection {
  ctx: GuestContext;
  grantedCaps: readonly EmbedCapability[];
  rejectedCaps: readonly string[];
  standalone: boolean;
  hasCap: (cap: string) => boolean;
  requestResize: (height?: number) => Promise<void>;
  dispose: () => Promise<void>;
}

const autoSyncPlugin: Plugin<{
  autoTheme: boolean;
  autoResize: boolean;
  grantedCaps: readonly EmbedCapability[];
}> = {
  name: 'docloop-guest-autosync',
  apply(ctx: Context, cfg: {
    autoTheme: boolean;
    autoResize: boolean;
    grantedCaps: readonly EmbedCapability[];
  }) {
    if (cfg.autoTheme && cfg.grantedCaps.includes('theme')) {
      ctx.inject(['theme'], (scopedCtx: Context) => {
        const scoped = scopedCtx as unknown as GuestContext;
        const applyTheme = (t: ThemeMode) => {
          if (typeof document !== 'undefined') {
            document.documentElement.dataset.theme = t;
          }
        };
        applyTheme(scoped.theme.current);
        scoped.on('theme/change', applyTheme);
      });
    }

    if (cfg.autoResize && cfg.grantedCaps.includes('frame')) {
      ctx.inject(['frame'], (scopedCtx: Context) => {
        const scoped = scopedCtx as unknown as GuestContext;
        const send = () => {
          if (typeof document !== 'undefined') {
            void scoped.frame.resize(document.body.scrollHeight).catch(() => {});
          }
        };

        scoped.effect(() => {
          send();
          let ro: ResizeObserver | null = null;
          if (typeof ResizeObserver !== 'undefined' && typeof document !== 'undefined' && document.body) {
            ro = new ResizeObserver(send);
            ro.observe(document.body);
          }
          const onResize = () => send();
          const onLoad = () => send();
          window.addEventListener('resize', onResize);
          window.addEventListener('load', onLoad);
          return () => {
            ro?.disconnect();
            window.removeEventListener('resize', onResize);
            window.removeEventListener('load', onLoad);
          };
        }, 'GuestAutoResize');

        if (cfg.autoTheme && cfg.grantedCaps.includes('theme')) {
          scoped.on('theme/change', () => send());
        }
      });
    }
  },
};

export async function connectGuest(options: ConnectGuestOptions = {}): Promise<GuestConnection> {
  const requestedCaps = deduplicate(
    (options.caps ?? ['theme', 'frame']).map((c) => String(c).trim()).filter(Boolean),
  );
  const autoTheme = options.autoTheme ?? true;
  const autoResize = options.autoResize ?? true;
  const timeoutMs = options.timeoutMs ?? 5000;

  const ctx = new Context() as unknown as GuestContext;

  if (typeof window === 'undefined' || !window.parent || window.parent === window) {
    return {
      ctx,
      grantedCaps: [],
      rejectedCaps: requestedCaps,
      standalone: true,
      hasCap: () => false,
      requestResize: async () => {},
      dispose: async () => {},
    };
  }

  const handshake = await new Promise<{
    port: MessagePort;
    grantedCaps: EmbedCapability[];
    rejectedCaps: string[];
  }>((resolve, reject) => {
    let settled = false;
    let retryTimer: ReturnType<typeof setInterval> | null = null;
    let deadlineTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      window.removeEventListener('message', onPort);
      if (retryTimer !== null) clearInterval(retryTimer);
      if (deadlineTimer !== null) clearTimeout(deadlineTimer);
    };

    const handshakeId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `hs-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

    const onPort = (ev: MessageEvent) => {
      if (settled || ev.source !== window.parent) return;
      const data = ev.data as Partial<SandboxPortMessage> | null;
      if (!data || typeof data !== 'object' || data.type !== 'docloop:port') return;
      if (data.handshakeId && data.handshakeId !== handshakeId) return;
      const port = ev.ports?.[0];
      if (!port) return;
      settled = true;
      cleanup();
      resolve({
        port,
        grantedCaps: Array.isArray(data.grantedCaps) ? data.grantedCaps : [],
        rejectedCaps: Array.isArray(data.rejectedCaps) ? data.rejectedCaps : [],
      });
    };

    const sendHello = () => {
      const hello: SandboxHelloMessage = {
        type: 'docloop:hello',
        handshakeId,
        caps: requestedCaps,
      };
      window.parent.postMessage(hello, '*');
    };

    window.addEventListener('message', onPort);
    sendHello();
    retryTimer = setInterval(sendHello, 100);
    deadlineTimer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('[docloop:guest] Timed out waiting for sandbox MessagePort handshake'));
    }, timeoutMs);
  });

  handshake.port.start();
  const remote = Comlink.wrap<HostSandboxApi>(handshake.port);
  const remoteTheme = remote.theme as unknown as Comlink.Remote<HostThemeApi>;
  const remoteFrame = remote.frame as unknown as Comlink.Remote<HostFrameApi>;

  for (const cap of handshake.rejectedCaps) {
    const message = `[docloop:guest] Sandbox capability "${cap}" was refused by host`;
    ctx.logger('guest').error(message);
    if (typeof console !== 'undefined' && typeof console.error === 'function') {
      console.error(message);
    }
    ctx.emit('sandbox/rejected', { cap, message });
  }

  let initialTheme = initialDocumentTheme();
  if (handshake.grantedCaps.includes('theme')) {
    let themeTimer: ReturnType<typeof setTimeout> | null = null;
    try {
      initialTheme = await Promise.race([
        remoteTheme.get(),
        new Promise<ThemeMode>((_, reject) => {
          themeTimer = setTimeout(
            () => reject(new Error('[docloop:guest] Timed out reading initial theme')),
            Math.min(timeoutMs, 2000),
          );
        }),
      ]);
    } catch {
      initialTheme = initialDocumentTheme();
    } finally {
      if (themeTimer !== null) clearTimeout(themeTimer);
    }
  }

  const runtimeFiber: Fiber = await ctx.plugin((guestCtx: Context) => {
    if (handshake.grantedCaps.includes('theme')) {
      guestCtx.plugin(GuestThemeService, {
        remote: remoteTheme,
        initial: initialTheme,
      });
    }
    if (handshake.grantedCaps.includes('frame')) {
      guestCtx.plugin(GuestFrameService, {
        remote: remoteFrame,
      });
    }
    guestCtx.plugin(autoSyncPlugin, {
      autoTheme,
      autoResize,
      grantedCaps: handshake.grantedCaps,
    });
  });

  const grantedSet = new Set<string>(handshake.grantedCaps);

  return {
    ctx,
    grantedCaps: handshake.grantedCaps,
    rejectedCaps: handshake.rejectedCaps,
    standalone: false,
    hasCap: (cap: string) => grantedSet.has(cap),
    requestResize: async (height?: number) => {
      if (!grantedSet.has('frame')) {
        const msg = '[docloop:guest] Cannot call frame.resize(): "frame" capability not granted';
        console.error(msg);
        throw new Error(msg);
      }
      await ctx.frame.resize(height);
    },
    dispose: async () => {
      await runtimeFiber.dispose();
      try {
        remote[Comlink.releaseProxy]();
      } catch {
        // ignore released proxy
      }
      try {
        handshake.port.close();
      } catch {
        // ignore closed port
      }
    },
  };
}

export { Context, Service, Comlink };
