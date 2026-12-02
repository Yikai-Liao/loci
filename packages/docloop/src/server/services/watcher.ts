import fsSync from 'node:fs';
import path from 'node:path';
import { Service, type Context } from '@deepseek-ai/cordis';
import { normalizeDocId } from '../../feedback.js';
import type { DocloopServeConfig } from '../types.js';

function isIgnoredFilename(name: string | null | undefined): boolean {
  if (!name) return true;
  const normalized = name.replace(/\\/g, '/');
  if (normalized.includes('serve-cache')) return true;
  const base = path.basename(normalized);
  if (!base || base === '.DS_Store') return true;
  if (base.endsWith('.swp') || base.endsWith('.swo') || base.endsWith('.tmp') || base.endsWith('~')) {
    return true;
  }
  if (base.startsWith('.#') || base.startsWith('#')) return true;
  return false;
}

/**
 * `watcher` service (`ctx.watcher`).
 *
 * - **What it hides**: Filesystem watchers across docs, embeds/public assets, project components,
 *   and `.docloop/feedback` JSONL logs, routing each change to the narrowest valid update path.
 * - **Contract**:
 *   - `.docloop/feedback/*.jsonl` changes emit `'server/feedback-changed'` directly (0ms, zero rebuild).
 *   - `src/content/docs`, `public`, and `docloop/components` changes call `ctx.builder.scheduleBuild(...)`.
 * - **Failure semantics**: Missing directories are skipped without failing startup; watcher errors
 *   are logged without crashing the server; all watchers and debounce timers close on disposal.
 */
export class WatcherService extends Service {
  static provide = 'watcher';
  static inject = ['builder'];

  private readonly siteRoot: string;
  private readonly enabled: boolean;
  private readonly log: (msg: string) => void;
  private readonly feedbackTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(ctx: Context, config: DocloopServeConfig) {
    super(ctx, 'watcher');
    this.siteRoot = path.resolve(config.siteRoot);
    this.enabled = config.watch !== false;
    this.log = config.log ?? (() => {});

    if (!this.enabled) return;

    ctx.effect(() => {
      const watchers: fsSync.FSWatcher[] = [];
      const watchDir = (relDir: string, onChange: (filename: string) => void) => {
        const absDir = path.join(this.siteRoot, relDir);
        if (!fsSync.existsSync(absDir)) return;
        try {
          const w = fsSync.watch(absDir, { recursive: true }, (_eventType, rawName) => {
            const filename = rawName ? String(rawName) : '';
            if (isIgnoredFilename(filename)) return;
            onChange(filename);
          });
          w.on('error', (err) => {
            this.log(`[docloop] watcher error (${relDir}): ${err.message}`);
          });
          watchers.push(w);
        } catch (err) {
          this.log(
            `[docloop] unable to watch ${relDir}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      };

      watchDir('src/content/docs', (filename) => {
        this.ctx.builder.scheduleBuild(`doc changed: ${filename}`);
      });

      watchDir('public', (filename) => {
        this.ctx.builder.scheduleBuild(`public asset changed: ${filename}`);
      });

      watchDir('docloop/components', (filename) => {
        this.ctx.builder.scheduleBuild(`component changed: ${filename}`);
      });

      watchDir('docloop-theme', (filename) => {
        this.ctx.builder.scheduleBuild(`theme changed: ${filename}`);
      });

      watchDir('.docloop/feedback', (filename) => {
        const normalized = filename.replace(/\\/g, '/');
        if (!normalized.endsWith('.jsonl')) return;
        const docId = normalizeDocId(normalized.slice(0, -'.jsonl'.length));
        if (!docId) return;

        const prev = this.feedbackTimers.get(docId);
        if (prev) clearTimeout(prev);
        const timer = setTimeout(() => {
          this.feedbackTimers.delete(docId);
          this.ctx.emit('server/feedback-changed', {
            doc: docId,
            source: 'fs',
          });
        }, 80);
        this.feedbackTimers.set(docId, timer);
      });

      return () => {
        for (const timer of this.feedbackTimers.values()) {
          clearTimeout(timer);
        }
        this.feedbackTimers.clear();
        for (const w of watchers) {
          try {
            w.close();
          } catch {
            // ignore close error
          }
        }
      };
    }, 'WatcherService.lifecycle');
  }
}
