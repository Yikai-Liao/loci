import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

export const BUILTIN_THEMES = ['sketch', 'plain'] as const;
export type BuiltinThemeName = (typeof BUILTIN_THEMES)[number];

export interface ThemeTokenSpec {
  name: string;
  category: 'typography' | 'paper' | 'pen' | 'semantic' | 'shape';
  description: string;
}

export const REQUIRED_THEME_TOKENS: readonly ThemeTokenSpec[] = [
  // Typography
  { name: '--dl-font-hand', category: 'typography', description: '手写/主题主字体栈（body 与标题复用）' },
  { name: '--dl-font-serif', category: 'typography', description: '标题与引用字体别名' },
  { name: '--dl-font-sans', category: 'typography', description: '正文字体别名' },
  { name: '--dl-font-mono', category: 'typography', description: '等宽代码、锚点 ID 与路径字体栈' },

  // Paper & surfaces
  { name: '--dl-paper', category: 'paper', description: '画布背景底色（浅色纸面 / 暗色背景）' },
  { name: '--dl-dot', category: 'paper', description: '点阵底纹点颜色（plain 主题为 transparent）' },
  { name: '--dl-bg', category: 'paper', description: '主背景别名' },
  { name: '--dl-surface', category: 'paper', description: '卡片与浮层背景' },
  { name: '--dl-surface-muted', category: 'paper', description: '次级栏与顶栏背景' },
  { name: '--dl-surface-raised', category: 'paper', description: '抬升容器背景' },
  { name: '--dl-ink', category: 'paper', description: '主正文墨色（需满足 WCAG AA ≥ 4.5:1）' },
  { name: '--dl-ink-soft', category: 'paper', description: '次级说明文本颜色' },
  { name: '--dl-ink-muted', category: 'paper', description: '静音文本别名' },
  { name: '--dl-ink-subtle', category: 'paper', description: '辅助元信息文本颜色' },
  { name: '--dl-border', category: 'paper', description: '常规边框与虚线分割线颜色' },
  { name: '--dl-border-strong', category: 'paper', description: '强调边框颜色' },

  // Pen inks & sticky washes
  { name: '--dl-pen-blue', category: 'pen', description: '蓝笔主色（链接、代码下边线、交互框）' },
  { name: '--dl-pen-red', category: 'pen', description: '红笔强调色（待拍板、风险、圈注数字）' },
  { name: '--dl-pen-green', category: 'pen', description: '绿笔成功色（已选定、已采纳、已核销）' },
  { name: '--dl-highlighter', category: 'pen', description: '荧光笔高亮底色（<mark> 与选中态）' },
  { name: '--dl-sticky-yellow', category: 'pen', description: '待处理便利贴底色' },
  { name: '--dl-sticky-mint', category: 'pen', description: '已核销便利贴底色' },
  { name: '--dl-tape-bg', category: 'pen', description: '便利贴胶带背景' },
  { name: '--dl-tape-border', category: 'pen', description: '便利贴胶带边框' },

  // Semantic aliases
  { name: '--dl-accent', category: 'semantic', description: '主强调色' },
  { name: '--dl-accent-hover', category: 'semantic', description: '主强调悬停色' },
  { name: '--dl-accent-ink', category: 'semantic', description: '反色主按钮文字色' },
  { name: '--dl-accent-soft', category: 'semantic', description: '浅色强调填充' },
  { name: '--dl-info', category: 'semantic', description: '信息/提议状态色' },
  { name: '--dl-info-soft', category: 'semantic', description: '信息状态浅底' },
  { name: '--dl-success', category: 'semantic', description: '成功/采纳状态色' },
  { name: '--dl-success-soft', category: 'semantic', description: '成功状态浅底' },
  { name: '--dl-warn', category: 'semantic', description: '警告文本色' },
  { name: '--dl-warn-soft', category: 'semantic', description: '警告浅底' },
  { name: '--dl-danger', category: 'semantic', description: '危险/阻断状态色' },
  { name: '--dl-danger-soft', category: 'semantic', description: '风险提示浅底' },

  // Geometry, tilt, shadows & Mermaid look
  { name: '--dl-radius', category: 'shape', description: '基础圆角' },
  { name: '--dl-radius-sm', category: 'shape', description: '小圆角' },
  { name: '--dl-radius-box', category: 'shape', description: '对比卡片与嵌框圆角' },
  { name: '--dl-radius-card', category: 'shape', description: 'TL;DR 与桌面卡片圆角' },
  { name: '--dl-radius-ask', category: 'shape', description: 'ask 提问框圆角' },
  { name: '--dl-radius-pill', category: 'shape', description: '按钮与状态徽标胶囊圆角' },
  { name: '--dl-radius-sticky', category: 'shape', description: '反馈便利贴圆角' },
  { name: '--dl-tilt', category: 'shape', description: 'TL;DR 索引卡旋转角度（plain 为 0deg）' },
  { name: '--dl-tilt-sticky', category: 'shape', description: '待处理便利贴旋转角度' },
  { name: '--dl-tilt-sticky-alt', category: 'shape', description: '偶数条便利贴交替旋转角度' },
  { name: '--dl-tilt-sticky-resolved', category: 'shape', description: '已核销便利贴旋转角度' },
  { name: '--dl-tilt-stamp', category: 'shape', description: '决策状态印章旋转角度' },
  { name: '--dl-shadow', category: 'shape', description: '常规卡片阴影' },
  { name: '--dl-shadow-sm', category: 'shape', description: '按钮偏移阴影（plain 为 none）' },
  { name: '--dl-shadow-offset', category: 'shape', description: 'TL;DR 偏移阴影' },
  { name: '--dl-shadow-ask', category: 'shape', description: 'ask 提问框阴影' },
  { name: '--dl-shadow-chosen', category: 'shape', description: 'chosen 方案阴影' },
  { name: '--dl-shadow-sticky', category: 'shape', description: '便利贴阴影' },
  { name: '--dl-border-width', category: 'shape', description: '容器边框宽度' },
  { name: '--dl-embed-border-style', category: 'shape', description: 'embed 容器边框线型（dashed / solid）' },
  { name: '--dl-embed-border-color', category: 'shape', description: 'embed 容器边框颜色' },
  { name: '--dl-embed-bg', category: 'shape', description: 'embed 容器背景色' },
  { name: '--dl-mermaid-look', category: 'shape', description: 'Mermaid 渲染风格（handDrawn / classic）' },
] as const;

export interface ParsedThemeTokens {
  light: Set<string>;
  dark: Set<string>;
  hasImport: boolean;
}

export interface ThemeValidationResult {
  themeDir: string;
  exists: boolean;
  hasImport: boolean;
  missingLight: string[];
  missingDark: string[];
}

export interface ResolvedTheme {
  name: string;
  isBuiltin: boolean;
  dir: string;
  tokensPath: string;
  skinPath?: string;
  fontsPath?: string;
  /** Specifiers or paths suitable for Starlight `customCss` */
  customCssEntries: string[];
}

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

/**
 * Parses top-level custom property declarations across light (:root / :root[data-theme='light'])
 * and dark (@media (prefers-color-scheme: dark) / :root[data-theme='dark']) blocks.
 */
export function parseThemeTokensCss(cssText: string): ParsedThemeTokens {
  const clean = stripCssComments(cssText);
  const hasImport = /@import\b/i.test(clean);
  const light = new Set<string>();
  const dark = new Set<string>();

  type ContextFrame = { selector: string; isDarkMedia: boolean; isDarkRule: boolean };
  const stack: ContextFrame[] = [];
  let buf = '';

  const collectProps = (body: string, target: Set<string>) => {
    const propRe = /(--dl-[a-z0-9-]+)\s*:/gi;
    let m: RegExpExecArray | null;
    while ((m = propRe.exec(body)) !== null) {
      target.add(m[1].toLowerCase());
    }
  };

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (ch === '{') {
      const selector = buf.trim();
      buf = '';
      const parent = stack[stack.length - 1];
      const isDarkMedia =
        Boolean(parent?.isDarkMedia) ||
        (selector.startsWith('@media') && /prefers-color-scheme\s*:\s*dark/i.test(selector));
      const isDarkRule =
        Boolean(parent?.isDarkRule) ||
        (!/:not\(\s*\[data-theme\s*=\s*['"]dark['"]\]\s*\)/i.test(selector) &&
          /\[data-theme\s*=\s*['"]dark['"]\]/i.test(selector));
      stack.push({ selector, isDarkMedia, isDarkRule });
    } else if (ch === '}') {
      const top = stack.pop();
      if (top && !top.selector.startsWith('@')) {
        if (top.isDarkMedia || top.isDarkRule) {
          collectProps(buf, dark);
        } else {
          collectProps(buf, light);
        }
      }
      buf = '';
    } else {
      buf += ch;
    }
  }

  return { light, dark, hasImport };
}

export async function validateThemeDirectory(themeDir: string): Promise<ThemeValidationResult> {
  const tokensPath = path.join(themeDir, 'tokens.css');
  let raw: string;
  try {
    raw = await fs.readFile(tokensPath, 'utf8');
  } catch {
    return {
      themeDir,
      exists: false,
      hasImport: false,
      missingLight: REQUIRED_THEME_TOKENS.map((t) => t.name),
      missingDark: REQUIRED_THEME_TOKENS.map((t) => t.name),
    };
  }

  const parsed = parseThemeTokensCss(raw);
  const missingLight = REQUIRED_THEME_TOKENS.filter((t) => !parsed.light.has(t.name)).map(
    (t) => t.name,
  );
  const missingDark = REQUIRED_THEME_TOKENS.filter((t) => !parsed.dark.has(t.name)).map(
    (t) => t.name,
  );
  return {
    themeDir,
    exists: true,
    hasImport: parsed.hasImport,
    missingLight,
    missingDark,
  };
}

export function isBuiltinTheme(name: string): name is BuiltinThemeName {
  return name === 'sketch' || name === 'plain';
}

export function resolveTheme(
  siteRoot: string,
  packageRoot: string,
  themeOption?: string,
): ResolvedTheme {
  const requested = (themeOption ?? 'sketch').trim() || 'sketch';
  if (isBuiltinTheme(requested)) {
    const dir = path.join(packageRoot, 'themes', requested);
    const tokensPath = path.join(dir, 'tokens.css');
    const skinCandidate = path.join(dir, 'skin.css');
    const fontsCandidate = path.join(dir, 'fonts.css');
    const hasSkin = fsSync.existsSync(skinCandidate);
    const hasFonts = fsSync.existsSync(fontsCandidate);

    const customCssEntries: string[] = ['docloop/styles/base.css'];
    if (hasFonts) customCssEntries.push(`docloop/themes/${requested}/fonts.css`);
    customCssEntries.push(`docloop/themes/${requested}/tokens.css`);
    if (hasSkin) customCssEntries.push(`docloop/themes/${requested}/skin.css`);

    return {
      name: requested,
      isBuiltin: true,
      dir,
      tokensPath,
      skinPath: hasSkin ? skinCandidate : undefined,
      fontsPath: hasFonts ? fontsCandidate : undefined,
      customCssEntries,
    };
  }

  if (requested.includes('\0')) {
    throw new Error(`Invalid docloop theme path: ${requested}`);
  }
  const dir = path.resolve(siteRoot, requested);
  const tokensPath = path.join(dir, 'tokens.css');
  if (!fsSync.existsSync(tokensPath)) {
    throw new Error(
      `Custom docloop theme directory "${requested}" is missing required tokens.css at ${tokensPath}`,
    );
  }
  const skinCandidate = path.join(dir, 'skin.css');
  const fontsCandidate = path.join(dir, 'fonts.css');
  const hasSkin = fsSync.existsSync(skinCandidate);
  const hasFonts = fsSync.existsSync(fontsCandidate);

  const customCssEntries: string[] = ['docloop/styles/base.css'];
  if (hasFonts) customCssEntries.push(fontsCandidate);
  customCssEntries.push(tokensPath);
  if (hasSkin) customCssEntries.push(skinCandidate);

  return {
    name: requested,
    isBuiltin: false,
    dir,
    tokensPath,
    skinPath: hasSkin ? skinCandidate : undefined,
    fontsPath: hasFonts ? fontsCandidate : undefined,
    customCssEntries,
  };
}

/**
 * Inspects `<siteRoot>/astro.config.*` to discover a custom `docloop({ theme: '...' })` setting
 * for CLI `docloop check`. Falls back to `<siteRoot>/docloop-theme` if present and not overridden.
 */
export async function detectCustomThemeDir(siteRoot: string): Promise<string | null> {
  const configs = ['astro.config.mjs', 'astro.config.ts', 'astro.config.mts', 'astro.config.js'];
  for (const name of configs) {
    const cfgPath = path.join(siteRoot, name);
    try {
      const content = await fs.readFile(cfgPath, 'utf8');
      const m = content.match(/docloop\s*\(\s*\{[\s\S]*?\btheme\s*:\s*['"]([^'"]+)['"]/m);
      if (m) {
        const val = m[1].trim();
        if (!val || isBuiltinTheme(val)) return null;
        return path.resolve(siteRoot, val);
      }
      return null;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') continue;
    }
  }

  const conventional = path.join(siteRoot, 'docloop-theme');
  try {
    const stat = await fs.stat(path.join(conventional, 'tokens.css'));
    if (stat.isFile()) return conventional;
  } catch {
    // no conventional custom theme dir
  }
  return null;
}

export function generateThemeTokensTableMarkdown(): string {
  const categoryLabels: Record<ThemeTokenSpec['category'], string> = {
    typography: '字体与排版',
    paper: '纸面、墨色与边框',
    pen: '笔迹与便利贴',
    semantic: '语义别名',
    shape: '手绘几何、倾斜角度与阴影',
  };
  const lines: string[] = [
    '<!-- GENERATED FROM packages/docloop/src/theme-contract.ts — DO NOT EDIT MANUALLY -->',
    '',
    '| Token | 分类 | 说明 |',
    '|---|---|---|',
  ];
  for (const spec of REQUIRED_THEME_TOKENS) {
    lines.push(`| \`${spec.name}\` | ${categoryLabels[spec.category]} | ${spec.description} |`);
  }
  return lines.join('\n');
}
