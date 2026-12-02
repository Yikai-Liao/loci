import { z } from 'zod/v4';

export const DOCLOOP_STATUSES = ['draft', 'aligned', 'stable', 'superseded'] as const;
export type DocloopStatus = (typeof DOCLOOP_STATUSES)[number];

export const DOCLOOP_KINDS = [
  'proposal',
  'decision',
  'architecture',
  'guide',
  'retro',
  'reference',
] as const;
export type DocloopKind = (typeof DOCLOOP_KINDS)[number];

/**
 * Frontmatter schema extension for Starlight `docsSchema({ extend: docloopSchema })`.
 * Never uses Starlight's `draft` key (which hides pages from production builds).
 */
export const docloopSchema = z.object({
  status: z.enum(DOCLOOP_STATUSES).default('stable'),
  kind: z.enum(DOCLOOP_KINDS).optional(),
  retires: z.array(z.string()).optional(),
  code: z.array(z.string()).optional(),
  supersedes: z.array(z.string()).optional(),
  updated: z.coerce.date().optional(),
});

export type DocloopFrontmatter = z.infer<typeof docloopSchema>;
