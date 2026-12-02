import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { Service, type Context } from '@deepseek-ai/cordis';
import { handleDocloopApiRequest, prefixBase } from '../../http-api.js';
import type { DocloopBuildMode } from '../../loaders.js';
import type { DocloopRepoConfig } from '../../remark.js';
import type { DocloopServeConfig } from '../types.js';

const LIVE_META_TAG = '<meta name="docloop-live" content="1">';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.pf_fragment': 'application/octet-stream',
  '.pf_index': 'application/octet-stream',
  '.pf_meta': 'application/octet-stream',
  '.pagefind': 'application/octet-stream',
};

function mimeTypeForPath(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] ?? 'application/octet-stream';
}

function isImmutableAssetPath(relPath: string): boolean {
  return relPath.startsWith('_astro/') || relPath.startsWith('docloop/fonts/');
}

function needsCrossOriginEmbedHeaders(relPath: string): boolean {
  return relPath.startsWith('docloop/');
}

export function injectLiveMetaIntoHtml(html: string): string {
  // Only stamp pages that carry docloop's page-data payload so standalone embed HTML
  // or arbitrary public HTML files are never altered.
  if (!html.includes('id="docloop-page-data"') || html.includes('name="docloop-live"')) {
    return html;
  }
  const closeHeadIdx = html.indexOf('</head>');
  if (closeHeadIdx === -1) return html;
  return `${html.slice(0, closeHeadIdx)}${LIVE_META_TAG}${html.slice(closeHeadIdx)}`;
}

/**
 * `http` service (`ctx.http`).
 *
 * - **What it hides**: Local HTTP server lifecycle, routing between SSE (`/__docloop/events`),
 *   shared feedback/`/llms.txt` API (`handleDocloopApiRequest`), and static file serving from
 *   `ctx.builder.activeDir` with HTTP-edge `<meta name="docloop-live" content="1">` stamping.
 * - **Contract**:
 *   - Serves pure static `dist/` / slot HTML without ever mutating build output on disk.
 *   - Stamps `<meta name="docloop-live" content="1">` on preview HTML responses so browsers
 *     auto-upgrade to interactive feedback + SSE live sync while static deploys stay inert.
 *   - Immutable cache headers on `/_astro/*` and `/docloop/fonts/*`; `no-cache` on HTML and `/pagefind/*`.
 * - **Failure semantics**:
 *   - Returns `503` auto-refresh page if requested before initial build completes.
 *   - Rejects path traversal attempts with `400`/`403`; cleanly closes all sockets on dispose.
 */
export class HttpServerService extends Service {
  static provide = 'http';
  static inject = ['builder', 'sse'];

  private readonly siteRoot: string;
  private readonly host: string;
  private readonly configuredPort: number;
  private readonly baseUrl: string;
  private readonly mode: DocloopBuildMode;
  private readonly repo?: DocloopRepoConfig;

  private server: http.Server | null = null;
  private _port: number | null = null;
  private _url: string | null = null;

  constructor(ctx: Context, config: DocloopServeConfig) {
    super(ctx, 'http');
    this.siteRoot = path.resolve(config.siteRoot);
    this.host = config.host ?? '127.0.0.1';
    this.configuredPort = config.port ?? 4399;
    this.baseUrl = config.baseUrl ?? '/';
    this.mode = config.mode ?? 'preview';
    this.repo = config.repo;

    ctx.effect(() => {
      return () => this.stop();
    }, 'HttpServerService.lifecycle');
  }

  get port(): number | null {
    return this._port;
  }

  get url(): string | null {
    return this._url;
  }

  async listen(): Promise<{ url: string; port: number }> {
    if (this.server && this._url && this._port !== null) {
      return { url: this._url, port: this._port };
    }

    const server = http.createServer((req, res) => {
      void this.handleRequest(req, res).catch((err) => {
        if (!res.headersSent) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.end(err instanceof Error ? err.message : String(err));
        } else if (!res.writableEnded) {
          res.end();
        }
      });
    });

    await new Promise<void>((resolve, reject) => {
      const onError = (err: Error) => {
        server.off('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        server.off('error', onError);
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(this.configuredPort, this.host);
    });

    const address = server.address() as AddressInfo;
    this.server = server;
    this._port = address.port;
    const base = this.baseUrl.replace(/\/+$/, '');
    this._url = `http://${this.host}:${address.port}${base ? `${base}/` : '/'}`;
    return { url: this._url, port: this._port };
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    this._port = null;
    this._url = null;
    if (!server) return;

    await new Promise<void>((resolve) => {
      server.closeAllConnections?.();
      server.close(() => resolve());
    });
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const urlStr = req.url ?? '/';
    const reqUrl = new URL(urlStr, 'http://localhost');
    const pathname = reqUrl.pathname;

    // 1. SSE live-sync endpoint
    const eventsPath = prefixBase('/__docloop/events', this.baseUrl);
    if (pathname === '/__docloop/events' || pathname === eventsPath) {
      if (this.mode === 'production') {
        res.statusCode = 404;
        res.end('Not found');
        return;
      }
      this.ctx.sse.handleRequest(req, res);
      return;
    }

    // 2. Shared feedback + /llms.txt API authority
    const handledApi = await handleDocloopApiRequest(req, res, {
      siteRoot: this.siteRoot,
      baseUrl: this.baseUrl,
      docloopMode: this.mode,
      repo: this.repo,
      onFeedbackWritten: ({ doc, pendingCount }) => {
        this.ctx.emit('server/feedback-changed', {
          doc,
          pendingCount,
          source: 'http',
        });
      },
    });
    if (handledApi) return;

    // 3. Static serving from active build slot
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.statusCode = 405;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('Method not allowed');
      return;
    }

    const activeDir = this.ctx.builder.activeDir;
    if (!activeDir) {
      res.statusCode = 503;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      const errDetail = this.ctx.builder.lastError;
      res.end(
        `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="refresh" content="1"><title>docloop serve</title></head><body style="font-family:system-ui,sans-serif;padding:2rem;"><h2>${
          errDetail ? '初始构建失败，修复后会自动重建' : '正在构建预览站点…'
        }</h2>${errDetail ? `<pre style="white-space:pre-wrap;color:#b91c1c;">${errDetail.replace(/</g, '&lt;')}</pre>` : '<p>构建完成后页面会自动刷新。</p>'}</body></html>`,
      );
      return;
    }

    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(pathname);
    } catch {
      res.statusCode = 400;
      res.end('Bad request path');
      return;
    }

    if (decodedPath.includes('\0') || decodedPath.includes('\\')) {
      res.statusCode = 400;
      res.end('Bad request path');
      return;
    }

    // Handle custom Astro base prefix
    const cleanBase = this.baseUrl.replace(/^\/+|\/+$/g, '');
    let relUrlPath = decodedPath;
    if (cleanBase) {
      const prefix = `/${cleanBase}`;
      if (decodedPath === prefix) {
        res.statusCode = 302;
        res.setHeader('Location', `${prefix}/`);
        res.end();
        return;
      }
      if (decodedPath.startsWith(`${prefix}/`)) {
        relUrlPath = decodedPath.slice(prefix.length);
      } else {
        await this.serveNotFound(activeDir, res, req.method === 'HEAD');
        return;
      }
    }

    const relClean = relUrlPath.replace(/^\/+/, '');
    const candidate = path.resolve(activeDir, relClean);
    const relFromRoot = path.relative(activeDir, candidate);
    if (relFromRoot.startsWith('..') || path.isAbsolute(relFromRoot)) {
      res.statusCode = 403;
      res.end('Forbidden');
      return;
    }

    let filePath: string | null = null;
    try {
      const stat = await fs.stat(candidate);
      if (stat.isDirectory()) {
        if (!pathname.endsWith('/')) {
          res.statusCode = 302;
          res.setHeader('Location', `${pathname}/${reqUrl.search}`);
          res.end();
          return;
        }
        const indexHtml = path.join(candidate, 'index.html');
        if (fsSync.existsSync(indexHtml)) {
          filePath = indexHtml;
        }
      } else if (stat.isFile()) {
        filePath = candidate;
      }
    } catch {
      // Fall through to clean-URL .html fallback or 404
      const htmlFallback = `${candidate}.html`;
      if (fsSync.existsSync(htmlFallback)) {
        filePath = htmlFallback;
      }
    }

    if (!filePath) {
      await this.serveNotFound(activeDir, res, req.method === 'HEAD');
      return;
    }

    const relServed = path.relative(activeDir, filePath).replace(/\\/g, '/');
    const contentType = mimeTypeForPath(filePath);
    res.statusCode = 200;
    res.setHeader('Content-Type', contentType);

    if (isImmutableAssetPath(relServed)) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    } else {
      res.setHeader('Cache-Control', 'no-cache');
    }

    if (needsCrossOriginEmbedHeaders(relServed)) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    }

    if (req.method === 'HEAD') {
      res.end();
      return;
    }

    if (contentType.startsWith('text/html') && this.mode !== 'production') {
      const rawHtml = await fs.readFile(filePath, 'utf8');
      res.end(injectLiveMetaIntoHtml(rawHtml));
      return;
    }

    const data = await fs.readFile(filePath);
    res.end(data);
  }

  private async serveNotFound(activeDir: string, res: ServerResponse, headOnly: boolean): Promise<void> {
    const notFoundPath = path.join(activeDir, '404.html');
    res.statusCode = 404;
    res.setHeader('Cache-Control', 'no-cache');
    if (fsSync.existsSync(notFoundPath)) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      if (headOnly) {
        res.end();
        return;
      }
      const raw = await fs.readFile(notFoundPath, 'utf8');
      res.end(this.mode !== 'production' ? injectLiveMetaIntoHtml(raw) : raw);
      return;
    }
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end(headOnly ? '' : 'Not found');
  }
}
