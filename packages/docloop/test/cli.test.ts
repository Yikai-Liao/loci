import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { runCli } from '../src/cli.js';
import { appendFeedbackEvent } from '../src/feedback.js';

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

describe('docloop CLI', () => {
  it('scaffolds new site on init, installs skill, creates draft, handles feedback/resolve/check', async () => {
    const repo = await fs.mkdtemp(path.join(os.tmpdir(), 'docloop-cli-'));
    tempDirs.push(repo);
    execFileSync('git', ['init'], { cwd: repo, stdio: 'ignore' });

    // 1. init
    const initRes = await captureConsole(() => runCli(['init', '--dir', 'docs'], repo));
    expect(initRes.code).toBe(0);
    await expect(fs.access(path.join(repo, 'docs/astro.config.mjs'))).resolves.toBeUndefined();
    await expect(fs.access(path.join(repo, 'docs/src/content.config.ts'))).resolves.toBeUndefined();
    await expect(fs.access(path.join(repo, '.agents/skills/docloop/SKILL.md'))).resolves.toBeUndefined();

    // 2. re-running init in existing Starlight dir does NOT overwrite astro.config.mjs
    await fs.appendFile(path.join(repo, 'docs/astro.config.mjs'), '\n// custom user comment\n');
    const reinitRes = await captureConsole(() => runCli(['init', '--dir', 'docs'], repo));
    expect(reinitRes.code).toBe(0);
    expect(reinitRes.output).toContain('未修改原有配置文件');
    const astroCfg = await fs.readFile(path.join(repo, 'docs/astro.config.mjs'), 'utf8');
    expect(astroCfg).toContain('// custom user comment');

    // 3. bare slug errors and lists existing topic dirs; topic path creates draft
    const bareRes = await captureConsole(() =>
      runCli(['new', 'cache-layer', '--dir', 'docs'], repo),
    );
    expect(bareRes.code).toBe(1);
    expect(bareRes.output).toContain('design/cache-layer');
    expect(bareRes.output).toContain('guides/cache-layer');

    const newRes = await captureConsole(() =>
      runCli(['new', 'design/cache-layer', '--title', '缓存层设计', '--dir', 'docs'], repo),
    );
    expect(newRes.code).toBe(0);
    expect(newRes.output).toContain('http://localhost:4321/design/cache-layer/');
    const draftPath = path.join(repo, 'docs/src/content/docs/design/cache-layer.md');
    const draftBody = await fs.readFile(draftPath, 'utf8');
    expect(draftBody).toContain('title: 缓存层设计');
    expect(draftBody).toContain('status: draft');

    // 4. feedback & resolve
    const ev = await appendFeedbackEvent(path.join(repo, 'docs/.docloop/feedback'), {
      doc: 'design/cache-layer',
      anchor: 'decision-1',
      kind: 'answer',
      choice: '选项 A',
      text: '同意选项 A',
      author: 'reviewer',
    });

    const fbRes = await captureConsole(() => runCli(['feedback', '--dir', 'docs'], repo));
    expect(fbRes.code).toBe(0);
    expect(fbRes.output).toContain(ev.id);
    expect(fbRes.output).toContain('同意选项 A');

    const resolveRes = await captureConsole(() =>
      runCli(['resolve', ev.id, '--note', '已转为 decision', '--dir', 'docs'], repo),
    );
    expect(resolveRes.code).toBe(0);

    const fbAfter = await captureConsole(() => runCli(['feedback', '--dir', 'docs'], repo));
    expect(fbAfter.output).toContain('没有待处理的反馈');

    // 5. check runs (warns on template placeholder src/example.ts, zero errors)
    const checkRes = await captureConsole(() => runCli(['check', '--dir', 'docs'], repo));
    expect(checkRes.code).toBe(0);

    // 6. new handles special YAML characters cleanly & rejects path traversal
    const quotedRes = await captureConsole(() =>
      runCli(['new', 'design/quoted-title', '--title', 'Fix: A "quoted" #title', '--dir', 'docs'], repo),
    );
    expect(quotedRes.code).toBe(0);
    const { parseDoc } = await import('../src/doc-model.js');
    const quotedRaw = await fs.readFile(
      path.join(repo, 'docs/src/content/docs/design/quoted-title.md'),
      'utf8',
    );
    const parsedQuoted = parseDoc(quotedRaw, { id: 'design/quoted-title', path: 'x' });
    expect(parsedQuoted.rawFrontmatter.title).toBe('Fix: A "quoted" #title');

    const badNew = await captureConsole(() =>
      runCli(['new', '../../outside', '--dir', 'docs'], repo),
    );
    expect(badNew.code).toBe(1);

    // 7. promote without --to upgrades status in place after clearing ask
    await fs.writeFile(
      draftPath,
      draftBody.replace(/:::ask[\s\S]*?:::/g, ''),
      'utf8',
    );
    const promoteRes = await captureConsole(() =>
      runCli(['promote', 'design/cache-layer', '--dir', 'docs'], repo),
    );
    expect(promoteRes.code).toBe(0);
    const promotedBody = await fs.readFile(draftPath, 'utf8');
    expect(promotedBody).toContain('status: stable');
  });

  it('aborts init without overwriting conflicting non-Starlight files', async () => {
    const repo = await fs.mkdtemp(path.join(os.tmpdir(), 'docloop-cli-conflict-'));
    tempDirs.push(repo);
    execFileSync('git', ['init'], { cwd: repo, stdio: 'ignore' });
    await fs.mkdir(path.join(repo, 'docs'), { recursive: true });
    await fs.writeFile(path.join(repo, 'docs/package.json'), '{"name":"existing"}\n', 'utf8');

    const res = await captureConsole(() => runCli(['init', '--dir', 'docs'], repo));
    expect(res.code).toBe(1);
    const pkg = await fs.readFile(path.join(repo, 'docs/package.json'), 'utf8');
    expect(pkg).toBe('{"name":"existing"}\n');
    await expect(fs.access(path.join(repo, 'docs/astro.config.mjs'))).rejects.toThrow();
  });
});
