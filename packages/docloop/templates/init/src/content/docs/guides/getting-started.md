---
title: 快速开始
description: 使用 docloop 开展从方案草稿到稳定文档的闭环协作。
status: stable
kind: guide
---

1. 运行 `npx docloop new my-proposal --title "方案标题"` 创建草稿。
2. 启动 `pnpm dev` 在本地预览并在标题或 `:::ask` 旁直接批注反馈。
3. 运行 `npx docloop feedback` 查看待处理意见，处理完毕后运行 `npx docloop promote drafts/my-proposal --to design/my-proposal`。
