import { defineCollection } from 'astro:content';
import { docsSchema } from '@astrojs/starlight/schema';
import { docloopDocsLoader } from 'docloop/loaders';
import { docloopSchema } from 'docloop/schema';

export const collections = {
  docs: defineCollection({
    loader: docloopDocsLoader(),
    schema: docsSchema({ extend: docloopSchema }),
  }),
};
