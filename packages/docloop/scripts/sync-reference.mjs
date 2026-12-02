import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  generateSkillReferenceMarkdown,
  generateSiteReferenceBody,
} from '../dist/index.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(here, '..');
const repoRoot = path.resolve(pkgRoot, '../..');

const START = '<!-- DOCLOOP:REFERENCE:START -->';
const END = '<!-- DOCLOOP:REFERENCE:END -->';

function replaceBlock(content, body) {
  const startIdx = content.indexOf(START);
  const endIdx = content.indexOf(END);
  if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) {
    throw new Error('Missing DOCLOOP:REFERENCE markers');
  }
  return (
    content.slice(0, startIdx + START.length) +
    '\n\n' +
    body.trim() +
    '\n\n' +
    content.slice(endIdx)
  );
}

const skillPath = path.join(pkgRoot, 'skill/SKILL.md');
const skillOrig = await fs.readFile(skillPath, 'utf8');
await fs.writeFile(
  skillPath,
  replaceBlock(skillOrig, generateSkillReferenceMarkdown()),
  'utf8',
);

const compPath = path.join(repoRoot, 'site/src/content/docs/guides/components.md');
const compOrig = await fs.readFile(compPath, 'utf8');
await fs.writeFile(
  compPath,
  replaceBlock(compOrig, generateSiteReferenceBody()),
  'utf8',
);

console.log('Synced SKILL.md and site components.md from vocabulary.ts');
