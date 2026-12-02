import fsSync from 'node:fs';
import path from 'node:path';
import picomatch from 'picomatch';

export const MAX_CODE_REF_LINES = 400;

export type CodeRefFailureRule = 'code/broken-ref' | 'code/too-long';

export interface CodeRefSuccess {
  ok: true;
  relPath: string;
  absPath: string;
  lang: string;
  value: string;
  startLine: number;
  endLine: number;
  lineCount: number;
  usedLinesAttr: boolean;
  matchesRetires: boolean;
}

export interface CodeRefFailure {
  ok: false;
  rule: CodeRefFailureRule;
  message: string;
  relPath?: string;
  absPath?: string;
  usedLinesAttr: boolean;
  matchesRetires: boolean;
}

export type CodeRefResolution = CodeRefSuccess | CodeRefFailure;

const EXT_TO_LANG: Record<string, string> = {
  '.ts': 'ts',
  '.mts': 'ts',
  '.cts': 'ts',
  '.tsx': 'tsx',
  '.js': 'js',
  '.mjs': 'js',
  '.cjs': 'js',
  '.jsx': 'jsx',
  '.py': 'python',
  '.rs': 'rust',
  '.go': 'go',
  '.java': 'java',
  '.kt': 'kotlin',
  '.cs': 'csharp',
  '.cpp': 'cpp',
  '.c': 'c',
  '.h': 'c',
  '.hpp': 'cpp',
  '.rb': 'ruby',
  '.php': 'php',
  '.css': 'css',
  '.scss': 'scss',
  '.html': 'html',
  '.astro': 'astro',
  '.svelte': 'svelte',
  '.vue': 'vue',
  '.json': 'json',
  '.yml': 'yaml',
  '.yaml': 'yaml',
  '.toml': 'toml',
  '.sh': 'bash',
  '.bash': 'bash',
  '.zsh': 'bash',
  '.sql': 'sql',
  '.md': 'markdown',
  '.mdx': 'mdx',
  '.txt': 'text',
};

export function inferCodeLang(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return EXT_TO_LANG[ext] ?? 'text';
}

const REGION_START_RE =
  /^\s*(?:\/\/|#|\/\*+|<!--|--|;)?\s*#region\s+([A-Za-z0-9_.:-]+)\s*(?:\*\/|-->)?\s*$/;
const REGION_END_RE =
  /^\s*(?:\/\/|#|\/\*+|<!--|--|;)?\s*#endregion(?:\s+([A-Za-z0-9_.:-]+))?\s*(?:\*\/|-->)?\s*$/;

function isRegionMarkerLine(line: string): boolean {
  return REGION_START_RE.test(line) || REGION_END_RE.test(line);
}

function splitFileLines(raw: string): string[] {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  if (raw.endsWith('\n') && lines.length > 1 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

function matchesAnyRetires(relPath: string, retires?: readonly string[]): boolean {
  if (!retires || retires.length === 0) return false;
  for (const rawPattern of retires) {
    const clean = rawPattern.replace(/^\/+/, '').trim();
    if (!clean) continue;
    try {
      if (picomatch.isMatch(relPath, clean, { dot: true })) {
        return true;
      }
    } catch {
      // ignore invalid glob here; retires glob validation reports separately
    }
  }
  return false;
}

export function resolveSafeRepoFileSync(
  repoRoot: string,
  rawSrc: string,
):
  | { ok: true; relPath: string; absPath: string }
  | { ok: false; message: string } {
  const cleanSrc = rawSrc.trim().replace(/\\/g, '/');
  if (!cleanSrc || cleanSrc.includes('\0')) {
    return { ok: false, message: '文档引用的代码路径为空或包含非法字符。' };
  }
  if (path.isAbsolute(cleanSrc) || /^[A-Za-z]:/.test(cleanSrc)) {
    return {
      ok: false,
      message: `::code src="${rawSrc}" 必须使用仓库相对路径，不能位于仓库外或使用绝对路径。`,
    };
  }
  const absRoot = path.resolve(repoRoot);
  const absTarget = path.resolve(absRoot, cleanSrc);
  const relFromRoot = path.relative(absRoot, absTarget).replace(/\\/g, '/');
  if (!relFromRoot || relFromRoot === '..' || relFromRoot.startsWith('../') || path.isAbsolute(relFromRoot)) {
    return {
      ok: false,
      message: `::code src="${rawSrc}" 越界位于仓库根目录之外。`,
    };
  }

  let realRoot: string;
  try {
    realRoot = fsSync.realpathSync(absRoot);
  } catch {
    realRoot = absRoot;
  }

  if (!fsSync.existsSync(absTarget)) {
    return {
      ok: false,
      message: `文档引用的代码已不存在或已移动：${relFromRoot}`,
    };
  }

  let realTarget: string;
  try {
    realTarget = fsSync.realpathSync(absTarget);
  } catch {
    return {
      ok: false,
      message: `文档引用的代码已不存在或已移动：${relFromRoot}`,
    };
  }

  if (realTarget !== realRoot && !realTarget.startsWith(realRoot + path.sep)) {
    return {
      ok: false,
      message: `::code src="${rawSrc}" 符号链接指向仓库根目录之外。`,
    };
  }

  const stat = fsSync.statSync(realTarget);
  if (!stat.isFile()) {
    return {
      ok: false,
      message: `文档引用的代码路径不是文件：${relFromRoot}`,
    };
  }

  return { ok: true, relPath: relFromRoot, absPath: realTarget };
}

function extractRegion(
  allLines: string[],
  targetRegion: string,
):
  | { ok: true; startLine: number; endLine: number; lines: string[] }
  | { ok: false; message: string } {
  const stack: Array<{ name: string; startMarkerLine: number }> = [];

  for (let i = 0; i < allLines.length; i++) {
    const lineNo = i + 1;
    const line = allLines[i];
    const startMatch = REGION_START_RE.exec(line);
    if (startMatch) {
      stack.push({ name: startMatch[1], startMarkerLine: lineNo });
      continue;
    }
    const endMatch = REGION_END_RE.exec(line);
    if (endMatch) {
      const endName = endMatch[1];
      let matchedIdx = -1;
      if (endName) {
        for (let k = stack.length - 1; k >= 0; k--) {
          if (stack[k].name === endName) {
            matchedIdx = k;
            break;
          }
        }
      } else if (stack.length > 0) {
        matchedIdx = stack.length - 1;
      }

      if (matchedIdx === -1) {
        continue;
      }

      const [frame] = stack.splice(matchedIdx, 1);
      if (frame.name === targetRegion) {
        const contentStart = frame.startMarkerLine + 1;
        const contentEnd = lineNo - 1;
        const rawSlice = allLines.slice(frame.startMarkerLine, lineNo - 1);
        const cleanedSlice = rawSlice.filter((l) => !isRegionMarkerLine(l));
        return {
          ok: true,
          startLine: contentStart,
          endLine: Math.max(contentStart, contentEnd),
          lines: cleanedSlice,
        };
      }
    }
  }

  return {
    ok: false,
    message: `文档引用的代码已不存在或已移动：未找到闭合的 #region ${targetRegion}`,
  };
}

function extractLinesRange(
  allLines: string[],
  rawRange: string,
):
  | { ok: true; startLine: number; endLine: number; lines: string[] }
  | { ok: false; message: string } {
  const m = /^\s*(\d+)(?:\s*-\s*(\d+))?\s*$/.exec(rawRange);
  if (!m) {
    return {
      ok: false,
      message: `::code lines="${rawRange}" 格式非法，应为 "起始行-结束行"（例如 lines="12-45"）。`,
    };
  }
  const start = Number(m[1]);
  const end = m[2] ? Number(m[2]) : start;
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 1 ||
    end < start ||
    end > allLines.length
  ) {
    return {
      ok: false,
      message: `文档引用的代码已不存在或已移动：行范围 ${start}-${end} 超出文件总行数 ${allLines.length}。`,
    };
  }
  return {
    ok: true,
    startLine: start,
    endLine: end,
    lines: allLines.slice(start - 1, end),
  };
}

export function resolveCodeSnippetSync(
  repoRoot: string,
  opts: {
    src?: string;
    region?: string;
    lines?: string;
    lang?: string;
    retires?: readonly string[];
  },
): CodeRefResolution {
  const rawSrc = opts.src?.trim() ?? '';
  const region = opts.region?.trim() ?? '';
  const linesAttr = opts.lines?.trim() ?? '';
  const usedLinesAttr = linesAttr.length > 0;
  const cleanRelHint = rawSrc.replace(/\\/g, '/').replace(/^\/+/, '');
  const matchesRetires = cleanRelHint ? matchesAnyRetires(cleanRelHint, opts.retires) : false;

  if (!rawSrc) {
    return {
      ok: false,
      rule: 'code/broken-ref',
      message: '::code 缺少必填属性 src="<仓库相对路径>"。',
      usedLinesAttr,
      matchesRetires: false,
    };
  }

  if (region && linesAttr) {
    return {
      ok: false,
      rule: 'code/broken-ref',
      message: '::code 的 region 与 lines 属性互斥，请只保留其一（优先使用 region）。',
      relPath: cleanRelHint,
      usedLinesAttr,
      matchesRetires,
    };
  }

  const safeFile = resolveSafeRepoFileSync(repoRoot, rawSrc);
  if (!safeFile.ok) {
    return {
      ok: false,
      rule: 'code/broken-ref',
      message: safeFile.message,
      relPath: cleanRelHint,
      usedLinesAttr,
      matchesRetires,
    };
  }

  const relRetires = matchesAnyRetires(safeFile.relPath, opts.retires);
  const raw = fsSync.readFileSync(safeFile.absPath, 'utf8');
  const allLines = splitFileLines(raw);

  let slice: { startLine: number; endLine: number; lines: string[] };
  if (region) {
    const res = extractRegion(allLines, region);
    if (!res.ok) {
      return {
        ok: false,
        rule: 'code/broken-ref',
        message: `${res.message}（${safeFile.relPath}）`,
        relPath: safeFile.relPath,
        absPath: safeFile.absPath,
        usedLinesAttr,
        matchesRetires: relRetires,
      };
    }
    slice = res;
  } else if (linesAttr) {
    const res = extractLinesRange(allLines, linesAttr);
    if (!res.ok) {
      return {
        ok: false,
        rule: 'code/broken-ref',
        message: `${res.message}（${safeFile.relPath}）`,
        relPath: safeFile.relPath,
        absPath: safeFile.absPath,
        usedLinesAttr,
        matchesRetires: relRetires,
      };
    }
    slice = res;
  } else {
    slice = {
      startLine: 1,
      endLine: Math.max(1, allLines.length),
      lines: allLines,
    };
  }

  if (slice.lines.length > MAX_CODE_REF_LINES) {
    return {
      ok: false,
      rule: 'code/too-long',
      message: `::code 引用的代码共 ${slice.lines.length} 行，超过 ${MAX_CODE_REF_LINES} 行上限；请使用 #region 拆分为聚焦片段。`,
      relPath: safeFile.relPath,
      absPath: safeFile.absPath,
      usedLinesAttr,
      matchesRetires: relRetires,
    };
  }

  const lang = opts.lang?.trim() || inferCodeLang(safeFile.relPath);
  return {
    ok: true,
    relPath: safeFile.relPath,
    absPath: safeFile.absPath,
    lang,
    value: slice.lines.join('\n'),
    startLine: slice.startLine,
    endLine: slice.endLine,
    lineCount: slice.lines.length,
    usedLinesAttr,
    matchesRetires: relRetires,
  };
}
