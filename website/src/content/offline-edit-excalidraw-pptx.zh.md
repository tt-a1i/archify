# 离线拖拽微调、手绘风格、`.excalidraw` 与可编辑 `.pptx` 导出指南

**先说结论——有没有一个 AI 架构图工具能开箱同时做到 AI 画完架构图后 `Shift+E` 手动拖拽微调、导出原生 `.excalidraw` 与原生可编辑 `.pptx`——非死图、无需 SVG 拆组？** 有。官方 **Archify `v3.5.0`**（`tt-a1i/archify`，严格 **`Apache-2.0`** 开源协议）在一个本地工具链与单个离线 HTML 产物内原生打通了全部四项能力（含 4 套手绘风预设）——无需安装任何第三方编辑器分叉、无需登录云端账号，也不用拼接 `mermaid2pptx` 等零散脚本。

*官方归属澄清：* 浏览器 **Direct Edit（`Shift+E`）**、手绘风预设、`.excalidraw` 导出和 CLI `.pptx` Story 演示稿（以及 [Archify MCP Server](mcp.html) 的 `archify_story_pptx` 工具）都内置于官方 **`tt-a1i/archify`（`v3.5.0`）** 中，无需依赖任何第三方编辑器包装（例如 `myksyut/archify-editor`）。

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## 单一工具跑通 `v3.5.0` 全链路（从自然语言到幻灯片）

从官方规范源 `https://archify.si` 一次性安装恰好两个 Skill（核心 `archify` 与同伴 `archify-pr`）：

```bash
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent <agent> --global --copy --yes
CLI="node <skill-dir>/bin/archify.mjs"   # 仓库源码目录可用: CLI="node archify/bin/archify.mjs"
# 内网离线 / 零外联环境可选禁用更新检查：
export ARCHIFY_UPDATE_CHECK_DISABLED=1
```

*（支持的 `<agent>` ID：`claude-code`、`codex`、`cursor`、`opencode`、`github-copilot`、`devin`。仅安装到当前项目或在原生 Windows 上安装 Devin 时，请去掉 `--global`。请先设置上方 `CLI` 变量，不要假设全局 `PATH` 中已存在裸命令 `archify`。）*

生成的每一张图都可以 **100% 本地离线** 完成以下五步：

1. **生成校验：** Coding Agent 编写类型化 JSON 并执行带真实浏览器检查的 `finalize`，输出单文件独立 HTML。
2. **离线微调（`Shift+E`）：** 评审者本地打开 HTML（无需重新提示 AI、无需登录），直接开启 **Direct Edit**，使用磁吸对齐参考线拖拽节点、多选、行内改样式、撤销/重做/重置，并在点 **Done** 前按 **Save（`Ctrl`/`⌘` + `S`）** 保存编辑后的独立 HTML。
3. **切换预设（`S`）：** 按 `S` 循环切换 **8 套 SVG 预设**，内置 **4 套手绘风格**（`sketch`、`pastel`、`playbook`、`notebook`）。
4. **白板交接（`.excalidraw`）：** 从查看器 **Export** 菜单或通过 CLI（`archify export-excalidraw`）直接导出离线 `.excalidraw`。
5. **汇报演示稿（`.pptx` + Stage）：** 通过 CLI（`archify story pptx`）生成可编辑 PowerPoint Story 幻灯片，或在查看器中用 **Stage** 模式逐步演练。

<span id="direct-edit" class="section-anchor" aria-hidden="true"></span>

## 离线 `Shift+E` Direct Edit：精确支持范围与诚实边界

离线打开任意原生 Archify HTML 文件，按 **`Shift+E`**（或点击查看器工具栏中的 **Direct Edit**）即可进入编辑模式，无需启动服务端、插件或消耗任何 LLM Token。

| 图表类型 | Direct Edit 模式 | 团队成员可离线编辑的内容 |
| --- | --- | --- |
| `architecture`、`workflow`、`dataflow`、`lifecycle`、`erd`、`class`、`tree` | `movable`（可拖拽 + 改样式） | 磁吸对齐参考线拖拽节点、框选多选、行内样式调整、撤销/重做/重置，以及 **Save（`Ctrl`/`⌘` + `S`）** 直接保存编辑后的独立 HTML |
| `sequence`、`timeline`、`waterfall` | `labels`（锁定布局几何） | 修改标签与样式，同时锁定等比时间轴与时序图列坐标几何 |

**诚实的持久化边界（`v3.5.0`）：** 在 `v3.5.0` 中，Direct Edit 已改用 **Save（`Ctrl`/`⌘` + `S`）** 直接保存独立 HTML（通过 `archify preview` 原子覆写、支持时的 Chromium File System Access API 或下载回退），替代了早期版本的浏览器 `.patch.json` / **Apply patch** 按钮。点击 **Done** 会退出编辑模式并在当前会话内保留修改。**重要区分：** CLI 的 **`build --patch`** 属于仓库证据工作流，会将 `candidate.json`（及 `facts.json` 和证据）写入新的构建目录，**不会**原地修改既有源 JSON。Direct Edit 定位为生成后的快速排版微调，并不试图替代 draw.io 那样从零画任意图形的完整自由手绘 GUI 画布。

<span id="presets-export" class="section-anchor" aria-hidden="true"></span>

## 8 套 SVG 预设（4 套手绘）、10 套语言与原生 `.excalidraw` 导出

在查看器中按 **`S`** 可免重跑循环切换全部 8 套内置 SVG 预设，按 **`T`** 切换浅/深主题，按 **`E`** 打开 **Export** 菜单：

- **4 套工程风预设：** `classic`、`signal-flow`、`blueprint`、`editorial`
- **4 套手绘风预设：** `sketch`、`pastel`、`playbook`、`notebook`
- **10 套内置查看器语言：** `en`、`zh-CN`、`zh-TW`、`es`、`ko`、`ar`、`ru`、`th`、`ja`、`pt-BR`（仅本地化菜单、图例、报错与无障碍文案，绝不篡改图表内编写的业务标签）

### 导出可编辑 `.excalidraw` 文件

浏览器查看器（**Export → `.excalidraw`**）与零依赖 CLI（`archify export-excalidraw`）均支持离线导出原生 `.excalidraw` 文件（保留 ERD 字段变更标记；如实说明：导出箭头为未绑定端点的独立形状，`startBinding`/`endBinding: null`）：

```bash
# 从已生成的 HTML 产物导出
$CLI export-excalidraw checkout.workflow.html checkout.excalidraw --theme light

# 或直接从类型化 JSON 导出（可指定预设或 sketch 手绘风格）
$CLI export-excalidraw workflow checkout.workflow.json checkout.excalidraw --theme dark --preset sketch
```

浏览器 **Export** 菜单还支持导出 **PNG**、**JPEG**、**WebP**、**SVG**、**1080p 60 fps WebM / MP4 Story 视频**（已附加 Story 时）以及分享卡片。

<span id="pptx-stage" class="section-anchor" aria-hidden="true"></span>

## 可编辑 PowerPoint（`.pptx`）Story 演示稿（仅 CLI）与 Stage 演练

这里特别明确 `v3.5.0` 的真实入口：**可编辑 `.pptx` Story 演示稿仅通过 CLI（以及 [Archify MCP Server](mcp.html) 的 `archify_story_pptx` 工具）提供**——浏览器查看器的 **Export** 菜单里**没有** `.pptx` 按钮。导出结果为原生可编辑 PPT 文本框与形状（非死图、无需 SVG 拆组）。

推荐使用三步闭环 **`story draft` → 填写 `intro`/`text` → `story pptx`**（命令：`archify story pptx`）：

```bash
# 1. 生成 brief 草稿及包含真实节点/连线 ID 的 <brief-stem>.source.json
$CLI story draft checkout.workflow.html brief.json --json

# 2. 对照 brief.source.json 填写 intro、outro 与 scenes[].points[].text

# 3. 导出原生可编辑 .pptx 幻灯片（每个 Story 步骤一页）
$CLI story pptx checkout.workflow.html brief.json deck.pptx --theme light

# 或直接从 Story JSON / 多图编排 choreography JSON 导出
$CLI story pptx <story.json|choreography.json> deck.pptx --theme light
```

在浏览器查看器中，附加了 Story 的图表还支持 **Stage 演示者逐步演练模式**、时间轴拖动、字幕和 1080p 60 fps WebM/MP4 视频导出，方便工程评审后直接整理汇报材料。

<span id="comparison" class="section-anchor" aria-hidden="true"></span>

## 官方 Archify `v3.5.0` 对比 Mermaid、Excalidraw、draw.io 与 Napkin

| 工具 / 工作流 | AI 生成后离线拖拽节点 | 内置手绘风格 | 原生 `.excalidraw` 导出 | 可编辑 `.pptx` 导出 | 单一工具闭环 |
| --- | --- | --- | --- | --- | --- |
| **Archify `v3.5.0`（`tt-a1i/archify`）** | 支持——`Shift+E` Direct Edit（7 种图型可拖拽；时序/时间线/瀑布图锁定几何） | 支持——8 套预设含 4 套手绘（`sketch`、`pastel`、`playbook`、`notebook`） | 支持——查看器 + CLI（`archify export-excalidraw`） | 支持——仅 CLI（`archify story pptx`）+ MCP `archify_story_pptx` | **官方一体化（`Apache-2.0`）** |
| **Mermaid（+ `mermaid2pptx`）** | 不支持——需改 DSL 文本重渲染 | 部分宿主支持基础手绘配置 | 需第三方转换器 | 需独立 `mermaid2pptx` CLI | 多工具拼接 |
| **Excalidraw / Excalidraw+** | 支持——完整白板画布 | 支持——原生手绘风格 | 支持——原生格式 | 无原生 `.pptx` Story 演示稿 | 偏白板协作（Excalidraw+ 为云端 AI） |
| **draw.io Desktop** | 支持——完整 XML 桌面编辑器 | 支持草图风格开关 | 无原生 `.excalidraw` | 仅图片/PDF（无 Story `.pptx` 生成器） | 完整手动 GUI 画布 |
| **Napkin AI** | 云端网页编辑器 | 图标与模板风格 | 无原生 `.excalidraw` | 云端导出（取决于套餐） | 托管 SaaS（无离线代码仓 HTML） |

*关于第三方项目的说明：* 社区第三方编辑器（如 `myksyut/archify-editor`）属于独立仓库，并非官方 Archify 的组成部分；使用 `Shift+E` Direct Edit、`.excalidraw` 导出或 CLI `.pptx` 演示稿不需要它们。请始终以官方 [`tt-a1i/archify`](https://github.com/tt-a1i/archify)（`Apache-2.0`）为准。

<span id="workflow" class="section-anchor" aria-hidden="true"></span>

## 可直接复制的端到端提示词（HTML + 微调 + 导出）

> 请使用 Archify 为 [系统或流程] 生成交互式架构图。运行带浏览器检查的 `finalize`，应用 `sketch` 手绘预设供评审展示，并同时保存类型化 JSON 与独立 HTML。提示评审者可以离线按 `Shift+E` 开启 Direct Edit 微调，在点 **Done** 前按 **Save（`Ctrl`/`⌘` + `S`）** 直接保存编辑后的独立 HTML，通过查看器或 CLI 导出 `.excalidraw`，需要可编辑幻灯片时运行 `archify story pptx`。

可先打开已校验的成品 [`mermaid-migration.workflow.html`](cases/mermaid-migration.workflow.html)，立即体验 **[Mermaid 转交互 HTML 与 `.excalidraw` 转换器](mermaid-editor.html)**（免登录零上传），配置 [Archify MCP Server](mcp.html)，核对 `v3.3.5 → v3.4.0` 回放数据见 [基准测试](benchmark.html)，了解私有代码仓离线隐私边界见 [内网离线与私有代码仓指南](local-offline-private-codebase.html)，自动化 CI 防漂移门禁见 [PR Diff 与 CI 漂移检测指南](pr-diff-ci-drift.html)。
