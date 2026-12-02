---
title: 主题与换肤
description: docloop 的三层样式拆分（base / kit / theme）、内置 sketch 与 plain 主题、自定义主题契约及 /docloop/tokens.css 限制说明。
status: stable
kind: guide
updated: 2026-12-02
sidebar:
  order: 6
code:
  - packages/docloop/src/styles/base.css
  - packages/docloop/src/styles/kit.css
  - packages/docloop/src/theme-contract.ts
  - packages/docloop/themes/sketch/fonts.css
  - packages/docloop/themes/sketch/tokens.css
  - packages/docloop/themes/sketch/skin.css
  - packages/docloop/themes/plain/tokens.css
---

:::tldr
docloop 将样式拆分为 **结构层（`base.css`）+ 画布工具箱（`kit.css`）+ 可替换主题单元（`themes/<name>/`）**。默认 `theme: 'sketch'` 呈现手绘白板风格；一行改为 `theme: 'plain'` 可完全继承 Starlight 原生外观且零额外字体传输；需要品牌定制时执行 `docloop theme init` 导出主题目录，并由 `docloop check` 自动巡检契约变量完整性。
:::

## 三层样式职责

1. **`src/styles/base.css`（必选，主题无关）**：负责所有指令组件（`:::tldr`、`:::ask`、`:::options`、`:::decision`、`:::risk`、`:::files`、`::embed`）、评审抽屉与便利贴批注的网格排版、响应式与可访问性；所有颜色、字号、圆角、倾角与阴影只消费 `--dl-*` 变量，不含任何硬编码色值或倾斜角度。
2. **`src/styles/kit.css`（画布工具箱）**：基于同一组 `--dl-*` 变量定义 `.dl-paper`、`.dl-box`、`.dl-sticky`、`.dl-mark`、`.dl-btn`、`.dl-pen-*` 等工具类，随 `/docloop/tokens.css` 下发给 `::embed` 交互画布。
3. **`themes/<name>/`（可替换主题单元）**：每个主题目录包含：
   - `tokens.css`（**必填**）：定义明暗双模式下全部 `--dl-*` 契约变量与 `--dl-mermaid-look`；**禁止出现 `@import`**，以便被 `/docloop/tokens.css` 原样拼接输出与静态契约解析。
   - `fonts.css`（可选）：放置字体包 `@import` 或 `@font-face`（`plain` 主题无此文件）。
   - `skin.css`（可选）：放置手绘下划线、图钉、纸张点阵、印章、非对称手绘线框等主题专属视觉修饰（`plain` 主题无此文件）。

## 切换内置主题

在 `astro.config.mjs` 中传入 `theme` 选项：

```js
import starlight from '@astrojs/starlight';
import docloop from 'docloop';

export default {
  integrations: [
    starlight({
      plugins: [
        docloop({
          theme: 'sketch', // 默认值：手绘白板；改为 'plain' 即无缝融入宿主 Starlight 外观
        }),
      ],
    }),
  ],
};
```

- **`theme: 'sketch'`（默认）**：启用落霞孤鹜文楷屏幕版（`LXGW WenKai Screen`）+ `JetBrains Mono`，浅色点阵纸与暗色黑板配色、三色记号笔、`handDrawn` 手绘 Mermaid 与斜贴便利贴反馈。
- **`theme: 'plain'`**：零额外字体包传输、零 `skin.css` 倾斜与手绘线框，`--dl-*` 直接映射到 Starlight 的 `--sl-*` 颜色与字体栈，`--dl-mermaid-look` 切换为 `classic`。

## 创建与校验自定义主题

若希望保留结构交互同时使用团队品牌配色或自定义字体：

```bash
# 从 plain（极简基线）或 sketch（手绘基线）导出可编辑的主题目录
npx docloop theme init --from plain --dir docloop-theme
```

然后在 `astro.config.mjs` 中指向该相对路径：

```js
docloop({
  theme: './docloop-theme',
})
```

开发模式下 `docloop` 会自动监听该主题目录变化并热更新；运行 `npx docloop check` 时，若检测到非内置主题（通过 `astro.config.*` 中的 `theme` 配置或站点根目录下的 `docloop-theme/`），会自动检查：

- 是否存在 `tokens.css`（缺失触发 `theme/missing-tokens` warning）；
- `tokens.css` 是否误用了 `@import`（触发 `theme/tokens-import-forbidden` warning）；
- 明模式（`:root` / 非 dark 区块）与暗模式（`@media (prefers-color-scheme: dark)` 或 `[data-theme='dark']`）是否完整覆盖下方契约表中的每一个 `--dl-*` 变量（缺失触发 `theme/missing-token` warning）。

:::risk[关于 `/docloop/tokens.css` 与 `::embed` 字体的回退限制]
为保持安全沙箱（`sandbox="allow-scripts"`）与主题文件拆分清晰，站点提供的 `/docloop/tokens.css` 仅包含当前激活主题的 `tokens.css` 与 `kit.css`，**不会内联或转发 `fonts.css` 中的 `@font-face` / `@import`**。因此 `::embed` 独立 iframe 在未主动引入 Web Font 的情况下，会自动回退至 `--dl-font-hand` / `--dl-font-mono` 声明的系统字体栈（如 `Kaiti SC`、`STKaiti`、`KaiTi`、`ui-monospace`），色板与 `.dl-*` 材质类仍保持实时同步。
:::

## 局部覆写变量（不导出整套主题时）

若仅需调整一两个颜色（例如主强调色或危险色），无需新建主题目录，只需在站点 `src/styles/override.css` 中覆盖变量并通过 Starlight `customCss` 追加（`docloop` 会把内置主题插在用户 `customCss` 之前）：

```css
:root {
  --dl-accent: #7c3aed;
  --dl-pen-blue: #7c3aed;
}
```

## 主题 Token 契约表（自动同步）

下表由 `packages/docloop/src/theme-contract.ts` 自动生成并由单测断言与文档保持一致：

<!-- DOCLOOP:THEME_TOKENS:START -->

<!-- GENERATED FROM packages/docloop/src/theme-contract.ts — DO NOT EDIT MANUALLY -->

| Token | 分类 | 说明 |
|---|---|---|
| `--dl-font-hand` | 字体与排版 | 手写/主题主字体栈（body 与标题复用） |
| `--dl-font-serif` | 字体与排版 | 标题与引用字体别名 |
| `--dl-font-sans` | 字体与排版 | 正文字体别名 |
| `--dl-font-mono` | 字体与排版 | 等宽代码、锚点 ID 与路径字体栈 |
| `--dl-paper` | 纸面、墨色与边框 | 画布背景底色（浅色纸面 / 暗色背景） |
| `--dl-dot` | 纸面、墨色与边框 | 点阵底纹点颜色（plain 主题为 transparent） |
| `--dl-bg` | 纸面、墨色与边框 | 主背景别名 |
| `--dl-surface` | 纸面、墨色与边框 | 卡片与浮层背景 |
| `--dl-surface-muted` | 纸面、墨色与边框 | 次级栏与顶栏背景 |
| `--dl-surface-raised` | 纸面、墨色与边框 | 抬升容器背景 |
| `--dl-ink` | 纸面、墨色与边框 | 主正文墨色（需满足 WCAG AA ≥ 4.5:1） |
| `--dl-ink-soft` | 纸面、墨色与边框 | 次级说明文本颜色 |
| `--dl-ink-muted` | 纸面、墨色与边框 | 静音文本别名 |
| `--dl-ink-subtle` | 纸面、墨色与边框 | 辅助元信息文本颜色 |
| `--dl-border` | 纸面、墨色与边框 | 常规边框与虚线分割线颜色 |
| `--dl-border-strong` | 纸面、墨色与边框 | 强调边框颜色 |
| `--dl-pen-blue` | 笔迹与便利贴 | 蓝笔主色（链接、代码下边线、交互框） |
| `--dl-pen-red` | 笔迹与便利贴 | 红笔强调色（待拍板、风险、圈注数字） |
| `--dl-pen-green` | 笔迹与便利贴 | 绿笔成功色（已选定、已采纳、已核销） |
| `--dl-highlighter` | 笔迹与便利贴 | 荧光笔高亮底色（<mark> 与选中态） |
| `--dl-sticky-yellow` | 笔迹与便利贴 | 待处理便利贴底色 |
| `--dl-sticky-mint` | 笔迹与便利贴 | 已核销便利贴底色 |
| `--dl-tape-bg` | 笔迹与便利贴 | 便利贴胶带背景 |
| `--dl-tape-border` | 笔迹与便利贴 | 便利贴胶带边框 |
| `--dl-accent` | 语义别名 | 主强调色 |
| `--dl-accent-hover` | 语义别名 | 主强调悬停色 |
| `--dl-accent-ink` | 语义别名 | 反色主按钮文字色 |
| `--dl-accent-soft` | 语义别名 | 浅色强调填充 |
| `--dl-info` | 语义别名 | 信息/提议状态色 |
| `--dl-info-soft` | 语义别名 | 信息状态浅底 |
| `--dl-success` | 语义别名 | 成功/采纳状态色 |
| `--dl-success-soft` | 语义别名 | 成功状态浅底 |
| `--dl-warn` | 语义别名 | 警告文本色 |
| `--dl-warn-soft` | 语义别名 | 警告浅底 |
| `--dl-danger` | 语义别名 | 危险/阻断状态色 |
| `--dl-danger-soft` | 语义别名 | 风险提示浅底 |
| `--dl-radius` | 手绘几何、倾斜角度与阴影 | 基础圆角 |
| `--dl-radius-sm` | 手绘几何、倾斜角度与阴影 | 小圆角 |
| `--dl-radius-box` | 手绘几何、倾斜角度与阴影 | 对比卡片与嵌框圆角 |
| `--dl-radius-card` | 手绘几何、倾斜角度与阴影 | TL;DR 与桌面卡片圆角 |
| `--dl-radius-ask` | 手绘几何、倾斜角度与阴影 | ask 提问框圆角 |
| `--dl-radius-pill` | 手绘几何、倾斜角度与阴影 | 按钮与状态徽标胶囊圆角 |
| `--dl-radius-sticky` | 手绘几何、倾斜角度与阴影 | 反馈便利贴圆角 |
| `--dl-tilt` | 手绘几何、倾斜角度与阴影 | TL;DR 索引卡旋转角度（plain 为 0deg） |
| `--dl-tilt-sticky` | 手绘几何、倾斜角度与阴影 | 待处理便利贴旋转角度 |
| `--dl-tilt-sticky-alt` | 手绘几何、倾斜角度与阴影 | 偶数条便利贴交替旋转角度 |
| `--dl-tilt-sticky-resolved` | 手绘几何、倾斜角度与阴影 | 已核销便利贴旋转角度 |
| `--dl-tilt-stamp` | 手绘几何、倾斜角度与阴影 | 决策状态印章旋转角度 |
| `--dl-shadow` | 手绘几何、倾斜角度与阴影 | 常规卡片阴影 |
| `--dl-shadow-sm` | 手绘几何、倾斜角度与阴影 | 按钮偏移阴影（plain 为 none） |
| `--dl-shadow-offset` | 手绘几何、倾斜角度与阴影 | TL;DR 偏移阴影 |
| `--dl-shadow-ask` | 手绘几何、倾斜角度与阴影 | ask 提问框阴影 |
| `--dl-shadow-chosen` | 手绘几何、倾斜角度与阴影 | chosen 方案阴影 |
| `--dl-shadow-sticky` | 手绘几何、倾斜角度与阴影 | 便利贴阴影 |
| `--dl-border-width` | 手绘几何、倾斜角度与阴影 | 容器边框宽度 |
| `--dl-embed-border-style` | 手绘几何、倾斜角度与阴影 | embed 容器边框线型（dashed / solid） |
| `--dl-embed-border-color` | 手绘几何、倾斜角度与阴影 | embed 容器边框颜色 |
| `--dl-embed-bg` | 手绘几何、倾斜角度与阴影 | embed 容器背景色 |
| `--dl-mermaid-look` | 手绘几何、倾斜角度与阴影 | Mermaid 渲染风格（handDrawn / classic） |

<!-- DOCLOOP:THEME_TOKENS:END -->
