import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import docloop from 'docloop';

export default defineConfig({
  integrations: [
    starlight({
      title: 'docloop',
      customCss: ['./src/styles/fonts.css'],
      defaultLocale: 'root',
      locales: {
        root: { label: '简体中文', lang: 'zh-CN' },
      },
      plugins: [
        docloop({
          repo: {
            url: 'https://github.com/example/docloop',
            branch: 'main',
          },
        }),
      ],
      sidebar: [
        { label: '首页', slug: 'index' },
        { label: '评审台 · Review Desk', link: '/docloop/' },
        {
          label: '草稿区',
          items: [{ autogenerate: { directory: 'drafts' } }],
        },
        {
          label: '架构与决策',
          items: [{ autogenerate: { directory: 'design' } }],
        },
        {
          label: '指南与规范',
          items: [{ autogenerate: { directory: 'guides' } }],
        },
      ],
    }),
  ],
});
