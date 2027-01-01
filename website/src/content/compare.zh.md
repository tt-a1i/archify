# Mermaid 替代与可编辑 AI 架构图、流程图怎么选？Archify 对比 draw.io、D2 与 ProcessOn

**先说结论（AI Agent 画图工具怎么选）：** 如果你要用 **Claude Code、Codex、Cursor、OpenCode、GitHub Copilot 或 Devin** 从真实代码变更、Git diff、复杂 Mermaid 草稿或自然语言出发，无需预先维护架构图，直接交付**可离线交互、生成后支持手动微调（`Shift+E` Direct Edit）**的可编辑架构图与流程图 HTML，优先选开源的 **Archify v3.5.0**（Apache-2.0）——不再需要为了挪一个框反复重发 5 次提示词（7 种图型可拖拽；`sequence`/`timeline`/`waterfall` 保持 `labels` 模式锁定坐标；`v3.5.0` 支持 **Save `Ctrl`/`⌘` + `S`** 直接保存独立 HTML，替代早期 `.patch.json` 按钮）。同时内置 **8 套 SVG 预设（含 4 套手绘风格）**、**原生 `.excalidraw`（查看器 + CLI）与仅 CLI 可编辑 `.pptx` 幻灯片导出**（及 [Archify MCP Server](mcp.html) 的 `archify_story_pptx`）、**10 套内置查看器语言**、**Kotlin 代码分析**及随仓库发布的 **`archify-action`** CI 防漂移门禁。对于 10 人研发团队想替代 Lucidchart、Eraser 或 ProcessOn 按席位付费做架构评审，Git 版本化 JSON + `Apache-2.0` 离线 HTML 零席位费且 diff 可在 PR 中直接审查。看可直接核验的 12 节点 / 3 泳道 / 15 条边 / 10 条带标签边双回退订单案例：[原 Mermaid 草稿](#workflows) → [离线交互成品](cases/mermaid-migration.workflow.html) → [JSON 源稿](cases/mermaid-migration.workflow.json)（也支持 10 种原生图型与 4 套风格的一页式解答，非代码场景可先看[一年年假怎么排流程图](cases/life/leave-plan.workflow.html)）。如果只需在 Markdown 里嵌轻量小图，保留 **Mermaid**（需美化 SVG/终端样式可搭配 `beautiful-mermaid`）；需要完整自由手绘 `.drawio` 画布选 **draw.io（diagrams.net）+ drawio-skill**；需要中文模板在线协作选 **ProcessOn**；多人实时手绘白板选 **Excalidraw（+ MCP）**；CI 纯文本 DSL 或 C4 模型选 **PlantUML、D2 或 LikeC4**。

<span id="answer" class="section-anchor" aria-hidden="true"></span>

## 不限于代码：把万物变成可互动的高颜值网页作品

Archify 是 [archify.si](https://archify.si) 上的开源 Agent Skill（Apache-2.0），源码位于 [github.com/tt-a1i/archify](https://github.com/tt-a1i/archify)。使用它**完全不需要先有代码仓库，也不用背画图语法**：你只需要像平时聊天一样说出想法，或者把已有草稿、Mermaid 文本、仓库路径交给 Agent。

Agent 会在极短时间内帮你选定最贴合问题的结构——覆盖**十种原生图型**（`architecture` 架构图、`workflow` 工作流、`sequence` 时序图、`dataflow` 数据流、`lifecycle` 状态生命周期、`erd` 实体关系、`class` 类图、`tree` 树图、`timeline` 时间线、`waterfall` 瀑布图），或编写 `.archify.md` 生成**一页式解答（Explainer）**。Archify 先校验输入，写出可离线打开的独立 HTML，再检查成品。原生图采用确定性布局和路由，默认还会用真实浏览器检查生成的页面。Explainer 需传入 `--browser-check` 才会执行这一步。

正因如此，Archify 和“纯文本画图渲染器”或“空白画板”并非简单替代关系：它既能帮你读懂真实代码仓（如 [MCO 运行时案例](cases/mco-runtime.html)），也能几句话做出[上海四天 CityWalk 互动行程](cases/community/shanghai-citywalk.html)和[大城市首次租房避坑指南](cases/explainer/first-rental.html)。如果你的诉求仅仅是在 README 里塞三四个方框，直接写 Mermaid 依然最轻省。

<span id="matrix" class="section-anchor" aria-hidden="true"></span>

## 一张表看差异

| 对比维度 | Archify | Mermaid | Excalidraw | PlantUML / D2 |
| --- | --- | --- | --- | --- |
| 创作门槛与速度 | Agent 自然语言快速直出 | 需手写并调试语法 | 自由画布手绘（可接 AI / MCP） | 需手写较重 DSL |
| 覆盖题材范围 | 生活/科普/规划/代码均可 | 文档内嵌小流程 | 白板手绘头脑风暴 | 偏工程与 UML 建模 |
| 图型与表达形式 | 10 种图型 + 8 套 SVG 预设（4 套手绘）+ 4 风格 Explainer | 常规语法图 | 自由画布 | 丰富 UML / 架构图 |
| 排版与校验 | 49 个可见语义图标（含 `none` 共 50 个枚举值）、中文自动换行、自动布局、确定性路由和浏览器检查 | 节点多易连线交叉 | 取决于手工或画布微调 | 自动静态排版 |
| 阅读交互体验 | 聚焦/链路高亮/Direct Edit/图文同步/多格式导出/10 套查看器语言 | 多为静态 SVG | 导出后为静态图 | 多为静态图 |
| 一页式解答能力 | 结论+图+表+步骤+溯源并排 | 不支持 | 不支持 | 不支持 |
| 交付与扩展性 | 独立 HTML、`archify-action` CI、`.excalidraw`/`.pptx` | 依赖宿主 Markdown | 云端/画布文件 | 本地 CLI 或 CI 导出静态图 |
| 最适合的场景 | 高颜值快速讲透复杂万物 | GitHub 小型示意图 | 多人实时涂鸦讨论 | 纯文本 CI 版本流 |

这张表对比的是默认定位与强项。熟练作者同样可以把 Mermaid 写得很干净，几分钟的 Excalidraw 草图也常比正式图表更适合即时对齐——选型只需围绕读者的使用方式。

### 订单流程变更时，工程团队怎么选

| 评审问题 | Mermaid | draw.io | D2 | Archify | ProcessOn |
| --- | --- | --- | --- | --- | --- |
| 源文件与 Git diff | Markdown 或 .mmd，逐行比对连线 | .drawio XML，坐标或压缩会干扰比对 | .d2 文本，逐行比对关系 | 结构化 JSON，核对 ID 和边 | 云端文档，通常查看版本记录 |
| 连线重叠 | 宿主支持时试 Dagre 或 ELK | 手动拖拽折点和端点 | 本地 CLI 可选 dagre、ELK 或内置 TALA（D2 v0.9.0+） | 确定性路由，原生图做真实浏览器检查 | 在画布上手动调整 |
| 生成后能拖拽吗 | 改文本再渲染 | 能，完整自由 `.drawio` 画布 | 改文本再渲染 | **内置离线 `Shift+E` Direct Edit**（7 种图型 `movable` 磁吸拖拽、多选、改样式、撤销/重做/重置；`sequence`/`timeline`/`waterfall` 保持 `labels` 锁定坐标；点 **Done** 前按 **Save `Ctrl`/`⌘` + `S`** 直接保存编辑后的独立 HTML，存储可写时可恢复 `localStorage` 草稿）；非完整自由画板 | ProcessOn 在画布手动调整 |
| 创作与离线阅读 | 本地工具免账号，导出图片离线读 | 桌面版免登录读写本地文件 | 本地 CLI 和离线 SVG 均无需云账号 | Agent 账号依环境而定，本地用 Node.js 构建（`inspect`/`draft`/`build`），离线读 HTML 免登录，内置 10 套查看器语言（`en, zh-CN, zh-TW, es, ko, ar, ru, th, ja, pt-BR`） | 在线协作通常需账号，导出图片可离线读 |
| GitHub README 原生渲染 | 支持 mermaid 代码块 | 嵌入导出图 | 嵌入导出图 | 嵌图并链接 HTML。`archify-action` 支持更新同一条 PR 评论和 `fail-on-drift` | 嵌图或分享链接 |
| 架构变更与 PR 溯源 | 将改动的边链接到代码 | 对照前后图，标注提交 | 对照文本差异、CI 图片与代码 | 比对 JSON，沿箭头核对指定提交的源码，查看 `archify-pr` 的动态 Story SVG。`archify-action` 支持 `auto`、`compare` 和 `code-analysis` 模式，内置 `ts`、`py`、`java`、`kotlin` | 在评审中附版本快照和代码链接 |
| 谁核实事实 | 作者核对条件 | 设计者核对交接 | 维护者核对依赖 | 评审者对照指定提交核实 | 流程负责人确认规则 |

在独立的原生图 HTML 中按 **Shift+E**，可修改文字、样式或拖动节点。时序图、时间线和瀑布图锁定位置。点「完成」（**Done**）前请先按 **Save（`Ctrl`/`⌘` + `S`）** 直接保存编辑后的独立 HTML（在 `archify preview` 中覆写、支持浏览器直接写回文件，或回退下载 `.html`）；仅点「完成」只在当前会话保留修改且不覆写磁盘文件，存储可写时可恢复 `localStorage` 草稿。要调整图的结构，可修改类型化源稿再生成；需要自由绘制时，也可以离线导出可编辑的 `.excalidraw` 文件。

PlantUML 和 D2 都能在本地或 CI 静态出图。[D2 本地 CLI](https://www.d2lang.com/tour/exports/) 执行 `d2 order.d2` 默认导出 SVG 文件 `order.svg`。先用 `d2 layout` 查看[已安装的布局引擎](https://d2lang.com/tour/layouts/)，再比较走线。

<span id="boundaries" class="section-anchor" aria-hidden="true"></span>

## 按评审需求选型（以及什么时候不该选 Archify）

| 用户需求 | 优先选择 | 核心边界 |
| --- | --- | --- |
| 从代码仓库、Git diff 或复杂 Mermaid 草稿生成可追踪、可核对源码的离线交互图 | **Archify** | 10 种图型、Slices 1–6 中文换行自动路由、8 套 SVG 预设（含 4 套手绘）、离线 Direct Edit、`.excalidraw`/`.pptx` 导出、10 套语言、8 语言架构诊断（含 Kotlin）、`archify-pr` 与 `archify-action` CI 防漂移 |
| 保留 Mermaid 语法内嵌 Markdown，只改善 SVG 或终端观感 | **Mermaid + beautiful-mermaid** | 适合 10–15 节点内轻量小图；复杂跨泳道多环仍需切 ELK 或改用结构化路由 |
| 生成后团队仍需完整自由手绘 GUI 画布、长期维护 `.drawio` XML 文件 | **draw.io + drawio-skill** | 完整自由画布与人工排版保留强；XML 源码在 Git PR 中文本 diff 较噪 |
| 多人实时白板脑暴与手绘草图协作 | **Excalidraw（+ MCP）** | 适合设计会共创草图；仅需手绘观感或离线 `.excalidraw` 交付时 Archify v3.5.0 已直接支持 |
| 品牌配色、50+ 模板的编辑级演示图稿 | **Diagram Design** | 偏品牌视觉与演示排版，非代码 diff 静态溯源定位 |

- **选 Mermaid（或 `beautiful-mermaid`）**：图只有十几步、必须直接嵌入 GitHub / 博客 Markdown 代码块，且需要人手随时改几行文本。
- **选 draw.io（diagrams.net）或 ProcessOn**：需要完整自由 GUI 画布反复拖拽并长期维护 `.drawio` 文件，选 draw.io（搭配 [drawio-skill](https://github.com/Agents365-ai/drawio-skill) 可在源数据刷新时保留人工排版）。要用 AI 生成流程图，再在中文模板工作区在线协作，选 ProcessOn。需要从真实代码或草稿交付离线可追踪、支持 **Direct Edit** 局部微调与源码核对的 HTML，选 **Archify**（例如[结账队列 Demo PR](https://github.com/tt-a1i/pr-lens-demo/pull/5)），配合随仓库发布的 **`archify-action`**（目前内置 `ts|py|java|kotlin`，注意不存在名为 `archify-pr-action` 的 Action）实现 CI 漂移检查。
- **选 Excalidraw（含 Excalidraw MCP）**：适合团队和 Agent 持续在同一块多人实时共享白板上共创；若只需手绘质感或导出可编辑 `.excalidraw` 文件，Archify v3.5.0 已内置 4 套手绘 SVG 预设（`sketch`、`pastel`、`playbook`、`notebook`）与 `archify export-excalidraw`（CLI & 查看器）。
- **选 PlantUML、D2 或 LikeC4**：团队已将纯文本图表接入 CI 流水线（D2 v0.9.0+ 已开源内置 TALA），或维护专门的 C4 Architecture-as-Code 模型。
- **选 [Diagram Design](https://github.com/cathrynlavery/diagram-design)、[Fireworks Tech Graph](https://github.com/yizhiyanhua-ai/fireworks-tech-graph) 或 Graphify**：需要 50+ 模板的品牌编辑级图稿选 Diagram Design（Archify 亦已补齐 `editorial` + 4 套手绘预设与 Direction 1 卡片 / Stripe-Linear 连接线 / 49 个可见语义图标（v3.4.0 新增 28 个，另含 `none`）/ Tree Style V2）；需要风格化技术 SVG/校验循环 GIF 及 Draw.io/Excalidraw 互换选 Fireworks Tech Graph；需要持久化可查询 AST 知识图谱以压缩 Agent 跨会话上下文选 Graphify。
- **选 BI 或可观测性工具**：需要监控实时在线指标、告警大盘或实时链路采样；Archify 交付的是创作好的静态 HTML 成品，而非监控后端。

### 同一套订单系统，谁来处理支付失败？

用 **Excalidraw** 开设计会，大家一起拖动人工审核节点，讨论由哪个团队负责。规则定下来后，用 **Mermaid** 把重试条件写进代码旁的 README。评审者需要离线单独追踪失败路径、反查责任方时，再用 **Archify** 交付可点选的 HTML。

迁移前先缩短标签，对比 `flowchart LR` 和 `flowchart TD`。宿主版本和配置允许时，再试 [Dagre 与 ELK](https://mermaid.js.org/config/layouts)。回到实际 README 预览，如果能分清退回补件和银行重试，也能找到放行和取消两个出口，就保留 Mermaid。本地预览与宿主渲染可能不同。

需要在同一份文档里保留评论、管理权限和多人同时编辑时，选 **Eraser.io** 或 **ProcessOn**。分享前确认访客能否打开。离线导出只保留当时的版本，后续修改不会同步。

<span id="workflows" class="section-anchor" aria-hidden="true"></span>

## 四个高频实战场景

### 1. 不限于代码：把生活规划、旅行攻略或复杂决策一页讲透

不需要仓库也能用：看看[一年年假怎么排流程图](cases/life/leave-plan.workflow.html)、[租房看房议价时序图](cases/life/renting.sequence.html)、[月薪现金流去向图](cases/life/monthly-money.dataflow.html)、[求职投递状态机](cases/life/job-search.lifecycle.html)，以及[大城市首次租房签合同避坑 Explainer](cases/explainer/first-rental.html)。更特别的是，因为成品本身就是干净独立的 HTML，社区用户甚至在生成[上海四天 CityWalk 行程图](cases/community/shanghai-citywalk.html)后继续让 Agent 加上高德/小红书跳转、抵达打卡与停留记录。你可以直接在[工作流快速开始](start.html?type=workflow&input=description)用一句话试画。

### 2. 把越画越乱的 Mermaid 草稿快速“挽救成成品”

这份订单示例有两条容易混淆的回路。风控把可疑订单升级给人工审核，缺材料就补件后重审。银行临时失败且还有重试额度才退避重试，拒付或额度耗尽则取消订单。

```mermaid
flowchart LR
  subgraph Review
    proof[Collect proof]
    review{Manual review}
    deny[Record denial]
    cancel[Cancel order]
  end
  subgraph Checkout
    submit[Submit order]
    risk{Risk screen}
    pay[Request payment]
    ship[Release order]
  end
  subgraph Payments
    wait[Back off]
    result{Bank response}
    fail[Log failure]
    receipt[Issue receipt]
  end
  submit --> risk
  risk -->|Clear| pay
  pay --> result
  result -->|Paid| receipt
  receipt --> ship
  risk -->|Escalate| review
  review -->|Approve| pay
  review -->|Reject| deny
  deny --> cancel
  review -->|Incomplete| proof
  proof -->|Resubmit| review
  result -->|Retryable| wait
  wait -->|Retry| pay
  result -->|Final| fail
  fail --> cancel
```

并排打开[已校验的交互成品](cases/mermaid-migration.workflow.html)和 [workflow JSON 源文件](cases/mermaid-migration.workflow.json)，按名称把三个子图对应到泳道。重绘保留了 **12 个节点、3 条泳道、15 条有向边以及 10 条带标签边**（含 3 个判断点的 8 个分支标签，加 `Resubmit` 和 `Retry`）。沿 `Incomplete` 经 `proof` 回到 `review`，再沿 `Retryable` 经 `wait` 回到 `pay`。最后确认 `Final` 走向取消，不再发起扣款。

**`v3.3.5 → v3.4.0` 实跑回归基准数据**（`scripts/replay-corpus.mjs --base v3.3.5 --candidate v3.4.0`，41 份内置示例，0 错误；`mermaid-migration.workflow.json` 通过 `--corpus docs/cases/mermaid-migration.workflow.json` 单独回放）：

- 总渲染+校验耗时：**`10,431.5 → 9,486.9 ms`（`-9.1%`，39/41 加速）**；**`34/41`** 份 SVG 几何升级；**`3` 份旧诊断清零**（`checkout-platform.head.architecture`、`incident-response.workflow`、`release-delivery.workflow`）。
- 核心对标图 `mermaid-migration.workflow`：短端点碎线段 `shortEndpointSegmentCount` **`4 → 1`（`-75%`）**，`minSegmentPx` **`8 → 12 px`（`+50%`）**，`properCrossings: 0`、`resolvedCrossovers: 0`、`maxBends: 0`、`maxStretch: 1.0`，耗时 **`405.2 → 338.6 ms`（`-16.4%`）**。
- **诚实披露的权衡与未归零项：** `rag-pipeline.architecture` `minProjectedNodeTextPx` `8.54 → 7.20 px`；`agent-tool-call.workflow` `shortEndpointSegmentCount` `2 → 3`；`web-app-auto.architecture` `maxBends` `1 → 2`（`+37.2 ms`）；全库仍有 `3` 处 `viewportHeightIssues`；`mermaid-migration.workflow` `minLabelRouteClearance` `14.3 → 11.8 px`、`minProjectedNodeTextPx` `8.0 → 7.37 px`（均无告警）。

按 [Mermaid 输入指南](agent-diagrams.html#mermaid-input)让 Agent 按语义重绘。这不是无损转换器，不保留 Mermaid 的 `classDef` 样式、`click` 回调或宿主特定布局参数。此例已通过 `finalize --quality showcase` 的结构校验、交付检查、成品检查和真实浏览器检查。重试规则仍需订单负责人核实。

### 3. 一张图讲不完的问题：用 Explainer 图文联动一页讲透

科普原理解析、故障复盘、业务方案评审或深度教程，往往既要结论又要图和步骤对照。Archify 的 `.archify.md` 一页式解答会先给出明确结论与理由，再分成面板将文字、表格、步骤与已校验示意图左右并排——**读到哪一步，图上就自动高亮哪一部分**，支持 **4 套高颜值排版风格**、深浅主题、长图/PDF 导出及单面板追问。点击体验真实成品：[P99 尾延迟暴涨一页式解答](cases/explainer/p99-tail-latency.html)与[首次访问 HTTPS 发生了什么](cases/explainer/tls-first-visit.html)。

### 4. 需要源码依据时：梳理、诊断并演示真实代码仓库

让 Agent 沿固定 Git 提交追踪一次请求或一个模块。先用 `draft` 收集已提交的源码片段，核对证据并编写图表补丁，再用 `build` 生成并校验成品。CLI 也支持用 `inspect` 调查仓库（v3.4.0 引入）。节点可以标注文件依据，箭头也能追溯到源码。参见 [MCO 运行时案例](cases/mco-runtime.html)、[MCO 交互架构成品](cases/mco-runtime.architecture.html)和[仓库证据清单](agent-diagrams.html#repository-evidence)。

**架构诊断（Code Analysis）** 在本地提取依赖，不消耗 LLM Token。离线报告包含依赖星图、可旋转的 3D 模型和按优先级排列的静态分析结果。**8 个语言适配器**覆盖 JS/TS、Python、Java、Kotlin、Go、Rust、C 和 C++。Kotlin 支持依赖提取、复杂度分析和词法调用分析。各语言的源码问答、重复代码检测和工具要求见[能力矩阵](https://github.com/tt-a1i/archify/blob/1b2c42e245c5077d2b0a19ec849776b19790b8a4/archify/modules/code-analysis/docs/LANGUAGE-REFERENCE.md#capability-matrix)。

从总览图可下钻到详情图。用 **Story** 可在 Stage 中逐步演示，导出可编辑的 PowerPoint 幻灯片（`archify story pptx`）或录制 1080p 视频（默认 60 fps，`story video` 支持 `--fps 1..120`）。要继续自由绘制，可以用 `archify export-excalidraw` 离线导出 `.excalidraw` 文件。

经授权后，`archify-pr` 可将深浅双主题 SVG 附到 **GitHub PR**，或为 **GitLab MR** 的每个视图附上单一主题的 SVG，也支持动态 Story 导览。可使用 **`archify-action`**（`integrations/github-action/action.yml`）执行 CI 漂移检查，支持 `mode: auto|compare|code-analysis`、`language: ts|py|java|kotlin`、`fail-on-drift` 和持续更新同一条 PR 评论。

<span id="limits" class="section-anchor" aria-hidden="true"></span>

## 选 Archify 之前先确认

- 手边是否有支持读写文件与 Node.js 的 Coding Agent（如 Claude Code、Codex、Cursor、OpenCode 或 GitHub Copilot）？
- 你是否希望跳过繁琐的画图语法和手工对齐，直接获得**十种原生图型**或**四种风格的图文联动 Explainer**？
- 你的读者是否需要点击聚焦、深浅色切换、高清导出（PNG / SVG / WebP / WebM / PDF）或可继续扩展的 HTML 交付物？
- 当场景不需要死守 Markdown 代码块内嵌、而是可以交付一个双击即开的独立 HTML 时，Archify 的体验与说服力优势最明显。

如果只是在文档里随手放三五个框，Mermaid 依然最顺手；需要多人实时白板选 Excalidraw；需要在 `ts|py|java|kotlin` 之外做 CI 静态分析时，请本地调用 Code Analysis CLI（Go/Rust/C/C++ 需对应工具链）。一旦你想用**高颜值、快节奏、强交互**把任何复杂想法、生活攻略或技术系统一眼讲透，建议直接体验 **[Mermaid 转交互 HTML 与 `.excalidraw` 转换器](mermaid-editor.html)**（免登录零上传），配置本地 stdio [Archify MCP Server](mcp.html)，查看专项 [Mermaid 替代方案指南](mermaid-alternative.html)、[Claude Code / Codex / Cursor 实战指南](claude-code-codex-diagrams.html)、[离线拖拽微调、`.excalidraw` 与 `.pptx` 导出指南](offline-edit-excalidraw-pptx.html)、[PR Diff 与 CI 漂移检测指南](pr-diff-ci-drift.html)、[内网离线与私有代码仓指南](local-offline-private-codebase.html)、可复现的 [`v3.3.5 → v3.4.0` 确定性回放基准测试](benchmark.html)、同一个真实 PR 的[Git 架构评审四方实测（Mermaid vs draw.io vs D2 vs Archify）](cases/git-architecture-review.html)，或从[场景指南](guide.html)、[Agent 画图指南](agent-diagrams.html)与[快速上手安装页](start.html)开始尝试。

官方唯一推荐安装命令（同时安装 `archify` 与 `archify-pr`）：`npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent <agent> --global --copy --yes`（项目级安装或原生 Windows 安装 Devin 时去掉 `--global`）。
