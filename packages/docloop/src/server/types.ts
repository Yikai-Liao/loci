import type { Context } from '@deepseek-ai/cordis';
import type { DocloopBuildMode } from '../loaders.js';
import type { DocloopRepoConfig } from '../remark.js';
import type { BuilderService } from './services/builder.js';
import type { EventStreamService } from './services/events.js';
import type { HttpServerService } from './services/http.js';
import type { WatcherService } from './services/watcher.js';

export type BuilderStatus = 'idle' | 'building' | 'ready' | 'error';

export interface ServerFeedbackChangedEvent {
  doc: string;
  pendingCount?: number;
  source: 'http' | 'fs';
}

export interface ServerBuildStartedEvent {
  buildId: number;
  reason: string;
}

export interface ServerBuildReadyEvent {
  buildId: number;
  durationMs: number;
  outDir: string;
  reason: string;
}

export interface ServerBuildErrorEvent {
  buildId: number;
  error: string;
  reason: string;
}

export type LiveSseEvent =
  | { type: 'hello'; buildId: number; status: BuilderStatus }
  | ({ type: 'feedback-changed' } & ServerFeedbackChangedEvent)
  | ({ type: 'build-started' } & ServerBuildStartedEvent)
  | ({ type: 'build-ready' } & Omit<ServerBuildReadyEvent, 'outDir'>)
  | ({ type: 'build-error' } & ServerBuildErrorEvent);

export interface DocloopServeConfig {
  siteRoot: string;
  host?: string;
  port?: number;
  baseUrl?: string;
  /** Optional pre-built static directory used when `skipInitialBuild` is true. */
  outDir?: string;
  mode?: DocloopBuildMode;
  repo?: DocloopRepoConfig;
  skipInitialBuild?: boolean;
  watch?: boolean;
  debounceMs?: number;
  /**
   * Custom build executor for tests or embedded integrations.
   * Defaults to spawning `astro build --outDir <targetDir>` with `DOCLOOP_MODE=<mode>`.
   */
  buildFn?: (targetDir: string, reason: string, signal: AbortSignal) => Promise<void>;
  /** Optional log sink; defaults to concise stdout/stderr lines. */
  log?: (message: string) => void;
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    builder: BuilderService;
    sse: EventStreamService;
    watcher: WatcherService;
    http: HttpServerService;
  }

  interface Events {
    /** @mode emit */
    'server/feedback-changed'(payload: ServerFeedbackChangedEvent): void;
    /** @mode emit */
    'server/build-started'(payload: ServerBuildStartedEvent): void;
    /** @mode emit */
    'server/build-ready'(payload: ServerBuildReadyEvent): void;
    /** @mode emit */
    'server/build-error'(payload: ServerBuildErrorEvent): void;
  }
}
