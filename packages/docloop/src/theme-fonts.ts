import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

export interface ThemeFontsBundle {
  css: string;
  /** Map from public font filename under `<base>/docloop/fonts/<filename>` to absolute source path */
  files: Map<string, string>;
}

const IMPORT_RE = /@import\s+(?:url\(\s*([^)]+?)\s*\)|(['"])([^'"]+)\2)\s*;/gi;
const URL_RE = /url\(\s*(['"]?)([^)'"]+?)\1\s*\)/gi;

function normalizeBasePrefix(base: string | undefined): string {
  return (base ?? '/').replace(/\/+$/, '');
}

function resolveImportTarget(
  specifier: string,
  fromCssPath: string,
  pkgRoot: string,
  pkgRequire: NodeRequire,
): string | null {
  const clean = specifier.trim().replace(/^['"]|['"]$/g, '');
  if (!clean || /^(?:https?:)?\/\//i.test(clean) || clean.startsWith('data:')) {
    return null;
  }

  if (clean.startsWith('./') || clean.startsWith('../') || clean.startsWith('/')) {
    return path.resolve(path.dirname(fromCssPath), clean);
  }

  if (clean.startsWith('docloop/themes/')) {
    return path.join(pkgRoot, 'themes', clean.slice('docloop/themes/'.length));
  }

  try {
    return createRequire(fromCssPath).resolve(clean);
  } catch {
    return pkgRequire.resolve(clean);
  }
}

function fontContentType(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  switch (ext) {
    case '.woff2':
      return 'font/woff2';
    case '.woff':
      return 'font/woff';
    case '.ttf':
      return 'font/ttf';
    case '.otf':
      return 'font/otf';
    default:
      return 'application/octet-stream';
  }
}

export { fontContentType };

/**
 * Expands `@import` statements in a theme's `fonts.css`, rewrites relative font `url(...)` references
 * to `<base>/docloop/fonts/<filename>`, enforces `font-display: fallback`, and returns the combined
 * stylesheet alongside an immutable filename-to-filepath map for dev serving & build emission.
 */
export async function buildThemeFontsBundle(
  fontsEntryPath: string,
  pkgRoot: string,
  base: string | undefined,
): Promise<ThemeFontsBundle> {
  const basePrefix = normalizeBasePrefix(base);
  const publicFontsDir = `${basePrefix}/docloop/fonts`;
  const pkgRequire = createRequire(path.join(pkgRoot, 'package.json'));

  const visited = new Set<string>();
  const files = new Map<string, string>();
  const absToPublicName = new Map<string, string>();

  const registerFontFile = (absPath: string): string => {
    const existing = absToPublicName.get(absPath);
    if (existing) return existing;

    const baseName = path.basename(absPath);
    const ext = path.extname(baseName);
    const stem = baseName.slice(0, baseName.length - ext.length);
    let name = baseName;
    let suffix = 1;
    while (files.has(name) && files.get(name) !== absPath) {
      name = `${stem}-${suffix}${ext}`;
      suffix += 1;
    }
    files.set(name, absPath);
    absToPublicName.set(absPath, name);
    return name;
  };

  const rewriteLocalStylesheet = (cssText: string, cssFilePath: string): string => {
    const dir = path.dirname(cssFilePath);
    const rewrittenUrls = cssText.replace(URL_RE, (full, _quote, rawUrl: string) => {
      const trimmed = rawUrl.trim();
      if (
        !trimmed ||
        /^(?:data:|blob:|https?:|\/\/|\/|#)/i.test(trimmed)
      ) {
        return full;
      }
      const cleanRel = trimmed.split(/[?#]/, 1)[0];
      const absFontPath = path.resolve(dir, cleanRel);
      const publicName = registerFontFile(absFontPath);
      return `url('${publicFontsDir}/${publicName}')`;
    });

    return rewrittenUrls.replace(/font-display\s*:\s*swap\b/gi, 'font-display: fallback');
  };

  const expandCssFile = async (cssFilePath: string): Promise<string> => {
    const normalized = path.resolve(cssFilePath);
    if (visited.has(normalized)) return '';
    visited.add(normalized);

    const raw = await fs.readFile(normalized, 'utf8');
    const chunks: string[] = [];
    let lastIndex = 0;

    for (const match of raw.matchAll(IMPORT_RE)) {
      const idx = match.index ?? 0;
      const before = raw.slice(lastIndex, idx);
      if (before) chunks.push(rewriteLocalStylesheet(before, normalized));

      const rawSpec = (match[1] ?? match[3] ?? '').trim();
      const target = resolveImportTarget(rawSpec, normalized, pkgRoot, pkgRequire);
      if (target) {
        chunks.push(await expandCssFile(target));
      } else {
        chunks.push(match[0]);
      }

      lastIndex = idx + match[0].length;
    }

    const tail = raw.slice(lastIndex);
    if (tail) chunks.push(rewriteLocalStylesheet(tail, normalized));
    return chunks.join('\n').trim();
  };

  const css = await expandCssFile(fontsEntryPath);
  return { css, files };
}
