import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  generateSkillReferenceMarkdown,
  generateSiteReferenceBody,
  generateThemeTokensTableMarkdown,
} from '../dist/index.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(here, '..');
const repoRoot = path.resolve(pkgRoot, '../..');

function replaceBlock(content, startMarker, endMarker, body, label) {
  const startIdx = content.indexOf(startMarker);
  const endIdx = content.indexOf(endMarker);
  if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) {
    throw new Error(`Missing ${label} markers`);
  }
  return (
    content.slice(0, startIdx + startMarker.length) +
    '\n\n' +
    body.trim() +
    '\n\n' +
    content.slice(endIdx)
  );
}

const REF_START = '<!-- DOCLOOP:REFERENCE:START -->';
const REF_END = '<!-- DOCLOOP:REFERENCE:END -->';
const THEME_START = '<!-- DOCLOOP:THEME_TOKENS:START -->';
const THEME_END = '<!-- DOCLOOP:THEME_TOKENS:END -->';

const skillPath = path.join(pkgRoot, 'skill/SKILL.md');
const skillOrig = await fs.readFile(skillPath, 'utf8');
await fs.writeFile(
  skillPath,
  replaceBlock(skillOrig, REF_START, REF_END, generateSkillReferenceMarkdown(), 'DOCLOOP:REFERENCE'),
  'utf8',
);

const compPath = path.join(repoRoot, 'site/src/content/docs/guides/components.md');
const compOrig = await fs.readFile(compPath, 'utf8');
await fs.writeFile(
  compPath,
  replaceBlock(compOrig, REF_START, REF_END, generateSiteReferenceBody(), 'DOCLOOP:REFERENCE'),
  'utf8',
);

const themingPath = path.join(repoRoot, 'site/src/content/docs/guides/theming.md');
const themingOrig = await fs.readFile(themingPath, 'utf8');
await fs.writeFile(
  themingPath,
  replaceBlock(
    themingOrig,
    THEME_START,
    THEME_END,
    generateThemeTokensTableMarkdown(),
    'DOCLOOP:THEME_TOKENS',
  ),
  'utf8',
);

console.log('Synced SKILL.md, components.md, and theming.md from vocabulary & theme-contract');
