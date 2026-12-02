import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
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

async function waitForUrl(url: string, proc: ChildProcess, logs: string[], timeoutMs = 45000): Promise<void> {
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
  const onResponse = (res: { url(): string; status(): number; headers(): Record<string, string> }) => {
    if (res.url().includes('/docloop/tokens.css')) {
      tokenResponses.push({
        status: res.status(),
        acao: res.headers()['access-control-allow-origin'] ?? null,
      });
    }
  };
  page.on('response', onResponse);

  try {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto(`${baseUrl}/design/feedback/v0-2-pr-sync/`, { waitUntil: 'networkidle' });

    const iframeLocator = page.locator('iframe.docloop-embed__frame');
    await iframeLocator.waitFor({ state: 'visible' });
    const iframeHandle = await iframeLocator.elementHandle();
    const frame = await iframeHandle?.contentFrame();
    expect(frame).toBeTruthy();
    if (!frame) return;

    await frame.locator('#btn-rename').waitFor({ state: 'visible' });
    await page.waitForTimeout(200);

    expect(tokenResponses.length).toBeGreaterThan(0);
    for (const r of tokenResponses) {
      expect(r.status).toBe(200);
    }
    if (expectDevCors) {
      expect(tokenResponses.some((r) => r.acao === '*')).toBe(true);
    }

    const lightStyles = await frame.evaluate(() => {
      const bodyCs = getComputedStyle(document.body);
      const rootCs = getComputedStyle(document.documentElement);
      return {
        origin: window.origin,
        fontFamily: bodyCs.fontFamily,
        dlPaper: rootCs.getPropertyValue('--dl-paper').trim(),
      };
    });
    expect(lightStyles.origin).toBe('null');
    expect(lightStyles.fontFamily).toContain('LXGW WenKai Screen');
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

    // Keyboard reset & insert before: line-anchored comments go orphaned, heading-anchored ones stay attached
    await frame.locator('#btn-reset').focus();
    await page.keyboard.press('Enter');
    await frame.locator('#btn-insert').focus();
    await page.keyboard.press('Enter');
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

    // Switch Starlight theme to dark and assert dark tokens propagate via postMessage
    await page.evaluate(() => {
      const sel = document.querySelector<HTMLSelectElement>('starlight-theme-select select');
      if (sel) {
        sel.value = 'dark';
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        document.documentElement.dataset.theme = 'dark';
      }
    });
    await page.waitForTimeout(250);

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
  } finally {
    page.off('response', onResponse);
  }
}

describe('embed sandboxed iframe styling and anchors demo e2e', () => {
  const activeProcs: ChildProcess[] = [];
  let browser: Browser | null = null;

  afterAll(async () => {
    if (browser) await browser.close().catch(() => {});
    while (activeProcs.length > 0) {
      killProcessGroup(activeProcs.pop() ?? null);
    }
  });

  it(
    'serves /docloop/tokens.css to opaque-origin embed in dev & static preview (light + dark) while keeping POST guards',
    async () => {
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

      killProcessGroup(devProc);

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

      killProcessGroup(previewProc);
    },
    90000,
  );
});
