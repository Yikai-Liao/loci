import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { checkProject } from '../src/check.js';
import { runCli } from '../src/cli.js';
import { loadProject } from '../src/project.js';
import {
  BUILTIN_THEMES,
  REQUIRED_THEME_TOKENS,
  generateThemeTokensTableMarkdown,
  parseThemeTokensCss,
  resolveTheme,
  validateThemeDirectory,
} from '../src/theme-contract.js';

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO_ROOT = path.resolve(PKG_ROOT, '../..');

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.map((d) => fs.rm(d, { recursive: true, force: true })));
  tempDirs.length = 0;
});

async function captureConsole(fn: () => Promise<number>): Promise<{ code: number; output: string }> {
  const logs: string[] = [];
  const origLog = console.log;
  const origErr = console.error;
  console.log = (...args: unknown[]) => logs.push(args.map(String).join(' '));
  console.error = (...args: unknown[]) => logs.push(args.map(String).join(' '));
  try {
    const code = await fn();
    return { code, output: logs.join('\n') };
  } finally {
    console.log = origLog;
    console.error = origErr;
  }
}

function extractThemeTableBlock(markdown: string): string {
  const start = '<!-- DOCLOOP:THEME_TOKENS:START -->';
  const end = '<!-- DOCLOOP:THEME_TOKENS:END -->';
  const s = markdown.indexOf(start);
  const e = markdown.indexOf(end);
  expect(s).toBeGreaterThan(-1);
  expect(e).toBeGreaterThan(s);
  return markdown.slice(s + start.length, e).trim();
}

describe('theme contract & themes', () => {
  it('defines all required tokens in both light and dark modes for every built-in theme with zero @import', async () => {
    for (const theme of BUILTIN_THEMES) {
      const res = await validateThemeDirectory(path.join(PKG_ROOT, 'themes', theme));
      expect(res.exists, `${theme}/tokens.css should exist`).toBe(true);
      expect(res.hasImport, `${theme}/tokens.css must not use @import`).toBe(false);
      expect(res.missingLight, `${theme} missing light tokens`).toEqual([]);
      expect(res.missingDark, `${theme} missing dark tokens`).toEqual([]);
    }
  });

  it('keeps base.css structural and token-driven without hardcoded colors or decorative tilt literals', async () => {
    const baseCssRaw = await fs.readFile(path.join(PKG_ROOT, 'src/styles/base.css'), 'utf8');
    const stripped = baseCssRaw.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(stripped).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(stripped).not.toMatch(/\brgba?\s*\(/i);
    expect(stripped).not.toMatch(/\bhsla?\s*\(/i);
    expect(stripped).not.toMatch(/rotate\s*\(\s*-?\d+(?:\.\d+)?deg\s*\)/i);
  });

  it('parses light/dark tokens including :not([data-theme=dark]) and detects @import', () => {
    const parsed = parseThemeTokensCss(`
      /* @import should be ignored inside comments */
      :root { --dl-paper: #fff; }
      :root:not([data-theme='dark']) { --dl-ink: #111; }
      @media (prefers-color-scheme: dark) {
        :root:not([data-theme='light']) { --dl-paper: #000; }
      }
      :root[data-theme='dark'] { --dl-ink: #eee; }
    `);
    expect(parsed.hasImport).toBe(false);
    expect(parsed.light.has('--dl-paper')).toBe(true);
    expect(parsed.light.has('--dl-ink')).toBe(true);
    expect(parsed.dark.has('--dl-paper')).toBe(true);
    expect(parsed.dark.has('--dl-ink')).toBe(true);

    const withImport = parseThemeTokensCss(`@import 'foo.css';\n:root { --dl-paper: #fff; }`);
    expect(withImport.hasImport).toBe(true);
  });

  it('resolves sketch, plain, and custom directories cleanly', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'docloop-resolve-theme-'));
    tempDirs.push(tmp);

    const sketch = resolveTheme(tmp, PKG_ROOT);
    expect(sketch.name).toBe('sketch');
    expect(sketch.isBuiltin).toBe(true);
    expect(sketch.customCssEntries).toEqual([
      'docloop/styles/base.css',
      'docloop/themes/sketch/fonts.css',
      'docloop/themes/sketch/tokens.css',
      'docloop/themes/sketch/skin.css',
    ]);

    const plain = resolveTheme(tmp, PKG_ROOT, 'plain');
    expect(plain.name).toBe('plain');
    expect(plain.isBuiltin).toBe(true);
    expect(plain.customCssEntries).toEqual([
      'docloop/styles/base.css',
      'docloop/themes/plain/tokens.css',
    ]);

    expect(() => resolveTheme(tmp, PKG_ROOT, './missing-theme')).toThrow(/tokens\.css/);

    const customDir = path.join(tmp, 'brand-theme');
    await fs.mkdir(customDir, { recursive: true });
    await fs.writeFile(path.join(customDir, 'tokens.css'), ':root { --dl-paper: #fff; }\n');
    const resolvedCustom = resolveTheme(tmp, PKG_ROOT, './brand-theme');
    expect(resolvedCustom.isBuiltin).toBe(false);
    expect(resolvedCustom.customCssEntries).toEqual([
      'docloop/styles/base.css',
      path.join(customDir, 'tokens.css'),
    ]);
  });

  it('emits theme warnings in checkProject for missing contract tokens and @import in tokens.css', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'docloop-theme-check-'));
    tempDirs.push(tmp);

    const docsDir = path.join(tmp, 'src/content/docs');
    await fs.mkdir(docsDir, { recursive: true });
    await fs.writeFile(
      path.join(docsDir, 'index.md'),
      '---\ntitle: Home\nstatus: stable\n---\n\nHello.\n',
    );
    await fs.writeFile(
      path.join(tmp, 'astro.config.mjs'),
      "export default { plugins: [docloop({ theme: './my-theme' })] };\n",
    );

    const themeDir = path.join(tmp, 'my-theme');
    await fs.mkdir(themeDir, { recursive: true });
    await fs.writeFile(
      path.join(themeDir, 'tokens.css'),
      "@import './fonts.css';\n:root { --dl-paper: #fff; }\n",
    );

    const project = await loadProject(tmp);
    const result = await checkProject(project);
    expect(result.summary.errors).toBe(0);
    expect(result.issues.some((i) => i.rule === 'theme/tokens-import-forbidden' && i.severity === 'warning')).toBe(
      true,
    );
    const missingTokenWarnings = result.issues.filter((i) => i.rule === 'theme/missing-token');
    expect(missingTokenWarnings.length).toBe(REQUIRED_THEME_TOKENS.length);
  });

  it('keeps site theming.md token contract table in sync with theme-contract.ts', async () => {
    const themingMd = await fs.readFile(
      path.join(REPO_ROOT, 'site/src/content/docs/guides/theming.md'),
      'utf8',
    );
    expect(extractThemeTableBlock(themingMd)).toBe(generateThemeTokensTableMarkdown().trim());
  });

  it('scaffolds custom themes via docloop theme init and refuses overwriting conflicts', async () => {
    const site = await fs.mkdtemp(path.join(os.tmpdir(), 'docloop-theme-cli-'));
    tempDirs.push(site);
    await fs.mkdir(path.join(site, 'src/content/docs'), { recursive: true });

    const plainInit = await captureConsole(() =>
      runCli(['theme', 'init', '--from', 'plain', '--dir', 'custom-plain', '--site', site], site),
    );
    expect(plainInit.code).toBe(0);
    expect(plainInit.output).toContain("docloop({ theme: './custom-plain' })");
    const customValidation = await validateThemeDirectory(path.join(site, 'custom-plain'));
    expect(customValidation.missingLight).toEqual([]);
    expect(customValidation.missingDark).toEqual([]);

    // Re-running on existing dir must refuse without overwriting
    const marker = '\n/* user-edit */\n';
    await fs.appendFile(path.join(site, 'custom-plain/tokens.css'), marker);
    const conflictRes = await captureConsole(() =>
      runCli(['theme', 'init', '--from', 'plain', '--dir', 'custom-plain', '--site', site], site),
    );
    expect(conflictRes.code).toBe(1);
    const preserved = await fs.readFile(path.join(site, 'custom-plain/tokens.css'), 'utf8');
    expect(preserved).toContain('user-edit');

    // Sketch theme init wraps fonts.css import through docloop/themes/sketch/fonts.css
    const sketchInit = await captureConsole(() =>
      runCli(['theme', 'init', '--from', 'sketch', '--dir', 'custom-sketch', '--site', site], site),
    );
    expect(sketchInit.code).toBe(0);
    const fontsCss = await fs.readFile(path.join(site, 'custom-sketch/fonts.css'), 'utf8');
    expect(fontsCss).toContain("@import 'docloop/themes/sketch/fonts.css';");

    // Reject unknown theme
    const badTheme = await captureConsole(() =>
      runCli(['theme', 'init', '--from', 'nonexistent', '--site', site], site),
    );
    expect(badTheme.code).toBe(1);
  });
});
