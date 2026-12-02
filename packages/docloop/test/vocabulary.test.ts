import { describe, expect, it } from 'vitest';
import {
  DIRECTIVE_VOCABULARY,
  DIRECTIVE_BY_NAME,
  generateSkillReferenceMarkdown,
  generateSiteReferenceBody,
} from '../src/vocabulary.js';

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
});
