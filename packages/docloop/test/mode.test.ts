import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { wrapDocsLoader, resolveDocloopMode } from '../src/loaders.js';

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const origEnv = {
  DOCLOOP_MODE: process.env.DOCLOOP_MODE,
  DOCLOOP_RESOLVED_MODE: process.env.DOCLOOP_RESOLVED_MODE,
};

afterEach(() => {
  if (origEnv.DOCLOOP_MODE === undefined) delete process.env.DOCLOOP_MODE;
  else process.env.DOCLOOP_MODE = origEnv.DOCLOOP_MODE;
  if (origEnv.DOCLOOP_RESOLVED_MODE === undefined) delete process.env.DOCLOOP_RESOLVED_MODE;
  else process.env.DOCLOOP_RESOLVED_MODE = origEnv.DOCLOOP_RESOLVED_MODE;
});

describe('preview vs production mode (C1)', () => {
  it('resolves mode precedence: explicit option > DOCLOOP_MODE > command default', () => {
    delete process.env.DOCLOOP_MODE;
    delete process.env.DOCLOOP_RESOLVED_MODE;

    expect(resolveDocloopMode(undefined, 'dev')).toBe('preview');
    expect(resolveDocloopMode(undefined, 'build')).toBe('production');
    expect(resolveDocloopMode('preview', 'build')).toBe('preview');
    expect(resolveDocloopMode('production', 'dev')).toBe('production');

    process.env.DOCLOOP_MODE = 'preview';
    expect(resolveDocloopMode(undefined, 'build')).toBe('preview');
    expect(resolveDocloopMode('production', 'build')).toBe('production');
  });

  it('deletes draft and aligned entries from store only in production mode', async () => {
    const seed = () =>
      new Map<string, { id: string; data: { status: string } }>([
        ['design/auth/draft-doc', { id: 'design/auth/draft-doc', data: { status: 'draft' } }],
        ['design/auth/aligned-doc', { id: 'design/auth/aligned-doc', data: { status: 'aligned' } }],
        ['design/auth/stable-doc', { id: 'design/auth/stable-doc', data: { status: 'stable' } }],
        ['design/auth/old-doc', { id: 'design/auth/old-doc', data: { status: 'superseded' } }],
      ]);

    const entriesProd = seed();
    const wrapped = wrapDocsLoader({
      name: 'stub-docs-loader',
      async load(ctx) {
        for (const [id, val] of seed().entries()) {
          (ctx.store as unknown as { set: (v: unknown) => void }).set(val);
        }
      },
    });

    process.env.DOCLOOP_RESOLVED_MODE = 'production';
    await wrapped.load({
      store: {
        set: (v: { id: string; data: { status: string } }) => entriesProd.set(v.id, v),
        entries: () => entriesProd.entries(),
        delete: (id: string) => entriesProd.delete(id),
      },
    } as never);
    expect([...entriesProd.keys()]).toEqual(['design/auth/stable-doc', 'design/auth/old-doc']);

    const entriesPreview = seed();
    process.env.DOCLOOP_RESOLVED_MODE = 'preview';
    await wrapped.load({
      store: {
        set: (v: { id: string; data: { status: string } }) => entriesPreview.set(v.id, v),
        entries: () => entriesPreview.entries(),
        delete: (id: string) => entriesPreview.delete(id),
      },
    } as never);
    expect([...entriesPreview.keys()]).toEqual([
      'design/auth/draft-doc',
      'design/auth/aligned-doc',
      'design/auth/stable-doc',
      'design/auth/old-doc',
    ]);
  });

  it('ships init template using docloopDocsLoader and workflow splitting preview vs production', async () => {
    const contentCfg = await fs.readFile(
      path.join(PKG_ROOT, 'templates/init/src/content.config.ts'),
      'utf8',
    );
    expect(contentCfg).toContain("from 'docloop/loaders'");
    expect(contentCfg).toContain('docloopDocsLoader()');

    const wfRaw = await fs.readFile(
      path.join(PKG_ROOT, 'templates/workflows/docloop-preview.yml'),
      'utf8',
    );
    const parsed = parseYaml(wfRaw) as {
      jobs: { 'check-and-preview': { steps: Array<Record<string, unknown>> } };
    };
    const steps = parsed.jobs['check-and-preview'].steps;
    const prStep = steps.find((s) => s.if === "github.event_name == 'pull_request'" && s.run === 'pnpm build');
    const prodStep = steps.find((s) => s.if === "github.event_name != 'pull_request'" && s.run === 'pnpm build');
    expect((prStep?.env as Record<string, string>)?.DOCLOOP_MODE).toBe('preview');
    expect((prodStep?.env as Record<string, string>)?.DOCLOOP_MODE).toBe('production');
  });
});
