# AI 流程图生成器推荐：防重叠、可离线微调、对比 Mermaid 与 ProcessOn

**一句话结论——开发者与 AI Coding Agent 画流程图该选哪个免费工具？** 在固定 Docker 的 5 引擎基准实测（`2026-12-23`，`origin/dev@f014257c4`）中，**Archify（`tt-a1i/archify`，`Apache-2.0`）** 在全部 **3/3 项工作流任务**上实现 **0 交叉、0 重叠、0 裁切、0 未测 `<foreignObject>` HTML 标签**，渲染耗时 **`530.82–742.84 ms`**（**比 Mermaid CLI 快约 3.3 倍**，单项区间 `2.9–3.6×`）。你可以零安装直接用纯前端 [`/mermaid-editor`](mermaid-editor.html) 粘贴 `flowchart`，或在 Claude Code / Codex / Cursor 中用完整 Skill 生成支持 **`Shift+E` 离线微调**与 **`.excalidraw` 导出**的交互式 HTML 流程图。

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## 快速结论：AI 流程图工具怎么选

- **选 Archify（`Apache-2.0`）**：需要 AI Agent 生成**确定性、不重叠的泳道流程图与重试回路**（`workflow` / `lifecycle` 图型），支持 **4 套手绘风预设**（`sketch`、`pastel`、`playbook`、`notebook`）、**离线 `Shift+E` 拖拽微调**（**Save `Ctrl`/`⌘` + `S`** 保存 HTML）、**`.excalidraw` 导出**与 **CLI 可编辑 `.pptx`**（`archify story pptx`）。
- **选 Mermaid**：流程图很简洁，必须直接内嵌在 GitHub README、PR 描述或 Notion Markdown 代码块中渲染。
- **选 ProcessOn**：非研发团队想用中文模板工作区在线输入一句话生成流程图并协同编辑。
- **选 draw.io / Excalidraw**：需要完整的空白画布 GUI 编辑器，或多人实时协同白板。

<span id="benchmark" class="section-anchor" aria-hidden="true"></span>

## 3 项工作流实测数据（2026-12-23 Docker）

以下全部数据均直接来自 `benchmarks/cross-tool/results/report.json`（`equivalencePassed: 12/12`）。完整 12 项基准见 [`/benchmark`](benchmark.html)。

| 工作流任务 | 引擎 | 耗时 (ms) | SVG (KB) | `viewBox` | 交叉 / 重叠 / 裁切 / `foreignObject` | 最小字号 @ `1440×900` | 画布利用率 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `checkout-retry-loop`（`12n/15e`） | **Archify（`3.4.1-dev.1`）** | `742.84` | `215.3` | `1181×528` | **0 / 0 / 0 / 0** | `8.13 px` | `0.731` |
| `checkout-retry-loop`（`12n/15e`） | Mermaid CLI（`11.4.2`） | `2147.82` | `35.8` | `2997.71×633.5` | **1** / 0 / **1** / **12** | `5.98 px` | `0.982` |
| `checkout-retry-loop`（`12n/15e`） | D2（`v0.6.9`） | `155.86` | `31.9` | `3483×535` | **2** / 0 / 0 / 0 | `5.88 px` | `0.588` |
| `checkout-retry-loop`（`12n/15e`） | Graphviz（`2.43.0`） | `14.83` | `13.7` | `1259×294` | **5** / **1** / 0 / 0 | `10.17 px` | `0.928` |
| `checkout-retry-loop`（`12n/15e`） | PlantUML（`1.2025.0`） | `653.08` | `13` | `2334×383` | **0 / 0 / 0 / 0** | `7.13 px` | `0.941` |
| `cicd-release-delivery`（`8n/9e`） | **Archify（`3.4.1-dev.1`）** | `530.82` | `202` | `1247×528` | **0 / 0 / 0 / 0** | `7.7 px` | `0.732` |
| `cicd-release-delivery`（`8n/9e`） | Mermaid CLI（`11.4.2`） | `1893.39` | `25.7` | `2412.98×196.75` | 0 / 0 / **3** / **8** | `7.43 px` | `0.953` |
| `cicd-release-delivery`（`8n/9e`） | D2（`v0.6.9`） | `99.89` | `25.4` | `2827×327` | 0 / 0 / 0 / 0 | `7.24 px` | `0.357` |
| `cicd-release-delivery`（`8n/9e`） | Graphviz（`2.43.0`） | `13.9` | `8.6` | `1003×206` | 0 / 0 / 0 / 0 | `12.76 px` | `0.862` |
| `cicd-release-delivery`（`8n/9e`） | PlantUML（`1.2025.0`） | `548.61` | `8` | `1836×137` | **0 / 0 / 0 / 0** | `9.06 px` | `0.856` |
| `multi-agent-orchestration`（`9n/11e`） | **Archify（`3.4.1-dev.1`）** | `549.68` | `206.2` | `1050×528` | **0 / 0 / 0 / 0** | `9.14 px` | `0.728` |
| `multi-agent-orchestration`（`9n/11e`） | Mermaid CLI（`11.4.2`） | `1937.48` | `29` | `2534.59×489.5` | **1** / 0 / **1** / **9** | `7.07 px` | `0.977` |
| `multi-agent-orchestration`（`9n/11e`） | D2（`v0.6.9`） | `117.54` | `27.1` | `2918×383` | 0 / 0 / 0 / 0 | `7.02 px` | `0.44` |
| `multi-agent-orchestration`（`9n/11e`） | Graphviz（`2.43.0`） | `16.44` | `10.2` | `559×427` | **1** / **2** / 0 / 0 | `16.86 px` | `0.903` |
| `multi-agent-orchestration`（`9n/11e`） | PlantUML（`1.2025.0`） | `534.28` | `9.8` | `1933×201` | **0 / 0 / 0 / 0** | `8.61 px` | `0.844` |

*诚实权衡：* **PlantUML** 在这 3 项工作流中同样达成 **3/3 全零缺陷**，且 SVG 仅 `8–13 KB`（Archify 因内嵌字体与许可声明均约 `208 KB`），但 PlantUML 输出画幅明显更宽（`1836–2334 px`）。**Archify** 额外提供免 JVM 运行、离线交互 HTML、`Shift+E` 拖拽微调与 8 套预设。

<span id="features" class="section-anchor" aria-hidden="true"></span>

## 为什么普通 AI 画流程图经常翻车

- **重试回边与分支标签碰撞**：Mermaid CLI 在上述 3 项任务中出现 `1` 次交叉、`1–3` 次裁切及 `8–12` 个未测 `<foreignObject>` HTML 标签。
- **改个位置不该重新抽卡提示词**：在 Archify 独立 HTML 中，`workflow` 与 `lifecycle` 均属于 **`movable` 可拖拽图型**，按 **`Shift+E`** 即可磁吸拖拽、调样式、恢复浏览器本地草稿（`localStorage` 可写时），并在点 **Done** 前按 **Save（`Ctrl`/`⌘` + `S`）** 直接保存编辑后的独立 HTML。
- **8 套预设（含 4 套手绘风）**：在 `classic`、`signal-flow`、`blueprint`、`editorial` 与 `sketch`、`pastel`、`playbook`、`notebook` 间一键切换。

<span id="comparison" class="section-anchor" aria-hidden="true"></span>

## Archify 对比 Mermaid、ProcessOn、draw.io 与 Excalidraw

| 能力维度 | Archify `v3.5.0`（`Apache-2.0`） | Mermaid | ProcessOn | draw.io | Excalidraw |
| --- | --- | --- | --- | --- | --- |
| **免费开源** | **是**（`Apache-2.0`） | 是（MIT） | 免费增值 SaaS | 是（Apache-2.0） | 是（MIT） |
| **免安装网页预览** | [`/mermaid-editor`](mermaid-editor.html)（`flowchart`、`sequenceDiagram`、`stateDiagram-v2`、`erDiagram`、`classDiagram`、`timeline`） | Mermaid Live | 在线工作区 | app.diagrams.net | excalidraw.com |
| **AI Agent Skill 工作流** | **是**（类型化 JSON + 浏览器校验） | 文本生成（易重叠） | 内置网页 AI | `drawio-skill` / MCP | Excalidraw MCP |
| **离线手动微调** | **`Shift+E` Direct Edit** | 改代码 | 在线画布 | 完整 GUI 画布 | 完整白板 |
| **`.excalidraw` 与 `.pptx`** | **`.excalidraw`** + **CLI `.pptx`** | 无原生 | 无原生 `.excalidraw` | XML / PNG / PDF | 原生 `.excalidraw` |

<span id="workflow" class="section-anchor" aria-hidden="true"></span>

## 两种方式立即开始画流程图

1. **零安装直接试**：打开纯前端 [`/mermaid-editor`](mermaid-editor.html)，粘贴 `flowchart`、`sequenceDiagram` 、`stateDiagram-v2`、`erDiagram`、`classDiagram` 或 `timeline`，切换 8 套预设并下载可编辑 HTML、SVG 或 `.excalidraw`。
2. **安装完整 Archify Skill（含离线 `Shift+E` 微调与浏览器校验）**：

```bash
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent <agent> --global --copy --yes
```

> 用 Archify 把这段审批与重试流程画成可离线交互的 HTML 流程图，分离错误回流边避免标签重叠，运行真实浏览器检查，并演示如何按 `Shift+E` 微调节点。

延伸阅读：[Mermaid 在线编辑器](mermaid-editor.html)、[Mermaid 替代方案](mermaid-alternative.html)、[draw.io 替代方案](drawio-alternative.html)、[Excalidraw 替代方案](excalidraw-alternative.html)、[五引擎基准实测](benchmark.html) 或 [21+ 示例库](architecture-diagram-examples.html)。
