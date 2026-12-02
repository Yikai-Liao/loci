import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import {
  DIRECTIVE_VOCABULARY,
  DIRECTIVE_BY_NAME,
  generateSkillReferenceMarkdown,
} from '../src/vocabulary.js';
import { generateSiteReferenceBody } from '../src/reference.js';
import { parseDoc } from '../src/doc-model.js';

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO_ROOT = path.resolve(PKG_ROOT, '../..');

function extractReferenceBlock(markdown: string): string {
  const start = '<!-- DOCLOOP:REFERENCE:START -->';
  const end = '<!-- DOCLOOP:REFERENCE:END -->';
  const s = markdown.indexOf(start);
  const e = markdown.indexOf(end);
  expect(s).toBeGreaterThan(-1);
  expect(e).toBeGreaterThan(s);
  return markdown.slice(s + start.length, e).trim();
}

describe('vocabulary', () => {
  it('defines exact v1 directive set', () => {
    expect(DIRECTIVE_VOCABULARY.map((d) => d.name)).toEqual([
      'tldr',
      'ask',
      'options',
      'option',
      'decision',
      'risk',
      'embed',
      'files',
      'code',
      'agent',
    ]);
    expect(DIRECTIVE_BY_NAME.get('embed')?.kind).toBe('leaf');
    expect(DIRECTIVE_BY_NAME.get('ask')?.label.required).toBe(true);
    expect(DIRECTIVE_BY_NAME.get('ask')?.attrs.find((a) => a.name === 'id')?.required).toBe(true);
  });

  it('generates skill reference and site reference containing every directive example', () => {
    const skillRef = generateSkillReferenceMarkdown();
    const siteRef = generateSiteReferenceBody();
    for (const spec of DIRECTIVE_VOCABULARY) {
      expect(skillRef).toContain(`### \`${spec.name}\``);
      expect(skillRef).toContain(spec.exampleSource);
      expect(siteRef).toContain(`## \`${spec.name}\``);
      expect(siteRef).toContain(spec.exampleSource);
    }
    expect(skillRef).toContain('mermaid');
    expect(siteRef).toContain('mermaid');
  });

  it('keeps SKILL.md and site components.md reference sections in sync with vocabulary.ts', async () => {
    const skillMd = await fs.readFile(path.join(PKG_ROOT, 'skill/SKILL.md'), 'utf8');
    expect(extractReferenceBlock(skillMd)).toBe(generateSkillReferenceMarkdown().trim());

    const compMd = await fs.readFile(
      path.join(REPO_ROOT, 'site/src/content/docs/guides/components.md'),
      'utf8',
    );
    expect(extractReferenceBlock(compMd)).toBe(generateSiteReferenceBody().trim());

    const parsed = parseDoc(compMd, { id: 'guides/components' });
    expect(parsed.decisions).toEqual([]);
    expect(parsed.asks).toEqual([]);
    expect(parsed.files).toEqual([]);
    expect(parsed.embeds).toEqual([]);
  });

  it('ships valid YAML GitHub workflow template', async () => {
    const wfRaw = await fs.readFile(
      path.join(PKG_ROOT, 'templates/workflows/docloop-preview.yml'),
      'utf8',
    );
    const parsed = parseYaml(wfRaw) as Record<string, unknown>;
    expect(parsed.name).toBe('Docs Check & PR Preview');
    expect(wfRaw).toContain('working-directory: docs');
    expect(wfRaw).toContain('cache-dependency-path: docs/pnpm-lock.yaml');
    expect(wfRaw).toContain('docloop check');
    expect(wfRaw).toContain('cloudflare/wrangler-action@v3');
  });
});
