---
title: 快速开始
description: 使用 docloop 开展从方案草稿到稳定文档的闭环协作。
status: stable
kind: guide
---

1. 运行 `npx docloop new design/my-proposal --title "方案标题"` 在对应主题目录下创建草稿（`status: draft`）。
2. 启动 `pnpm dev` 在本地预览并在标题或 `:::ask` 旁直接批注反馈。
3. 运行 `npx docloop feedback` 查看待处理意见，处理完毕后运行 `npx docloop promote design/my-proposal` 原地升格为 `stable`（如需迁移目录再传 `--to <new-path>`）。
