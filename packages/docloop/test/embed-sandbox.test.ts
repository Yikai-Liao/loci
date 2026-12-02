import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, describe, expect, it } from 'vitest';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(TEST_DIR, '../../..');
const SITE_ROOT = path.join(REPO_ROOT, 'site');

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Failed to allocate port')));
        return;
      }
      const { port } = addr;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function killProcessGroup(proc: ChildProcess | null): void {
  if (!proc || !proc.pid) return;
  try {
    process.kill(-proc.pid, 'SIGKILL');
  } catch {
    try {
      proc.kill('SIGKILL');
    } catch {
      // already exited
    }
  }
}

async function waitForUrl(
  url: string,
  proc: ChildProcess,
  logs: string[],
  timeoutMs = 45000,
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (proc.exitCode !== null) {
      throw new Error(`Server exited early (${proc.exitCode}) before ${url}:\n${logs.join('')}`);
    }
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // keep polling until dev/preview server is listening
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${url}:\n${logs.join('')}`);
}

function cleanChildEnv(extra?: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ...extra };
  delete env.VITEST;
  delete env.NODE_ENV;
  return env;
}

async function verifySandboxEmbed(page: Page, baseUrl: string, expectDevCors: boolean) {
  const tokenResponses: Array<{ status: number; acao: string | null }> = [];
  const guestResponses: Array<{ status: number; acao: string | null }> = [];
  const fontsCssResponses: Array<{ status: number; acao: string | null; cacheControl: string | null }> = [];
  const fontFileResponses: Array<{ status: number; acao: string | null; cacheControl: string | null }> = [];
  const consoleErrors: string[] = [];

  const onResponse = (res: { url(): string; status(): number; headers(): Record<string, string> }) => {
    if (res.url().includes('/docloop/tokens.css')) {
      tokenResponses.push({
        status: res.status(),
        acao: res.headers()['access-control-allow-origin'] ?? null,
      });
    }
    if (res.url().includes('/docloop/guest.js')) {
      guestResponses.push({
        status: res.status(),
        acao: res.headers()['access-control-allow-origin'] ?? null,
      });
    }
    if (res.url().includes('/docloop/fonts.css')) {
      fontsCssResponses.push({
        status: res.status(),
        acao: res.headers()['access-control-allow-origin'] ?? null,
        cacheControl: res.headers()['cache-control'] ?? null,
      });
    }
    if (res.url().includes('/docloop/fonts/')) {
      fontFileResponses.push({
        status: res.status(),
        acao: res.headers()['access-control-allow-origin'] ?? null,
        cacheControl: res.headers()['cache-control'] ?? null,
      });
    }
  };
  const onConsole = (msg: { type(): string; text(): string }) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  };

  page.on('response', onResponse);
  page.on('console', onConsole);

  try {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto(`${baseUrl}/design/feedback/v0-2-pr-sync/`, { waitUntil: 'networkidle' });

    const iframeLocator = page.locator('iframe.docloop-embed__frame').first();
    await iframeLocator.waitFor({ state: 'visible' });
    const iframeHandle = await iframeLocator.elementHandle();
    const frame = await iframeHandle?.contentFrame();
    expect(frame).toBeTruthy();
    if (!frame) return;

    await frame.locator('#btn-rename').waitFor({ state: 'visible' });
    await page.waitForFunction(
      () => {
        const ifr = document.querySelector<HTMLIFrameElement>('iframe.docloop-embed__frame');
        return Boolean(ifr && Number(ifr.height) > 0);
      },
      null,
      { timeout: 10000 },
    );
    await page.waitForTimeout(250);

    expect(tokenResponses.length).toBeGreaterThan(0);
    expect(guestResponses.length).toBeGreaterThan(0);
    expect(fontsCssResponses.length).toBeGreaterThan(0);
    expect(fontFileResponses.length).toBeGreaterThan(0);
    for (const r of tokenResponses) expect(r.status).toBe(200);
    for (const r of guestResponses) expect(r.status).toBe(200);
    for (const r of fontsCssResponses) expect(r.status).toBe(200);
    for (const r of fontFileResponses) expect(r.status).toBe(200);
    if (expectDevCors) {
      expect(tokenResponses.some((r) => r.acao === '*')).toBe(true);
      expect(guestResponses.some((r) => r.acao === '*')).toBe(true);
      expect(fontsCssResponses.some((r) => r.acao === '*')).toBe(true);
      expect(fontFileResponses.some((r) => r.acao === '*' && (r.cacheControl ?? '').includes('immutable'))).toBe(
        true,
      );
    }

    const lightStyles = await frame.evaluate(() => {
      const bodyCs = getComputedStyle(document.body);
      const rootCs = getComputedStyle(document.documentElement);
      return {
        origin: window.origin,
        fontFamily: bodyCs.fontFamily,
        dlPaper: rootCs.getPropertyValue('--dl-paper').trim(),
        themeAttr: document.documentElement.dataset.theme ?? null,
      };
    });
    expect(lightStyles.origin).toBe('null');
    expect(lightStyles.themeAttr).toBe('light');
    expect(lightStyles.fontFamily).toContain('LXGW WenKai Screen');
    expect(lightStyles.fontFamily).not.toContain('Kaiti');
    expect(lightStyles.fontFamily).not.toContain('cursive');
    expect(lightStyles.dlPaper.length).toBeGreaterThan(0);

    // Rename heading: line-anchored comments go orphaned, heading-anchored ones remain attached
    await frame.locator('#btn-rename').click();
    const afterRename = await frame.evaluate(() =>
      Array.from(document.querySelectorAll<HTMLElement>('.comment-card')).map((el) => ({
        id: el.dataset.commentId,
        state: el.dataset.state,
        text: el.textContent ?? '',
      })),
    );
    for (const c of afterRename) {
      if (c.id === 'C1' || c.id === 'C2') {
        expect(c.state).toBe('orphaned');
        expect(c.text).toContain('孤立');
      } else {
        expect(c.state).toBe('attached');
        expect(c.text).toContain('已挂载');
      }
    }

    // Keyboard reset & insert multiple blocks -> verify MessagePort frame.resize expands iframe height
    const initialIframeH = await iframeLocator.evaluate((el) => Number((el as HTMLIFrameElement).height));
    await frame.locator('#btn-reset').focus();
    await page.keyboard.press('Enter');
    for (let i = 0; i < 12; i++) {
      await frame.locator('#btn-insert').focus();
      await page.keyboard.press('Enter');
    }
    await page.waitForFunction(
      (minH) => {
        const ifr = document.querySelector<HTMLIFrameElement>('iframe.docloop-embed__frame');
        return Boolean(ifr && Number(ifr.height) > minH);
      },
      initialIframeH,
      { timeout: 5000 },
    );
    const expandedIframeH = await iframeLocator.evaluate((el) => Number((el as HTMLIFrameElement).height));
    expect(expandedIframeH).toBeGreaterThan(initialIframeH);

    const afterInsert = await frame.evaluate(() =>
      Array.from(document.querySelectorAll<HTMLElement>('.comment-card')).map((el) => ({
        id: el.dataset.commentId,
        state: el.dataset.state,
        text: el.textContent ?? '',
      })),
    );
    for (const c of afterInsert) {
      if (c.id === 'C1' || c.id === 'C2') {
        expect(c.state).toBe('orphaned');
        expect(c.text).toContain('孤立');
      } else {
        expect(c.state).toBe('attached');
        expect(c.text).toContain('已挂载');
      }
    }

    // Mount a second sandboxed embed with caps="theme" ONLY (no frame cap):
    // Verify undeclared `frame` request is refused with a logged error & iframe stays at 200px,
    // while `theme` still propagates over MessagePort!
    await page.evaluate(() => {
      const restricted = document.createElement('docloop-embed');
      restricted.id = 'restricted-embed-test';
      restricted.className = 'docloop-block docloop-embed';
      restricted.dataset.docloop = 'embed';
      restricted.dataset.src = '/embeds/design/feedback/v0-2-pr-sync/anchors.html';
      restricted.dataset.height = '200';
      restricted.setAttribute('data-caps', 'theme');
      restricted.innerHTML = `
        <div class="docloop-embed__bar"><span>restricted</span></div>
        <iframe class="docloop-embed__frame" src="/embeds/design/feedback/v0-2-pr-sync/anchors.html" height="200" sandbox="allow-scripts" style="height:200px"></iframe>
      `;
      document.querySelector('.sl-markdown-content')?.appendChild(restricted);
    });

    const restrictedFrameEl = await page
      .locator('#restricted-embed-test iframe.docloop-embed__frame')
      .elementHandle();
    const restrictedFrame = await restrictedFrameEl?.contentFrame();
    expect(restrictedFrame).toBeTruthy();
    await restrictedFrame!.locator('#btn-insert').waitFor({ state: 'visible' });
    await page.waitForTimeout(300);

    // Toggle Starlight theme to dark and assert MessagePort propagates theme to both frames
    await page.evaluate(() => {
      const sel = document.querySelector<HTMLSelectElement>('starlight-theme-select select');
      if (sel) {
        sel.value = 'dark';
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        document.documentElement.dataset.theme = 'dark';
      }
    });
    await page.waitForTimeout(300);

    const darkStyles = await frame.evaluate(() => {
      const bodyCs = getComputedStyle(document.body);
      const rootCs = getComputedStyle(document.documentElement);
      return {
        fontFamily: bodyCs.fontFamily,
        dlPaper: rootCs.getPropertyValue('--dl-paper').trim(),
        themeAttr: document.documentElement.dataset.theme ?? null,
      };
    });
    expect(darkStyles.themeAttr).toBe('dark');
    expect(darkStyles.fontFamily).toContain('LXGW WenKai Screen');
    expect(darkStyles.dlPaper.length).toBeGreaterThan(0);
    expect(darkStyles.dlPaper).not.toBe(lightStyles.dlPaper);

    // Restricted embed received dark theme via allowed `theme` cap, but height remained 200 (refused `frame`)
    const restrictedState = await restrictedFrame!.evaluate(() => ({
      themeAttr: document.documentElement.dataset.theme ?? null,
    }));
    expect(restrictedState.themeAttr).toBe('dark');
    const restrictedH = await page
      .locator('#restricted-embed-test iframe.docloop-embed__frame')
      .evaluate((el) => Number((el as HTMLIFrameElement).height));
    expect(restrictedH).toBe(200);
    expect(
      consoleErrors.some((msg) => msg.includes('Refused undeclared sandbox capability "frame"') || msg.includes('Sandbox capability "frame" was refused')),
    ).toBe(true);

    // F3: Reset embed height first so pre-fullscreen height < viewport height, then verify
    // fullscreen fills viewport with theme paper bg (no black void) and restores exact height on exit
    await frame.locator('#btn-reset').click();
    await page.waitForFunction(
      (maxH) => {
        const ifr = document.querySelector<HTMLIFrameElement>('iframe.docloop-embed__frame');
        return Boolean(ifr && Number(ifr.height) < maxH);
      },
      expandedIframeH,
      { timeout: 5000 },
    );
    const preFsMetrics = await page
      .locator('docloop-embed iframe.docloop-embed__frame')
      .first()
      .evaluate((el) => ({
        height: Number((el as HTMLIFrameElement).height),
        width: el.getBoundingClientRect().width,
      }));
    const fsBtn = page.locator('docloop-embed .docloop-embed__expand').first();
    await fsBtn.click();
    await page.waitForFunction(() => Boolean(document.fullscreenElement), null, { timeout: 5000 });
    await page.waitForTimeout(150);

    const fsMetrics = await page.evaluate(() => {
      const embed = document.fullscreenElement as HTMLElement | null;
      const ifr = embed?.querySelector<HTMLIFrameElement>('iframe.docloop-embed__frame') ?? null;
      const btn = embed?.querySelector<HTMLButtonElement>('.docloop-embed__expand') ?? null;
      if (!embed || !ifr || !btn) return null;
      const cs = getComputedStyle(embed);
      const embedRect = embed.getBoundingClientRect();
      const frameRect = ifr.getBoundingClientRect();
      return {
        viewportHeight: window.innerHeight,
        bgColor: cs.backgroundColor,
        embedHeight: embedRect.height,
        embedBottom: embedRect.bottom,
        frameRectWidth: frameRect.width,
        frameRectHeight: frameRect.height,
        frameBottom: frameRect.bottom,
        btnText: btn.textContent ?? '',
        ariaPressed: btn.getAttribute('aria-pressed'),
      };
    });
    expect(fsMetrics).not.toBeNull();
    expect(fsMetrics!.bgColor).not.toBe('rgb(0, 0, 0)');
    expect(fsMetrics!.bgColor).not.toBe('rgba(0, 0, 0, 0)');
    expect(fsMetrics!.embedHeight).toBeGreaterThanOrEqual(fsMetrics!.viewportHeight - 2);
    expect(fsMetrics!.frameRectWidth).toBeGreaterThan(preFsMetrics.width);
    expect(Math.abs(fsMetrics!.embedBottom - fsMetrics!.frameBottom)).toBeLessThanOrEqual(24);
    expect(fsMetrics!.btnText).toContain('退出全屏');
    expect(fsMetrics!.ariaPressed).toBe('true');

    await fsBtn.click();
    await page.waitForFunction(() => !document.fullscreenElement, null, { timeout: 5000 });
    await page.waitForTimeout(150);
    const postFsHeight = await page
      .locator('docloop-embed iframe.docloop-embed__frame')
      .first()
      .evaluate((el) => Number((el as HTMLIFrameElement).height));
    expect(postFsHeight).toBe(preFsMetrics.height);
    expect(await fsBtn.textContent()).toContain('全屏');
  } finally {
    page.off('response', onResponse);
    page.off('console', onConsole);
  }
}

async function verifyTimelineAndLazyLoading(ctx: Awaited<ReturnType<Browser['newContext']>>, baseUrl: string) {
  const isTimelineComponentScript = (url: string) =>
    /timeline\/element\.js|\/_astro\/element\.[a-zA-Z0-9_-]+\.js/.test(url);

  // 1. /guides/quickstart/ has NO timeline element -> timeline element.js must NOT be requested
  const quickstartRequests: string[] = [];
  const pQuick = await ctx.newPage();
  pQuick.on('request', (req) => quickstartRequests.push(req.url()));
  await pQuick.goto(`${baseUrl}/guides/quickstart/`, { waitUntil: 'networkidle' });
  expect(quickstartRequests.some(isTimelineComponentScript)).toBe(false);
  await pQuick.close();

  // 2. /guides/v0-1-retro/ upgrades <docloop-x-timeline> via Cordis fiber & tracks theme changes
  const retroRequests: string[] = [];
  const pRetro = await ctx.newPage();
  pRetro.on('request', (req) => retroRequests.push(req.url()));
  await pRetro.emulateMedia({ colorScheme: 'light' });
  await pRetro.goto(`${baseUrl}/guides/v0-1-retro/`, { waitUntil: 'networkidle' });
  await pRetro.locator('docloop-x-timeline[data-upgraded="true"]').waitFor({ state: 'visible' });
  expect(retroRequests.some(isTimelineComponentScript)).toBe(true);

  await pRetro.evaluate(() => {
    const sel = document.querySelector<HTMLSelectElement>('starlight-theme-select select');
    if (sel) {
      sel.value = 'light';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
      document.documentElement.dataset.theme = 'light';
    }
  });
  await pRetro.waitForTimeout(150);
  const tlLightTheme = await pRetro.locator('docloop-x-timeline').getAttribute('data-theme');
  expect(tlLightTheme).toBe('light');
  expect(await pRetro.locator('.docloop-x-timeline__item').count()).toBeGreaterThanOrEqual(4);

  await pRetro.evaluate(() => {
    const sel = document.querySelector<HTMLSelectElement>('starlight-theme-select select');
    if (sel) {
      sel.value = 'dark';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
      document.documentElement.dataset.theme = 'dark';
    }
  });
  await pRetro.waitForTimeout(200);
  const tlDarkTheme = await pRetro.locator('docloop-x-timeline').getAttribute('data-theme');
  expect(tlDarkTheme).toBe('dark');
  await pRetro.close();
}

async function verifyViewTransitionsAndShell(
  ctx: Awaited<ReturnType<Browser['newContext']>>,
  baseUrl: string,
) {
  const page = await ctx.newPage();
  await page.setViewportSize({ width: 1280, height: 420 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(`${baseUrl}/guides/quickstart/`, { waitUntil: 'networkidle' });

  // Switch theme to light so we verify theme survives View Transitions across pages
  await page.evaluate(() => {
    const sel = document.querySelector<HTMLSelectElement>('starlight-theme-select select');
    if (sel) {
      sel.value = 'light';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }
    (window as unknown as { __vtProbe?: string }).__vtProbe = 'alive';
    // Ensure sidebar groups are expanded so .sidebar-pane genuinely overflows at 420px height
    document.querySelectorAll<HTMLDetailsElement>('.sidebar-pane details').forEach((d) => {
      d.open = true;
    });
  });
  await page.waitForTimeout(100);

  const beforeScroll = await page.evaluate(() => {
    const pane = document.querySelector<HTMLElement>('.sidebar-pane');
    if (!pane) return { hasPane: false, maxScroll: 0, scrollTop: 0 };
    pane.scrollTop = Math.min(120, Math.max(0, pane.scrollHeight - pane.clientHeight));
    return {
      hasPane: true,
      maxScroll: pane.scrollHeight - pane.clientHeight,
      scrollTop: pane.scrollTop,
    };
  });
  expect(beforeScroll.hasPane).toBe(true);
  expect(beforeScroll.maxScroll).toBeGreaterThan(20);
  expect(beforeScroll.scrollTop).toBeGreaterThan(10);

  const retroLink = page.locator('.sidebar-pane a[href="/guides/v0-1-retro/"]').first();
  await retroLink.scrollIntoViewIfNeeded();
  const scrolledBeforeClick = await page.evaluate(() => {
    const pane = document.querySelector<HTMLElement>('.sidebar-pane');
    const persist = document.querySelector<HTMLElement>('sl-sidebar-state-persist');
    const hash = persist?.dataset.hash;
    // Seed a stale Page 1 snapshot in sessionStorage to verify DocloopHead prevents
    // Starlight's inline SidebarPersister script from clobbering live scrollTop.
    if (hash) {
      sessionStorage.setItem(
        'sl-sidebar-state',
        JSON.stringify({ hash, scroll: 5, open: [true, true, true, true] }),
      );
    }
    return pane?.scrollTop ?? 0;
  });
  await retroLink.click();

  await page.waitForURL('**/guides/v0-1-retro/', { timeout: 10000 });
  await page.locator('docloop-x-timeline[data-upgraded="true"]').waitFor({ state: 'visible' });
  await page.waitForTimeout(200);

  const afterNav = await page.evaluate(() => {
    const headingsWithDupTriggers = Array.from(
      document.querySelectorAll('.sl-heading-wrapper'),
    ).filter((w) => w.querySelectorAll('.docloop-anchor-trigger').length > 1).length;
    return {
      vtProbe: (window as unknown as { __vtProbe?: string }).__vtProbe ?? null,
      theme: document.documentElement.dataset.theme ?? null,
      sidebarScroll: document.querySelector<HTMLElement>('.sidebar-pane')?.scrollTop ?? 0,
      drawersCount: document.querySelectorAll('.docloop-panel-drawer').length,
      headingsWithDupTriggers,
      timelineTheme: document.querySelector('docloop-x-timeline')?.getAttribute('data-theme') ?? null,
      hasToc: Boolean(document.querySelector('starlight-toc, .right-sidebar')),
      fontLoadedCount: Array.from(document.fonts).filter(
        (f) => f.family.includes('LXGW WenKai Screen') && f.status === 'loaded',
      ).length,
    };
  });

  // Soft transition preserved JS window state & theme & sidebar scroll & single Cordis mount
  expect(afterNav.vtProbe).toBe('alive');
  expect(afterNav.theme).toBe('light');
  expect(afterNav.timelineTheme).toBe('light');
  expect(Math.abs(afterNav.sidebarScroll - scrolledBeforeClick)).toBeLessThanOrEqual(16);
  expect(afterNav.drawersCount).toBe(0); // v0-1-retro is stable (no draft .sl-banner)
  expect(afterNav.headingsWithDupTriggers).toBe(0);
  expect(afterNav.hasToc).toBe(true);
  expect(afterNav.fontLoadedCount).toBeGreaterThan(0);

  // Verify Starlight search button AND Ctrl+K shortcut still open Pagefind modal cleanly
  // after soft navigation (zero InvalidStateError from detached <site-search> dialogs).
  const openSearchBtn = page.locator('site-search button[data-open-modal]').first();
  expect(await openSearchBtn.isDisabled()).toBe(false);
  await openSearchBtn.click();
  await page.locator('site-search dialog[open]').waitFor({ state: 'visible' });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(100);
  await page.keyboard.press('Control+k');
  await page.locator('site-search dialog[open]').waitFor({ state: 'visible' });
  await page.keyboard.press('Escape');

  // Verify theme switcher still works cleanly after soft navigation
  await page.evaluate(() => {
    const sel = document.querySelector<HTMLSelectElement>('starlight-theme-select select');
    if (sel) {
      sel.value = 'dark';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });
  await page.waitForTimeout(150);
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');
  expect(await page.locator('docloop-x-timeline').getAttribute('data-theme')).toBe('dark');

  // Soft-navigate onward to a draft page with drawer + ask + embed and verify Cordis remounts once
  const draftLink = page.locator('.sidebar-pane a[href="/design/feedback/v0-2-pr-sync/"]').first();
  await draftLink.scrollIntoViewIfNeeded();
  await draftLink.click();
  await page.waitForURL('**/design/feedback/v0-2-pr-sync/', { timeout: 10000 });
  await page.locator('.docloop-panel-drawer').waitFor({ state: 'attached' });
  await page.locator('docloop-ask .docloop-ask__controls').waitFor({ state: 'visible' });
  await page.waitForFunction(
    () => {
      const ifr = document.querySelector<HTMLIFrameElement>('iframe.docloop-embed__frame');
      return Boolean(ifr && Number(ifr.height) > 0);
    },
    null,
    { timeout: 10000 },
  );
  const draftAfterSoftNav = await page.evaluate(() => ({
    vtProbe: (window as unknown as { __vtProbe?: string }).__vtProbe ?? null,
    theme: document.documentElement.dataset.theme ?? null,
    drawersCount: document.querySelectorAll('.docloop-panel-drawer').length,
    askControlsCount: document.querySelectorAll('docloop-ask .docloop-ask__controls').length,
  }));
  expect(draftAfterSoftNav.vtProbe).toBe('alive');
  expect(draftAfterSoftNav.theme).toBe('dark');
  expect(draftAfterSoftNav.drawersCount).toBe(1);
  expect(draftAfterSoftNav.askControlsCount).toBeGreaterThanOrEqual(1);

  await page.close();
}

describe('embed sandboxed iframe styling, guest.js Comlink bridge & Cordis component e2e', () => {
  const activeProcs: ChildProcess[] = [];
  let browser: Browser | null = null;
  const feedbackLogPath = path.join(SITE_ROOT, '.docloop/feedback/design/feedback/v0-2-pr-sync.jsonl');
  let originalFeedbackLog: string | null = null;

  afterAll(async () => {
    if (browser) await browser.close().catch(() => {});
    while (activeProcs.length > 0) {
      killProcessGroup(activeProcs.pop() ?? null);
    }
    if (originalFeedbackLog !== null) {
      await fs.writeFile(feedbackLogPath, originalFeedbackLog, 'utf8');
    }
  });

  it(
    'serves /docloop/tokens.css & /docloop/guest.js in dev & static preview (light + dark), enforces caps, and preserves feedback/ask/stance/timeline',
    async () => {
      originalFeedbackLog = await fs.readFile(feedbackLogPath, 'utf8').catch(() => null);
      browser = await chromium.launch();
      const ctx = await browser.newContext();

      const astroBin = path.join(SITE_ROOT, 'node_modules/.bin/astro');

      // 1. Astro dev check
      const devPort = await getFreePort();
      const devLogs: string[] = [];
      const devProc = spawn(
        astroBin,
        ['dev', '--host', '127.0.0.1', '--port', String(devPort), '--ignore-lock'],
        {
          cwd: SITE_ROOT,
          detached: true,
          env: cleanChildEnv(),
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
      devProc.stdout?.on('data', (c) => devLogs.push(String(c)));
      devProc.stderr?.on('data', (c) => devLogs.push(String(c)));
      activeProcs.push(devProc);
      const devBase = `http://127.0.0.1:${devPort}`;
      await waitForUrl(`${devBase}/design/feedback/v0-2-pr-sync/`, devProc, devLogs);

      const devPage = await ctx.newPage();
      await verifySandboxEmbed(devPage, devBase, true);

      // Verify feedback + stance + ask flows still work in dev via Cordis host plugins
      const trigger = devPage.locator('.docloop-anchor-trigger').first();
      await trigger.click({ force: true });
      const composer = devPage.locator('.docloop-composer').first();
      await composer.locator('button.docloop-stance-btn', { hasText: '要证据' }).click();
      const commentPost = devPage.waitForResponse(
        (r) => r.url().includes('/__docloop/feedback') && r.request().method() === 'POST',
      );
      await composer.locator('button.docloop-btn--primary').click();
      const commentRes = await commentPost;
      expect(commentRes.status()).toBe(201);
      await devPage.locator('.docloop-thread__stance', { hasText: '要证据' }).first().waitFor({ state: 'visible' });

      // F1: Verify ask options start unchecked, allow click-to-deselect, and submit comment-only & answer
      const askBox = devPage.locator('docloop-ask').first();
      const firstRadio = askBox.locator('input[type="radio"]').first();
      const firstOptionLabel = askBox.locator('.docloop-ask__option').first();
      const askNote = askBox.locator('textarea.docloop-ask__note');
      const askSubmit = askBox.locator('button.docloop-btn--primary');

      expect(await firstRadio.isChecked()).toBe(false);
      expect(await askSubmit.textContent()).toContain('提交评论');

      // Empty + unchecked shows validation error and does not POST
      await askSubmit.click();
      const emptyStatusText = await askBox.locator('.docloop-ask__status').textContent();
      expect(emptyStatusText).toContain('请至少选择一个选项或填写评论');

      // Comment-only without selecting any option
      await askNote.fill('先记录一条暂未拍板的疑问');
      const commentOnlyPost = devPage.waitForResponse(
        (r) => r.url().includes('/__docloop/feedback') && r.request().method() === 'POST',
      );
      await askSubmit.click();
      const commentOnlyRes = await commentOnlyPost;
      expect(commentOnlyRes.status()).toBe(201);

      // Select option then click again to deselect, then re-select and submit answer
      await firstOptionLabel.click();
      expect(await firstRadio.isChecked()).toBe(true);
      expect(await askSubmit.textContent()).toContain('提交拍板');
      await firstOptionLabel.click();
      expect(await firstRadio.isChecked()).toBe(false);
      expect(await askSubmit.textContent()).toContain('提交评论');

      await firstOptionLabel.click();
      expect(await firstRadio.isChecked()).toBe(true);
      const askPost = devPage.waitForResponse(
        (r) => r.url().includes('/__docloop/feedback') && r.request().method() === 'POST',
      );
      await askSubmit.click();
      const askRes = await askPost;
      expect(askRes.status()).toBe(201);

      // Ensure POST /__docloop/feedback still blocks cross-site/null Origin requests
      const blockedPost = await fetch(`${devBase}/__docloop/feedback`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'null',
          'Sec-Fetch-Site': 'cross-site',
        },
        body: JSON.stringify({
          doc: 'design/feedback/v0-2-pr-sync',
          anchor: '背景',
          kind: 'comment',
          text: 'cross-site check',
        }),
      });
      expect(blockedPost.status).toBe(403);

      await verifyTimelineAndLazyLoading(ctx, devBase);
      await devPage.close();
      killProcessGroup(devProc);

      // Restore feedback log before static preview build
      if (originalFeedbackLog !== null) {
        await fs.writeFile(feedbackLogPath, originalFeedbackLog, 'utf8');
      }

      // 2. Static preview build + preview server check
      execFileSync(astroBin, ['build'], {
        cwd: SITE_ROOT,
        env: cleanChildEnv({ DOCLOOP_MODE: 'preview' }),
        stdio: 'pipe',
      });

      const previewPort = await getFreePort();
      const previewLogs: string[] = [];
      const previewProc = spawn(
        astroBin,
        ['preview', '--host', '127.0.0.1', '--port', String(previewPort), '--ignore-lock'],
        {
          cwd: SITE_ROOT,
          detached: true,
          env: cleanChildEnv(),
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
      previewProc.stdout?.on('data', (c) => previewLogs.push(String(c)));
      previewProc.stderr?.on('data', (c) => previewLogs.push(String(c)));
      activeProcs.push(previewProc);
      const previewBase = `http://127.0.0.1:${previewPort}`;
      await waitForUrl(`${previewBase}/design/feedback/v0-2-pr-sync/`, previewProc, previewLogs);

      const previewPage = await ctx.newPage();
      await verifySandboxEmbed(previewPage, previewBase, false);
      await verifyTimelineAndLazyLoading(ctx, previewBase);
      await verifyViewTransitionsAndShell(ctx, previewBase);
      await previewPage.close();

      // Verify JS-disabled progressive fallback on timeline
      const noJsCtx = await browser.newContext({ javaScriptEnabled: false });
      const noJsPage = await noJsCtx.newPage();
      await noJsPage.goto(`${previewBase}/guides/v0-1-retro/`, { waitUntil: 'domcontentloaded' });
      const fallbackText = await noJsPage.locator('docloop-x-timeline').textContent();
      expect(fallbackText).toContain('M0–M5');
      await noJsCtx.close();

      killProcessGroup(previewProc);
    },
    90000,
  );
});
