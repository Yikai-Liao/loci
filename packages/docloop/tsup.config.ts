import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    schema: 'src/schema.ts',
    remark: 'src/remark.ts',
    cli: 'src/cli.ts',
    'route-middleware': 'src/route-middleware.ts',
    'client/index': 'src/client/index.ts',
  },
  format: ['esm'],
  dts: true,
  sourcemap: true,
  clean: true,
  target: 'node20',
  splitting: true,
  external: [
    'astro',
    'astro/zod',
    'astro:content',
    '@astrojs/starlight',
    '@astrojs/starlight/components',
    '@astrojs/starlight/route-data',
    '@astrojs/starlight/schema',
    'mermaid',
    /^virtual:/,
  ],
});
