# SlideCraft AI

基于 Anna App SDK 的 AI 演示文稿工具。输入需求后，通过 Anna AI 生成结构化页面；用户可预览、编辑、切换主题并导出可编辑 PPTX。

## 功能

- 左侧 AI 对话栏：首次发送主题生成演示文稿，后续发送指令修改现有页面。打开 App 时从空白聊天开始，不会自动跳到上一段；点击左上角箭头进入独立的历史页面，可按标题搜索、重命名并打开旧作品；列表可滚动。“新建”会保存当前对话并清空聊天、资料、画布和本次用量。受众、语言、页数和视觉主题在对话中说明；未指定时由 AI 根据内容决定。操作反馈以短暂提示显示。
- 可随时添加多份 PDF 论文、DOCX、PPTX 草稿、图片、TXT 或 Markdown 资料。新文件以原始字节上传至 Anna 文件服务；发送生成或修改指令时，通过 Anna `conversation.send` 的附件交给 AI 阅读，App 不再预先提取文字。每份资料可单独移除；账号历史保存文件引用，不保存带时效的下载链接。旧版历史中的文字摘录仍可使用，需要直接阅读原文件时请重新上传。
- 校验 AI 返回的 JSON，检测页数、标题、要点长度；失败后提示并允许手动重试。
- 六种排版：封面、要点、双栏、对比、流程、总结。可以逐页切换排版。
- 页面列表、实时预览；标题和要点可在画布上直接编辑。选中文字后可用画布上方的“编辑选中文字”，也可双击直接输入。新增文字会直接进入画布编辑。
- 画布工具栏可切换当前页排版、调整背景色、字体、字号、字色、加粗和图形填充色，并删除选中元素。
- 自由画布：拖动生成的文字或新增元素，拖右下角调整大小；添加、编辑、删除文字与矩形、圆角矩形、椭圆，上传并删除 PNG/JPEG 图片。位置、尺寸和样式写入导出的 PPTX。
- 三种主题：暖光、深海、暮紫。首次生成时 AI 根据要求选择主题，后续可在对话中要求切换主题，或主动套用模板。
- 模板库：提供 3 个内置模板；可选用模板生成新作品、套用到当前作品、把当前作品的版式与颜色、图形保存到本地模板库，并导入/导出 SlideCraft 模板 JSON。可导入基础 PPTX 文字框版式。对话里发送“帮我存进模板库”会直接保存当前版式，不调用 AI。
- 使用 PptxGenJS 在浏览器内导出由文本和形状组成的可编辑 PPTX。
- AI 修改对话：把当前页面元素摘要与附件交给 Anna AI，只接收受限的 JSON 修改操作，校验后更新页面。无附件时使用 `llm.complete`；有原文件附件时使用一次 `conversation.send`。支持在指定页面后插入新页、修改文字及其字体、字号、字色和加粗，增删文字与图形，切换排版、切换整体视觉主题及设置单页背景色。初次生成和后续插页没有预设页数范围；单次模型响应仍受输出 token 限制，过长内容需分批生成。每次发送会调用一次 AI；不自动调用或重试。点击“新建”可开始空白对话，旧对话及其资料可从历史记录恢复。

## 架构

schema 4 UI-only App，无 Executa、独立后端或服务器数据库。`bundle/` 为上传到 Anna 的静态资源。`file-source.mjs` 使用 Anna `upload` 和 `conversation` Host API 传送原文件；`source-extract.mjs` 仅保留旧版提取测试与历史兼容；`templates.mjs` 定义模板校验、保存、套用及导入；`session-store.mjs` 使用 Anna `storage` Host API 保存账号下的对话与作品；`presentation.mjs` 定义页面模型、校验、布局和导出；`app.js` 负责 Anna SDK 与交互。预览和导出共用布局类型及主题配置。`bundle/vendor/` 内含浏览器依赖，避免运行时请求外部 CDN。

## 本地运行

需要 Node.js 22+、npm、uv。Windows PowerShell 可使用 `npm.cmd`：

```powershell
npm.cmd install
npm.cmd test
npm.cmd run validate
.\node_modules\.bin\anna-app.cmd dev --mock-llm fixtures/replies.jsonl
```

打开 http://localhost:5180/。首次运行需下载官方 Python runtime。若账号目录不可写，可将 `UV_CACHE_DIR`、`UV_TOOL_DIR`、`UV_PYTHON_INSTALL_DIR` 指向工作区内目录。

Mock fixture 固定返回 5 页，用于免费检查页面渲染和交互；真实模型会按对话要求或资料内容选择页数。CLI 0.1.71 使用 `--mock-llm`，不是文档中的 `--llm mock`。
当前 CLI 的 Mock 匹配器不能按消息正文匹配；测试 fixture 用一条用户消息区分生成、两条用户消息区分对话修改。

## 额度策略

默认 Mock，真实 AI 调用须经用户确认。最多添加 8 份原文件，普通文件每份限 8 MB，可插入 PPT 的 PNG/JPEG 图片每份限 2 MB；上传使用 Anna 文件存储额度，发送指令才消耗 AI 额度。无附件的生成请求最多 4000 输出 token，关闭 thinking，不自动重试；附件路径由 Anna 会话 Agent 处理，其模型与工具用量取决于平台。页面加载、手动编辑、套用模板和导出均不调用 AI。每次会话记录请求数及平台返回的 token/CU 用量；会话流未提供的用量字段不推测。

## 测试状态与限制

- `npm test` 检查输出校验、六种布局、三种主题、背景和元素样式的 PPTX 内容、上传图片作为背景及普通图片写入 PPTX、浏览器 bundle 生成 Blob、原文件上传与会话附件请求、旧版资料文字提取、模板功能和对话历史存储。
- `anna-app validate --strict` 通过；Mock harness 已启动并加载静态资源。
- 用户已在 Anna staging 中手动完成真实模型生成，并反馈 AI 修改与预览可用；本次字体、颜色和图形改动通过自动化 PPTX 结构测试，尚需在 staging 中逐项人工检查编辑及下载效果。
- 新资料的文件解读交给 Anna 会话 Agent；它对扫描 PDF、复杂 Word 排版及 PPTX 图表的识别效果仍取决于 Anna 实际模型与文件工具，尚未用真实额度逐格式验证。通过“模板库”导入的 PPTX 仍只提取基础文字框版式。
- 模板保存于当前浏览器的 localStorage；换浏览器或清除站点数据会丢失，可用“导出”保存 JSON 备份。模板保存主题、排版、文字框位置/字号/字体/字色、背景色和自定义图形，不保存正文或自定义图片。导入外部 PPTX 时仅识别基础文字框的几何位置和字号，复杂母版、图片、形状和动画不保留。
- PptxGenJS 当前不支持写入幻灯片动画，因此本版没有动画编辑功能。浏览器与 PowerPoint 对字体的渲染可能仍有细微差异，尤其是设备缺少所选字体时。
- 对话和作品使用 Anna App 自身的 `storage`，不再写入浏览器 IndexedDB。首次启动会尝试把旧版浏览器历史迁入 Anna 存储，成功后移除旧数据库；迁移失败会提示，原数据保留。正式平台的存储由 Anna 账号持久化；本地 `anna-app dev` 默认只模拟当前窗口的 256 KB 状态，因此本地不能证明跨设备同步。存储失败会显示错误，不会默默改存本地。长文本在某些布局中可能溢出；尚无自动排版分页。
- 上传到聊天的 PNG/JPEG 可由 AI 选作背景或插入页面，也可在资料卡手动操作；预览与 PPTX 都保留图片。聊天历史只保存 Anna 文件引用，重新打开时通过 `upload.confirm` 下载图片，避免把 Base64 写入账号存储；此下载路径尚需在真实 Anna iframe 验证。画布工具直接插入的图片单张限 3 MB，仍随作品存储，可能触及存储上限。移动与缩放操作尚未在真实 Anna iframe 中逐项人工测试。

## 关联与发布

GitHub：<https://github.com/ZichuanW15/slidecraft-ai>。Anna staging App 为 `@zichuanw/slidecraft-ai`，名称 SlideCraft AI。CLI 提供 `apps list`、`apps push`、`apps cut`、`apps submit-review`。提交审核前需确认 bundle_ready 并在真实平台测试。凭证不得提交 Git。
