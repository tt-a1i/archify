# AI Agent 画图的 Excalidraw 替代与协作方案（Archify vs Excalidraw MCP）

**简短结论——AI Coding Agent 应该直接生成原生 Excalidraw JSON 吗？** 对于复杂的软件架构图，通常不推荐。大模型直接猜测像素坐标生成 Excalidraw JSON，极易出现文字溢出、标签重叠、箭头错位与回边跑偏。官方 **Archify（`tt-a1i/archify`，严格 `Apache-2.0`）** 先用**确定性布线与真实浏览器校验**把布局排干净，再提供 **4 套手绘风格预设**（`sketch`、`pastel`、`playbook`、`notebook`）和 **一键原生 `.excalidraw` 导出**（查看器 + CLI），让两者完美接力；而多人实时头脑风暴白板，**Excalidraw** 依然是首选。

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## 快速选型结论：先确定性排布，再无缝交接给白板

- **先用 Archify 生成：** 当 Agent 从需求、Mermaid 或代码库生成系统架构图、重试流程图、时序图或 ERD，要求零重叠、逻辑严谨，同时又想要手绘汇报质感时。
- **需要团队共创时导出 `.excalidraw`：** 在 Archify 查看器里点击 **Export → `.excalidraw`**（或运行 `archify export-excalidraw`），就能把排好版的图原样送进 Excalidraw 继续涂改，并保留 ERD 字段变更标记。
- **直接用 Excalidraw / Excalidraw MCP：** 用于多人实时连线讨论、便利贴头脑风暴、UI 草图或快速手绘草稿。

<span id="raw-json-drift" class="section-anchor" aria-hidden="true"></span>

## 为什么大模型直出 Excalidraw JSON 容易重叠跑偏？

`.excalidraw` 文件底层存储的是带绝对像素坐标（`x`、`y`、`width`、`height`、路径点数组）的白板元素。让大模型直接手写或经由 Excalidraw MCP 拼装这些坐标时，常见问题有四个：

1. **缺乏真实文字宽度测量：** 模型靠经验估算字宽，遇到中文、长英文标识符或带标签连线时极易溢出方框或互相遮挡。
2. **回边与连线极其脆弱：** 只要多加一个节点或重试回路，就必须重算大量绝对坐标，导致交叉穿线与箭头脱节。
3. **缺少交付前几何校验：** 没有确定性布局求解器与浏览器渲染验收，裁切和重叠会直接进入白板。
4. **修改成本高：** 每次小改都要让大模型重新吐出庞大的坐标 JSON，而不是维护简洁的拓扑结构。

Archify 倒转了这个流程：Agent 只负责产出**类型化语义 JSON**（节点、分组、有向边、`file:line` 源码引用），由**确定性引擎**自动完成摆放、标签避让和布线，再由 **`finalize`** 在真实浏览器中验证后交付。

<span id="sketch-and-export" class="section-anchor" aria-hidden="true"></span>

## 4 套手绘风格预设 + 一键原生 `.excalidraw` 导出

很多团队打开 Excalidraw，其实只是想要轻松、亲和的手绘评审风格。在 Archify 生成的离线 HTML 查看器里，只需按 **`S`** 键即可即时切换 **8 套内置 SVG 预设**，无需重新生成：

- **4 套手绘预设：** `sketch`、`pastel`、`playbook`、`notebook`
- **4 套工程预设：** `classic`、`signal-flow`、`blueprint`、`editorial`

当确实需要在 Excalidraw 中继续自由编辑时，可通过查看器 **Export → `.excalidraw`** 或离线 CLI 导出原生 `.excalidraw` 文件（保留 ERD 字段变更标记；如实说明：导出箭头为未绑定端点的独立形状，`startBinding`/`endBinding: null`）：

```bash
# 从已生成的 HTML 导出
archify export-excalidraw checkout.workflow.html checkout.excalidraw --theme light

# 或直接从类型化 JSON 导出，并指定手绘预设
archify export-excalidraw workflow checkout.workflow.json checkout.excalidraw --theme dark --preset sketch
```

如果只是想在 HTML 内做轻量排版微调，按 **`Shift+E`** 即可开启离线 **Direct Edit**：7 类图型（`architecture`、`workflow`、`dataflow`、`lifecycle`、`erd`、`class`、`tree`）支持 `movable` 磁吸拖拽；3 类图型（`sequence`、`timeline`、`waterfall`）保持 `labels` 模式锁定列与时间轴比例。每次编辑提交时会在浏览器 `localStorage` 可写的前提下尝试保存草稿（存储失败时不会提示）；点击 **Done** 前请先按 **Save（`Ctrl`/`⌘` + `S`）** 直接保存编辑后的独立 HTML（仅点击 **Done** 只在当前会话保留修改且不覆写磁盘文件）。需要可编辑演示稿时，运行 **`archify story pptx`** *（仅 CLI 提供，不在浏览器查看器菜单中）*。

<span id="comparison" class="section-anchor" aria-hidden="true"></span>

## Archify vs Excalidraw vs Excalidraw MCP 对比

| 对比维度 | Archify（`tt-a1i/archify`，`Apache-2.0`） | Excalidraw / Excalidraw+ | Excalidraw MCP（直出 JSON） |
| --- | --- | --- | --- |
| **复杂流程排版准确度** | 确定性布局 + 真实浏览器校验 | 人工手工摆放 | 大模型猜测 `x,y` 坐标（易重叠跑偏） |
| **手绘视觉风格** | 内置 4 套手绘预设（`sketch`、`pastel`、`playbook`、`notebook`） | 原生手绘白板风格 | 原生手绘白板风格 |
| **格式互通性** | 一键导出原生 `.excalidraw`（查看器 + CLI），保留 ERD 标记 | 原生 `.excalidraw` | 原生 `.excalidraw` |
| **生成后离线微调** | `Shift+E` Direct Edit（7 类可移、3 类锁几何）+ **Save（`Ctrl`/`⌘` + `S`）** 保存 HTML + `localStorage` 草稿 | 完整自由白板编辑 | 打开 Excalidraw 画布编辑 |
| **多人实时白板协作** | 无（基于文件与 Git 分享） | **支持实时多人共创** | 取决于宿主白板房间 |
| **代码分析与 CI 防漂移** | 8 语言本地静态分析 + `file:line` 溯源 + `archify-action`（`ts`、`py`、`java`、`kotlin`） | 原生无 | 原生无 |
| **可编辑 `.pptx` 演示稿** | 支持（仅 CLI：`archify story pptx`） | 原生无 Story `.pptx` | 原生无 Story `.pptx` |

<span id="when-excalidraw-wins" class="section-anchor" aria-hidden="true"></span>

## Excalidraw 依然明显占优的场景

以下场景请直接使用 **Excalidraw** 或 **Excalidraw+**：

- **多人实时头脑风暴：** 多名工程师在评审会或复盘会上同时拉框、贴便利贴、画草图箭头。
- **非结构化灵感速写：** 没有固定拓扑 schema 的界面线框图、思维导图或临时会议涂鸦。
- **个人知识库内嵌白板：** 如 Obsidian Excalidraw 插件，需要将手绘笔记直接嵌进双链笔记。

因为 Archify 原生支持导出 **`.excalidraw`**，你完全不必二选一：让 Archify 先用确定性引擎把复杂系统图排准，再把导出的 `.excalidraw` 放进白板房间开启多人讨论。

<span id="workflow" class="section-anchor" aria-hidden="true"></span>

## 可复制提示词：零重叠生成并导出 `.excalidraw`

从官方 `https://archify.si` 安装 `archify` 与 `archify-pr`（严格 `Apache-2.0`）：

```bash
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent <agent> --global --copy --yes
```

> 请使用 Archify 为当前仓库/文档绘制 [系统或流程] 架构图。执行 `finalize` 真实浏览器校验确保零重叠，切换到 `sketch` 手绘预设，并同时交付离线 HTML 与通过 `archify export-excalidraw` 导出的原生 `.excalidraw` 文件，方便团队在白板上继续讨论。

延伸阅读：体验免安装 **[Mermaid 转交互 HTML 与 `.excalidraw` 转换器](mermaid-editor.html)**（免登录零上传）、[draw.io 替代方案](drawio-alternative.html)、[从任意代码库本地生成架构图](codebase-architecture-diagram.html)、[离线编辑、`.excalidraw` 与 `.pptx` 导出指南](offline-edit-excalidraw-pptx.html)，或查看 [工具对比总览](compare.html)。
