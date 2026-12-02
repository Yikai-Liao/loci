import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import docloop from 'docloop';

const site = process.env.DOCLOOP_SITE || undefined;
const base = process.env.DOCLOOP_BASE || '/';

export default defineConfig({
  ...(site ? { site } : {}),
  base,
  integrations: [
    starlight({
      title: 'docloop',
      defaultLocale: 'root',
      locales: {
        root: { label: '简体中文', lang: 'zh-CN' },
      },
      plugins: [
        docloop({
          repo: {
            url: 'https://github.com/Yikai-Liao/loci',
            branch: 'main',
          },
        }),
      ],
      sidebar: [
        { label: '首页', slug: 'index' },
        { label: '评审台 · Review Desk', link: '/docloop/' },
        {
          label: '架构与决策',
          items: [{ autogenerate: { directory: 'design', collapsed: true } }],
        },
        {
          label: '指南与规范',
          items: [{ autogenerate: { directory: 'guides', collapsed: true } }],
        },
      ],
    }),
  ],
});
