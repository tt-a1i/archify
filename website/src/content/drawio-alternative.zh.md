# AI Agent 画图的 draw.io 替代方案（Archify vs draw.io / `drawio-skill`）

**简短结论——是不是只有 draw.io 生成的架构图才能编辑？** 不是。官方 **Archify（`tt-a1i/archify`，严格 `Apache-2.0` 协议）** 输出的每份单文件离线 HTML 都内置 **`Shift+E` Direct Edit 直接编辑**（7 类图型支持拖拽移动、3 类时间轴/时序图锁定几何仅改标签）、**点击 `Done` 前按 `Save`（`Ctrl`/`⌘` + `S`）直接保存编辑后的独立 HTML**、**浏览器存储可用时按次编辑写入 `localStorage` 草稿**，以及 **原生 `.excalidraw` 导出**，并自带确定性布线与源码防漂移校验。只有当团队需要 Visio 式自由手动画布或长期维护 `.drawio` XML 源文件时，**draw.io**（`diagrams.net`）或 **`drawio-skill`** 才更合适。

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## 快速选型结论：什么时候换到 Archify，什么时候留用 draw.io

- **选 Archify：** 由 Claude Code、Codex、Cursor 等 Agent 从需求、Mermaid 或真实代码仓生成图表，需要**确定性布线与真实浏览器校验**、**离线 `Shift+E` 拖拽微调**、**`Save`（`Ctrl`/`⌘` + `S`）直接保存独立 HTML**、**`.excalidraw` 白板导出**、**CLI 导出可编辑 `.pptx`（`archify story pptx`）**，以及 **`archify-action` CI 防漂移门禁**。
- **选 draw.io（`diagrams.net`）或 `drawio-skill`：** 团队需要从空白画布手工搭建 Visio 风格图表、依赖海量云厂商/BPMN/网络拓扑图标库，或者仓库与 Confluence 流程早已将 `.drawio` XML 作为唯一数据源。
- **更稳的组合用法：** 先用 Archify 从代码或文本生成结构清晰、无重叠且带源码溯源的交互 HTML，审阅人离线按 `Shift+E` 做局部排版微调；只有需要从零自由拼图的场景才打开 draw.io。

<span id="editability-myth" class="section-anchor" aria-hidden="true"></span>

## 打破“只有 draw.io 可编辑”的误区

不少对比文章误以为非 draw.io 的 Agent 绘图工具只能产出“死图 SVG”，想挪动一个方框都必须重新让大模型跑一遍。在 Archify 中，**每个生成的原生 HTML 都内置免登录、免服务端的离线 Direct Edit 模式**：直接按 **`Shift+E`**（或点击查看器工具栏的 **Direct Edit**）即可开始编辑。

| 图型分组 | Direct Edit 模式 | 审阅人离线可改内容 |
| --- | --- | --- |
| `architecture`、`workflow`、`dataflow`、`lifecycle`、`erd`、`class`、`tree`（共 7 类） | `movable` | 拖拽移动节点（带磁吸对齐参考线）、框选多选、行内改字与改样式、撤销/重做/重置，以及 **Save（`Ctrl`/`⌘` + `S`）** 直接保存编辑后的独立 HTML |
| `sequence`、`timeline`、`waterfall`（共 3 类） | `labels` | 行内标签与样式微调，同时锁定等比例时间轴与时序列几何，避免破坏时序语义 |

更重要的是，**Direct Edit 不会悄悄覆盖磁盘上的类型化 JSON 源文件**：每次编辑提交时都会尝试写入浏览器 **`localStorage` 草稿**；点击 **Done** 前请先按 **Save（`Ctrl`/`⌘` + `S`）** 直接持久化编辑后的独立 HTML（`archify preview` 中直接覆写、支持浏览器中直接写回文件，或回退下载 `.html`）。仅点击 **Done** 只在当前浏览器会话内保留修改且不会覆写磁盘文件。由于 `localStorage` 草稿在存储被拒绝或已满时不会弹窗提醒，且取消文件选择器或写入失败时不会落盘，**请在点 Done 前按 Save（`Ctrl`/`⌘` + `S`）并确认保存成功后再关闭页面**。草稿写入成功时，下次重新打开图表会自动提示恢复或丢弃。

<span id="patch-roundtrip" class="section-anchor" aria-hidden="true"></span>

## 保存编辑后的 HTML（`Ctrl`/`⌘` + `S`）、`.excalidraw` 与 CLI `.pptx` 导出

在手工 `.drawio` XML 工作流中，仅仅拖动一个矩形，就可能在 Git diff 里制造大量压缩或坐标噪声。Archify 在 `v3.5.0` 中让**类型化语义 JSON** 保持整洁，同时支持直接在浏览器内保存微调后的独立 HTML：

1. **离线微调：** 在浏览器打开离线 HTML，按 `Shift+E` 拖拽 7 类 `movable` 图型节点（或编辑 3 类 `labels` 图型标签）。工具栏包含 `Undo`（`Ctrl/⌘+Z`）、`Redo`（`Ctrl/⌘+Shift+Z`）、`Reset`、**`Save`（`Ctrl`/`⌘` + `S`）**、`?` 与 `Done`（`Esc`）。
2. **点 `Done` 前直接保存：** 按 **Save（`Ctrl`/`⌘` + `S`）** 直接保存编辑后的独立 HTML（`archify preview` 原子覆写、支持浏览器直接保存文件，或回退下载 `.html`）。仅点击 **Done** 只退出编辑模式并在当前会话保留修改（`localStorage` 可写时可恢复草稿）。
3. **明确重建边界与 CLI 补丁：** 按 **Save** 写入的是编辑后的独立 HTML，而不是类型化 JSON 源文件；后续若从未改动的 JSON 重新构建，浏览器微调不会被带入，因此需要长期保留的改动应在重建前同步到类型化源文件。`v3.5.0` 查看器已移除浏览器端 `.patch.json` 导出与 **Apply patch** 按钮；程序化补丁仍保留在 CLI 中，`archify build --session <latest-file> --patch patch.json` 会将 `candidate.json`（及 facts 与 evidence）写入**新的构建目录**，不会原地修改既有源 JSON。

微调之后还需要手绘白板或汇报 PPT？

- **原生 `.excalidraw` 导出（查看器 + CLI）：** 在查看器 **Export** 菜单一键导出，或运行 `archify export-excalidraw`（完整保留 ERD 字段变更标记）。
- **8 套 SVG 预设（含 4 套手绘风）：** 按 `S` 键在 4 套工程预设（`classic`、`signal-flow`、`blueprint`、`editorial`）与 4 套手绘预设（`sketch`、`pastel`、`playbook`、`notebook`）间即时切换。
- **可编辑 `.pptx` 演示稿（仅 CLI）：** 运行 `archify story pptx` 生成可编辑 PowerPoint Story 幻灯片。*（明确说明：`.pptx` 仅通过 CLI 提供，不在浏览器查看器导出菜单中。）*

<span id="comparison" class="section-anchor" aria-hidden="true"></span>

## Archify 与 draw.io Desktop、`drawio-skill` 核心维度对比

| 对比维度 | Archify（`tt-a1i/archify`，`Apache-2.0`） | draw.io / `diagrams.net` | `drawio-skill`（Agent 生成 XML） |
| --- | --- | --- | --- |
| **生成后离线编辑** | 离线 `Shift+E` Direct Edit（7 类可拖拽、3 类锁定几何）+ 可恢复 `localStorage` 草稿 | 完整手工 Visio 式自由 GUI 画布 | 用 draw.io Desktop/Web 打开生成的 `.drawio` XML |
| **确定性布线与防重叠** | 内置确定性布局 + 交付前真实浏览器检查 | 手工拖拽与吸附连线 | 取决于大模型直出的坐标与 XML 排版 |
| **Git diff 可读性** | 清晰类型化 JSON 拓扑 + 通过 `Ctrl`/`⌘` + `S` 保存的独立 HTML | 冗长或压缩的 `.drawio` XML | 冗长的 `.drawio` XML 坐标差异 |
| **源码溯源与 CI 防漂移** | 可点击 `file:line` 链接 + 8 语言本地静态分析 + `archify-action`（`ts`、`py`、`java`、`kotlin`） | 原生无 | 原生无 |
| **图标与手绘能力** | 49 个语义图标 + 4 套手绘 SVG 预设 | 海量 AWS/GCP/Azure/UML/BPMN 图标库 | 复用 draw.io 图标库 |
| **白板与演示稿导出** | 原生 `.excalidraw`（查看器 + CLI）+ 仅 CLI 的 `.pptx`（`archify story pptx`） | PNG/SVG/PDF/XML；无原生 `.excalidraw` 或 Story `.pptx` | 同 draw.io |
| **开源协议与本地化** | 严格 `Apache-2.0`，100% 本地离线 | 开源（`Apache-2.0`）桌面/网页端 | 视第三方仓库而定 |

<span id="when-drawio-wins" class="section-anchor" aria-hidden="true"></span>

## draw.io / `diagrams.net` 依然明显占优的场景

客观选型比堆砌参数更有价值。以下场景请直接选择 **draw.io**：

- **空白画布手工自由绘制：** 不想遵循任何结构化 schema，直接手工摆放泳道、任意贝塞尔曲线、多页签或自由标注。
- **重度依赖专业行业图元库：** 需要庞大的 AWS、Kubernetes、Cisco、BPMN、ArchiMate 或机房/平面图专用 stencil。
- **团队已深度绑定 `.drawio` XML 规范：** 现有 Confluence/SharePoint 插件、评审规范和历史资产全部基于 `.drawio` 文件。
- **要求对所有图型都无限自由拖拽：** Archify 对 `sequence`、`timeline`、`waterfall` 刻意保持 `labels` 模式锁定列与时间轴比例，以保证语义严谨；draw.io 则允许随意拖动任意元素。

<span id="workflow" class="section-anchor" aria-hidden="true"></span>

## 可复制的安装命令与推荐提示词

从官方 `https://archify.si` 安装 `archify` 与 `archify-pr`（严格 `Apache-2.0`）：

```bash
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent <agent> --global --copy --yes
```

*（支持的 `<agent>`：`claude-code`、`codex`、`cursor`、`opencode`、`github-copilot`、`devin`。项目级安装去掉 `--global` 即可。）*

> 请用 Archify 为 [服务或 PR] 生成交互式架构图，保留类型化 JSON 源文件并执行 `finalize` 真实浏览器校验确保连线清晰。并在结果中提示审阅人：可离线按 `Shift+E` 使用 Direct Edit 微调并在点 **Done** 前按 **Save（`Ctrl`/`⌘` + `S`）** 直接保存编辑后的独立 HTML（`localStorage` 可写时也会按提交保存草稿，类型化 JSON 源文件保持不变）、从查看器或 CLI 导出 `.excalidraw`，或用 `archify story pptx` 生成演示稿。

延伸阅读：[Excalidraw 替代与协作导出](excalidraw-alternative.html)、[从任意代码库本地生成架构图](codebase-architecture-diagram.html)、[离线编辑、`.excalidraw` 与 `.pptx` 指南](offline-edit-excalidraw-pptx.html)、[Git PR 评审四方实测](cases/git-architecture-review.html)，或返回 [工具对比总览](compare.html)。
