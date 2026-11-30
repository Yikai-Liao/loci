#!/usr/bin/env bun
/**
 * CI Merge Gate: blocks PR merge while un-triaged L0 session drafts remain.
 *
 * Usage:
 *   bun packages/doc-kit/src/check-drafts.ts <drafts-dir>
 */

import { existsSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

function listMarkdown(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) listMarkdown(full, out);
    else if (entry.endsWith(".md")) out.push(full);
  }
  return out;
}

const target = process.argv[2];
if (!target) {
  console.error("Usage: check-drafts.ts <drafts-dir>");
  process.exit(2);
}

const absDir = resolve(target);
const drafts = listMarkdown(absDir);
if (drafts.length === 0) {
  console.log(`OK: no pending drafts in ${target}. Ready to merge.`);
  process.exit(0);
}

console.error(`Merge blocked: ${drafts.length} un-triaged L0 draft(s) remain in ${target}:`);
for (const file of drafts) {
  console.error(`  - ${relative(process.cwd(), file)}`);
}
console.error(
  "\nAction required for Agent: run /dream to promote worthy figures/conclusions into evergreen docs, distill active proposals, and delete digested drafts before merging.",
);
process.exit(1);
