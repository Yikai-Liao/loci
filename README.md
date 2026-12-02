# docloop

把项目文档站从“事后静态站”变成 **“沟通 → 对齐 → 沉淀 → 展示”** 的协作平台。

> 解决 AI Agent 协同开发中的典型痛点：方案讨论散落在聊天窗口与一次性的 `design.md` 里、长文让人没耐心审阅、决策前后矛盾、重整代码后遗留死代码无人敢删。

## 核心能力

- **单仓 Markdown 唯一事实源**：同一份 `.md` 源码既是 Agent 直接读写的事实源，也通过 remark / satteri 指令渲染为 `:::tldr`、`:::ask`、`::::options`、`:::decision`、`:::risk`、`::embed`、`:::files` 与按需懒加载的 `mermaid` 图表。
- **不污染正文的反馈事件流**：批注与 `ask` 回答追加写入 `<site>/.docloop/feedback/<doc-id>.jsonl`，在开发服务器中实时写入，在 PR 静态预览构建中自动嵌入只读并支持一键「复制为 Markdown」或「复制全部待处理反馈给 Agent」。
- **生命周期与遗留代码清理门禁**：草稿区（`drafts/`）通过 `docloop check` 与 `docloop promote` 门禁检查，强制转换未拍板的 `ask` 并删除 frontmatter `retires` 声明的废弃代码后才可归档为 `stable`。
- **评审台（`/docloop/`）**：汇总全站草稿进度、待处理反馈、架构决策台账（ADR）与残留遗留文件。

## 快速开始

在任意仓库初始化：

```bash
npx docloop init --dir docs
cd docs && pnpm install && pnpm dev
```

常用 CLI 命令：

| 命令 | 说明 |
|---|---|
| `docloop init [--dir docs]` | 若目标无 Starlight 则初始化站点，已有 Starlight 则仅打印接入片段（不覆写配置）；同步安装 `.agents/skills/docloop/` |
| `docloop new <slug> [--title "..."]` | 在 `drafts/<slug>.md` 生成新草稿并输出预览 URL |
| `docloop feedback [doc] [--json]` | 按文档列出所有待处理反馈与引用上下文 |
| `docloop resolve <feedback-id> [--note "..."]` | 追加 `resolve` 事件标记反馈已处理 |
| `docloop check [--json]` | 校验指令完整性、决策唯一性、失效 `code` 与未清理 `retires` |
| `docloop promote <doc-id> --to <dir/slug>` | 门禁校验通过后迁移草稿、embeds 与引用链接，设为 `stable` 并清理反馈日志 |

## 本地仓库开发与测试

```bash
pnpm install
pnpm -r build
pnpm test
```

- 包源代码：`packages/docloop/`
- 本项目自举（dogfood）文档站：`site/`

## 说明

- 当前公开 npm 注册表中包名 `docloop` 已被既有包占用（`docloop@1.0.6`），本仓库包名暂保留为 `docloop`，如需公开发布请改为 scoped 包名（如 `@scope/docloop`）。
- 许可证：MIT（见 [LICENSE](./LICENSE)）。
