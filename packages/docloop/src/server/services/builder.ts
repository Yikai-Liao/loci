import { spawn, type ChildProcess } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Service, type Context } from '@deepseek-ai/cordis';
import type { BuilderStatus, DocloopServeConfig } from '../types.js';

type SlotName = 'slot-a' | 'slot-b';

function resolveAstroBin(siteRoot: string): { cmd: string; argsPrefix: string[] } {
  let dir = path.resolve(siteRoot);
  for (let depth = 0; depth < 8; depth++) {
    const candidate = path.join(dir, 'node_modules', '.bin', 'astro');
    if (fsSync.existsSync(candidate)) {
      return { cmd: candidate, argsPrefix: [] };
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return { cmd: process.platform === 'win32' ? 'npx.cmd' : 'npx', argsPrefix: ['astro'] };
}

function defaultAstroBuild(
  siteRoot: string,
  mode: string,
  targetDir: string,
  signal: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('Build aborted'));
      return;
    }

    const { cmd, argsPrefix } = resolveAstroBin(siteRoot);
    const args = [...argsPrefix, 'build', '--outDir', targetDir];
    let child: ChildProcess | null = null;
    try {
      child = spawn(cmd, args, {
        cwd: siteRoot,
        env: {
          ...process.env,
          DOCLOOP_MODE: mode,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      reject(err);
      return;
    }

    let outputTail = '';
    const appendTail = (chunk: Buffer | string) => {
      outputTail = (outputTail + String(chunk)).slice(-4000);
    };
    child.stdout?.on('data', appendTail);
    child.stderr?.on('data', appendTail);

    const onAbort = () => {
      if (child && !child.killed) {
        child.kill('SIGTERM');
      }
    };
    signal.addEventListener('abort', onAbort, { once: true });

    child.on('error', (err) => {
      signal.removeEventListener('abort', onAbort);
      reject(err);
    });

    child.on('close', (code) => {
      signal.removeEventListener('abort', onAbort);
      if (signal.aborted) {
        reject(new Error('Build aborted'));
        return;
      }
      if (code === 0) {
        resolve();
      } else {
        const msg = outputTail.trim() || `astro build exited with code ${code ?? 'unknown'}`;
        reject(new Error(msg));
      }
    });
  });
}

/**
 * `builder` service (`ctx.builder`).
 *
 * - **What it hides**: Single-flight debounced build scheduling, alternating A/B staging slots
 *   (`.docloop/serve-cache/slot-{a,b}`) that never overwrite `dist/` or torn-read the active
 *   serving directory, and clean child-process cancellation on disposal.
 * - **Contract**:
 *   - `activeDir` points to the latest complete static build directory (or `null` before first success).
 *   - `ensureInitialBuild()` runs the initial build unless `skipInitialBuild` is true with an existing `outDir`.
 *   - `scheduleBuild(reason)` debounces and coalesces concurrent file changes into at most one queued follow-up build.
 *   - Emits `'server/build-started'`, `'server/build-ready'`, and `'server/build-error'` in monotonic `buildId` order.
 * - **Failure semantics**:
 *   - A failed rebuild leaves `activeDir` intact on the previous good slot so browsing and search keep working.
 *   - After disposal, late completions are ignored and running child processes receive `SIGTERM`.
 */
export class BuilderService extends Service {
  static provide = 'builder';

  private readonly siteRoot: string;
  private readonly mode: 'preview' | 'production';
  private readonly cacheRoot: string;
  private readonly debounceMs: number;
  private readonly customOutDir?: string;
  private readonly skipInitialBuild: boolean;
  private readonly buildFn?: DocloopServeConfig['buildFn'];
  private readonly log: (msg: string) => void;

  private activeSlot: SlotName | null = null;
  private _activeDir: string | null = null;
  private _status: BuilderStatus = 'idle';
  private _buildId = 0;
  private _lastError: string | null = null;

  private disposed = false;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingReason: string | null = null;
  private inFlight: Promise<void> | null = null;
  private activeAbort: AbortController | null = null;

  constructor(ctx: Context, config: DocloopServeConfig) {
    super(ctx, 'builder');
    this.siteRoot = path.resolve(config.siteRoot);
    this.mode = config.mode ?? 'preview';
    this.cacheRoot = path.join(this.siteRoot, '.docloop', 'serve-cache');
    this.debounceMs = config.debounceMs ?? 350;
    this.customOutDir = config.outDir ? path.resolve(config.outDir) : undefined;
    this.skipInitialBuild = Boolean(config.skipInitialBuild);
    this.buildFn = config.buildFn;
    this.log = config.log ?? (() => {});

    if (this.skipInitialBuild) {
      const staticDir = this.customOutDir ?? path.join(this.siteRoot, 'dist');
      if (fsSync.existsSync(staticDir)) {
        this._activeDir = staticDir;
        this._status = 'ready';
      }
    }

    ctx.effect(() => {
      return () => {
        this.disposed = true;
        if (this.debounceTimer) {
          clearTimeout(this.debounceTimer);
          this.debounceTimer = null;
        }
        this.pendingReason = null;
        if (this.activeAbort) {
          this.activeAbort.abort();
          this.activeAbort = null;
        }
      };
    }, 'BuilderService.lifecycle');
  }

  get activeDir(): string | null {
    return this._activeDir;
  }

  get status(): BuilderStatus {
    return this._status;
  }

  get buildId(): number {
    return this._buildId;
  }

  get lastError(): string | null {
    return this._lastError;
  }

  async ensureInitialBuild(): Promise<void> {
    if (this.disposed) return;
    if (this.skipInitialBuild && this._activeDir) {
      return;
    }
    await this.runBuildNow('initial');
  }

  scheduleBuild(reason: string): void {
    if (this.disposed) return;
    this.pendingReason = reason;

    if (this.inFlight) {
      // Already building; pendingReason will be picked up immediately when current build completes.
      return;
    }

    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }

    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      const nextReason = this.pendingReason;
      this.pendingReason = null;
      if (!nextReason || this.disposed) return;
      void this.runBuildNow(nextReason);
    }, this.debounceMs);
  }

  async waitForIdle(): Promise<void> {
    while (this.debounceTimer || this.inFlight) {
      if (this.inFlight) {
        await this.inFlight;
      } else if (this.debounceTimer) {
        await new Promise((r) => setTimeout(r, 25));
      }
    }
  }

  private nextSlot(): SlotName {
    return this.activeSlot === 'slot-a' ? 'slot-b' : 'slot-a';
  }

  private runBuildNow(reason: string): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (this.inFlight) {
      this.pendingReason = reason;
      return this.inFlight;
    }

    const task = this.executeBuildLoop(reason).finally(() => {
      if (this.inFlight === task) {
        this.inFlight = null;
      }
    });
    this.inFlight = task;
    return task;
  }

  private async executeBuildLoop(initialReason: string): Promise<void> {
    let reason: string | null = initialReason;

    while (reason && !this.disposed) {
      const currentReason = reason;
      reason = null;

      const buildId = ++this._buildId;
      const slot = this.nextSlot();
      const targetDir = path.join(this.cacheRoot, slot);
      const startedAt = Date.now();
      const abortController = new AbortController();
      this.activeAbort = abortController;
      this._status = 'building';

      this.log(`[docloop] build #${buildId} (${currentReason}) -> ${slot}`);
      this.ctx.emit('server/build-started', { buildId, reason: currentReason });

      try {
        await fs.mkdir(this.cacheRoot, { recursive: true });
        await fs.rm(targetDir, { recursive: true, force: true });
        await fs.mkdir(targetDir, { recursive: true });

        if (this.buildFn) {
          await this.buildFn(targetDir, currentReason, abortController.signal);
        } else {
          await defaultAstroBuild(this.siteRoot, this.mode, targetDir, abortController.signal);
        }

        if (this.disposed || abortController.signal.aborted) {
          return;
        }

        const durationMs = Date.now() - startedAt;
        this.activeSlot = slot;
        this._activeDir = targetDir;
        this._status = 'ready';
        this._lastError = null;
        this.log(`[docloop] build #${buildId} ready in ${durationMs}ms`);
        this.ctx.emit('server/build-ready', {
          buildId,
          durationMs,
          outDir: targetDir,
          reason: currentReason,
        });
      } catch (err) {
        if (this.disposed || abortController.signal.aborted) {
          return;
        }
        const message = err instanceof Error ? err.message : String(err);
        this._lastError = message;
        this._status = this._activeDir ? 'ready' : 'error';
        this.log(`[docloop] build #${buildId} failed: ${message.split('\n')[0]}`);
        this.ctx.emit('server/build-error', {
          buildId,
          error: message,
          reason: currentReason,
        });
      } finally {
        if (this.activeAbort === abortController) {
          this.activeAbort = null;
        }
      }

      if (this.pendingReason && !this.disposed) {
        reason = this.pendingReason;
        this.pendingReason = null;
      }
    }
  }
}
