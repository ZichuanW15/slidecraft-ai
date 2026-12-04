# SlideCraft AI

基于 Anna App SDK 的 AI 演示文稿工具。当前第一阶段实现：输入需求、Mock AI 生成结构化 JSON、校验、页面预览。

## 功能与限制

支持主题、受众、页数、语言和风格输入；仅点击生成时调用 AI。显示加载与错误状态，可手动重试；显示本次会话请求数及已返回的 token/CU 用量。Mock fixture 固定为 5 页，不随输入变化。

尚未完成手动编辑、多模板排版、主题切换、可编辑 PPTX 导出、真实 staging 测试与发布。

## 架构

schema 4 UI-only App，无 Executa、独立后端或数据库。`bundle/` 为静态资源。AI 只负责内容；本地代码校验 JSON 并安全呈现文本。后续预览与 PPTX 导出将共用页面模型。

## 运行与测试

需要 Node.js 22+、npm、uv。Windows PowerShell 可使用 `npm.cmd` 避免脚本执行限制：

```powershell
npm.cmd install
.\node_modules\.bin\anna-app.cmd doctor
.\node_modules\.bin\anna-app.cmd validate --strict
.\node_modules\.bin\anna-app.cmd dev --mock-llm fixtures/replies.jsonl
```

打开 http://localhost:5180/。首次运行需下载官方 Python runtime。若账号目录不可写，可把 `UV_CACHE_DIR`、`UV_TOOL_DIR`、`UV_PYTHON_INSTALL_DIR` 指向工作区内目录。

## 额度策略

默认 Mock；实际 CLI 0.1.71 使用 `--mock-llm`，不是文档中的 `--llm mock`。每次请求最大 1800 输出 token，关闭 thinking，不自动重试。页面加载和预览不调用 AI。真实调用须经用户确认。

## 验证记录

- `validate --strict` 通过。
- Mock harness 显示 `llm bridge mock`；dashboard 和 bundle HTTP 返回 200。
- 浏览器交互因访问端不可用尚未验证；真实 staging 未测试。

## 关联与发布

GitHub：<https://github.com/ZichuanW15/slidecraft-ai>。远端 Anna App 原名 `ppt helper`、slug `my-app-helper`；关联前需确认现状，避免重复创建。CLI 提供 `apps list`、`apps rename-slug`、`apps push`、`apps cut`、`apps submit-review`。发布前需登录 staging、确认 bundle_ready 并完成实际平台测试。凭证不得提交 Git。
