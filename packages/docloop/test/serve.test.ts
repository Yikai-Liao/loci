import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Window } from 'happy-dom';
import { Context } from '@deepseek-ai/cordis';
import {
  injectLiveMetaIntoHtml,
  startDocloopServer,
  type RunningDocloopServer,
} from '../src/server/index.js';
import { PageService } from '../src/client/services/page.js';
import { applyFetchedDocumentSwap } from '../src/client/plugins/live-sync.js';

const tempDirs: string[] = [];
const runningServers: RunningDocloopServer[] = [];

async function makeTempSite(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'docloop-serve-test-'));
  tempDirs.push(dir);
  await fs.mkdir(path.join(dir, 'src/content/docs/design'), { recursive: true });
  await fs.mkdir(path.join(dir, '.docloop/feedback'), { recursive: true });
  await fs.writeFile(
    path.join(dir, 'src/content/docs/design/demo.md'),
    [
      '---',
      'title: Demo Draft',
      'status: draft',
      '---',
      '',
      '## 核心方案',
      '',
      '初始草稿正文。',
      '',
    ].join('\n'),
    'utf8',
  );
  return dir;
}

function readSseEvents(
  url: string,
  expectedCount: number,
  timeoutMs = 5000,
): { events: Promise<Array<{ event: string; data: unknown }>>; close: () => void } {
  let req: http.ClientRequest | null = null;
  let closed = false;
  const collected: Array<{ event: string; data: unknown }> = [];

  const events = new Promise<Array<{ event: string; data: unknown }>>((resolve, reject) => {
    const timer = setTimeout(() => {
      if (!closed) {
        closed = true;
        req?.destroy();
        resolve(collected);
      }
    }, timeoutMs);

    req = http.get(url, (res) => {
      let buffer = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        buffer += chunk;
        let idx = buffer.indexOf('\n\n');
        while (idx !== -1) {
          const frame = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          if (!frame.startsWith(':')) {
            let evName = 'message';
            let dataStr = '';
            for (const line of frame.split('\n')) {
              if (line.startsWith('event:')) evName = line.slice(6).trim();
              else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
            }
            if (dataStr) {
              try {
                collected.push({ event: evName, data: JSON.parse(dataStr) });
              } catch {
                collected.push({ event: evName, data: dataStr });
              }
            }
            if (collected.length >= expectedCount && !closed) {
              closed = true;
              clearTimeout(timer);
              req?.destroy();
              resolve(collected);
              return;
            }
          }
          idx = buffer.indexOf('\n\n');
        }
      });
      res.on('error', (err) => {
        if (!closed) {
          closed = true;
          clearTimeout(timer);
          reject(err);
        }
      });
    });

    req.on('error', (err) => {
      if (!closed) {
        closed = true;
        clearTimeout(timer);
        reject(err);
      }
    });
  });

  return {
    events,
    close: () => {
      closed = true;
      req?.destroy();
    },
  };
}

afterEach(async () => {
  while (runningServers.length > 0) {
    const srv = runningServers.pop()!;
    await srv.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('docloop serve (Node Cordis local review server)', () => {
  it('injectLiveMetaIntoHtml only stamps pages with #docloop-page-data and never alters embeds', () => {
    const hostHtml =
      '<!doctype html><html><head><script id="docloop-page-data" type="application/json">{"mode":"static"}</script></head><body></body></html>';
    const stamped = injectLiveMetaIntoHtml(hostHtml);
    expect(stamped).toContain('<meta name="docloop-live" content="1"></head>');
    // Idempotent when called twice
    expect(injectLiveMetaIntoHtml(stamped)).toBe(stamped);

    const embedHtml = '<!doctype html><html><head><title>Embed</title></head><body>Hi</body></html>';
    expect(injectLiveMetaIntoHtml(embedHtml)).toBe(embedHtml);
  });

  it('PageService upgrades static preview to dev only when docloop-live meta is present, never production', async () => {
    const baseData = {
      docId: 'design/demo',
      status: 'draft',
      locale: 'zh-CN',
      baseUrl: '/',
      dashboardRoute: '/docloop/',
      anchors: ['核心方案'],
      threads: [],
    };

    // Pure static PR preview -> stays static
    const c1 = new Context();
    const f1 = await c1.plugin(PageService, { initialData: { ...baseData, mode: 'static' }, isLiveServer: false });
    expect(c1.page.mode).toBe('static');
    expect(c1.page.isLiveServer).toBe(false);
    await f1.dispose();

    // Served by docloop serve -> upgrades static -> dev
    const c2 = new Context();
    const f2 = await c2.plugin(PageService, { initialData: { ...baseData, mode: 'static' }, isLiveServer: true });
    expect(c2.page.mode).toBe('dev');
    expect(c2.page.isLiveServer).toBe(true);
    await f2.dispose();

    // Production build -> NEVER upgrades even if live flag is true
    const c3 = new Context();
    const f3 = await c3.plugin(PageService, {
      initialData: { ...baseData, mode: 'production' },
      isLiveServer: true,
    });
    expect(c3.page.mode).toBe('production');
    await f3.dispose();
  });

  it('serves pure static output with HTTP-edge live meta, caching, CORS, feedback API, and SSE', async () => {
    const siteRoot = await makeTempSite();
    let version = 1;
    let shouldFailBuild = false;

    const srv = await startDocloopServer({
      siteRoot,
      port: 0,
      watch: false,
      debounceMs: 20,
      buildFn: async (targetDir) => {
        if (shouldFailBuild) {
          throw new Error('Simulated frontmatter syntax error');
        }
        await fs.mkdir(path.join(targetDir, 'design/demo'), { recursive: true });
        await fs.mkdir(path.join(targetDir, '_astro'), { recursive: true });
        await fs.mkdir(path.join(targetDir, 'docloop/fonts'), { recursive: true });
        await fs.mkdir(path.join(targetDir, 'pagefind'), { recursive: true });

        const pageHtml = `<!doctype html><html><head><title>Demo v${version}</title><script id="docloop-page-data" type="application/json">{"docId":"design/demo","status":"draft","mode":"static","locale":"zh-CN","baseUrl":"/","dashboardRoute":"/docloop/","anchors":["核心方案"],"threads":[]}</script></head><body><main><h1>Demo v${version}</h1></main></body></html>`;
        await fs.writeFile(path.join(targetDir, 'design/demo/index.html'), pageHtml, 'utf8');
        await fs.writeFile(path.join(targetDir, '_astro/app.abc123.js'), 'console.log(1);', 'utf8');
        await fs.writeFile(path.join(targetDir, 'docloop/tokens.css'), ':root{--dl-bg:#fff;}', 'utf8');
        await fs.writeFile(path.join(targetDir, 'docloop/fonts/test.woff2'), Buffer.from('wOF2'));
        await fs.writeFile(path.join(targetDir, 'pagefind/pagefind-entry.json'), '{"version":"1"}', 'utf8');
      },
    });
    runningServers.push(srv);

    // 1. HTML response carries <meta name="docloop-live" content="1">, while disk artifact stays pure static
    const htmlRes = await fetch(`${srv.url}design/demo/`);
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers.get('cache-control')).toBe('no-cache');
    const servedHtml = await htmlRes.text();
    expect(servedHtml).toContain('Demo v1');
    expect(servedHtml).toContain('<meta name="docloop-live" content="1">');

    const diskHtml = await fs.readFile(path.join(srv.ctx.builder.activeDir!, 'design/demo/index.html'), 'utf8');
    expect(diskHtml).not.toContain('docloop-live');

    // 2. Cache & CORS headers
    const astroAsset = await fetch(`${srv.url}_astro/app.abc123.js`);
    expect(astroAsset.headers.get('cache-control')).toContain('immutable');

    const fontAsset = await fetch(`${srv.url}docloop/fonts/test.woff2`);
    expect(fontAsset.headers.get('cache-control')).toContain('immutable');
    expect(fontAsset.headers.get('access-control-allow-origin')).toBe('*');
    expect(fontAsset.headers.get('cross-origin-resource-policy')).toBe('cross-origin');

    const tokensRes = await fetch(`${srv.url}docloop/tokens.css`);
    expect(tokensRes.headers.get('access-control-allow-origin')).toBe('*');

    const pfRes = await fetch(`${srv.url}pagefind/pagefind-entry.json`);
    expect(pfRes.status).toBe(200);
    expect(pfRes.headers.get('cache-control')).toBe('no-cache');

    // 3. Feedback API CSRF enforcement + live SSE broadcast
    const crossSiteRes = await fetch(`${srv.url}__docloop/feedback`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Sec-Fetch-Site': 'cross-site',
      },
      body: JSON.stringify({ doc: 'design/demo', anchor: '核心方案', kind: 'comment', text: 'bad' }),
    });
    expect(crossSiteRes.status).toBe(403);

    const sse = readSseEvents(`${srv.url}__docloop/events`, 6, 4000);
    // Give SSE connection a moment to register
    await new Promise((r) => setTimeout(r, 80));

    const postRes = await fetch(`${srv.url}__docloop/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        doc: 'design/demo',
        anchor: '核心方案',
        kind: 'comment',
        text: '请补充边界条件',
      }),
    });
    expect(postRes.status).toBe(201);

    // 4. Atomic A/B slot swap on rebuild v2
    const firstSlotDir = srv.ctx.builder.activeDir!;
    version = 2;
    srv.ctx.builder.scheduleBuild('doc updated to v2');
    await srv.ctx.builder.waitForIdle();

    const secondSlotDir = srv.ctx.builder.activeDir!;
    expect(secondSlotDir).not.toBe(firstSlotDir);

    const v2Res = await fetch(`${srv.url}design/demo/`);
    expect(await v2Res.text()).toContain('Demo v2');

    // 5. Failed rebuild keeps previous good slot intact!
    shouldFailBuild = true;
    srv.ctx.builder.scheduleBuild('broken edit');
    await srv.ctx.builder.waitForIdle();

    expect(srv.ctx.builder.activeDir).toBe(secondSlotDir);
    const stillV2Res = await fetch(`${srv.url}design/demo/`);
    expect(stillV2Res.status).toBe(200);
    expect(await stillV2Res.text()).toContain('Demo v2');

    const received = await sse.events;
    const types = received.map((e) => e.event);
    expect(types).toContain('hello');
    expect(types).toContain('feedback-changed');
    expect(types).toContain('build-started');
    expect(types).toContain('build-ready');
    expect(types).toContain('build-error');
  });

  it('disables live meta, feedback API, and SSE when running in production mode', async () => {
    const siteRoot = await makeTempSite();
    const srv = await startDocloopServer({
      siteRoot,
      port: 0,
      mode: 'production',
      watch: false,
      buildFn: async (targetDir) => {
        await fs.writeFile(
          path.join(targetDir, 'index.html'),
          '<!doctype html><html><head><script id="docloop-page-data" type="application/json">{"mode":"production"}</script></head><body><main>Prod</main></body></html>',
          'utf8',
        );
      },
    });
    runningServers.push(srv);

    const res = await fetch(srv.url);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).not.toContain('docloop-live');

    const fbRes = await fetch(`${srv.url}__docloop/feedback?doc=design/demo`);
    expect(fbRes.status).toBe(404);

    const evRes = await fetch(`${srv.url}__docloop/events`);
    expect(evRes.status).toBe(404);
  });

  it('applyFetchedDocumentSwap replaces main/page-data/banner while preserving sidebar details open state', () => {
    const win = new Window({ url: 'http://127.0.0.1:4399/design/demo/' });
    const doc = win.document as unknown as Document;

    doc.head.innerHTML =
      '<title>Old Title</title><script id="docloop-page-data" type="application/json">{"docId":"design/demo","threads":[]}</script>';
    doc.body.innerHTML = `
      <aside id="starlight__sidebar">
        <sl-sidebar-state-persist>
          <details open><summary>架构与决策</summary><a href="/design/demo/">Demo</a></details>
          <details><summary>指南与规范</summary><a href="/guides/quickstart/">Quickstart</a></details>
        </sl-sidebar-state-persist>
      </aside>
      <div class="sl-banner">Old banner</div>
      <main><h1>Old Heading</h1></main>
    `;

    const nextWin = new Window({ url: 'http://127.0.0.1:4399/design/demo/' });
    const nextDoc = nextWin.document as unknown as Document;
    nextDoc.head.innerHTML =
      '<title>New Title</title><script id="docloop-page-data" type="application/json">{"docId":"design/demo","threads":[{"id":"fb_1"}]}</script>';
    nextDoc.body.innerHTML = `
      <aside id="starlight__sidebar">
        <sl-sidebar-state-persist>
          <details><summary>架构与决策</summary><a href="/design/demo/">Demo · 1</a></details>
          <details open><summary>指南与规范</summary><a href="/guides/quickstart/">Quickstart</a></details>
        </sl-sidebar-state-persist>
      </aside>
      <div class="sl-banner">New banner (1 pending)</div>
      <main><h1>Updated Heading</h1></main>
    `;

    const swapped = applyFetchedDocumentSwap(nextDoc, doc);
    expect(swapped).toBe(true);
    expect(doc.title).toBe('New Title');
    expect(doc.querySelector('main h1')?.textContent).toBe('Updated Heading');
    expect(doc.querySelector('.sl-banner')?.textContent).toBe('New banner (1 pending)');
    expect(doc.getElementById('docloop-page-data')?.textContent).toContain('fb_1');

    // Sidebar details open state preserved from user's current view, while new link text updated
    const details = doc.querySelectorAll('#starlight__sidebar details');
    expect(details[0]?.hasAttribute('open')).toBe(true);
    expect(details[0]?.querySelector('a')?.textContent).toBe('Demo · 1');
    expect(details[1]?.hasAttribute('open')).toBe(false);
  });
});
