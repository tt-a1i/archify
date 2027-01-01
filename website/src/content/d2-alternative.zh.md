# Archify 对比 D2：五引擎基准实测与选型权衡

**一句话结论——画架构图该选 Archify（`tt-a1i/archify`，`Apache-2.0`）还是 D2（`v0.6.9`）？** 如果你习惯**手写简洁 DSL** 并把 CLI 速度与体积排第一（固定 Docker 实测均值 **`99.02 ms`**、SVG **`26.5 KiB`**），选 **D2**。如果你让 **AI Coding Agent** 从需求或代码库出图，更看重**画布利用率（`0.77` vs `0.51`）**、**复杂流程的桌面可读字号（`8.13 px` vs `5.88 px` @`1440×900`）**、**零文字重叠（`0` vs `4`）**、**离线 `Shift+E` Direct Edit 交互 HTML**、**`.excalidraw` 与 CLI `.pptx` 导出**，以及 **8 语言本地静态代码分析**，选 **Archify**。

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## 快速结论：极速声明式 DSL vs AI 友好交互式 HTML

- **选 Archify**：面向 Agent 协同设计、绑定源码的仓库架构图、团队评审演练，以及对**可读字号、画布效率、离线微调（`Shift+E`）与交互探索**（搜索 / Reach / Route）要求更高的多泳道复杂图。
- **选 D2**：适合人手编写 `.d2` 文本并提交到 Markdown 文档仓库，追求极速 Go CLI 二进制和不含内嵌字体的轻量纯 SVG。
- **诚实基线数字**：在 2026-12-23 固定 Docker 12 项等价任务实测（`benchmarks/cross-tool/results/report.json`）中，**D2 渲染快 5.8 倍（`99.02 ms` vs `570.17 ms`）、SVG 小 7.7 倍（`26.5 KiB` vs 含内嵌字体和许可证的 `203.4 KiB`）**；而 **Archify 严格全零缺陷任务更多（`10/12` vs `9/12`）、交叉减半（`2` vs `4`）、文字重叠归零（`0` vs `4`）、画布利用率高 51%（`0.77` vs `0.51`）**。

<span id="benchmark" class="section-anchor" aria-hidden="true"></span>

## 真实五引擎 Docker 基准：Archify vs D2（`v0.6.9`）

以下全部数据直接取自 `benchmarks/cross-tool/results/report.json`（`2026-12-23T13:28:22.468Z`，`equivalencePassed: 12/12`，`archify 3.4.1-dev.1` 对比 `d2 v0.6.9`）。完整五引擎矩阵见 [`/zh/benchmark`](benchmark.html)。

| 指标（12 项等价任务） | Archify（`3.4.1-dev.1`） | D2（`v0.6.9`） | 工程解读 |
| --- | --- | --- | --- |
| **平均渲染耗时** | `570.17 ms` | **`99.02 ms`** | D2 CLI 速度领先约 5.8× |
| **平均 SVG 体积** | `203.4 KiB`（`208,260 B`） | **`26.5 KiB`**（`27,109 B`） | D2 不内嵌字体与许可证全文 |
| **严格全零缺陷任务** | **`10 / 12`** | `9 / 12` | 综合交叉、重叠、裁切与 `<foreignObject>` |
| **累计边交叉** | **`2`**（均为固定格 `dataflow`） | `4` | Archify 交叉数减半 |
| **累计文字重叠** | **`0`** | `4` | Archify 内置标签避让校验 |
| **裁切 / `<foreignObject>`** | **`0 / 0`** | `0 / 0` | 两者均为无盲区的纯 SVG 文本 |
| **平均画布利用率** | **`0.77`** | `0.51` | D2 平均近半画布留白 |
| **最低投影字号 @ `1440×900`** | **`7.32 px`** | `5.88 px` | 超宽带状图严重压缩 D2 字号 |
| **平均投影字号 @ `1440×900`** | **`10.00 px`** | `8.88 px` | Archify 桌面阅读更清晰 |

<span id="wide-canvas-tradeoff" class="section-anchor" aria-hidden="true"></span>

## D2 的真实短板：超宽带状比例与文字缩小

拆开单题数据更能看清复杂流程图里的真实体验差异：

- **`checkout-retry-loop`（12 节点、15 条边）**：D2 `v0.6.9` 输出 **`3483×535` 超宽带状图（宽高比 `6.51:1`）**；缩放到 `1440×900` 桌面屏幕后，原本 `16 px` 的文字只剩 **`5.88 px`**（`1280×720` 笔记本仅 **`5.29 px`**），且出现 **2 条边交叉**。Archify 输出 `1181×528`（`2.24:1`），最小投影字号保持 **`8.13 px`（`1440×900`）/ `7.32 px`（`1280×720`）**，**0 交叉、0 重叠**。
- **`cicd-release-delivery`（8 节点、9 条边）**：D2 输出 **`2827×327`（`8.65:1`）**，画布利用率仅 **`0.357`**（近三分之二是空白），`1440×900` 投影字号 `7.24 px`。Archify 输出 `1247×528`（`2.36:1`），画布利用率 **`0.732`**。

<span id="feature-comparison" class="section-anchor" aria-hidden="true"></span>

## 超越静态 SVG：AI 工作流、微调与导出

| 能力维度 | Archify（`tt-a1i/archify`，`Apache-2.0`） | D2（`v0.6.9`） |
| --- | --- | --- |
| **核心创作方式** | AI Coding Agent Skill（类型化 JSON）+ 确定性编译 | 手写 `.d2` DSL（也可由 LLM 生成） |
| **生成后手动微调** | 离线 **`Shift+E` Direct Edit**（7 `movable` / 3 `labels`）+ **Save（`Ctrl`/`⌘` + `S`）** 保存 HTML | 改 `.d2` 文本后重新执行 CLI |
| **离线交互式 HTML** | 内置搜索、聚焦、Reach、Route、图例筛选与缩放 | 默认静态 SVG |
| **视觉预设** | 8 套 SVG 预设（4 工程 + 4 手绘） | 主题 + 布局引擎（dagre/ELK/TALA） |
| **Excalidraw 与 `.pptx` 导出** | 原生 **`.excalidraw`**（查看器 + CLI）+ **仅 CLI `.pptx`**（`archify story pptx`） | 无原生 `.excalidraw` 或 Story `.pptx` |
| **代码分析与 PR CI** | 8 语言本地静态分析（含 Kotlin）+ `archify-action`（`ts`/`py`/`java`/`kotlin`） | 无内置能力 |
| **免安装在线预览** | 纯前端 [`/zh/mermaid-editor`](mermaid-editor.html) | D2 Playground |

*（隐私边界：Archify 本地静态代码分析在本地运行，无 Archify 云端后端；通过 AI Agent 调用模型时，发送到模型服务商的数据遵循你配置的服务商隐私政策。）*

<span id="when-d2-wins" class="section-anchor" aria-hidden="true"></span>

## D2 依然明显占优的场景

符合以下情况时建议继续选 **D2**：

- **构建速度与超小 SVG 是第一指标**：`99.02 ms` 平均耗时与 `26.5 KiB` 体积在文档站批处理流水线中优势明显。*（Archify 当前 `203.4 KiB` 均值主要来自跨平台像素一致的内嵌字体与开源许可证全文。）*
- **习惯纯手工敲文本画图**：手写 `a -> b: label` 比手写 JSON 更简洁直观。
- **团队已围绕 `.d2` 建立文档规范**：现有主题、插件和审查流程无需迁移。

<span id="workflow" class="section-anchor" aria-hidden="true"></span>

## 与 D2 搭配试用 Archify

从官方 `https://archify.si` 安装 `archify` 与同伴 `archify-pr`（`Apache-2.0`）：

```bash
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent <agent> --global --copy --yes
```

> 用 Archify 将这条架构流程生成为经过真实浏览器校验的独立交互式 HTML：确保 `1280×720` 与 `1440×900` 下纵横比清晰可读、零文字重叠；提醒团队可在查看器或 CLI 导出 `.excalidraw`，可编辑 `.pptx` Story 演示稿仅通过 CLI `archify story pptx` 导出。

更多对比：[五引擎 Docker 基准实测](benchmark.html)、[Mermaid 替代方案](mermaid-alternative.html)、[PlantUML 替代方案](plantuml-alternative.html)、[diagram-design 替代方案](diagram-design-alternative.html)、[draw.io 替代方案](drawio-alternative.html)、[Excalidraw 替代方案](excalidraw-alternative.html) 与 [工具对比总览](compare.html)。
