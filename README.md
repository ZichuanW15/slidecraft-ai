# SlideCraft AI

基于 Anna App SDK 的 AI 演示文稿工具。输入需求后，通过 Anna `llm.complete` 生成结构化页面；用户可预览、编辑、切换主题并导出可编辑 PPTX。

## 功能

- 左侧常驻 AI 对话栏：首次发送主题生成演示文稿，后续发送指令修改现有页面。受众、页数（2–12）、语言和视觉主题在“演示设置”中调整。
- 可随时添加多份 PDF 论文、DOCX、PPTX 草稿、TXT 或 Markdown 资料。浏览器本地提取文字，每份资料可单独检查、修改、移除；发送生成或修改指令时，才把资料摘录随指令发送给 Anna AI。文件不上传到独立后端。
- 校验 AI 返回的 JSON，检测页数、标题、要点长度；失败后提示并允许手动重试。
- 六种排版：封面、要点、双栏、对比、流程、总结。可以逐页切换排版。
- 页面列表、实时预览；标题和要点可在画布上直接编辑。选中文字后可用画布上方的“编辑选中文字”，也可双击直接输入。新增文字会直接进入画布编辑。
- 画布工具栏提供当前页排版切换、选中文字字号和删除选中元素；不再显示重复的页面编辑表单。
- 自由画布：拖动生成的文字或新增元素，拖右下角调整大小；添加、编辑、删除文字，上传并删除 PNG/JPEG 图片。位置和尺寸写入导出的 PPTX。
- 三种主题：暖光、深海、暮紫。主题切换不调用 AI。
- 模板库：提供 3 个内置模板；可选用模板生成新作品、套用到当前作品、把当前作品的版式保存到本地模板库，并导入/导出 SlideCraft 模板 JSON。可导入基础 PPTX 文字框版式。对话里发送“帮我存进模板库”会直接保存当前版式，不调用 AI。
- 使用 PptxGenJS 在浏览器内导出由文本和形状组成的可编辑 PPTX。
- AI 修改对话：把当前页面元素摘要和已添加的资料摘录发给 Anna `llm.complete`，只接收受限的 JSON 修改操作，校验后更新页面。每次发送会调用一次 AI；不自动调用或重试。点击“新建”可开始下一份演示文稿，并保留已添加的资料。

## 架构

schema 4 UI-only App，无 Executa、独立后端或数据库。`bundle/` 为上传到 Anna 的静态资源。`source-extract.mjs` 使用本地打包的 PDF.js 和 JSZip 提取资料文字；`templates.mjs` 定义模板校验、保存、套用及导入；`presentation.mjs` 定义页面模型、校验、布局和导出；`app.js` 负责 Anna SDK 与交互。预览和导出共用布局类型及主题配置。`bundle/vendor/` 内含浏览器依赖，避免运行时请求外部 CDN。

## 本地运行

需要 Node.js 22+、npm、uv。Windows PowerShell 可使用 `npm.cmd`：

```powershell
npm.cmd install
npm.cmd test
npm.cmd run validate
.\node_modules\.bin\anna-app.cmd dev --mock-llm fixtures/replies.jsonl
```

打开 http://localhost:5180/。首次运行需下载官方 Python runtime。若账号目录不可写，可将 `UV_CACHE_DIR`、`UV_TOOL_DIR`、`UV_PYTHON_INSTALL_DIR` 指向工作区内目录。

Mock fixture 固定返回 5 页，因此本地 Mock 测试时页数设为 **5**。CLI 0.1.71 使用 `--mock-llm`，不是文档中的 `--llm mock`。
当前 CLI 的 Mock 匹配器不能按消息正文匹配；测试 fixture 用一条用户消息区分生成、两条用户消息区分对话修改。

## 额度策略

默认 Mock，真实 AI 调用须经用户确认。资料解析不调用 AI；最多添加 8 份，每份限 8 MB、最多提取 16000 字，PDF 最多处理前 40 页，PPTX 最多处理前 60 页。每次 AI 请求最多发送 16000 字资料内容，超过时在各资料间分配字数并截取，界面显示总字数。生成请求最多 2400 输出 token，关闭 thinking，不自动重试；页面加载、编辑、主题切换和导出均不调用 AI。界面显示本次会话请求数，以及成功响应提供的 token/CU 用量。

## 测试状态与限制

- `npm test` 检查输出校验、六种布局、三种主题的 PPTX 内容、浏览器 bundle 生成 Blob、PDF/DOCX/PPTX 的文字提取、多资料提示词的字数分配，以及模板保存、套用和基础 PPTX 模板导入。
- `anna-app validate --strict` 通过；Mock harness 已启动并加载静态资源。
- 旧版分离的生成表单和悬浮对话框曾在本地 Anna Mock harness 中完成生成、修改封面标题的操作，用量为 0 CU。新版统一左侧对话栏、文件上传和模板库尚未做浏览器交互复测；Anna staging 真实 AI 和 iframe 下载也未验证。
- 扫描版 PDF 没有可提取文字时会报错；本版不做 OCR。作为“资料”添加的 PPTX 草稿只提取文字；通过“模板库”导入的 PPTX 则提取基础文字框版式。
- 模板保存于当前浏览器的 localStorage；换浏览器或清除站点数据会丢失，可用“导出”保存 JSON 备份。模板只保存主题、排版及文字框位置/字号，不保存正文或自定义图片。导入 PPTX 时仅识别基础文字框的几何位置和字号，复杂母版、图片、形状和动画不保留。
- 页面内容只在当前会话内存中，刷新会丢失。长文本在某些布局中可能溢出；尚无自动排版分页。
- 图片只在当前浏览器内存中处理，单张限 3 MB。移动与缩放操作尚未在真实 Anna iframe 中逐项人工测试。

## 关联与发布

GitHub：<https://github.com/ZichuanW15/slidecraft-ai>。远端 Anna App 的当前 name/slug 待确认；关联前需避免重复创建。CLI 提供 `apps list`、`apps rename-slug`、`apps push`、`apps cut`、`apps submit-review`。发布前需登录 staging、确认 bundle_ready 并在真实平台测试。凭证不得提交 Git。
