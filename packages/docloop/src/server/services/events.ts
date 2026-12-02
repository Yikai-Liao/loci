import type { IncomingMessage, ServerResponse } from 'node:http';
import { Service, type Context } from '@deepseek-ai/cordis';
import type { LiveSseEvent } from '../types.js';

function isAllowedSseRequest(req: IncomingMessage): { ok: true } | { ok: false; status: number; error: string } {
  if (req.method !== 'GET') {
    return { ok: false, status: 405, error: 'Method not allowed' };
  }
  const secFetchSite = req.headers['sec-fetch-site'];
  if (typeof secFetchSite === 'string' && secFetchSite !== 'same-origin') {
    return { ok: false, status: 403, error: 'Cross-site EventSource rejected' };
  }
  const host = req.headers.host;
  const origin = req.headers.origin;
  if (typeof origin === 'string') {
    try {
      const originUrl = new URL(origin);
      if (!host || originUrl.host !== host) {
        return { ok: false, status: 403, error: 'Cross-origin EventSource rejected' };
      }
    } catch {
      return { ok: false, status: 403, error: 'Invalid Origin header' };
    }
  }
  return { ok: true };
}

/**
 * `events` service (`ctx.events`).
 *
 * - **What it hides**: SSE connection registry, keepalive heartbeats, same-origin validation,
 *   and bridging Node Cordis `'server/*'` events onto `text/event-stream` wire frames.
 * - **Contract**: Callers route `/__docloop/events` requests into `handleRequest(req, res)`.
 *   Connected browsers receive an immediate `hello` event followed by `feedback-changed`,
 *   `build-started`, `build-ready`, and `build-error` events.
 * - **Failure semantics**: Dead sockets are silently evicted on write error or close;
 *   disposal closes every open response stream and clears heartbeat timers.
 */
export class EventStreamService extends Service {
  static provide = 'sse';
  static inject = ['builder'];

  private readonly clients = new Set<ServerResponse>();
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  constructor(ctx: Context) {
    super(ctx, 'sse');

    ctx.on('server/feedback-changed', (payload) => {
      this.broadcast({ type: 'feedback-changed', ...payload });
    });
    ctx.on('server/build-started', (payload) => {
      this.broadcast({ type: 'build-started', ...payload });
    });
    ctx.on('server/build-ready', ({ buildId, durationMs, reason }) => {
      this.broadcast({ type: 'build-ready', buildId, durationMs, reason });
    });
    ctx.on('server/build-error', (payload) => {
      this.broadcast({ type: 'build-error', ...payload });
    });

    ctx.effect(() => {
      this.heartbeatTimer = setInterval(() => {
        for (const res of this.clients) {
          this.safeWrite(res, ': ping\n\n');
        }
      }, 25_000);
      this.heartbeatTimer.unref?.();

      return () => {
        if (this.heartbeatTimer) {
          clearInterval(this.heartbeatTimer);
          this.heartbeatTimer = null;
        }
        for (const res of this.clients) {
          try {
            res.end();
          } catch {
            // ignore closed sockets
          }
        }
        this.clients.clear();
      };
    }, 'EventStreamService.lifecycle');
  }

  get clientCount(): number {
    return this.clients.size;
  }

  handleRequest(req: IncomingMessage, res: ServerResponse): void {
    const check = isAllowedSseRequest(req);
    if (!check.ok) {
      res.statusCode = check.status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ error: check.error }));
      return;
    }

    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    this.clients.add(res);
    req.on('close', () => {
      this.clients.delete(res);
    });

    this.sendToClient(res, {
      type: 'hello',
      buildId: this.ctx.builder.buildId,
      status: this.ctx.builder.status,
    });
  }

  broadcast(event: LiveSseEvent): void {
    const frame = `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
    for (const res of this.clients) {
      this.safeWrite(res, frame);
    }
  }

  private sendToClient(res: ServerResponse, event: LiveSseEvent): void {
    const frame = `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
    this.safeWrite(res, frame);
  }

  private safeWrite(res: ServerResponse, chunk: string): void {
    if (res.writableEnded || res.destroyed) {
      this.clients.delete(res);
      return;
    }
    try {
      res.write(chunk);
    } catch {
      this.clients.delete(res);
    }
  }
}
