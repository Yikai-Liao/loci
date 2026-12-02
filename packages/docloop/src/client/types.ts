import type { Context } from '@deepseek-ai/cordis';
import type { PageService } from './services/page.js';
import type { ThemeService } from './services/theme.js';
import type { FeedbackService } from './services/feedback.js';
import type { AnchorsService } from './services/anchors.js';
import type { SandboxService } from './services/sandbox.js';

export type ThemeMode = 'light' | 'dark';
export type FeedbackStance = 'agree' | 'push-back' | 'need-proof';
export type DocloopPageMode = 'dev' | 'static' | 'production';

export const SUPPORTED_SANDBOX_CAPS = ['theme', 'frame'] as const;
export type EmbedCapability = (typeof SUPPORTED_SANDBOX_CAPS)[number];

/**
 * Reserved capability slot for future interactive review widgets inside sandboxed embeds
 * (deferred with C2 until review workflows require inline embed feedback).
 */
export type ReservedEmbedCapability = 'review';

export interface FeedbackThread {
  id: string;
  ts: string;
  doc: string;
  anchor: string;
  kind: 'comment' | 'answer';
  choice?: string;
  stance?: FeedbackStance;
  text: string;
  quote?: string;
  author: 'reviewer' | 'agent';
  status: 'open' | 'resolved';
  orphaned: boolean;
  stale?: boolean;
  resolution?: {
    id: string;
    ts: string;
    text: string;
    author: 'reviewer' | 'agent';
  };
}

export interface PageData {
  docId: string | null;
  status: string;
  mode: DocloopPageMode;
  locale: string;
  baseUrl?: string;
  dashboardRoute: string;
  anchors: string[];
  threads: FeedbackThread[];
}

export interface FeedbackSubmitDraft {
  anchor: string;
  kind: 'comment' | 'answer';
  choice?: string;
  stance?: FeedbackStance;
  text: string;
  quote?: string;
}

export interface AnchorTarget {
  anchor: string;
  buttonHost: Element;
  marginMountAfter: Element;
  inlineMountAfter: Element;
}

export interface SandboxCapError {
  src: string;
  cap: string;
  message: string;
}

export interface ProjectComponentInstanceConfig {
  el: HTMLElement;
  attrs: Record<string, string>;
  label: string;
}

export interface ProjectComponentPlugin {
  name?: string;
  inject?: string[];
  apply(ctx: Context, config: ProjectComponentInstanceConfig): unknown;
}

export interface ProjectComponentEntry {
  tag: string;
  load: () => Promise<{ default?: ProjectComponentPlugin } | ProjectComponentPlugin>;
}

/**
 * Comlink-exposed capability surface exposed from host port1 to an embed iframe.
 * Only keys present in the embed's declared `caps` whitelist are attached to this object.
 */
export interface HostThemeApi {
  get(): ThemeMode;
  subscribe(cb: (theme: ThemeMode) => void): () => void;
}

export interface HostFrameApi {
  resize(height: number): void;
  getFullscreen(): boolean;
  subscribeFullscreen(cb: (fullscreen: boolean) => void): () => void;
}

export interface HostSandboxApi {
  theme?: HostThemeApi;
  frame?: HostFrameApi;
  // Documented future capability slot (deferred with C2):
  // review?: { ... };
}

export interface SandboxHelloMessage {
  type: 'docloop:hello';
  handshakeId?: string;
  caps?: string[];
}

export interface SandboxPortMessage {
  type: 'docloop:port';
  handshakeId?: string;
  grantedCaps: EmbedCapability[];
  rejectedCaps: string[];
}

export const HOST_SERVICE_KEYS = [
  'page',
  'theme',
  'feedback',
  'anchors',
  'sandbox',
] as const;

declare module '@deepseek-ai/cordis' {
  interface Context {
    page: PageService;
    theme: ThemeService;
    feedback: FeedbackService;
    anchors: AnchorsService;
    sandbox: SandboxService;
  }

  interface Events {
    /** @mode emit */
    'theme/change'(theme: ThemeMode): void;
    /** @mode emit */
    'feedback/changed'(threads: readonly FeedbackThread[]): void;
    /** @mode waterfall */
    'feedback/before-submit'(
      draft: FeedbackSubmitDraft,
      next: () => FeedbackSubmitDraft,
    ): FeedbackSubmitDraft;
    /** @mode emit */
    'anchors/changed'(targets: readonly AnchorTarget[]): void;
    /** @mode emit */
    'composer/toggle'(target: AnchorTarget): void;
    /** @mode emit */
    'sandbox/error'(detail: SandboxCapError): void;
  }
}
