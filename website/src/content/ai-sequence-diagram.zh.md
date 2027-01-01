# AI 时序图生成器对比：Archify、Mermaid 与 PlantUML（实测与边界）

**一句话结论——AI Coding Agent 生成时序图时该选哪一个引擎？** 在我们固定 Docker 的 5 引擎基准实测（`report.json`，`2026-12-23`，`origin/dev@f014257c4`）中，**Archify（`Apache-2.0`）** 全部 **12/12** 通过且实现 **0 重叠、0 裁切、0 未测 `<foreignObject>` HTML 标签**，两项时序图任务耗时分别为 **`oauth2-pkce-sequence` `326.19 ms`** 与 **`redis-cache-aside` `334.16 ms`**（**比 Mermaid CLI 快约 5.6 倍**）。**诚实权衡：** 时序图在离线 `Shift+E` 直编下保持 **`labels` 模式**（锁定列几何）；**Mermaid** 仍赢在 GitHub/Notion 原生 Markdown 渲染；**PlantUML** 在全部 12 项任务中拿下 **0 交叉**（Archify 有 2 处交叉，均出现在 `dataflow` 任务）；**D2 与 Graphviz** 纯渲染速度更快。

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## 快速结论：按真实评审需求选时序图引擎

- **选 Archify：** 当 **Claude Code**、**Codex** 或 **Cursor** 生成 API/鉴权时序图，且评审者需要离线可交互 HTML（点击高亮生命线、消息步骤追踪、深浅主题、8 套预设含 4 套手绘、`.excalidraw` 与仅 CLI 的 `archify story pptx` 演示稿）。
- **选 Mermaid（`sequenceDiagram`）：** 当时序图规模很小，且必须**直接在 GitHub、GitLab 或 Notion 的 Markdown 正文中原生渲染**，无需交付独立 HTML 文件。
- **选 PlantUML：** 当团队在企业 Wiki / IDE 插件中已有成熟 UML 生态——它在全部 12 项实测任务中实现 **0 交叉**（非时序任务含 1 处重叠、1 处裁切），平均 SVG 仅 `9.3 KB`。
- **免安装实时体验：** 直接打开 [`/mermaid-editor`](mermaid-editor.html#浏览器端支持的-mermaid-语法) 粘贴受支持的 Mermaid `sequenceDiagram` 子集（需至少 2 个参与者与 1 条消息；单参与者自调用会返回 `EMPTY_SEQUENCE`，`Note` 注释会被忽略并给出警告），100% 纯前端零上传调用 Archify 原生引擎渲染。详见[浏览器端支持的 Mermaid 语法](mermaid-editor.html#浏览器端支持的-mermaid-语法)。

<span id="sequence-benchmark" class="section-anchor" aria-hidden="true"></span>

## 五引擎 Docker 实测：`oauth2-pkce-sequence` 与 `redis-cache-aside`

以下全部数据直接取自仓库基准产物 `benchmarks/cross-tool/results/report.json`（生成时间 `2026-12-23`，Node `v22.14.0`，固定提交 `origin/dev@f014257c4`）。在两项紧凑型时序图任务上，5 大引擎都达到了 **0 交叉、0 重叠、0 裁切、0 个未测 `<foreignObject>`**——真正拉开差距的是 **渲染耗时、宽高比、投影字号、SVG 体积与生命线对等性**：

### `oauth2-pkce-sequence`（中等难度 · 5 参与者 / 10 消息）

| 引擎 | 耗时 (ms) | SVG 体积 | ViewBox | 交叉 / 重叠 / 裁切 | 最小字号 @1440×900 | 最小字号 @1280×720 | 对等性说明 |
| --- | ---: | ---: | --- | --- | ---: | ---: | --- |
| **Archify**（`3.4.1-dev.1`） | **326.19** | 195.4 KB | `1080×620` | 0 / 0 / 0 | 8.13 px | 6.68 px | `full`（横屏比例） |
| **Mermaid CLI**（`11.4.2`） | 1831.95 | 27.9 KB | `1058×621` | 0 / 0 / 0 | 18.55 px | 15.25 px | `full` |
| **D2**（`v0.6.9`） | 44.4 | 25.3 KB | `1055×1228` | 0 / 0 / 0 | 9.38 px | 7.71 px | `full`（纵向长图） |
| **Graphviz**（`dot 2.43.0`） | 14.52 | 7.8 KB | `611×219.31` | 0 / 0 / 0 | 20.95 px | 18.85 px | `topology-ordered-edges-no-lifelines` |
| **PlantUML**（`1.2025.0`） | 550.58 | 8.8 KB | `615×454` | 0 / 0 / 0 | 20.62 px | 16.95 px | `full` |

### `redis-cache-aside`（简单 · 4 参与者 / 9 消息）

| 引擎 | 耗时 (ms) | SVG 体积 | ViewBox | 交叉 / 重叠 / 裁切 | 最小字号 @1440×900 | 最小字号 @1280×720 | 对等性说明 |
| --- | ---: | ---: | --- | --- | ---: | ---: | --- |
| **Archify**（`3.4.1-dev.1`） | **334.16** | 193.7 KB | `1080×620` | 0 / 0 / 0 | 8.13 px | 6.68 px | `full`（横屏比例） |
| **Mermaid CLI**（`11.4.2`） | 1877.33 | 26.6 KB | `850×569` | 0 / 0 / 0 | 20.25 px | 16.65 px | `full` |
| **D2**（`v0.6.9`） | 43.59 | 25.5 KB | `805×1138` | 0 / 0 / 0 | 10.12 px | 8.32 px | `full`（纵向长图） |
| **Graphviz**（`dot 2.43.0`） | 12.22 | 6.4 KB | `538×176` | 0 / 0 / 0 | 23.79 px | 21.41 px | `topology-ordered-edges-no-lifelines` |
| **PlantUML**（`1.2025.0`） | 493.7 | 7.5 KB | `409×422` | 0 / 0 / 0 | 22.18 px | 18.24 px | `full` |

### 为什么必须同时看全部 12 项任务（拒绝挑样本）

| 引擎 | 平均耗时 (ms) | 平均 SVG | 总交叉（12 任务） | 总重叠 | 总裁切 | 未测 `foreignObject` |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| **Archify** | 570.17 | 203.4 KB | 2（`dataflow`：`kafka-retry-dlq`、`rag-pipeline`） | **0** | **0** | **0** |
| **Mermaid CLI** | 1936.75 | 30.2 KB | 4 | **0** | 6 | 129（非时序任务） |
| **D2** | 99.02 | 26.5 KB | 4 | 4 | **0** | **0** |
| **Graphviz** | **13.42** | **8.2 KB** | 7 | 15 | **0** | **0** |
| **PlantUML** | 543.95 | 9.3 KB | **0** | 1 | 1 | **0** |

*实测解读：* 在两项紧凑时序图上，**Archify** 墙钟耗时比 **Mermaid CLI 快约 5.6 倍**（`~330 ms` vs `~1855 ms`，因 Mermaid CLI 需启动无头 Chromium），且避免了 D2 的狭长竖图比例（`1055×1228`、`805×1138`）；但也**诚实落后于** Mermaid/PlantUML 的 SVG 体积（内嵌字体致约 `195 KB`）与最小副标签投影字号（`8.13 px` vs `18.55–22.18 px`）。同时请注意 Graphviz 的时序图输出不含生命线（`topology-ordered-edges-no-lifelines`）。

完整 12 任务矩阵与方法学限制见：[五引擎几何基准测试](benchmark.html)。

<span id="comparison" class="section-anchor" aria-hidden="true"></span>

## 各引擎真正占优的场景

| 场景需求 | 更合适的工具 | 客观原因 |
| --- | --- | --- |
| 直接嵌入 GitHub / GitLab / Notion Markdown | **Mermaid（`sequenceDiagram`）** | 零构建步骤，宿主原生渲染，小图字号清晰 |
| 企业级 UML 套件中追求极低交叉率 | **PlantUML** | 全部 12 项实测任务 **0 交叉**，均体积 `9.3 KB`，UML 时序宏积累深厚 |
| 极致命令行吞吐速度 | **D2**（`43.59–44.4 ms`）或 **Graphviz**（`12.22–14.52 ms`，无生命线） | 原生二进制，无 Node / JVM / Chromium 启动开销 |
| 离线交互评审、横屏比例、`.excalidraw` / CLI `.pptx` 与 Agent 工作流 | **Archify（`Apache-2.0`）** | 单文件离线 HTML、点击高亮生命线、8 套预设（4 手绘）、12 任务零重叠零裁切，附 `/mermaid-editor` 在线转换 |

<span id="edit-and-limits" class="section-anchor" aria-hidden="true"></span>

## 时序图可编辑性与导出的诚实边界

- **Direct Edit 刻意保持 `labels` 模式：** 在 Archify 时序图按 **`Shift+E`** 时，仅可编辑**标签文字与行内样式**，生命线列宽与垂直消息顺序保持锁定。*（支持自由拖拽的 7 类 `movable` 图型是 `architecture`、`workflow`、`dataflow`、`lifecycle`、`erd`、`class`、`tree`；`sequence`、`timeline`、`waterfall` 保持 `labels` 模式。）*
- **保存 HTML 与草稿边界（`v3.5.0`）：** 每次编辑提交都会在浏览器 `localStorage` 可写时尝试保存草稿（禁用或已满时静默跳过），**Done** 仅关闭编辑器，不会覆写磁盘文件。点击 **Done** 前请先按 **Save（`Ctrl`/`⌘` + `S`）** 直接保存编辑后的独立 HTML（注意区分 CLI 的 `archify build --patch`，后者将 `candidate.json` 写入新的构建目录）。
- **导出支持：** 可从查看器 Export 菜单或 `archify export-excalidraw` 导出原生 **`.excalidraw`**；可编辑 PowerPoint（`.pptx`）Story 演示稿仅通过 **CLI** 提供（`archify story pptx`，不在查看器菜单中）。
- **隐私边界：** 渲染、查看与 `/mermaid-editor` 全部 100% 本地运行零上传。*（若调用 AI Coding Agent 撰写，提示词会发往你配置的模型提供方；私有仓请切换 Ollama 或自建 vLLM。）*

<span id="live-examples" class="section-anchor" aria-hidden="true"></span>

## 在线时序图示例、`/mermaid-editor` 与提示词

- **免安装浏览器转换器：** 打开 [`/mermaid-editor`](mermaid-editor.html#浏览器端支持的-mermaid-语法) 粘贴受支持的 Mermaid `sequenceDiagram` 子集（至少 2 个参与者与 1 条消息；单参与者自调用会触发 `EMPTY_SEQUENCE`，`Note` 注释会被省略并提示警告）——纯前端原生引擎渲染，支持 8 套预设、下载 SVG 与导出 `.excalidraw`。完整范围见[浏览器端支持的 Mermaid 语法](mermaid-editor.html#浏览器端支持的-mermaid-语法)。
- **Gallery 实测时序图示例：** [缓存未命中请求（`cache-miss.sequence.html`）](gallery/artifacts/cache-miss.sequence.html) · [异步任务往返（`async-job-roundtrip.sequence.html`）](gallery/artifacts/async-job-roundtrip.sequence.html)
- **生活协商时序图：** [租房流程时序图（`renting.sequence.html`）](cases/life/renting.sequence.html)

### 可直接复制给 Claude Code / Codex / Cursor 的提示词

> Use Archify to generate an interactive `sequence` diagram for [OAuth2 PKCE / cache-aside / webhook retry] with explicit participants, return arrows, and failure branches. Do not invent undocumented retries or timeouts. Run `finalize` with real-browser checks and save both the typed JSON and standalone HTML. Remind reviewers that offline `Shift+E` Direct Edit runs in `labels` mode for sequence diagrams (keeping lifeline columns aligned).

延伸阅读：[Mermaid 替代方案](mermaid-alternative.html)、[五引擎完整基准测试](benchmark.html)、[21+ 真实架构图示例库](architecture-diagram-examples.html)，以及 [Cursor 指南](cursor-diagrams.html) 和 [Claude Code / Codex 实战](claude-code-codex-diagrams.html)。
