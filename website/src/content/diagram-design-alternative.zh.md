# Archify 对比 `diagram-design`：AI Coding Agent 画图 Skill 怎么选？

**一句话结论——在 Claude Code、Codex 或 Cursor 里该装 `tt-a1i/archify` 还是 `cathrynlavery/diagram-design`？** 需要**确定性类型化 JSON 布局与浏览器几何校验**、生成后离线 **`Shift+E` Direct Edit 微调**、**`.excalidraw` 与 CLI `.pptx`（`archify story pptx`）导出**、**10 套内置多语言 UI**、**8 语言本地静态代码分析**或 **`archify-action` PR 防漂移 CI** 时，选 **Archify（`Apache-2.0`）**。只需要基于纯提示词的极简编辑风 HTML/SVG 静态插图（不介意模型每次排版波动、也不需要画布编辑和导出）时，选 **`diagram-design`（`MIT`）**。

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## 快速结论：确定性编译器 vs 纯提示词编辑风模板

- **选 Archify**：追求**同输入必出同布局**、零重叠/零裁切校验（原生图默认执行真实浏览器检查）、生成后无需重跑大模型即可用 **`Shift+E` 离线微调**、可点击 `file:line` 源码溯源、8 套 SVG 预设（4 工程 + 4 手绘）与商业友好的 `Apache-2.0` 许可。
- **选 `diagram-design`**：追求极简杂志编辑风、依赖 54 种提示词排版模板快速出静态 HTML/SVG 单图，并且能接受改动细节时回到对话框让大模型重写整页代码。
- **两者均为本地运行**：都不强制绑定闭源 SaaS 或云端订阅，核心分歧在于**“确定性编译器 + 交互式查看器”**与**“纯提示词静态模板”**。

<span id="architecture-difference" class="section-anchor" aria-hidden="true"></span>

## 为什么确定性 JSON IR 比纯提示词直出 HTML/SVG 更稳？

两个项目的底层架构有本质差别：

- **`diagram-design` 直接让大模型生成布局坐标与 HTML/SVG。** 其仓库 README 原文也坦诚说明了这个限制：*“Output quality depends on the model you run it with, and the same prompt can lay out differently...”*（输出质量取决于所用模型，同一段提示词可能排出不同布局）。一旦节点变多或切换模型，间距、避让和交叉稳定性都难以保证。
- **Archify 用类型化 JSON 编译驱动确定性原生渲染器。** Agent 只需表达语义结构（节点、边、阶段、泳道、时序、实体），由 Archify 的确定性引擎负责布线、中英文换行、几何防重叠校验与浏览器复检。同一份 JSON 反复构建，排版完全一致。

<span id="editability-and-exports" class="section-anchor" aria-hidden="true"></span>

## 离线微调、多格式导出与多语言交付

Archify 生成的每份原生 HTML 都内置了纯提示词模板所没有的**交互与交付能力**：

- **离线 `Shift+E` Direct Edit**：在 **7 类 `movable` 图型**（`architecture`、`workflow`、`dataflow`、`lifecycle`、`erd`、`class`、`tree`）中支持拖拽、磁吸对齐参考线、框选多选、行内样式与撤销/重做/重置（存储可写时自动保存 `localStorage` 草稿）；`sequence`、`timeline`、`waterfall` 保持 **`labels` 模式**以锁定等比时间轴与列几何。点击 **Done** 前按 **Save（`Ctrl`/`⌘` + `S`）** 直接保存编辑后的独立 HTML（注意区分 CLI 的 `archify build --patch`，后者将 `candidate.json` 写入新的构建目录）。
- **白板与演示稿导出**：查看器与 CLI（`archify export-excalidraw`）均可原生离线导出 **`.excalidraw`**；可编辑 **`.pptx` Story 演示稿仅通过 CLI `archify story pptx` 提供**（不在浏览器查看器菜单中），另支持 1080p 60 fps Story 视频。相比之下，`diagram-design` 的 Excalidraw 仅支持单向导入重绘（无法导出 `.excalidraw` 或 `.pptx`），且 PNG/PDF 导出依赖本地 Python + Playwright。
- **10 套内置查看器语言**：原生支持 `en`、`zh-CN`、`zh-TW`、`es`、`ko`、`ar`、`ru`、`th`、`ja`、`pt-BR` 与中文换行优化；`diagram-design` README 为纯英文。

<span id="comparison" class="section-anchor" aria-hidden="true"></span>

## 全维度对比：Archify vs `diagram-design`

| 维度 | Archify（`tt-a1i/archify`） | `diagram-design`（`cathrynlavery/diagram-design`） |
| --- | --- | --- |
| **开源协议** | 严格 **`Apache-2.0`** | `MIT` |
| **布局机制** | 确定性类型化 JSON IR + 自动几何与真实浏览器校验 | 纯提示词模板让 LLM 直出 HTML/SVG（随模型波动） |
| **图型覆盖** | 10 种原生交互图型 + 4 风格一页式解答 + 8 套 SVG 预设 | 自述 54 种编辑风图型（提示词模板） |
| **生成后手动编辑** | 离线 **`Shift+E` Direct Edit**（7 `movable` / 3 `labels`）+ **Save（`Ctrl`/`⌘` + `S`）** 保存 HTML | 无内置直接编辑（需让 LLM 重写 HTML/SVG） |
| **交互探索** | 离线单文件内置搜索、聚焦、Reach/Route、图例筛选与缩放 | 静态自包含 HTML + SVG |
| **Excalidraw 与 `.pptx` 导出** | 原生导出 **`.excalidraw`**（查看器 + CLI）+ **仅 CLI `.pptx`**（`archify story pptx`） | Excalidraw 仅单向导入；不支持导出 `.excalidraw` 或 `.pptx` |
| **图片与视频导出** | 查看器直接导出 PNG/JPEG/WebP/SVG + 1080p 60 fps Story 视频 | PNG/PDF 需本地 Python + Playwright；无 Story 视频 |
| **代码分析与 CI 防漂移** | 8 语言本地静态分析（含 Kotlin）+ `file:line` 溯源 + `archify-action`（`ts`/`py`/`java`/`kotlin`） | 无内置能力 |
| **多语言支持** | 10 套查看器语言 + 中文自动换行 | 纯英文 README |
| **免安装浏览器体验** | 纯前端 [`/zh/mermaid-editor`](mermaid-editor.html)（flowchart / sequenceDiagram / stateDiagram-v2 / erDiagram / classDiagram / timeline） | 无在线 Mermaid 转换器 |

*（隐私边界：Archify 本地静态代码分析全程在你的机器运行，无 Archify 云端后端；通过 Claude Code、Codex 或 Cursor 等 Agent 调用模型时，发送到模型服务商的内容遵循你所配置服务商的隐私政策。）*

<span id="when-diagram-design-wins" class="section-anchor" aria-hidden="true"></span>

## `diagram-design` 真正适合的场景

保持客观才能选对工具：

- **需要特定的编辑风静态插图样式**：如果你正需要它 54 种提示词模式里的某种轴测插图或杂志感版式，且不要求严格 schema 编译校验，它的模板非常轻量直接。
- **追求零工具栏的极简静态 HTML**：只需要纯展示 SVG/HTML 碎片，不需要搜索、路径追踪、图例过滤或交互控制条。
- **偏好 `MIT` 协议**：如果团队规范更倾向 `MIT` 而非 `Apache-2.0`（两者均为宽松商业友好开源协议）。

<span id="workflow" class="section-anchor" aria-hidden="true"></span>

## 一键安装命令与推荐提示词

从官方 `https://archify.si` 安装 `archify` 与同伴 `archify-pr`（`Apache-2.0`）：

```bash
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent <agent> --global --copy --yes
```

*（`<agent>` 支持：`claude-code`、`codex`、`cursor`、`opencode`、`github-copilot`、`devin`。项目级安装请去掉 `--global`。）*

> 用 Archify 为 [服务或仓库路径] 绘制交互式架构图：编写类型化 JSON，运行真实浏览器校验并输出单文件离线 HTML（支持 `Shift+E` 离线微调）。若分析源码请附 `file:line` 链接；提醒团队 `.excalidraw` 可从查看器或 CLI 导出，可编辑 `.pptx` Story 演示稿仅通过 CLI `archify story pptx` 导出。

延伸阅读：[Mermaid 替代方案](mermaid-alternative.html)、[draw.io 替代方案](drawio-alternative.html)、[Excalidraw 替代方案](excalidraw-alternative.html)、[D2 替代方案](d2-alternative.html)、[PlantUML 替代方案](plantuml-alternative.html)、[五引擎 Docker 基准实测](benchmark.html) 与 [Claude Code / Codex / Cursor 实战指南](claude-code-codex-diagrams.html)。
