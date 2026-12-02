## Docloop 文档协同工作流

当需要提出**超过约一屏的设计方案、架构变更、选型权衡或决策记录**时，**不要把大段方案直接发在聊天窗口，也不要写用完即删的 `design.md`**；请使用 `docloop` 在项目文档站对应主题目录下起草并与用户对齐：

1. 新建草稿：在相关领域主题目录下执行 `npx docloop new <topic-path>/<slug> --title "<标题>"`（例如 `design/auth/token-refresh`）。
2. 按 `docloop` skill（`.agents/skills/docloop/SKILL.md`）写作：结论先行（`:::tldr`）、≤3 个选项的 `:::ask`、主动用 `:::risk` 暴露代价、用 Mermaid 或 `::embed` 可视化结构。
3. 把草稿预览 URL 与明确需要拍板的问题发给用户（所有 `draft` / `aligned` 文档也会集中出现在 `/docloop/` 评审台收件箱），等待用户在页面上评论或回答 `ask`。
4. 拉取反馈：`npx docloop feedback`；修改设计并逐条 `npx docloop resolve <id> --note "..."`；将已拍板的 `:::ask` 转为 `:::decision`。
5. 实现代码并清理 `retires` 声明的旧代码后，运行 `npx docloop check` 确认无错误，再运行 `npx docloop promote <topic-path>/<slug>`（必要时附加 `--to <new-path>`）升为 `stable` 稳态文档。

修改已有代码文件前，先执行 `npx docloop context --for <repo-relative-file>`（或阅读文档站 `/llms.txt` 索引），确认该文件关联的设计/决策文档与 `retires` 淘汰约束。
