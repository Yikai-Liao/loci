/// <reference types="astro/client" />

declare module "virtual:loci" {
  import type { RenderedDoc, RepoDocGraph, ResolvedLociConfig } from "@loci/core";
  import type { FixtureRegistry, ViewRegistry } from "@loci/core/client";

  export const viewRegistry: ViewRegistry;
  export const fixtureRegistry: FixtureRegistry;
  export function getGraph(): RepoDocGraph;
  export function getConfig(): ResolvedLociConfig;
  export function renderDocBySlug(slug: string): Promise<RenderedDoc | null>;
  export function renderAgentMdBySlug(slug: string): string | null;
  export function getLlmsTxt(): string;
}
