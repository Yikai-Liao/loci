import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { expect, it } from 'vitest';
import { startDocloopServer } from '../src/server/index.js';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

it('uses Astro navigation for live rebuilds, preserving hash/scroll and deferring active input', async () => {
  // An isolated build avoids racing the embed E2E test's dev/preview/production builds.
  const site = await fs.mkdtemp(path.join(repo, '.test-live-'));
  let server: Awaited<ReturnType<typeof startDocloopServer>> | undefined;
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  try {
    await fs.cp(path.join(repo, 'site'), site, {
      recursive: true,
      filter: (file) => !['node_modules', 'dist', '.astro', 'serve-cache'].includes(path.basename(file)),
    });
    await fs.symlink(path.join(repo, 'site/node_modules'), path.join(site, 'node_modules'), 'junction');
    const env = { ...process.env, DOCLOOP_MODE: 'preview', DOCLOOP_BASE: '/docs/' };
    delete env.VITEST;
    delete env.NODE_ENV;
    execFileSync(process.execPath, [path.join(repo, 'site/node_modules/astro/bin/astro.mjs'), 'build'], {
      cwd: site, env, stdio: 'pipe', timeout: 60000,
    });
    server = await startDocloopServer({
      siteRoot: site, baseUrl: '/docs/', skipInitialBuild: true, watch: false, port: 0,
    });
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${server.url}design/feedback/v0-2-pr-sync/`);
    await page.waitForSelector('.docloop-ask__note');
    await expect.poll(() => server!.ctx.sse.clientCount).toBe(1);
    const initial = await page.evaluate(() => {
      const heading = document.querySelector<HTMLElement>('.sl-markdown-content h2[id]')!;
      history.replaceState(history.state, '', `#${encodeURIComponent(heading.id)}`);
      scrollTo(0, 300);
      (window as unknown as { lifecycle: string[] }).lifecycle = [];
      for (const name of ['astro:before-swap', 'astro:page-load']) {
        document.addEventListener(name, () => (window as unknown as { lifecycle: string[] }).lifecycle.push(name));
      }
      return { href: location.href, scroll: scrollY, history: history.length };
    });

    const htmlPath = path.join(site, 'dist/design/feedback/v0-2-pr-sync/index.html');
    const html = await fs.readFile(htmlPath, 'utf8');
    await fs.writeFile(htmlPath, html.replace('</head>',
      '<style id="live-style">:root{--live-refresh-test:1}</style></head>')
      .replace('</body>', '<script>window.liveRefreshScript = true;</script></body>'));
    const ready = (buildId: number) => server!.ctx.emit('server/build-ready', {
      buildId, durationMs: 1, outDir: path.join(site, 'dist'), reason: 'browser regression',
    });
    ready(1);
    await expect.poll(() => page.evaluate(() =>
      Boolean((window as unknown as { liveRefreshScript?: boolean }).liveRefreshScript),
    )).toBe(true);
    await expect.poll(() => page.url()).toBe(initial.href);
    await expect.poll(() => page.evaluate(() => history.length)).toBe(initial.history);
    expect(await page.evaluate(() => Math.abs(scrollY - 300))).toBeLessThan(5);
    expect(await page.locator('#live-style').count()).toBe(1);
    expect(await page.evaluate(() => (window as unknown as { lifecycle: string[] }).lifecycle))
      .toEqual(['astro:before-swap', 'astro:page-load']);
    await expect.poll(() => server!.ctx.sse.clientCount).toBe(1);

    // A second update must not discard an unfinished review, even after it loses focus.
    const note = page.locator('.docloop-ask__note').first();
    await note.fill('Unsubmitted review');
    await note.blur();
    await fs.writeFile(htmlPath, html.replace('</head>', '<meta name="live-version" content="2"></head>'));
    ready(2);
    await expect.poll(() => page.locator('.docloop-live-toast__btn').count()).toBe(1);
    expect(await note.inputValue()).toBe('Unsubmitted review');
    expect(await page.locator('meta[name="live-version"]').count()).toBe(0);
    await page.locator('.docloop-live-toast__btn').click();
    await expect.poll(() => page.locator('meta[name="live-version"]').count()).toBe(1);
    await expect.poll(() => server!.ctx.sse.clientCount).toBe(1);
    expect(await page.locator('#live-style').count()).toBe(0);
    expect(errors).toEqual([]);
  } finally {
    await browser?.close();
    await server?.close();
    await fs.rm(site, { recursive: true, force: true });
  }
}, 90000);
