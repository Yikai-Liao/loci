import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { runCli } from '../src/cli.js';
import { buildThemeFontsBundle } from '../src/theme-fonts.js';

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.map((d) => fs.rm(d, { recursive: true, force: true })));
  tempDirs.length = 0;
});

describe('theme fonts bundler (F2)', () => {
  it('expands sketch fonts.css imports, rewrites URLs to /docloop/fonts/, enforces font-display: fallback, and maps real files', async () => {
    const fontsCssPath = path.join(PKG_ROOT, 'themes/sketch/fonts.css');
    const bundle = await buildThemeFontsBundle(fontsCssPath, PKG_ROOT, '/');

    expect(bundle.css).not.toContain('@import');
    expect(bundle.css).not.toMatch(/font-display\s*:\s*swap\b/i);
    expect(bundle.css).toContain('font-display: fallback');
    expect(bundle.css).toContain("url('/docloop/fonts/lxgwwenkaiscreen-subset-");
    expect(bundle.css).toContain("url('/docloop/fonts/jetbrains-mono-latin-400-normal.woff2')");
    expect(bundle.css).toContain("url('/docloop/fonts/jetbrains-mono-latin-500-normal.woff2')");

    expect(bundle.files.size).toBeGreaterThan(20);
    for (const [filename, absPath] of bundle.files.entries()) {
      expect(filename).not.toContain('/');
      const stat = await fs.stat(absPath);
      expect(stat.isFile()).toBe(true);
    }
  });

  it('prefixes font asset URLs with Astro base path when non-root', async () => {
    const fontsCssPath = path.join(PKG_ROOT, 'themes/sketch/fonts.css');
    const bundle = await buildThemeFontsBundle(fontsCssPath, PKG_ROOT, '/docs/');
    expect(bundle.css).toContain("url('/docs/docloop/fonts/jetbrains-mono-latin-400-normal.woff2')");
  });

  it('expands custom theme fonts.css importing docloop/themes/sketch/fonts.css', async () => {
    const site = await fs.mkdtemp(path.join(os.tmpdir(), 'docloop-custom-fonts-'));
    tempDirs.push(site);
    await fs.mkdir(path.join(site, 'src/content/docs'), { recursive: true });

    const origLog = console.log;
    const origErr = console.error;
    console.log = () => {};
    console.error = () => {};
    try {
      const code = await runCli(
        ['theme', 'init', '--from', 'sketch', '--dir', 'my-sketch', '--site', site],
        site,
      );
      expect(code).toBe(0);
    } finally {
      console.log = origLog;
      console.error = origErr;
    }

    const customFontsPath = path.join(site, 'my-sketch/fonts.css');
    const bundle = await buildThemeFontsBundle(customFontsPath, PKG_ROOT, '/');
    expect(bundle.css).not.toContain('@import');
    expect(bundle.css).toContain('font-display: fallback');
    expect(bundle.files.has('jetbrains-mono-latin-400-normal.woff2')).toBe(true);
  });
});
