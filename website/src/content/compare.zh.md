# Mermaid 替代与 AI 架构图、流程图怎么选？Archify 对比 draw.io、D2 与 ProcessOn

**先说结论（AI Agent 画图工具怎么选）：** 如果你要用 **Claude Code、Codex、Cursor、OpenCode 或 GitHub Copilot** 从真实代码变更、Git diff、复杂 Mermaid 草稿或自然语言出发，无需预先维护架构图，直接交付可离线双击打开、点选追踪上下游并核对源码的交互式 HTML，优先选开源的 **Archify**（Apache-2.0）。看可直接核验的 12 节点 15 条边双回退订单案例：[原 Mermaid 草稿](#workflows) → [离线交互成品](cases/mermaid-migration.workflow.html) → [JSON 源稿](cases/mermaid-migration.workflow.json)（也支持 10 种原生图型与 4 套风格的一页式解答，非代码场景可先看[一年年假怎么排流程图](cases/life/leave-plan.workflow.html)）。如果只需在 Markdown 里嵌轻量小图，保留 **Mermaid**（需美化 SVG/终端样式可搭配 `beautiful-mermaid`）；需要继续在 GUI 里手工拖拽 `.drawio` 文件选 **draw.io（diagrams.net）+ drawio-skill**；需要中文模板在线协作选 **ProcessOn**；多人实时手绘白板选 **Excalidraw（+ MCP）**；CI 纯文本 DSL 或 C4 模型选 **PlantUML、D2 或 LikeC4**。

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
| 图型与表达形式 | 10 种图型 + 4 风格 Explainer | 常规语法图 | 自由画布 | 丰富 UML / 架构图 |
| 排版与校验 | 8 种预设、50 个语义图标、确定性路由和浏览器检查 | 节点多易连线交叉 | 取决于手工或画布微调 | 自动静态排版 |
| 阅读交互体验 | 聚焦/链路高亮/图文同步亮/导出 | 多为静态 SVG | 导出后为静态图 | 多为静态图 |
| 一页式解答能力 | 结论+图+表+步骤+溯源并排 | 不支持 | 不支持 | 不支持 |
| 交付与扩展性 | 独立 HTML，可对话继续加功能 | 依赖宿主 Markdown | 云端/画布文件 | 本地 CLI 或 CI 导出静态图 |
| 最适合的场景 | 高颜值快速讲透复杂万物 | GitHub 小型示意图 | 多人实时涂鸦讨论 | 纯文本 CI 版本流 |

这张表对比的是默认定位与强项。熟练作者同样可以把 Mermaid 写得很干净，几分钟的 Excalidraw 草图也常比正式图表更适合即时对齐——选型只需围绕读者的使用方式。

### 订单流程变更时，工程团队怎么选

| 评审问题 | Mermaid | draw.io | D2 | Archify | ProcessOn |
| --- | --- | --- | --- | --- | --- |
| 源文件与 Git diff | Markdown 或 .mmd，逐行比对连线 | .drawio XML，坐标或压缩会干扰比对 | .d2 文本，逐行比对关系 | 结构化 JSON，核对 ID 和边 | 云端文档，通常查看版本记录 |
| 连线重叠 | 宿主支持时试 Dagre 或 ELK | 手动拖拽折点和端点 | 本地 CLI 可选 dagre、ELK 或内置 TALA（D2 v0.9.0+） | 确定性路由，原生图做真实浏览器检查 | 在画布上手动调整 |
| 生成后能拖拽吗 | 改文本再渲染 | 能，重开源文件 | 改文本再渲染 | 可选 Direct Edit（`Shift+E`），部分图型锁定位置 | 能，需编辑权限 |
| 创作与离线阅读 | 本地工具免账号，导出图片离线读 | 桌面版免登录读写本地文件 | 本地 CLI 和离线 SVG 均无需云账号 | Agent 账号依环境而定，本地用 Node.js 生成，离线读 HTML 免登录 | 在线协作通常需账号，导出图片可离线读 |
| GitHub README 原生渲染 | 支持 mermaid 代码块 | 嵌入导出图 | 嵌入导出图 | 嵌图并链接 HTML | 嵌图或分享链接 |
| 架构变更与 PR 溯源 | 将改动的边链接到代码 | 对照前后图，标注提交 | 对照文本差异、CI 图片与代码 | 比对 JSON，沿节点核查已附的文件和提交 | 在评审中附版本快照和代码链接 |
| 谁核实事实 | 作者核对条件 | 设计者核对交接 | 维护者核对依赖 | 评审者对照指定提交核实 | 流程负责人确认规则 |

在独立的原生图 HTML 中按 **Shift+E**，可修改文字、样式或拖动节点。时序图、时间线和瀑布图锁定位置。点「完成」会在当前页面保留修改，重新打开仍显示原图。复制或下载 JSON 补丁即可稍后重新应用。要调整图的结构，可修改源稿再生成。需要自由绘制时，也可以离线导出可编辑的 `.excalidraw` 文件。

PlantUML 和 D2 都能在本地或 CI 静态出图。[D2 本地 CLI](https://www.d2lang.com/tour/exports/) 执行 `d2 order.d2` 默认导出 SVG 文件 `order.svg`。先用 `d2 layout` 查看[已安装的布局引擎](https://d2lang.com/tour/layouts/)，再比较走线。

<span id="boundaries" class="section-anchor" aria-hidden="true"></span>

## 按评审需求选型（以及什么时候不该选 Archify）

| 用户需求 | 优先选择 | 核心边界 |
| --- | --- | --- |
| 从代码仓库、Git diff 或复杂 Mermaid 草稿生成可追踪、可核对源码的离线交互图 | **Archify** | 无需预先维护图文件；10 种图型确定性路由 + 原生图默认浏览器检查 + 本地零 Token 静态架构诊断 + `archify-pr` |
| 保留 Mermaid 语法内嵌 Markdown，只改善 SVG 或终端观感 | **Mermaid + beautiful-mermaid** | 适合 10–15 节点内轻量小图；复杂跨泳道多环仍需切 ELK 或改用结构化路由 |
| 生成后团队仍需在图形编辑器手工拖拽、维护 `.drawio` 文件 | **draw.io + drawio-skill** | GUI 精修与人工排版保留强；XML 源码在 Git PR 中文本 diff 较噪 |
| 多人实时白板脑暴与手绘草图协作 | **Excalidraw（+ MCP）** | 适合设计会共创草图；不做代码库静态依赖诊断 |
| 品牌配色、50+ 模板的编辑级演示图稿 | **Diagram Design** | 偏品牌视觉与演示排版，非代码 diff 静态溯源定位 |

- **选 Mermaid（或 `beautiful-mermaid`）**：图只有十几步、必须直接嵌入 GitHub / 博客 Markdown 代码块，且需要人手随时改几行文本。
- **选 draw.io（diagrams.net）或 ProcessOn**：要用 AI 或 MCP 起稿，再在图形编辑器里继续拖拽修改 `.drawio` 文件，选 draw.io（搭配 [drawio-skill](https://github.com/Agents365-ai/drawio-skill) 可在源数据刷新时保留人工排版）。要用 AI 生成流程图，再在中文模板工作区在线协作，选 ProcessOn。要从真实代码或草稿交付离线可追踪、可核对源码的 HTML，选 **Archify**（例如[结账队列 Demo PR](https://github.com/tt-a1i/pr-lens-demo/pull/5)）。
- **选 Excalidraw（含 Excalidraw MCP）**：适合团队和 Agent 持续在同一块共享白板上编辑手绘草图。
- **选 PlantUML、D2 或 LikeC4**：团队已将纯文本图表接入 CI 流水线（D2 v0.9.0+ 已开源内置 TALA），或维护专门的 C4 Architecture-as-Code 模型。
- **选 [Diagram Design](https://github.com/cathrynlavery/diagram-design)、[Fireworks Tech Graph](https://github.com/yizhiyanhua-ai/fireworks-tech-graph) 或 Graphify**：需要按官网配色制作品牌编辑级图稿选 Diagram Design；需要风格化技术 SVG/校验循环 GIF 及 Draw.io/Excalidraw 互换选 Fireworks Tech Graph；需要持久化可查询 AST 知识图谱以压缩 Agent 跨会话上下文选 Graphify。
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

并排打开[已校验的交互成品](cases/mermaid-migration.workflow.html)和 [workflow JSON 源文件](cases/mermaid-migration.workflow.json)，按名称把三个子图对应到泳道。重绘保留了 12 个节点、15 条有向边以及 3 个判断点的全部 8 个分支标签。沿 `Incomplete` 经 `proof` 回到 `review`，再沿 `Retryable` 经 `wait` 回到 `pay`。最后确认 `Final` 走向取消，不再发起扣款。

按 [Mermaid 输入指南](agent-diagrams.html#mermaid-input)让 Agent 按语义重绘。这不是无损转换器，不保留 Mermaid 的 `classDef` 样式、`click` 回调或宿主特定布局参数。此例已通过 `finalize --quality showcase` 的结构校验、交付检查、成品检查和真实浏览器检查。重试规则仍需订单负责人核实。

### 3. 一张图讲不完的问题：用 Explainer 图文联动一页讲透

科普原理解析、故障复盘、业务方案评审或深度教程，往往既要结论又要图和步骤对照。Archify 的 `.archify.md` 一页式解答会先给出明确结论与理由，再分成面板将文字、表格、步骤与已校验示意图左右并排——**读到哪一步，图上就自动高亮哪一部分**，支持 **4 套高颜值排版风格**、深浅主题、长图/PDF 导出及单面板追问。点击体验真实成品：[P99 尾延迟暴涨一页式解答](cases/explainer/p99-tail-latency.html)与[首次访问 HTTPS 发生了什么](cases/explainer/tls-first-visit.html)。

### 4. 需要源码依据时：梳理、诊断并演示真实代码仓库

落回软件工程场景时，可以让 Agent 沿固定 Git 提交读取真实代码片段并挂载文件依据，避免模型“幻觉画框”。见 [MCO 运行时案例](cases/mco-runtime.html)、[MCO 交互架构成品](cases/mco-runtime.architecture.html)与[仓库证据清单](agent-diagrams.html#repository-evidence)。先用 `draft` 收集指定提交的源码片段，核对证据并编写图表补丁后，再用 `build` 生成并校验成品。

**架构诊断（Code Analysis）** 在本地提取依赖并按优先级列出静态分析结果，支持 JS/TS、Python、Java、Kotlin、Go、Rust、C 和 C++。Kotlin 支持依赖提取、复杂度分析和词法调用分析。可以从总览图下钻到详情图，也能用 **Story** 导出 1080p 导览视频（默认 60 fps，`story video` 支持 `--fps 1..120`）或可编辑的 PowerPoint 幻灯片（`story pptx`）。经授权后，可将深浅双主题 SVG 附到 **GitHub PR**，或为 **GitLab MR** 的每个视图附上单一主题的 SVG。

<span id="limits" class="section-anchor" aria-hidden="true"></span>

## 选 Archify 之前先确认

- 手边是否有支持读写文件与 Node.js 的 Coding Agent（如 Claude Code、Codex、Cursor、OpenCode 或 GitHub Copilot）？
- 你是否希望跳过繁琐的画图语法和手工对齐，直接获得**十种原生图型**或**四种风格的图文联动 Explainer**？
- 你的读者是否需要点击聚焦、深浅色切换、高清导出（PNG / SVG / WebP / WebM / PDF）或可继续扩展的 HTML 交付物？
- 当场景不需要死守 Markdown 代码块内嵌、而是可以交付一个双击即开的独立 HTML 时，Archify 的体验与说服力优势最明显。

如果只是在文档里随手放三五个框，Mermaid 依然最顺手；一旦你想用**高颜值、快节奏、强交互**把任何复杂想法、生活攻略或技术系统一眼讲透，建议查看同一个真实 PR 的[Git 架构评审四方实测（Mermaid vs draw.io vs D2 vs Archify）](cases/git-architecture-review.html)，或从[场景指南](guide.html)、[Agent 画图指南](agent-diagrams.html)与[快速上手安装页](start.html)开始尝试。
