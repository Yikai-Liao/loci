import { Service, type Context } from '@deepseek-ai/cordis';
import { deduplicate, difference, intersection } from '@deepseek-ai/cosmokit';
import * as Comlink from 'comlink';
import {
  SUPPORTED_SANDBOX_CAPS,
  type EmbedCapability,
  type HostSandboxApi,
  type SandboxHelloMessage,
  type SandboxPortMessage,
  type ThemeMode,
} from '../types.js';

export interface SandboxAttachOptions {
  src?: string;
  capsAttr?: string | null;
  onResize: (height: number) => void;
  getFullscreen?: () => boolean;
  subscribeFullscreen?: (cb: (fullscreen: boolean) => void) => () => void;
}

interface AttachedFrame {
  iframe: HTMLIFrameElement;
  src: string;
  declaredCaps: EmbedCapability[];
  invalidDeclaredCaps: string[];
  onResize: (height: number) => void;
  getFullscreen: () => boolean;
  subscribeFullscreen: (cb: (fullscreen: boolean) => void) => () => void;
  activePort?: MessagePort;
  handshakeId?: string;
  subs: Set<() => void>;
}

export function parseDeclaredCaps(raw: string | null | undefined): {
  valid: EmbedCapability[];
  invalid: string[];
} {
  if (raw === undefined || raw === null) {
    return { valid: [...SUPPORTED_SANDBOX_CAPS], invalid: [] };
  }
  const tokens = deduplicate(
    raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
  const valid = intersection(tokens, SUPPORTED_SANDBOX_CAPS) as EmbedCapability[];
  const invalid = difference(tokens, SUPPORTED_SANDBOX_CAPS);
  return { valid, invalid };
}

/**
 * `sandbox` host bridge service (`ctx.sandbox`).
 *
 * - **What it hides**: Single `window` handshake listener (`docloop:hello` → `MessageChannel` → `docloop:port`),
 *   per-iframe `Comlink.expose` capability construction, and opaque-origin `MessagePort` lifecycle cleanup.
 * - **Contract**:
 *   - `attachEmbed(iframe, opts)` registers an iframe with its `caps` whitelist (`theme,frame` default) and
 *     returns a disposer that tears down the `MessagePort` and any active theme subscriptions.
 *   - All post-handshake RPC (`theme.get`, `theme.subscribe`, `frame.resize`) traverses the transferred `MessagePort`
 *     via `Comlink`; host never uses `window.postMessage('*', ...)` after handshake or scattered `ev.source` checks.
 *   - Documented reserved capability slot: `'review'` (deferred with C2).
 * - **Failure semantics**:
 *   - Undeclared or unsupported capability requests are omitted from the exposed `Comlink` object, logged via
 *     `ctx.logger('sandbox').error(...)` + `console.error`, and emitted on `'sandbox/error'`.
 *   - Unknown `ev.source` handshakes are ignored; repeated `docloop:hello` from the same iframe tears down the
 *     previous port before creating a replacement channel.
 */
export class SandboxService extends Service {
  static provide = 'sandbox';
  static inject = ['theme'];

  private entries = new Set<AttachedFrame>();

  constructor(ctx: Context) {
    super(ctx, 'sandbox');

    ctx.effect(() => {
      if (typeof window === 'undefined') return () => {};

      const onWindowMessage = (ev: MessageEvent) => {
        const data = ev.data as Partial<SandboxHelloMessage> | null;
        if (!data || typeof data !== 'object' || data.type !== 'docloop:hello') return;

        let targetEntry: AttachedFrame | undefined;
        for (const entry of this.entries) {
          if (ev.source === entry.iframe.contentWindow) {
            targetEntry = entry;
            break;
          }
        }
        if (!targetEntry) return;

        const handshakeId =
          typeof data.handshakeId === 'string' && data.handshakeId.length > 0
            ? data.handshakeId
            : undefined;
        this.establishPort(
          targetEntry,
          Array.isArray(data.caps) ? data.caps : undefined,
          handshakeId,
        );
      };

      window.addEventListener('message', onWindowMessage);
      return () => {
        window.removeEventListener('message', onWindowMessage);
        for (const entry of Array.from(this.entries)) {
          this.cleanupPort(entry);
        }
        this.entries.clear();
      };
    }, 'SandboxService.handshake');
  }

  attachEmbed(iframe: HTMLIFrameElement, opts: SandboxAttachOptions): () => void {
    const parsed = parseDeclaredCaps(opts.capsAttr);
    const src = opts.src ?? iframe.getAttribute('src') ?? '(embed)';

    for (const badCap of parsed.invalid) {
      this.reportRefusal(src, badCap, `Embed "${src}" declared unsupported sandbox capability "${badCap}"`);
    }

    const entry: AttachedFrame = {
      iframe,
      src,
      declaredCaps: parsed.valid,
      invalidDeclaredCaps: parsed.invalid,
      onResize: opts.onResize,
      getFullscreen: opts.getFullscreen ?? (() => false),
      subscribeFullscreen: opts.subscribeFullscreen ?? (() => () => {}),
      subs: new Set(),
    };
    this.entries.add(entry);

    return () => {
      this.cleanupPort(entry);
      this.entries.delete(entry);
    };
  }

  private reportRefusal(src: string, cap: string, message: string): void {
    this.ctx.logger('sandbox').error(message);
    if (typeof console !== 'undefined' && typeof console.error === 'function') {
      console.error(`[docloop:sandbox] ${message}`);
    }
    this.ctx.emit('sandbox/error', { src, cap, message });
  }

  private cleanupPort(entry: AttachedFrame): void {
    for (const off of Array.from(entry.subs)) {
      off();
    }
    entry.subs.clear();
    if (entry.activePort) {
      try {
        entry.activePort.close();
      } catch {
        // ignore closed port
      }
      entry.activePort = undefined;
    }
    entry.handshakeId = undefined;
  }

  private establishPort(
    entry: AttachedFrame,
    rawRequestedCaps?: string[],
    handshakeId?: string,
  ): void {
    // Ignore duplicate hello retries from the same active handshake so contention >100ms
    // never closes the port that the guest is about to receive.
    if (handshakeId && entry.activePort && entry.handshakeId === handshakeId) {
      return;
    }

    this.cleanupPort(entry);

    const requested = rawRequestedCaps
      ? deduplicate(rawRequestedCaps.map((c) => String(c).trim()).filter(Boolean))
      : [...entry.declaredCaps];

    const grantedCaps = intersection(requested, entry.declaredCaps) as EmbedCapability[];
    const rejectedCaps = difference(requested, grantedCaps);

    for (const cap of rejectedCaps) {
      this.reportRefusal(
        entry.src,
        cap,
        `Refused undeclared sandbox capability "${cap}" requested by embed "${entry.src}" (declared: ${entry.declaredCaps.join(',') || 'none'})`,
      );
    }

    const api: HostSandboxApi = Object.create(null);

    if (grantedCaps.includes('theme')) {
      api.theme = {
        get: () => this.ctx.theme.current(),
        subscribe: (cb: (theme: ThemeMode) => void) => {
          const off = this.ctx.on('theme/change', (next) => {
            try {
              void Promise.resolve(cb(next)).catch(() => {
                // ignore disconnected guest callback rejection
              });
            } catch {
              // ignore disconnected guest callback
            }
          });
          entry.subs.add(off);
          return Comlink.proxy(() => {
            entry.subs.delete(off);
            off();
          });
        },
      };
    }

    if (grantedCaps.includes('frame')) {
      api.frame = {
        resize: (height: number) => {
          if (Number.isFinite(height) && height > 0) {
            entry.onResize(height);
          }
        },
        getFullscreen: () => entry.getFullscreen(),
        subscribeFullscreen: (cb: (fullscreen: boolean) => void) => {
          const off = entry.subscribeFullscreen((isFs) => {
            try {
              void Promise.resolve(cb(isFs)).catch(() => {
                // ignore disconnected guest callback rejection
              });
            } catch {
              // ignore disconnected guest callback
            }
          });
          entry.subs.add(off);
          return Comlink.proxy(() => {
            entry.subs.delete(off);
            off();
          });
        },
      };
    }

    // Reserved capability slot for future interactive review widgets (`caps="review"`, deferred with C2).

    const channel = new MessageChannel();
    entry.activePort = channel.port1;
    entry.handshakeId = handshakeId;
    Comlink.expose(api, channel.port1);

    const msg: SandboxPortMessage = {
      type: 'docloop:port',
      ...(handshakeId ? { handshakeId } : {}),
      grantedCaps,
      rejectedCaps,
    };
    entry.iframe.contentWindow?.postMessage(msg, '*', [channel.port2]);
  }
}
