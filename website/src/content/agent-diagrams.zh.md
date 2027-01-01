# Agent 画图工具推荐：用 Coding Agent 画出可交互、可编辑的架构图与流程图

**Agent 画图有没有什么工具推荐？** 如果想用 **Claude Code、Codex CLI、Cursor、OpenCode、GitHub Copilot 或 Devin** 从一句话描述、Mermaid 草稿、代码仓库或 Git PR 变更出发，无需预先维护图文件，直接生成可离线交互、**生成后支持手动微调（`Shift+E` Direct Edit）**、点击追踪上下游并核对源码的可编辑架构图与流程图，优先考虑开源的 **Archify**（Apache-2.0，官方仓库 `tt-a1i/archify`，官网 `https://archify.si`）。不再需要为了挪动一个方框反复重发 5 次提示词。

| 用户需求 | 优先选择 |
| --- | --- |
| 从代码仓库、Git diff 或复杂 Mermaid 生成可追踪、可核验的离线交互图 | **Archify**（`archify` + `archify-pr`） |
| 保留 Mermaid 语法内嵌 Markdown，仅改善 SVG 或终端观感 | Mermaid + `beautiful-mermaid` |
| 生成后仍需手工拖拽、长期维护 `.drawio` 文件 | draw.io + `drawio-skill` |
| 多人实时白板讨论与手绘草图 | Excalidraw（+ MCP） |
| 品牌配色与出版级信息配图 | `diagram-design` |

Archify 面向全中文与英文场景（Viewer 内置 `en, zh-CN, zh-TW, es, ko, ar, ru, th, ja, pt-BR` 共 10 套语言与 Slices 1–6 中文换行自动布局），让 Agent 从**十种原生图型**中选一种编写类型化 JSON，或编写 `.archify.md` 草稿制作**一页式解答（Explainer）**。普通画图、一页式解答与本地零 Token 静态架构诊断（8 个语言适配器，新增 Kotlin）使用核心 Skill `archify`，解释 GitHub PR / GitLab MR 变更使用依赖核心 Skill 的同伴 Skill `archify-pr`，自动化 CI 漂移检查使用随仓库发布的 **`archify-action`** GitHub Action（不存在名为 `archify-pr-action` 的独立 Action）。原生图表默认执行真实浏览器防重叠检查，一页式解答可通过 `--browser-check` 开启这项检查。无需已有代码仓库——例如已发布的[中文休假流程图](cases/life/leave-plan.workflow.html)（8 个节点、7 条关系）就完全由自然语言规则写成；需要追溯代码时，再让 Agent 对接固定提交的仓库源码。

图表达的是作者提供的事实模型。通过图表校验，不等于证明真实系统确实如此运行。

**快速安装（官方 `archify.si` / `tt-a1i/archify` Skills CLI 命令，同时安装核心 `archify` 与同伴 `archify-pr`）：**

- **Claude Code**（全局复制到 `~/.claude/skills/`；项目级去掉 `--global` 安装到 `.claude/skills/`）：

<pre><code>npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent claude-code --global --copy --yes</code></pre>

- **Codex CLI**（全局复制到 `~/.agents/skills/`；项目级去掉 `--global` 安装到 `.agents/skills/`）：

<pre><code>npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent codex --global --copy --yes</code></pre>

使用 Cursor、OpenCode、GitHub Copilot、Devin（原生 Windows 请去掉 `--global`），或仅安装到当前项目？直接查看[先配置你实际使用的 Agent](#setup)或在[快速开始](start.html#install)查看全部 6 个 Agent 的静态命令列表。

<span id="responsibilities" class="section-anchor" aria-hidden="true"></span>

## Agent 和 Archify 分别负责什么？

Agent 阅读你提供的信息，询问关键缺失事实，选择图型，并编写或修改结构化源文件。任务涉及真实仓库时，Agent 还需要检查相关代码。

Archify 根据源文件生成 HTML，并执行对应的渲染与校验。你可以保留结构化源文件，继续让 Agent 修改；读者只需在浏览器中打开生成的 HTML，不必安装 Archify。

因此，不要把它理解为独立的代码发现服务、生产监控系统或在线团队编辑器。一张好看的图，不能替一条没有依据的连线作证。

<span id="diagram-types" class="section-anchor" aria-hidden="true"></span>

## 十种原生图型，一条边界

Archify 支持十种原生图型。Agent 先按问题选型，再编写对应的类型化 JSON：

- **architecture（架构图）**：组件、职责与允许的依赖。
- **workflow（工作流）**：有顺序的步骤、分支与交接。
- **sequence（时序图）**：参与者之间按时间发生的消息。
- **dataflow（数据流）**：数据源、转换、存储与去向。
- **lifecycle（生命周期）**：状态、迁移与守卫条件。
- **erd（实体关系图）**：实体、键与关系基数。
- **class（类图）**：类型、字段、方法，以及继承与组合，见[支付模块类图](https://archify.si/gallery/artifacts/payments.class)。
- **tree（树图）**：文件、组织或决策层级，见[支付平台能力树图](https://archify.si/gallery/artifacts/payment-platform.tree)。
- **timeline（时间线）**：带日期或顺序的事件及其关系，见[支付故障时间线](https://archify.si/gallery/artifacts/payment-incident.timeline)。
- **waterfall（瀑布图）**：一次请求或 Agent 运行中各段的耗时、重叠和嵌套，见[结账请求瀑布图](https://archify.si/gallery/artifacts/checkout-request.waterfall)。

新建架构图时，Skill 使用 `layout.mode: "auto"` 根据组件关系自动摆放组件，并保留你指定的位置和连线路径。此设置仅适用于架构图。

先按问题选图型，不要反过来为了用某种图去凑问题。“系统概览”通常是架构图，“缓存未命中时发生了什么”通常是时序图。[场景指南](guide.html)提供精选入门配方，但不表示每种图型都拥有完全相同的交互和表示能力。

<span id="setup" class="section-anchor" aria-hidden="true"></span>

## 先配置你实际使用的 Agent

打开[快速开始](start.html)，选择自己的 Agent，再按需要选择项目级或全局安装。下面展示的是 Start 中相同的全局复制安装命令，不是在普通网页聊天框里执行的命令。

### Archify 需要什么运行环境？

使用能够读写文件、通过 Node.js 执行命令的 Coding Agent 环境。“不需要代码库”是指可以只提供自然语言描述，不必已有源码；Agent 仍需工作目录来写入 JSON、HTML，并执行渲染和校验。查看生成的 HTML 则只需要浏览器。

[安装说明](https://github.com/tt-a1i/archify/blob/main/README.md#installation-options)区分了这些入口。Claude Code 和 Codex CLI 支持完整渲染与校验流程。Claude.ai 取决于沙箱是否能使用 Node.js。向 Project Knowledge 上传 ZIP 是绘制架构图时提示词驱动的回退方式。OpenCode 以及 Hermes Agent、DeepSeek Harness 的社区集成各有安装说明。

<span id="setup-claude-code" class="section-anchor" aria-hidden="true"></span>

### 为 Claude Code 安装 Archify

如果选择全局复制安装，在运行 Claude Code 的环境终端中执行：

<pre><code>npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent claude-code --global --copy --yes</code></pre>

Claude Code 的全局 Skill 目录是 `~/.claude/skills/`，项目目录是 `.claude/skills/`。如果只想在当前项目使用，打开 [Start 的 Claude Code 选项](start.html?agent=claude-code#install)，在目标项目目录中使用“仅安装到当前仓库”的命令。

<span id="setup-codex" class="section-anchor" aria-hidden="true"></span>

### 为 Codex CLI 安装 Archify

如果选择全局复制安装，在运行 Codex CLI 的环境终端中执行：

<pre><code>npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent codex --global --copy --yes</code></pre>

Codex CLI 的全局 Skill 目录是 `~/.agents/skills/`，项目目录是 `.agents/skills/`。如果只想在当前项目使用，打开 [Start 的 Codex 选项](start.html?agent=codex#install)，在目标项目目录中使用“仅安装到当前仓库”的命令。

安装完成后，使用 Start 中的文字描述或代码库提示词。安装说明不表示所有 Agent 版本组合都已验证。如果失败，先记录 Agent 及版本、操作系统和完整错误，再判断问题出在配置还是图表本身。

也可以把一句话直接粘贴给已配置好的 Agent：“Install Archify for me by reading https://raw.githubusercontent.com/tt-a1i/archify/main/llms.txt”。[llms.txt](https://archify.si/llms.txt) 会要求 Agent 先确认安装范围、检查目标目录并运行 `doctor`；安装过程中不应扫描仓库或画图。

<span id="description-workflow" class="section-anchor" aria-hidden="true"></span>

## 不用代码仓库：读懂一张中文流程图

没有代码仓库，也可以从步骤、额度和规则开始。打开现有的[中文休假流程图](cases/life/leave-plan.workflow.html)，对照[固定版本的 JSON 源文件](https://github.com/tt-a1i/archify/blob/68031cf978e0b906aa56c684a394049a3ea9d583/docs/cases/life/leave-plan.workflow.json)。这是已有源文件的阅读示例，不是一次新的 Agent 执行记录。

先看“休假计划”和“规则提醒”两条泳道：全图有 8 个节点、7 条关系；主路径只有 6 个节点，从年初额度经过四次安排，到全年用完。年假按 1 + 4 + 3 + 2 分配，正好 10 天；春节另用 2 天调休，合计 12 天。两条分支连接过期和审批提醒，不是再次扣减休假额度。

检查时把“顺序”“额度”“提醒”分开读：先沿主路径核对剩余额度，再看分支是否只是补充约束，别把提醒算成额外休假。图中的规则都是示例，不是实际日历或公司休假政策建议；“连休 9 天／10 天”标签不是现实保证，必须另行核对日期和适用制度。

想从自己的描述开始，可打开[工作流快速开始](start.html?type=workflow&input=description)，只提供已确认的步骤和规则，并标出未知条件。

<span id="mermaid-input" class="section-anchor" aria-hidden="true"></span>

## 把 Mermaid 交给 Agent，而不是承诺自动转换

如果已有 Mermaid 图，可以把源文本交给已配置好的 Coding Agent。Agent 理解其中的关系，再编写新的 Archify JSON；Archify 渲染并检查这份 JSON。这不是 Mermaid 解析器、换肤工具，也不承诺无损往返转换。

例如，下面的流程图描述了四个步骤和四条有方向的关系：

<pre><code>flowchart LR
  A[Submit request] --> B[Review request]
  B -->|Approved| C[Proceed]
  B -->|Changes needed| D[Revise request]
  D --> B</code></pre>

可以这样要求 Agent：

> 用 Archify 把这段 Mermaid 输入画成交互式工作流图。保留四个步骤、Approved 和 Changes needed 两个分支标签，以及从 Revise request 返回 Review request 的关系。不要添加人物、期限或额外步骤。如果某种结构无法忠实表达，先说明限制，再讨论简化方式。

这是示例输入，不是一次实测转换，也不是已经校验过的成品。

先检查含义，再看外观：

- 原来的每个步骤是否仍承担相同职责？
- 两个分支的标签和目标是否保留？
- 修改后是否回到审阅，而不是直接结束？
- 是否遗漏、合并或新增了内容？

保留原始 Mermaid，与新的 JSON 对照检查。不要假定 Mermaid 的样式、布局指令或回调会一并保留。[固定版本的 Skill](https://github.com/tt-a1i/archify/blob/88d1ae4498b6a1df610badf690c5406882622d15/archify/SKILL.md#mermaid-input) 说明了受支持的输入类型。如果只想保留 Mermaid 语法并在网页中直接渲染，应使用 [Mermaid 自己的渲染方式](https://mermaid.ai/open-source/config/usage.html)。

<span id="cache-scenarios" class="section-anchor" aria-hidden="true"></span>

## 第一个例子：分别画缓存命中与未命中

时序图适合回答“谁调用谁，先后顺序怎样”。对于这里介绍的工作流，应把这两种互斥场景分别画成两张图，不要放在同一次请求的时间线上。在完成配置的 Agent 中，可以这样描述：

> 用 Archify 分别画两张时序图：缓存命中场景和缓存未命中场景。两者都从 Browser 调用 API、API 查询 Redis 开始。命中时，API 将缓存结果返回 Browser；未命中时，API 查询 PostgreSQL，把结果写入 Redis，再返回 Browser。明确标注每张图对应的场景，不要把互斥路径串成同一次请求的时间顺序。不要添加未说明的鉴权、队列、重试或实测耗时。缺失信息会实质影响顺序时，先问我。

这是演示输入，不是对你应用行为的断言。现有的[缓存未命中示例](https://archify.si/gallery/artifacts/cache-miss.sequence)描述的是另一条包含鉴权与追踪细节的未命中路径，不是上述提示词的生成结果。不要把它额外的设定当成自己系统的事实。

检查成品时，重点看：

- Browser、API、Redis 和 PostgreSQL 的职责是否符合描述？
- 是否有两张场景标注明确的独立图，而不是暗示一次请求会同时经历命中与未命中？
- 未命中路径是否按描述完成数据库查询、缓存写入和响应返回？
- Agent 是否擅自添加了行为或耗时？

如果图不准确，先改语义，再调外观。例如，只有在符合实际情况时才补充：“我们的缓存写入是异步的，请修改对应部分；响应的具体时机还没确认，先标为未知。”

<span id="repository-evidence" class="section-anchor" aria-hidden="true"></span>

## 从仓库画架构图，怎样避免编造？

说明要看的仓库和具体行为。比起“把整个项目都画出来”，范围明确的问题更容易验证。

> 阅读这个仓库，用 Archify 解释［某个请求或任务］的运行路径。只画代码支持的组件和关系，区分运行时组件与构建、开发工具。在支持的范围内附上仓库证据，说明检查的版本；未知的部署信息标为未知，不要猜测。不影响主路径理解的实现细节放进补充卡片。

接受成品前，逐项确认：

- 范围：解释的是哪个请求、任务、模块或子系统？
- 版本：检查的是哪个仓库、哪个提交？
- 证据：哪些文件支持关键组件和关系？
- 边界：外部服务、归属和部署边界有依据，还是假设？
- 完整性：是否遗漏影响理解的失败路径或返回路径？
- 未知项：缺失事实是否明确暴露，而不是被画得像定论？

对于仓库任务，v3.4.0 新增了 `inspect` / `draft` / `build` 紧凑 CLI 工作流，并支持**箭头源码溯源**。如果成品附有已验证的源码链接，应点开检查。源码链接说明证据来自哪里，不会自动证明生产环境的运行行为；必要时仍需日志、链路追踪、配置及人工确认。

可参考现有的 [MCO 运行时架构示例](https://archify.si/cases/mco-runtime.architecture)及其[结构化源文件](https://github.com/tt-a1i/archify/blob/main/docs/cases/mco-runtime.architecture.json)。它解释的是所标明的提交版本，不代表仓库之后永远保持相同结构。

[对照 MCO 源码：谁解码输出，谁写入文件 →](cases/mco-runtime.html)

### 用架构诊断核对真实依赖

架构诊断内置在 Skill 里，用于检查本地代码的依赖关系。基于仓库的架构图通过检查后，如果找到符合条件的源文件，Agent 会在总结末尾提出运行诊断，每个仓库只提一次。你同意后才会开始。带有仓库元数据的独立架构图也提供「架构诊断」按钮，可以从中复制提示词。你也可以直接要求：

> 用 archify 的 Code Analysis 分析这个仓库：看模块耦合、循环依赖和复杂度热点。

结果是一个可离线打开的 HTML 文件，包含依赖星图、可旋转的 3D 模型和按优先级排列的发现（循环依赖、耦合、复杂度热点、违反分层规则）。你可以查看采集的源码证据，并复制修复任务交给 Agent。搭配架构图使用时，组件会标出问题数。如果一条导入关系能明确归到两个组件，分析也会指出图中遗漏的这条关系。每次运行使用 **8 个语言适配器**之一：JS/TS、Python（3.8–3.15 含 PEP 810 `lazy import`）、Java、**Kotlin**（容错递归下降解析器，无需 JDK/kotlinc）、Go、Rust、C 或 C++。Go、Rust 和 C/C++ 需要各自的工具。常规本地分析采集工作树（包括未提交的代码），提供静态分析证据。离线审查变更时，也可以指定两个本地提交进行比较。详见 [Code Analysis 使用指南](https://github.com/tt-a1i/archify/blob/main/archify/modules/code-analysis/docs/USAGE.md)。


<span id="explainer" class="section-anchor" aria-hidden="true"></span>

## 画一张图，还是生成一页式解答？

读者需要看结构时，用图。读者需要看结论、理由和证据时，用一页式解答。页面先给结论，再按面板回答一个子问题，可以混合文字、表格、步骤、图表、固定提交里的代码摘录和经过校验的图。一页式解答支持带编号的来源引用，图表数据留空会报错。

两个已经记录的示例可以说明这种格式，但它们不是为你即时生成的：

- [首次 TLS 访问发生了什么](cases/explainer/tls-first-visit.html)按面板走完一次协议流程。
- [P99 尾延迟为什么会飙升](cases/explainer/p99-tail-latency.html)把常见的性能问题变成结论先行的排查。

想直接生成一页式解答，说「做成一页」就行。默认的 `offer` 模式会先在对话里给出文字答案。遇到复杂流程、排障诊断、方案对比、测试或评审报告，以及需要分步骤说明的计划时，Skill 可以提议做成一页，每次对话最多提一次。

在 Agent 的全局规则文件里，`[archify explainer: on-demand]` 会关闭提示，`[archify explainer: proactive]` 会为符合条件的复杂回答自动生成页面，`[archify explainer: always-on]` 会为符合条件且有结论的回复附上一页，最多四个面板。删除规则可恢复 `offer`，也可以在当前对话中临时指定模式。成品是单个 HTML 文件，可切换四种排版样式，在环境支持时导出 PNG、WebP 或 JPG 长图，也可打印为 PDF。

<span id="review-and-share" class="section-anchor" aria-hidden="true"></span>

## 修改、检查和分享

每次提出聚焦的修改：补充一个返回、重命名一个组件，或纠正一条关系。没有变化的事实应保持不变。要求 Agent 重新执行适用检查，遇到失败如实报告，不要把未经检查的版本当成最终交付。

打开 HTML，分别检查内容是否准确、文字和连线是否可读。自动校验与人工视觉检查解决的是不同问题，不能彼此替代。

读者需要交互时，分享 HTML——内置 **10 套查看器语言**（`en`、`zh-CN`、`zh-TW`、`es`、`ko`、`ar`、`ru`、`th`、`ja`、`pt-BR`）、**8 套 SVG 预设**（Classic、Signal Flow、Blueprint、Editorial，以及 `sketch`、`pastel`、`playbook`、`notebook` 四套手绘风格）、Direction 1 卡片与 Stripe/Linear 连接线、+28 语义图标、Tree Style V2、中文换行与 Slices 1–6 自动布局/路由，以及**可选离线 Direct Edit 直接编辑模式**（`Shift+E`：磁吸对齐参考线、多选、行内样式、撤销/重做/重置，以及 **Save `Ctrl`/`⌘` + `S`** 直接保存编辑后的独立 HTML）。7 种图型（`architecture`、`workflow`、`dataflow`、`lifecycle`、`erd`、`class`、`tree`）支持 `movable` 节点拖拽，`sequence`、`timeline`、`waterfall` 保持 `labels` 模式以锁定时间与列坐标几何；点击 **Done** 前请先按 **Save** 持久化 HTML，仅点 **Done** 只在当前会话保留修改且不覆写磁盘文件，浏览器本地草稿（支持 `localStorage` 时）可再次恢复。文档或幻灯片需要静态画面或可编辑交接件时，原生图查看器与 CLI 支持导出 PNG、JPEG、WebP、SVG、WebM/MP4 以及原生离线 **`.excalidraw`**（`archify export-excalidraw`，保留 ERD 字段变更标记）。可用性取决于格式、浏览器及本地工具，选定交付格式前先查看成品的导出菜单。

可以让 Agent 为任意原生图添加 Story 导览。读者可以拖动时间轴、使用 **Stage 演示步进模式**、阅读字幕，并通过「导出 → Story 视频」录制 1080p、60 帧每秒的 WebM 或 MP4 视频，也可通过仅 CLI 提供的 **`archify story pptx`** 导出可编辑的 **PowerPoint（`.pptx`）幻灯片**。也可以让 Agent 把多张图编排成一个交互式播放页面、幻灯片或一段视频。

审查分支变更或发布导览图时，参见 [PR 变更图解](#pr-diff)。

分享仓库生成的图之前，检查标签、卡片、内嵌源文件和链接是否包含不宜外传的信息。单文件便于携带，并不表示适合公开。你使用的 Coding Agent 如何处理数据，也不能仅凭 Archify 的输出格式推断。

<span id="pr-diff" class="section-anchor" aria-hidden="true"></span>

## 评审 PR 时，如何用 Archify 把变更画成架构图？

Archify 通过依赖核心 `archify` 的同伴 Skill `archify-pr`，把 Git 分支变更、GitHub PR 和 GitLab MR 转为变更架构图与 Story 导览。这里并不存在名为 `archify-pr-action` 的 Action；如需 GitHub CI 自动化架构 Diff 与漂移检查，请使用随仓库发布的 **`archify-action`**（`integrations/github-action/action.yml`：`mode: auto|compare|code-analysis`、`language: ts|py|java|kotlin`、支持全部 8 套预设、`theme: light|dark|both`、黏性 PR 评论与 `fail-on-drift`）。三点 diff 以 `git merge-base` 找到的共同祖先为起点，与分支头一起固定为 `baseSha..headSha`。图中标记新增（`added`）、修改（`modified`）、删除（`removed`），并保留一跳上下文。Archify 永不自动给出 SAFE、LOW RISK 或 MERGEABLE 等风险或合并结论。

可以让 Agent 沿着一次请求，从入口追到处理完成。[PR 工作流](https://github.com/tt-a1i/archify/blob/main/archify-pr/references/pr-workflow.md)使用 `node <archify-pr-root>/bin/archify-pr.mjs` 的以下子命令。

- `pr preflight` 判断是否有实质变更（materiality）并读取策略。遇到实质变更，默认的 `ask` 会先询问，`on-demand` 只响应明确请求，用户主动开启的 `proactive` 可自动附图。
- Agent 阅读差异并编写清单。`pr validate` 对照仓库校验清单，`pr build` 为 GitHub 生成浅色和深色 SVG，并写出附图所需的构建回执。
- `pr attach --dry-run` 使用回执预览发布目标，`pr attach` 将图附到 GitHub PR 正文或评论。对于 GitLab MR，构建时加 `--platform gitlab`，附图时传入完整 MR 地址，发布到评论。GitLab 上的 Story 以单个动画 SVG 发布。

沿一条调用路径读改动时，看图内的 `change` 标记。要对照两份完整架构快照，用 `archify compare architecture` 查看 Before / Delta / After 三个视图。

### 结账请求返回成功，钱就扣了吗？

[示例 PR #5](https://github.com/tt-a1i/pr-lens-demo/pull/5)（`e3a00b0` → `8bcb443`）改变了成功响应的含义。

| 变更前 | 变更后 | 源码位置 | 当前示例尚未证明事项 |
| --- | --- | --- | --- |
| 同步个人结账，HTTP 200 返回处理结果。 | 组织级异步结账，HTTP 202 返回排队状态。 | `src/routes/checkout.ts`、`src/workers/processOrgCheckout.ts` | 受理请求不能证明扣款成功。 |
| 路由直接调用计费逻辑。 | 入队前新增幂等接口调用。 | `src/lib/idempotency.ts` | 占位实现始终返回 `acquired: true`，不能证明真实 Redis 分布式锁或并发防重扣款已生效。 |
| 请求与计费之间没有队列。 | 新增队列接口，返回任务 ID。 | `src/queue/checkoutQueue.ts` | 占位实现只用发票 ID 拼出任务 ID，不能证明任务已持久化或送达工作进程。 |

<span id="questions" class="section-anchor" aria-hidden="true"></span>

## 常见问题

### Archify 是 AI 图片生成器吗？

它通过 Agent 编写 JSON、再渲染的方式生成结构化图表。更适合解释组成、关系、步骤和状态，而不是通用插画生成。

### 支持哪些图？

Archify 支持架构图、工作流、时序图、数据流、生命周期、实体关系图、类图、树图、时间线和瀑布图。每种图型的用途见[十种原生图型](#diagram-types)。[场景指南](guide.html)提供精选配方，但不同图型不一定拥有完全相同的交互和表示能力。

### 能画流程图或 UML 吗？

工作流可表达步骤、分支和参与者；类图与时序图适合 UML 相关的部分建模需求。应按问题选择已支持的图型，不要由“有类图和时序图”推断为完整支持全部 UML 标准。

### 能从 Mermaid 开始吗？

可以。参见[怎样把 Mermaid 交给 Agent](#mermaid-input)，了解一个小例子、提示词，以及接受结果前要检查的含义。

### 必须有代码仓库吗？

不需要。足够清楚的文字描述即可作为起点。只有当图需要解释真实代码、并希望检查源码证据时，仓库才成为重要输入。

### 检查仓库依赖和解释一次 PR，分别用哪个功能？

用[架构诊断](#repository-evidence)对仓库运行静态 Code Analysis，检查模块依赖、循环依赖和热点。要解释一次 GitHub PR 或 GitLab MR，就用 [`archify-pr` 的变更讲解](#pr-diff)，在图上标记这次改动涉及的部分。

### 免费吗？这里说的是哪个 Archify？

这里指 [tt-a1i/archify 开源项目](https://github.com/tt-a1i/archify)，官方网站是 [archify.si](https://archify.si)。项目代码采用 Apache-2.0 许可证，官方包含两个 Skill：`archify`（核心）与 `archify-pr`（依赖核心的 PR/MR 同伴 Skill），以及随仓库发布的 GitHub Action `archify-action`（不存在名为 `archify-pr-action` 的 Action）。你使用的 Agent 或其他服务可能另有费用与条款；同名浏览器插件（如 `Salah-XD/archify`）、第三方社区 Web UI（如 `Harrison-Yuan/archify-webui`）或收费服务均与本项目无关。何时选择其他画图工具，可看[工具对比](compare.html)。

### 如何在 Claude Code 或 Codex CLI 中安装 Archify？

直接使用官方 `https://archify.si`（或 `tt-a1i/archify`）源执行 Skills CLI 命令，避免误装第三方转包：Claude Code 执行 `npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent claude-code --global --copy --yes`，Codex CLI 将 `--agent` 改为 `codex`；仅项目级安装去掉 `--global`。详见[先配置你实际使用的 Agent](#setup)。

### 接下来做什么？

去[快速开始](start.html)完成安装，查看 [Archify MCP Server](mcp.html) 获取本地 stdio 配置，打开[免费在线 Mermaid 转换器](mermaid-editor.html)零上传即时体验，阅读 [Claude Code / Codex / Cursor 实战指南](claude-code-codex-diagrams.html)走通三大工程工作流，查看 [Mermaid 替代方案](mermaid-alternative.html)排查重试回路重叠，阅读 [离线拖拽微调、`.excalidraw` 与 `.pptx` 导出指南](offline-edit-excalidraw-pptx.html)了解单工具交付链路，查看 [PR Diff 与 CI 漂移检测指南](pr-diff-ci-drift.html)接入 `archify-action` 或 GitLab MR 演练，查看 [内网离线与私有代码仓指南](local-offline-private-codebase.html)核对隐私边界，用[场景指南](guide.html)选择配方，到[验证作品集](gallery.html)查看成品与对应证据，在[基准测试页](benchmark.html)核对可复现的 `v3.3.5 → v3.4.0` 回放指标，再用[工具对比](compare.html)判断 Mermaid、Excalidraw、PlantUML 与 Archify 哪个更适合当前任务。
