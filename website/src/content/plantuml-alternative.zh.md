# Archify 对比 PlantUML：免 JVM 的 AI 画图与五引擎实测

**一句话结论——该选 Archify（`tt-a1i/archify`，`Apache-2.0`）还是 PlantUML（`1.2025.0`）？** 如果团队习惯手写 UML 文本、已有 Java/Graphviz 插件生态，且最在意超轻量 **`9.3 KiB` SVG** 与**零交叉布局**（2026-12-23 五引擎基线实测中**唯一 0 交叉**），继续用 **PlantUML**。如果由 AI Coding Agent **免 JVM 出图**，需要**零重叠 / 零裁切**、**离线 `Shift+E` Direct Edit**、**单文件交互探索**、**`.excalidraw` 与 CLI `.pptx` 导出**、**8 语言本地静态代码分析**以及 **`archify-action` PR 防漂移 CI**，选 **Archify**。

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## 快速结论：经典 JVM/UML 引擎 vs 现代免 JVM Agent Skill

- **选 Archify**：在 Claude Code、Codex 或 Cursor 中无需安装 Java 或 Graphviz，直接生成可交互单文件 HTML，支持 **`Shift+E` 离线微调**、`file:line` 源码溯源、**`.excalidraw`**、**CLI `.pptx`** 与 **1080p Story 视频**。
- **选 PlantUML**：已有成熟的 `.puml` 文本资产和 IDE 插件，偏向经典 UML 时序/类图/部署图规范，追求极致小体积（`9.3 KiB`）静态 SVG 与老牌零交叉布线。
- **尊重事实**：在 2026-12-23 固定 Docker 基准实测（`benchmarks/cross-tool/results/report.json`）中，**PlantUML（`1.2025.0`）是 5 大引擎里唯一拿下 `0` 边交叉的工具**，并与 Archify 并列 **`10/12` 严格全零缺陷**（PlantUML 为 `1` 重叠 + `1` 裁切；Archify 为 `2` 处固定格 `dataflow` 交叉）。

<span id="benchmark" class="section-anchor" aria-hidden="true"></span>

## 真实五引擎 Docker 基准：Archify vs PlantUML（`1.2025.0`）

以下数据全部来自 `benchmarks/cross-tool/results/report.json`（`2026-12-23T13:28:22.468Z`，`equivalencePassed: 12/12`，`archify 3.4.1-dev.1` 对比 `plantuml 1.2025.0`）。完整五引擎表格见 [`/zh/benchmark`](benchmark.html)。

| 指标（12 项等价任务） | Archify（`3.4.1-dev.1`） | PlantUML（`1.2025.0`） | 工程解读 |
| --- | --- | --- | --- |
| **平均渲染耗时** | `570.17 ms` | **`543.95 ms`** | 基线 Docker 实测耗时基本持平 |
| **平均 SVG 体积** | `203.4 KiB`（`208,260 B`） | **`9.3 KiB`**（`9,477 B`） | PlantUML 不内嵌字体与许可证全文 |
| **严格全零缺陷任务** | `10 / 12` | `10 / 12` | 并列五引擎第一梯队 |
| **累计边交叉** | `2`（均为固定格 `dataflow`） | **`0`** | PlantUML 为基线唯一零交叉冠军 |
| **累计文字重叠** | **`0`** | `1`（`rate-limiter-state`） | Archify 实测零文字重叠 |
| **累计裁切** | **`0`** | `1`（`saas-tenancy-erd`） | Archify 实测零裁切 |
| **`<foreignObject>` 盲区** | **`0`** | **`0`** | 两者均输出纯净 `<text>` |
| **平均画布利用率** | `0.77` | **`0.90`** | PlantUML 平均排版更紧凑 |
| **最低投影字号 @ `1440×900`** | **`7.32 px`** | `7.13 px` | Archify 最低字号略高 |
| **运行时依赖** | **Node.js（免 JVM）** | Java / JVM（dot 另需 Graphviz） | Archify 更适配轻量 Agent 容器 |

<span id="tradeoffs" class="section-anchor" aria-hidden="true"></span>

## 几何数字之外的真实体验权衡

- **超宽比例不利于汇报展示**：PlantUML 将 `cicd-release-delivery` 排成 **`1836×137`（宽高比 `13.40:1`）**，将 `checkout-retry-loop` 排成 **`2334×383`（`6.09:1`，桌面投影字号 `7.13 px`）**。Archify 分别控制在 `2.36:1` 与 `2.24:1`，更适合桌面与 PPT 阅读。
- **无法离线拖拽微调**：想在 PlantUML 里挪位置或改间距，只能反复调整 `skinparam` 和隐藏箭头并重跑 JVM。Archify 支持离线 **`Shift+E` Direct Edit**（7 类 `movable` 可拖拽，时序/时间线/瀑布图锁定 `labels` 模式），点 **Done** 前按 **Save（`Ctrl`/`⌘` + `S`）** 直接保存编辑后的独立 HTML。
- **缺少代码分析与 PR 防漂移 CI**：PlantUML 只渲染你写好的文本；Archify 原生集成 8 语言本地静态代码分析（含 Kotlin）、`file:line` 源码跳转与 `archify-action`（`ts`/`py`/`java`/`kotlin`）。

<span id="feature-comparison" class="section-anchor" aria-hidden="true"></span>

## 核心能力横评

| 维度 | Archify（`tt-a1i/archify`，`Apache-2.0`） | PlantUML（`1.2025.0`） |
| --- | --- | --- |
| **核心工作流** | AI Coding Agent Skill（类型化 JSON）+ 交互 HTML | 基于 JVM 的文本 UML DSL |
| **生成后离线编辑** | **`Shift+E` Direct Edit**（7 `movable` / 3 `labels`）+ **Save（`Ctrl`/`⌘` + `S`）** 保存 HTML | 修改 `.puml` 文本后重新渲染 |
| **交互式查看器** | 搜索、聚焦、Reach、Route、图例筛选与缩放 | 静态 SVG/PNG（需外部工具） |
| **视觉预设** | 8 套 SVG 预设（4 工程 + 4 手绘） | `skinparam` / 主题（含 `handwritten`） |
| **Excalidraw 与 `.pptx` 导出** | 原生 **`.excalidraw`**（查看器 + CLI）+ **仅 CLI `.pptx`**（`archify story pptx`） | 无原生 `.excalidraw` 或 Story `.pptx` |
| **代码分析与 PR CI** | 8 语言本地静态分析 + `file:line` 溯源 + `archify-action` | 无内置能力 |
| **免安装在线体验** | 纯前端 [`/zh/mermaid-editor`](mermaid-editor.html) | PlantUML Server / 在线编辑器 |

*（隐私边界：Archify 本地静态代码分析全程本地执行，无 Archify 云端后端；通过 AI Agent 调用模型时，上传给模型服务商的内容遵循所配置服务商的隐私政策。）*

<span id="when-plantuml-wins" class="section-anchor" aria-hidden="true"></span>

## PlantUML 依然明显占优的场景

迁移已有 PlantUML 工作流前，先看清它的真实强项：

- **零交叉布线**：在无坐标约束的拓扑图上，PlantUML 交出了五引擎基线唯一的 **`0` 交叉**成绩。
- **极致轻量 `9.3 KiB` SVG**：不内嵌字体与许可证全文，体积比 Archify 基线自包含 SVG（`203.4 KiB`）小约 22 倍。
- **数十年 UML/C4 生态沉淀**：IntelliJ、VS Code、Confluence、AsciiDoc 与 Sphinx 原生插件成熟，并支持用例图、部署图、定时图等 Archify 10 类原生图型之外的 UML 记法。

<span id="workflow" class="section-anchor" aria-hidden="true"></span>

## AI Coding Agent 一键安装

从官方 `https://archify.si` 安装 `archify` 与同伴 `archify-pr`（`Apache-2.0`）：

```bash
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent <agent> --global --copy --yes
```

> 用 Archify 免 JVM 生成 [服务或 OAuth/API 流程] 的独立交互式 HTML 图表，保持适合桌面评审的纵横比，开启离线 `Shift+E` Direct Edit，并提示团队 `.excalidraw` 可在查看器或 CLI 导出，可编辑 `.pptx` Story 演示稿仅通过 CLI `archify story pptx` 导出。

延伸阅读：[五引擎 Docker 基准实测](benchmark.html)、[AI 时序图生成器对比](ai-sequence-diagram.html)、[Mermaid 替代方案](mermaid-alternative.html)、[D2 替代方案](d2-alternative.html)、[diagram-design 替代方案](diagram-design-alternative.html)、[draw.io 替代方案](drawio-alternative.html) 与 [工具对比总览](compare.html)。
