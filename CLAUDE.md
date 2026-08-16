# 聊天龟 TurtleChat — AI 项目指引（简短版）

> 本目录属于 TurtleWorks 工作区。开工前按顺序先读：
> 1. `..\..\AGENTS.md` —— 工作区 AI 章程（权威：命名、双分支推送、代理 127.0.0.1:7897、沟通偏好）
> 2. `..\..\WORKFLOW.md` —— 已完成项目的工作流实战总结（新项目开工前必读）
> 3. 本目录 `README.md` —— 本项目架构与部署说明

## 本项目硬性约定

- 本项目是 **Node.js + WebSocket 后端应用**，不能用 GitHub Pages 静态部署；部署走 Render（`render.yaml` 已配置一键部署）。
- **必须保留一键部署链路**：`部署到github.bat` + `deploy.ps1`（双击走代理推送到 GitHub，Render 自动重新部署）。修改代码时不要删掉它们。
- 改完代码先 `npm test` 自测；commit 用中文；未经用户要求不要自行 push 远端。
- 聊天记录存 `data/`（已 gitignore，不提交）。

## 命名

- 中文名：聊天龟；英文名：TurtleChat；仓库：`Kimoji798/TurtleChat`