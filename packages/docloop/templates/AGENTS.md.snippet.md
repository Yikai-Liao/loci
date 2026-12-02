## Docloop 文档协同工作流

当需要提出**超过约一屏的设计方案、架构变更、选型权衡或决策记录**时，**不要把大段方案直接发在聊天窗口，也不要写用完即删的 `design.md`**；请使用 `docloop` 在项目文档站草稿区与用户对齐：

1. 新建草稿：`npx docloop new <slug> --title "<标题>"`
2. 按 `docloop` skill（`.agents/skills/docloop/SKILL.md`）写作：结论先行（`:::tldr`）、≤3 个选项的 `:::ask`、主动用 `:::risk` 暴露代价、用 Mermaid 或 `::embed` 可视化结构。
3. 把草稿预览 URL 与明确需要拍板的问题发给用户，等待用户在页面上评论或回答 `ask`。
4. 拉取反馈：`npx docloop feedback`；修改设计并逐条 `npx docloop resolve <id> --note "..."`；将已拍板的 `:::ask` 转为 `:::decision`。
5. 实现代码并清理 `retires` 声明的旧代码后，运行 `npx docloop check` 确认无错误，再用 `npx docloop promote drafts/<slug> --to design/<slug>` 归档为稳定文档。
