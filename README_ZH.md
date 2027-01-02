<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/archify-lockup-dark.svg" />
    <img src="docs/assets/archify-lockup-light.svg" alt="Archify" width="440" height="121" />
  </picture>
</p>
<h3 align="center">AI Agent 可交互、可编辑的绘图工具 —— 把想法、文档或代码仓库变成支持离线 <code>Shift+E</code> Direct Edit 的可校验 HTML 图表。</h3>

<p align="center"><img src="docs/assets/archify-readme-hero.png" alt="Archify — interactive and editable diagrams" width="960" /></p>

<p align="center"><strong>官方入口：</strong> <a href="https://archify.si">archify.si</a> · <a href="https://github.com/tt-a1i/archify">GitHub</a><br/>Archify 开源免费。第三方提供的在线服务、收费套餐由其运营方负责，不代表 Archify 官方。 <a href="#official-services">查看详细说明 →</a></p>

<p align="center">把想法、文档或代码仓库描述给 Claude Code、Codex、Cursor 或 Devin，Archify 就能生成经过校验的独立可交互、可编辑 HTML 图表，支持离线 <code>Shift+E</code> Direct Edit（7 种图型可拖拽；<code>sequence</code>、<code>timeline</code> 与 <code>waterfall</code> 保持 <code>labels</code> 模式；支持 <code>Ctrl</code>/<code>⌘</code>+<code>S</code> 直接保存独立 HTML）；也能生成结论先行的一页式解答，覆盖技术深挖、旅行行程与知识地图。</p>

<p align="center"><strong>10 种原生图型 · 离线 Shift+E Direct Edit · 8 套预设（含 4 套手绘）· .excalidraw 与仅 CLI .pptx 导出 · 8 语言架构诊断（含 Kotlin）· archify-action 防漂移门禁 · 10 套 Viewer 语言 · 一页式解答</strong></p>

<p align="center"><strong>浏览器免安装体验：</strong> <a href="https://archify.si/zh/mermaid-editor"><strong>打开免费在线 Mermaid 转换器 →</strong></a> —— 粘贴 Mermaid 图表（<code>flowchart</code>、<code>sequenceDiagram</code>、<code>stateDiagram-v2</code>、<code>erDiagram</code>、<code>classDiagram</code>、<code>timeline</code>），全程纯前端本地转为可编辑 HTML、确定性 SVG 与 <code>.excalidraw</code>（免登录、零上传）。</p>

<p align="center"><strong>本地 stdio MCP Server：</strong> 运行 <code>node &lt;skill-dir&gt;/bin/archify.mjs mcp</code>（暴露 8 个确定性工具：<code>archify_get_template</code>、<code>archify_validate</code>、<code>archify_render</code>、<code>archify_finalize</code>、<code>archify_export_excalidraw</code>、<code>archify_code_analysis</code>、<code>archify_story_pptx</code>、<code>archify_compare</code>）—— <a href="docs/mcp.md">docs/mcp.md</a> · <a href="https://archify.si/zh/mcp">archify.si/zh/mcp</a>（<code>@tt-a1i/archify-mcp</code> 规划中，尚未发布到 npm）。</p>

<p align="center">看看社区正在创造什么，也想想你还能用它做些什么。</p>

<p align="center">
  <a href="https://archify.si/zh/gallery"><strong>交互演示</strong></a> &nbsp;·&nbsp;
  <a href="#start"><strong>开始使用</strong></a> &nbsp;·&nbsp;
  <a href="https://archify.si/zh/guide"><strong>场景指南</strong></a> &nbsp;·&nbsp;
  <a href="#社区交流"><strong>社区交流</strong></a> &nbsp;·&nbsp;
  <a href="./README.md"><strong>English</strong></a> &nbsp;·&nbsp;
  <a href="./README_JA.md"><strong>日本語</strong></a> &nbsp;·&nbsp;
  <a href="./README_KO.md"><strong>한국어</strong></a>
</p>

<p align="center">
  <a href="https://trendshift.io/repositories/31352?utm_source=repository-badge&amp;utm_medium=badge&amp;utm_campaign=badge-repository-31352" target="_blank" rel="noopener noreferrer"><img src="https://trendshift.io/api/badge/repositories/31352" alt="tt-a1i/archify | Trendshift" width="250" height="55" /></a>
</p>

<p align="center">
  <a href="https://github.com/tt-a1i/archify/stargazers"><img src="https://img.shields.io/github/stars/tt-a1i/archify?style=flat-square&amp;color=E5B650&amp;logo=github&amp;label=Stars" alt="GitHub stars" /></a>
  <a href="https://skills.sh/tt-a1i/archify/archify"><img src="https://img.shields.io/badge/installs-200K%2B-0EA5E9?style=flat-square" alt="200K+ installs on skills.sh" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-22c55e?style=flat-square" alt="Apache License 2.0" /></a>
  <a href="#安装方式"><img src="https://img.shields.io/badge/works_with-Claude_Code_%7C_Codex_%7C_Cursor_%7C_OpenCode_%7C_Copilot-7C3AED?style=flat-square" alt="Works with Claude Code, Codex, Cursor, OpenCode, and GitHub Copilot" /></a>
  <a href="CHANGELOG.md#350--2026-12-27"><img src="https://img.shields.io/badge/version-3.5.0-0891b2?style=flat-square" alt="Stable version 3.5.0" /></a>
</p>

<p align="center">
  <a href="https://archify.si/zh"><img src="https://img.shields.io/badge/Website-0891B2?style=for-the-badge" alt="Archify website" /></a>
  <a href="https://discord.gg/6xWMjgCeUq"><img src="https://img.shields.io/badge/Discord-5865F2?style=for-the-badge&amp;logo=discord&amp;logoColor=white" alt="Join Archify on Discord" /></a>
  <a href="#社区交流"><img src="https://img.shields.io/badge/WeChat-07C160?style=for-the-badge&amp;logo=wechat&amp;logoColor=white" alt="Archify WeChat group" /></a>
  <a href="#社区交流"><img src="https://img.shields.io/badge/QQ-1688D8?style=for-the-badge&amp;logo=qq&amp;logoColor=white" alt="Archify QQ group" /></a>
  <a href="https://x.com/t20000622yy"><img src="https://img.shields.io/badge/Creator_on_X-181717?style=for-the-badge&amp;logo=x&amp;logoColor=white" alt="Follow the creator on X" /></a>
  <a href="#支持-archify"><img src="https://img.shields.io/badge/Support-E2500E?style=for-the-badge" alt="Support Archify" /></a>
</p>

<p align="center"><a href="#sponsors"><strong>❤️ 合作与赞助伙伴：Devin · Modelflare · OpenLux · 柚子API（Yuzuapi）</strong></a></p>

## 看看 Archify 能做什么

<!-- archify-launch-video -->

https://github.com/user-attachments/assets/88ec3f95-102b-417a-a392-0100b9daaca1

**一句话，看懂你的项目。** 60 秒带你看完：整个仓库的依赖星图、标在架构图上的诊断结果、真实 PR 讲解，以及导出视频。[试试可交互示例 ↗](https://archify.si/zh/gallery) · [查看示例 PR 变更演练 ↗](https://github.com/tt-a1i/pr-lens-demo/pull/5)

<a id="sponsors"></a>

## ❤️ 赞助伙伴

<table>
<tr>
<td align="center" valign="top">
  <a href="https://devin.ai"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/sponsors/Devin_Primary_Logo_Light.svg" />
    <img src="docs/assets/sponsors/Devin_Primary_Logo.svg" alt="Devin" width="320" />
  </picture></a><br/>
  Archify 的很多开发和自动 PR review 都是用 Devin 完成的，我们主动在这里推荐它，帮助更多开发者认识 Devin。<br/><br/>
  <strong><a href="https://devin.ai">了解 Devin →</a></strong>
</td>
</tr>
</table>

<table>
<tr>
<td colspan="2" align="center" valign="middle"><a href="https://modelflare.dev/sign-up?utm_source=github&amp;utm_campaign=archify"><img src="docs/assets/sponsors/modelflare-banner-zh.png" alt="Modelflare" width="660" /></a><br/><strong><a href="https://modelflare.dev/sign-up?utm_source=github&amp;utm_campaign=archify">Modelflare：满血稳定不掺水，低成本享受全球 SOTA 模型</a></strong><br/><br/>站点由美国 LLC 主体 Havenbyte LLC 运营，支持 GPT、Claude、Gemini、Grok 及图片/视频等 80+ 模型，支持全球（含大陆）正规商务合作及相关企业咨询。<br/><br/><strong>缓存补偿：</strong>部分 OpenAI 价格优先、稳定和高级分组提供每日 65%、75%、85% 的缓存命中率保障，符合条件的请求没达到目标的，平台补偿差额，结算后可在用量看板查看。<br/><br/><strong>特惠活动：</strong>单笔充值 US$20 即可解锁 0.015 倍价格倍率的 GPT 特惠分组，单笔充值 US$50 即可解锁 0.1 倍价格倍率的 Claude 特惠分组。通过专属链接注册领 0.25 美金。<br/><br/><a href="https://modelflare.dev/sign-up?utm_source=github&amp;utm_campaign=archify">立即体验 Modelflare →</a></td>
</tr>
<tr>
<td align="center" width="240"><a href="https://www.openlux.ai/register?channel=c_qdvanbpc"><img src="docs/assets/sponsors/openlux-logo.png" alt="OpenLux" width="200" /></a><br/><strong><a href="https://www.openlux.ai/register?channel=c_qdvanbpc">OpenLux</a></strong></td>
<td>感谢 OpenLux 对本项目的赞助！OpenLux 是一个面向企业的一站式 AI 聚合平台，汇集全球各大厂商主流大模型，平台提供高效、稳定的服务与及时的技术支持。Claude、OpenAI、Gemini 系列模型基准折扣分别低至官方的 0.882 折、0.4 折和 0.8 折。<br/><br/>Archify 用户还可享受专属福利：通过专属链接注册，充值最高可享 7.5% 优惠！<br/><br/><a href="https://www.openlux.ai/register?channel=c_qdvanbpc">立即体验 →</a></td>
</tr>
<tr>
<td align="center" width="240"><a href="https://yuzuapi.com/auth.html?ref=TB69UI5JJ0CF"><picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/sponsors/yuzuapi-logo-dark.svg" />
  <img src="docs/assets/sponsors/yuzuapi-logo-light.svg" alt="柚子API Yuzuapi" width="200" />
</picture></a><br/><strong><a href="https://yuzuapi.com/auth.html?ref=TB69UI5JJ0CF">柚子API（Yuzuapi）</a></strong></td>
<td>柚子api中转服务，本站主打企业级稳定及可追溯售后，为开发而生。Claude系列低至0.2x，Codex系列低至0.1x，24小时展示模型连通性，排障手册完善助您顺利接入。按量计费售后无忧，支持对公开票及合同签订。由Archify 点击进入独享0.5$体验赠金。<br/><br/><a href="https://yuzuapi.com/auth.html?ref=TB69UI5JJ0CF">立即体验 Yuzuapi →</a></td>
</tr>
</table>

> 想赞助 Archify？[欢迎通过邮件联系我们。](mailto:2801884530@qq.com)

<a id="start"></a>

### 安装，然后说出你的想法

支持 Cursor、Claude Code、Codex CLI 和 OpenCode；更多接入方式见下方安装选项。

**让 AI Agent 安装。** 把下面这句原样发给 Agent：

```text
Install Archify for me by reading https://raw.githubusercontent.com/tt-a1i/archify/main/llms.txt
```

把这句话发给你的 Agent：

```text
用 Archify 画出一个网站的请求流程：浏览器请求 API，
API 优先读取 Redis，缓存未命中时查询 PostgreSQL 并回填缓存。
```

继续说：“添加鉴权步骤”“突出缓存未命中的路径”“切换浅色主题”。

**不需要绑定代码库：**从描述开始即可。也可以让 Agent 阅读仓库，生成有源码依据的架构图。

[按 Agent 选择安装方式](https://archify.si/zh/start?agent=cursor&type=architecture) · [安装细节与更新检查](#快速开始) · [用 Agent 画图并检查结果](https://archify.si/zh/agent-diagrams) · [对比 Mermaid、draw.io、D2 与 Archify](https://archify.si/zh/compare) · [缓存未命中时序示例](https://archify.si/zh/cases/cache-miss-flow)

## 问一个问题，得到一页讲清楚的答案

不是每个答案都是一张图。让 agent 用一页来回答，Archify 会生成一份 **explainer**：先给结论，再按问题分成几个面板，用表格、步骤、图表、代码和经过校验的图把理由讲清楚。

[![一页式解答：结论在前，步骤和它讲解的流程图左右并排](docs/assets/explainer-p99-zh.png)](https://archify.si/cases/explainer/p99-tail-latency.html)

- **结论先行。** 先写答案和理由，每个面板只回答一个问题。
- **图和文字一起讲。** 步骤放在它讲解的图旁边，读到哪一步，图上就亮起哪一部分；点任意节点进入完整的交互图。
- **能核对。** 结论标注编号来源；仓库代码固定到具体提交，悬停即可看到原文。
- **好分享。** 一个 HTML 文件，四种样式，浅色深色都有；可导出 PNG、WebP、JPG 长图或打印成 PDF。对任何面板都能追问，生成的追问让 agent 只改这一块。

```text
用 Archify 一页回答：接口 P99 从 80 ms 涨到 600 ms，平均值几乎没变，
可能是什么原因，应该怎么排查？
```

默认的 `offer` 模式会先在对话里给出文字答案。遇到复杂流程、排查结果、方案对比或测试报告等内容时，Agent 可以提议做成一页，每次对话最多提一次。想直接生成，说「做成一页」就行。

想换模式，可以直接告诉 Agent，也可以在全局规则文件（如 `~/.codex/AGENTS.md` 或 `~/.claude/CLAUDE.md`）里加一行。`[archify explainer: on-demand]` 会关闭提示，只在你要求时生成；`[archify explainer: proactive]` 会为符合条件的复杂回答自动生成；`[archify explainer: always-on]` 会为符合条件且有结论的回复附上一页精简版。删除该行即可恢复 `offer` 模式。

在线示例：[P99 延迟排查](https://archify.si/cases/explainer/p99-tail-latency.html) · [从源码看 Archify 的 finalize 交付流程](https://archify.si/cases/explainer/finalize-delivery.html) · [第一次租房要确认什么](https://archify.si/cases/explainer/first-rental.html) · [第一次打开 HTTPS 网站（英文）](https://archify.si/cases/explainer/tls-first-visit.html)

## 用图把事情讲明白

| 讲清 Agent 如何调用工具 | 跟随一次缓存回源请求 | 看清服务与数据库的关系 |
|---|---|---|
| [![Agent 工作流中 Planner 驱动的全部下游](docs/assets/archify-demo-reach.png)](https://archify.si/gallery/artifacts/agent-tool-call.workflow.html?theme=dark&present=1#focus=planner&reach=downstream) | [![缓存未命中时从 Web App 到 Postgres 的路径](docs/assets/archify-demo-route.png)](https://archify.si/gallery/artifacts/cache-miss.sequence.html?theme=dark&present=1#route=web~db) | [![生产架构中后端与数据库角色的真实关系](docs/assets/archify-demo-lens.png)](https://archify.si/gallery/artifacts/production-deployment.architecture.html?theme=dark&present=1#lens=backend~database) |
| 追踪一个步骤影响到的全部下游。 | 点亮 Web App 到数据库的路径。 | 聚焦后端与数据库之间已定义的连接。 |

[Proof Lab](https://archify.si/zh/gallery) 收录了 16 个场景的 JSON 源文件和 144 项检查的回执。

### 看懂一个真实代码仓库

<sub>CODE → DIAGRAM · 有源码依据的系统地图</sub>

[![根据公开仓库 mco-org/mco 生成的 MCO 运行时架构图](docs/assets/mco-runtime-share-card.png)](https://archify.si/cases/mco-runtime.architecture.html?theme=dark&present=1)

Archify 追踪 [`mco-org/mco`](https://github.com/mco-org/mco) 的 `9f1a1cf` 版本并生成这张校验地图。**[打开成品 ↗](https://archify.si/cases/mco-runtime.architecture.html?theme=dark&present=1)** · [阅读 MCO 源码案例](https://archify.si/zh/cases/mco-runtime) · [Dify 插件沙箱源码案例](https://archify.si/zh/cases/dify-plugin-sandbox) · [追踪下游 ↗](https://archify.si/cases/mco-runtime.architecture.html?theme=dark#focus=router&reach=downstream) · [Typed Source](docs/cases/mco-runtime.architecture.json)

### 诊断一个代码仓库

<sub>CODE ANALYSIS · Skill 内置</sub>

| 依赖星图 | 同一次分析的 3D 模型 |
|---|---|
| [![Atlas 星图：模块排成一圈，文件依赖横穿其中，侧栏列出问题与耦合度](docs/assets/code-analysis-views/atlas.png)](archify/modules/code-analysis/docs/USAGE.md) | [![Atlas 3D：被依赖最多的模块作为树干，其他模块按依赖层级向上分枝](docs/assets/code-analysis-views/atlas-3d.png)](archify/modules/code-analysis/docs/USAGE.md) |

**架构诊断**会读取仓库，告诉你代码实际上是怎么连在一起的：循环依赖、耦合过紧的模块、复杂度热点、违反分层规则的地方。每条发现都能点开对应源码，还附有可以直接交回给 Agent 的修复任务。和架构图一起使用时，每个组件上会标出问题数。支持 JS/TS、Python、Java、Kotlin、Go、Rust、C 和 C++，可生成离线 HTML 报告。Kotlin 支持依赖抽取、复杂度分析和词法调用分析。各语言的源码问答、重复代码检测和工具要求见[能力矩阵](archify/modules/code-analysis/docs/LANGUAGE-REFERENCE.md#capability-matrix)。

```text
用 archify 的 Code Analysis 分析这个仓库：看模块耦合、循环依赖和复杂度热点。
```

[Code Analysis 使用指南](archify/modules/code-analysis/docs/USAGE.md)

### 讲成一段故事，或讲清一个 PR

<sub>STORY · PR 导览</sub>

- **Story 演示稿与视频。** 给图加上时间轴和字幕，也可以把多张图编排到同一个 Stage 页面，演示时逐步讲解。用**导出 → Story video** 录制 1080p 视频（WebM 或 MP4，默认 60 fps）。命令行 `story video` 支持整数帧率 `--fps 1..120`，`archify story pptx` 可导出可编辑的 PowerPoint 演示稿（`.pptx`）。[Story 编写说明](archify/references/story-authoring.md)
- **PR 导览与 CI 防漂移门禁。** 让 Agent 把 PR 或分支的改动标在图上，生成本地图包。经你授权，GitHub PR 可附深浅两版 SVG，GitLab MR 每个视图只附一个主题的 SVG。准备 PR 时，`archify-pr` Skill 可针对实质性改动提出导览建议。[`archify-action` GitHub Action](integrations/github-action/action.yml) 可自动执行 CI 检查，支持 `fail-on-drift` 和持续更新同一条 PR 评论。[PR 审阅说明](archify/references/pr-review.md)

```text
用 archify 给这张图加一段导览故事，并导出成视频。
```

### 易于扩展，社区还在不断创造新用法

<sub>COMMUNITY STORIES · 社区用户提供的部分案例</sub>

**生成之后，还可以继续创造。** Archify 开源，成品是独立 HTML，你可以让 Agent 在此基础上继续修改、接入链接、扩展交互，做出适合自己场景的作品。社区已经把它用到了团队协作、旅行规划、法律核验、合同审查和故障复盘；下面只是其中一部分。

一位用户从纸上手绘的多智能体架构开始，让 Agent 生成交互图，再通过对话加入 Kimi 执行池。另一些用户让 Agent 阅读项目，把生成的架构图带进飞书或钉钉，继续和团队讨论。

还有用户把上海 CityWalk 攻略整理成了四天行程图：按天切换路线，点击节点查看地点信息，并跳转高德地图、小红书和大众点评。作者还扩展了到达打卡和停留记录，让一张路线图变成旅途中可以实际使用的小工具。这些扩展由社区作者为该作品添加。

**[▶ 点击体验上海 CityWalk 交互版](https://archify.si/cases/community/shanghai-citywalk.html)**

[![社区用户创作的上海 CityWalk 四天行程图](docs/assets/community/shanghai-citywalk.png)](https://archify.si/cases/community/shanghai-citywalk.html)

**[▶ 点击体验交互版](https://archify.si/cases/community/shanghai-citywalk.html)** · 切换 D1–D4 行程，点击地点查看详情。

<sub>社区作品 · 上海 CityWalk · 四天行程与地点链接</sub>

### 下载下来，亲手点一点

成品是一个独立的 HTML 文件。下载后用浏览器打开，即可使用该作品包含的节点详情和路径探索，无需安装 Archify。把 HTML 文件发给别人，交互也会一起保留；外部网站和地图链接需要网络。

**[打开上海 CityWalk 交互版 ↗](https://archify.si/cases/community/shanghai-citywalk.html)** · **[下载 HTML ↓](https://github.com/tt-a1i/archify/raw/refs/heads/main/docs/cases/community/shanghai-citywalk.html)**

<sub>试试切换 D1–D4、点击地点卡片，或打开地图链接。行程中的时间和地点信息为作者创作时的记录。</sub>

## 社区与关注

- **GitHub Trending 全球仓库周榜第一。** [作者于 2026 年 9 月 1 日发布的榜单截图](https://x.com/t20000622yy/status/2094656813576880285)，筛选为所有语言、This week。
- **量子位报道与人物采访。** [项目报道](https://www.qbitai.com/2026/09/482469.html) · [开发者故事](https://www.qbitai.com/2026/09/488519.html)。
- **开发者社区推荐。** [midudev 分享](https://x.com/midudev/status/2094425974406320207)。

<sub>这里选列部分公开报道、分享与历史里程碑；排名日期及来源见链接。</sub>

## 预览

<details>
<summary>深浅主题、导出菜单与分享卡片</summary>

同一张图，两套主题，一键切换：

| 深色 | 浅色 |
|---|---|
| ![深色主题](docs/assets/archify-dark.png) | ![浅色主题](docs/assets/archify-light.png) |

Export 菜单支持复制 PNG，并下载静态或动态格式：

![导出菜单](docs/assets/archify-menu.png)

路径解析后，**Export → Route Share Card** 会把真实路径下载为 1200×630 PNG，并保留完整拓扑上下文。

![Route Share Card：突出 Users 到 API Server 的精确路径，同时保留完整架构作为上下文](docs/assets/archify-route-share-card.png)

完成 authored `Upstream` 或 `Downstream` reach 后，**Export → Reach Share Card** 会捕获这次阅读结果，但不冒充运行时影响分析。

![MCO downstream Reach Share Card：展示从 Command Router 出发的已创作关系](docs/assets/mco-runtime-reach-share-card.png)

在本地打开 [`examples/web-app.html`](examples/web-app.html)，即可体验完整 Viewer。

</details>

## 快速开始

**当前稳定版本：** `v3.5.0`。详见[版本历史](CHANGELOG.md#350--2026-12-27)。

### 1. 安装

**让 AI Agent 安装**

把下面这句原样发给 Agent：

```text
Install Archify for me by reading https://raw.githubusercontent.com/tt-a1i/archify/main/llms.txt
```

也可以直接非交互安装。`--agent` 写一个，或为每个切换器目标各写一次（`cursor`、`codex`、`claude-code`、`opencode`、`github-copilot`、`devin`）。`--copy` 会复制 Skill，而不是创建符号链接：

只安装到 Cursor：

```bash
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent cursor --global --copy --yes
```

或者，仅在需要以下全部 Agent 时运行（原生 Windows 上请去掉 `--global` 单独安装 Devin）：

```bash
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent cursor --agent codex --agent claude-code --agent opencode --agent github-copilot --agent devin --global --copy --yes
```

默认安装已包含 `archify-pr` 同伴 Skill。它对文档、锁文件、格式化等小改动保持静默，只在你准备 PR 且存在实质性 diff 时询问是否加图。在 Agent 全局规则文件写入 `[archify pr: on-demand]` 可关闭这些主动询问。若只想保留 `/archify`，可运行 `npx -y skills@latest remove archify-pr --agent cursor --global --yes` 移除同伴 Skill（项目级安装去掉 `--global`）。如果目前只安装了 `/archify`，可执行 `npx -y skills@latest add https://archify.si --skill archify-pr --agent cursor --global --copy --yes` 补上同伴 Skill。

<details>
<summary>更多安装方式与更新检查说明</summary>

如果只想临时体验：

```bash
npx skills use tt-a1i/archify@archify --agent codex
```

DeepSeek Harness（社区集成、显式启用）：运行 `dsh plugin --profile web add @tt-a1i/archify-dsh@1.3.0`；参见[兼容范围、限制与安全说明](integrations/deepseek-harness/README.md)。[Agent 切换器](https://archify.si/zh/start?agent=cursor&type=architecture)为 `cursor`、`codex`、`claude-code`、`opencode`、`github-copilot` 和 `devin` 生成命令。

安装后的 Skill 包含一个低频、失败静默的发布检查，它最多只显示可选更新提醒，绝不会自行下载或安装更新。一次成功检查后，下次网络请求通常约在 24 小时（±20%）后发出；检查失败后，活跃使用可能在首次 6 小时、后续 24 小时退避到期时重试。请求只访问 `https://archify.si/skill-updates/archify/stable.json`。服务端会自然获得 IP、请求时间和常规 HTTP 元数据；检查器不会发送本地版本、Agent、项目数据、用户输入、账户/设备标识，也不会保存或回传 ETag。是否更新以及何时更新始终由你决定。如需完全关闭检查（包括网络请求和提醒状态写入），请在 Agent 环境中设置 `ARCHIFY_UPDATE_CHECK_DISABLED=1`。网络较慢时，检查可在后台完成，并在下次交付时显示提醒。已知有新版本时，如果图表页面够宽且顶部有足够空间，提醒会显示在顶部栏中央，其他情况则显示在页脚。提醒可以关闭，支持离线使用，不发出任何网络请求。你可以一键复制发给 Agent 的更新指令，或打开发布说明。传 `--no-update-notice` 或设置 `ARCHIFY_UPDATE_NOTICE_DISABLED=1` 可让页面保持不变。

</details>

### 获取更新

- **订阅新版本：** 在本 GitHub 仓库顶部选择 **Watch → Custom → Releases**，订阅版本发布通知。点 Star 不会自动订阅更新。
- **查看更新内容：** [版本说明](https://github.com/tt-a1i/archify/releases)。
- **使用 RSS 阅读器：** [订阅版本更新源](https://github.com/tt-a1i/archify/releases.atom)。

带有更新检查器的安装版本，也会在交付图时检查新的稳定版，并可显示提醒。不带检查器的旧安装需要先手动更新，才能获得这项功能。是否升级、何时升级由你决定，Archify 不会自动安装更新。

### 2. 直接从描述开始——不需要代码库

```text
用 Archify 画出：Browser -> API -> Redis 缓存 -> PostgreSQL 回源。
```

需要源码证据时，打开仓库后改用：

```text
分析这个仓库，然后使用 archify 生成一张高层运行时架构图。
只保留 8–12 个核心组件，突出一条主要路径，并标出外部依赖与信任边界。
辅助信息放进说明卡片，不要继续增加连线。
```

为[仓库绘图](archify/references/repository-authoring.md)时，`draft` 会从已提交的代码中提取片段，写入 `EVIDENCE.md`。Agent 核对证据后，用 `build --session <file> --patch patch.json` 生成候选图并执行交付检查。

Archify 自带**架构诊断**，可以把仓库的依赖关系画成环形星图和可旋转的 3D 模型，还能在架构图上标出每个组件的问题数。循环依赖、图中遗漏的依赖等发现都能点开查看源码。为仓库生成架构图时，如果发现可分析的源码，Archify 会在交付总结中介绍诊断功能。部分架构图也会显示「架构诊断」按钮。得到你的同意后才会启动分析。详见 [Code Analysis 使用指南](archify/modules/code-analysis/docs/USAGE.md)。

```text
用 archify 的 Code Analysis 分析这个仓库：看模块耦合、循环依赖和复杂度热点。
```

### 3. 在对话中细调

继续说：`增加 Redis`、`把鉴权移到左侧`、`突出回滚路径`。Archify 会保留 Typed Source，只修改相关部分。

## 在 DeepSeek Harness 里试试

<p align="center"><a href="integrations/deepseek-harness/README.md"><img src="docs/assets/archify-dsh-lockup.svg" alt="Archify × DSH" width="440" /></a></p>

Archify 也能在 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）里使用，通过社区插件 **`@tt-a1i/archify-dsh`** 接入。1.3.0 版内置 Archify 3.5.0 和配套 `archify-pr` Skill，一条命令就能在 dsh 会话里画图、生成 PR 演练图、一页式解答和做代码分析：

```bash
dsh plugin --profile web add @tt-a1i/archify-dsh@1.3.0
```

然后直接说：`Use the archify skill to map this repository's runtime architecture.`

<p align="center"><a href="integrations/deepseek-harness/README.md#install"><img src="https://img.shields.io/badge/%E8%AF%95%E7%94%A8_Archify_%C3%97_DSH-%E5%AE%89%E8%A3%85%E6%8C%87%E5%8D%97_%E2%86%92-0856F5?style=for-the-badge" alt="试用 Archify × DSH：安装指南" /></a></p>

<sub>社区集成，面向开发者预览版 `@deepseek-ai/dsh@0.4.0-rc.2`。适配器 Node `^22.19.0 || >=24.0.0`，DSH 宿主声明 `^24.22.3 || >=26.13.1`（发布门禁在 Node 22 上通过）。不是 DeepSeek 官方产品。兼容范围、升级和卸载见[安装指南](integrations/deepseek-harness/README.md)。</sub>

## 选择合适的图表

<details>
<summary>十种图表、架构差异对比与示例</summary>


| 类型 | 最适合 | Prompt 中应包含 |
|---|---|---|
| **Architecture** | 组件、服务、存储和系统边界 | 范围、核心组件、主要路径 |
| **Workflow** | CI/CD、审批、工具调用、Runbook | 参与者、顺序、分支、异常 |
| **Sequence** | API 调用、缓存回源、鉴权、异步链路 | 调用方、被调用方、返回、时序 |
| **Data Flow** | 数据管线、血缘、PII、下游消费者 | 来源、转换、存储、边界 |
| **Lifecycle** | 状态、重试、等待、终态 | 状态、事件、重试与取消路径 |
| **ERD** | 数据库结构：表、字段、键、基数关系 | 表、每个字段及类型、主键/外键/唯一键、关系基数 |
| **Class** | 类、接口、关键成员与类型关系 | 类型、关键成员、继承与接口实现、组合与依赖 |
| **Tree** | 单一父级的层级结构：仓库、模块、能力拆解 | 根节点、层级、各分支包含的内容 |
| **Timeline** | 何时发生了什么：故障复盘、发布历史 | 带时区的时间点、事件、来源泳道，以及时间是真实观测还是示意 |
| **Waterfall** | 一次请求或 Agent 运行的耗时分布 | Span、开始时间与时长、嵌套关系，以及耗时是实测还是示意 |

做生产部署评审时，Architecture 可以按需启用 `deployment-ownership`
工程画像：负责人、单一区域归属、数据库私有边界或边界穿越机制缺失时会直接阻断。
它不会被静默开启，只校验作者写入的事实，不代表线上基础设施已经核验。可查看
[通过校验的部署证明](https://archify.si/zh/gallery#proof-deployment-ownership)。

做设计或 PR 评审时，Architecture Delta 生成已校验的 Before / Delta / After 和机器回执。精确选择任一作者变更，或播放一次有限 Review；全程只读，不推断影响、风险或合并安全。

`node archify/bin/archify.mjs compare architecture base.json head.json architecture-delta.html --json`

[![Architecture Delta：展示作者明确写出的新增、删除、变化和移动](docs/assets/architecture-delta-proof.jpg)](examples/checkout-platform-delta.html)

不知道选哪一种？打开[交互式场景指南](https://archify.si/zh/guide)，或直接询问零依赖 CLI：

```bash
node archify/bin/archify.mjs guide "展示带 Redis 缓存未命中的 API 请求"
node archify/bin/archify.mjs guide "梳理 Kafka Topic、消费者组、重放和死信队列" --json
```

Workflow 用泳道保持主路径清晰：

![Workflow 示例](docs/assets/archify-workflow.png)

Sequence 解释一次交互随时间如何推进：

![Sequence 示例](docs/assets/archify-sequence.png)

Data Flow 突出数据移动和敏感边界：

![Data Flow 示例](docs/assets/archify-dataflow.png)

Lifecycle 区分正常进展、等待、重试和终态：

![Lifecycle 示例](docs/assets/archify-lifecycle.png)

3.1 新增 ERD、Class、Tree、Timeline 和 Waterfall。

ERD 把表、每个字段与键，以及关系基数放在一起：

![ERD 示例：订单管理库，customer、order、payment、inventory、product 和 order_item 表按业务域分组](docs/assets/archify-erd.png)

Class 展示接口契约、关键成员，以及哪些类型依赖或实现它们：

![Class 示例：OrderService 依赖 PaymentGateway 接口，由银行卡和钱包网关实现](docs/assets/archify-class.png)

Tree 展示单一父级的包含关系，例如能力拆解：

![Tree 示例：支付平台拆解为订单、支付和运营能力](docs/assets/archify-tree.png)

Timeline 把事件放在同一条按比例的时间轴上，每个来源一条泳道：

![Timeline 示例：一次示意性的支付故障，发布、监控和响应事件位于同一时间轴](docs/assets/archify-timeline.png)

Waterfall 展示嵌套、重叠的 Span 中时间花在了哪里：

![Waterfall 示例：一次结账请求的示意耗时，库存查询与折扣计算并发执行](docs/assets/archify-waterfall.png)

打开这些示例：[`ERD`](https://archify.si/gallery/artifacts/orders.erd.html) · [`Class`](https://archify.si/gallery/artifacts/payments.class.html) · [`Tree`](https://archify.si/gallery/artifacts/payment-platform.tree.html) · [`Timeline`](https://archify.si/gallery/artifacts/payment-incident.timeline.html) · [`Waterfall`](https://archify.si/gallery/artifacts/checkout-request.waterfall.html)。其中 Timeline 和 Waterfall 示例使用示意数据；只有来自日志或链路追踪的时间和耗时，才能当作真实数据。

Architecture 示例：[`Web App`](examples/web-app.html) · [`Archify Pipeline`](examples/archify-repo.html) · [`Grid 布局`](examples/archify-repo-grid.html) · [`桌面 Agent`](examples/maka-architecture.html)

</details>

## 为什么用 Archify

| 读懂结构 | 边看边讲 |
|---|---|
| 从代码或描述出发，整理关键组件、流程和关系。 | 点击节点、追踪路径、把任意视图分享成链接。 |
| **易于扩展** | **方便交付** |
| 保留可编辑源文件，也可基于开源代码和 HTML 成品扩展自己的交互与用途。 | 分享独立 HTML，或导出图片、视频与分享卡片。 |

<details>
<summary>这些体验背后的工程能力</summary>


- **布局判断为主，按需自动摆放** —— Agent 根据故事选择层级、留白、线路和强调关系。架构图可以开启 `layout.mode: "auto"`，按组件关系自动摆放，你写定的位置和线路保持不变。共享的自动端点会确定性展开，不再让多支箭头堆在同一个中点。
- **Typed JSON IR** —— 每种 Renderer 模式都有 Schema 和可复现的源文件。
- **Showcase 校验** —— 检查 Schema、布局、HTML/SVG、线路以及标签与其他路径之间的净空。
- **失败也有结构化修复回执** —— `validate --json` 和 `deliver --json` 会返回稳定规则码、准确对象、测量证据和真正支持的修复旋钮，不再让 Agent 从 Node 堆栈或自由文本里猜。
- **保留最后好图的实时预览** —— 可选桌面循环只监听一个 JSON；只有最新候选通过全部门禁才刷新，半写入或无效保存时继续显示上一份验证成品。
- **交互不编造拓扑** —— 聚焦、上下游可达范围、精确路径、角色对比和故事都复用作者定义的节点与关系，也不把图上可达误报成真实运行时影响。
- **源码证据** —— 有源码证据的节点会在无障碍标签中标明引用数。聚焦节点即可在 Passport 中查看经 Git 校验、固定到具体提交的文件路径及可用行号范围。
- **结果默认便携** —— 一个 HTML 文件即可分享，整图导出会去掉临时控件和选中状态。

Archify 不是通用绘图编辑器，也不是 Mermaid 主题；它负责把技术意图变成可交流的成品。

</details>

## 工作原理

<details>
<summary>生成、校验、预览与交付的技术细节</summary>

| 步骤 | 发生什么 |
|---|---|
| **生成** | Agent 根据描述创建 Typed JSON IR。 |
| **校验** | 内置 Validator 和布局规则检查源文件；失败时用机器可读 JSON 指出准确的局部修复。 |
| **预览（可选）** | 仅 loopback 的桌面会话监听一个源文件，只刷新验证版本；失败时保留最后好图。 |
| **交付** | `deliver` 写入已检查的 HTML 和回执。原生图的 `finalize` 随后对该文件执行严格的来源校验和浏览器检查。 |
| **迭代** | Agent 修改源文件，不干扰无关结构。 |

仓库常用命令：

```bash
cd archify
node bin/archify.mjs doctor
node bin/archify.mjs demo /tmp/archify-demo
node bin/archify.mjs guide "展示 CI/CD 检查、审批、部署和回滚"
node bin/archify.mjs validate workflow examples/agent-tool-call.workflow.json --quality showcase --json
node bin/archify.mjs preview workflow examples/agent-tool-call.workflow.json /tmp/workflow.html --quality showcase
node bin/archify.mjs deliver workflow examples/agent-tool-call.workflow.json /tmp/workflow.html --quality showcase --open --json
```

`preview` 是显式启用的桌面创作模式，不是默认后台服务：它只在随机端口监听 `127.0.0.1`，只观察指定 JSON，失败时保留上一份验证输出，并通过 Ctrl-C 停止。测试或准备手动打开打印出的本地 URL 时可加 `--no-open`。生成的 HTML 不会携带 Preview Runtime。

`deliver --open` 适合一次性的本地交互交付。它默认关闭，并且只在成品写入成功后执行；系统无法打开时，交付仍保持成功，JSON 只写 stdout，stderr 会给出可手动打开的绝对路径。

失败时，`validate --json` 和 `deliver --json` 仍然只输出一个 JSON 对象。对于可编辑的草稿，按 `diagnostics[]` 指出的 `subject` 和 `supportedFixes` 做局部修改。如果同一问题经两次针对性修复仍未解决，先核对测量结果或相关契约，再据此重试一次，仍有问题就说明具体原因。[修复次数按问题分别计算](archify/references/delivery-contract.md#failed-finalize-and-candidate-repair)。视觉复核另行进行。

语言和初始样式示例：

```json
{
  "meta": {
    "locale": "zh-CN",
    "visual_preset": "signal-flow"
  }
}
```

省略 `meta.animation` 即可。读者没有保存过动态偏好时，页面从静止模式（Still）开始。切换到动态模式（Live）后，Viewer 会记住选择。旧值 `trace` 和 `none` 仍可读取，不再控制启动模式。

将 `meta.locale` 设为任意合法语言标签，可选择 `<html lang>`、默认图例、无障碍文案和所有固定 Viewer UI。`en`、`zh-CN`、`zh-TW`、`es`、`ko`、`ar`、`ru`、`th`、`ja` 与 `pt-BR` 已内置，只需设置 `meta.locale`；`meta.translations`（规范消息键到译文字符串的映射）可逐键覆盖，其余文案保持所选语言。其他语言需在该字段中提供完整目录（参见 `archify/examples/locales/`），否则渲染器回退为英文并在 stderr 中说明。作者编写的标题、节点、关系和卡片不会被机器翻译。未带该字段的旧文件仍然有效，并默认使用英文。对于既未内置也未提供 `meta.translations` 的创作语言，应省略 `meta.locale`、保持 authored content 使用用户要求的语言，并主动告知用户固定 Viewer UI 与 `<html lang>` 回退为英文，因此该成品不属于完整本地化。

</details>

## 探索与分享

可用 `meta.visual_preset` 设置初始样式，按 `S` 可切换 **8 种视觉预设**，包括 `classic`（默认）、`signal-flow`、`blueprint`、`editorial`，以及 `sketch`、`pastel`、`playbook`、`notebook` 四种手绘或插画风格。架构图、工作流、时序图、数据流和生命周期图还可选用 **49 个可见语义图标**（另支持 `none` 隐藏图标）。

用浏览器单独打开 HTML，按 **Shift+E** 可开启 [Direct Edit](archify/references/viewer-runtime.md#presets-and-direct-edit)，微调文字、样式和节点位置。时序图（Sequence）、时间线（Timeline）和瀑布图（Waterfall）锁定节点位置。点击「完成」（**Done**）前，请先按 **Save（`Ctrl`/`⌘` + `S`）** 直接保存编辑后的独立 HTML（在 `archify preview` 中直接覆写、在支持的浏览器中直接写回文件，或回退下载 `.html`）。点「完成」仅在当前浏览器会话内保留修改且不会覆写磁盘文件；存储可写时还可恢复浏览器本地 `localStorage` 草稿。类型化源文件保持不变。

通过「导出 → Excalidraw」或命令行 `export-excalidraw` 可离线保存可编辑的 `.excalidraw` 文件。

| 操作 | 控制方式 |
|---|---|
| 打开事实型 Diagram Guide | <kbd>?</kbd> |
| 查找并聚焦语义节点 | <kbd>/</kbd> |
| 追踪作者定义的上游 / 下游可达范围 | 聚焦节点 → `Upstream` / `Downstream` |
| 探查有向路径并逐站检查 | <kbd>R</kbd> 或“路径” |
| 对比一种或两种语义角色 | <kbd>L</kbd> 或“透镜” |
| 打开实时全局雷达 | <kbd>M</kbd> 或“地图” |
| 进入 Presentation Stage | <kbd>F</kbd> |
| 播放导览故事或导出视频 / 可编辑演示稿（带故事的图） | 动效控件 → `Story` · 导出 → `Story video` · CLI `archify story pptx` |
| 离线 Direct Edit（磁吸对齐、多选、Save 保存 HTML `Ctrl`/`⌘` + `S`） | Viewer 工具栏 → `Edit` 或 <kbd>Shift+E</kbd> |
| 选择视觉预设（<kbd>S</kbd> 循环全部 8 套）/ 切换主题 / 打开 Export（`.excalidraw`、SVG、PNG、WebP、JPEG、WebM/MP4） | <kbd>S</kbd> / <kbd>T</kbd> / <kbd>E</kbd> |
| 缩放或复位 | <kbd>+</kbd> / <kbd>-</kbd> / <kbd>0</kbd> |

稳定链接可以恢复 `#focus=<id>`、`#focus=<id>&reach=upstream|downstream`、`#relation=<id>`、`#route=<source>~<target>` 和 `#lens=<kind>~<kind>`。动态模式持续播放连线流动，直到读者暂停；语义预览仍有限运行。动效遵守 `prefers-reduced-motion`，并且不会进入标准导出。

完整生成与 Viewer 契约请查看 [`archify/SKILL.md`](archify/SKILL.md)。

## 安装方式

手动上传时，请从 [GitHub Releases](https://github.com/tt-a1i/archify/releases) 的最新 Archify 稳定版中下载 `archify.zip` 资产。

| 使用位置 | 安装位置或方法 | 能力 |
|---|---|---|
| **Claude Code** | `~/.claude/skills/` 或 `.claude/skills/` | 完整 Renderer + Validation 工作流 |
| **Codex CLI** | `~/.agents/skills/` 或 `.agents/skills/` | 完整 Renderer + Validation 工作流 |
| **opencode** | `~/.config/opencode/skills/`、`.opencode/skills/` 或 `.agents/skills/` | 完整 Renderer + Validation 工作流 |
| **Claude.ai** | Settings → Capabilities → Skills 中上传 `archify.zip` | 取决于沙箱是否提供 Node.js |
| **Project Knowledge** | 把 `archify.zip` 上传到项目 | Prompt 驱动的 Architecture Fallback |
| **Hermes Agent** | 显式启用：`hermes skills install skills-sh/tt-a1i/archify/archify -y` | 社区 Skill-only；Node `>=18`；不是 Nous 官方产品。没有遥测。非切换器目标。[详情](integrations/hermes-agent/README.md)。 |
| **DeepSeek Harness** | 显式启用：`dsh plugin --profile web add @tt-a1i/archify-dsh@1.3.0`；调用：`Use the archify skill to map this repository's runtime architecture.`；卸载：`dsh plugin --profile web remove @tt-a1i/archify-dsh`。 | 面向开发者预览版 `@deepseek-ai/dsh@0.4.0-rc.2` 的社区集成；适配器 Node `^22.19.0 \|\| >=24.0.0`，宿主 Node `^24.22.3 \|\| >=26.13.1`（发布门禁在 Node 22 上通过）；不是 DeepSeek 官方产品。没有遥测；shell 文件不会自动进入 Web Produced Files，请返回精确工作区路径。[详情](integrations/deepseek-harness/README.md)。 |

## 参考与边界

- [Schema 说明](archify/schemas/README.md)
- [Skill 与 Renderer 契约](archify/SKILL.md)
- [示例](archify/examples/)
- [使用指南](https://archify.si/guide) · [Agent 编图默认规则（英文）](archify/references/authoring-defaults.md)
- [版本历史](CHANGELOG.md)
- [路线图](ROADMAP.md)
- [自动生成的 Proof Lab](https://archify.si/zh/gallery)

Skill CLI 内置的自动无损解析 Mermaid、托管分享服务和完整的 WYSIWYG 绘图套件目前不在 CLI 范围内；如需免安装纯前端转换 6 种 Mermaid 图型（`flowchart`、`sequenceDiagram`、`stateDiagram-v2`、`erDiagram`、`classDiagram`、`timeline`），请直接使用零上传浏览器工具 [archify.si/zh/mermaid-editor](https://archify.si/zh/mermaid-editor)。生成后如需微调，可开启离线 **Direct Edit**，使用磁吸对齐线、多选、样式控制与 **Save（`Ctrl`/`⌘` + `S`）** 直接保存编辑后的独立 HTML（存储可写时支持恢复浏览器本地 `localStorage` 草稿）。架构图可以通过 `layout.mode: "auto"` 启用自动摆放。其他图型遵循各自渲染器的布局规则，例如树状图根据你定义的父子关系计算节点位置。

## 社区交流

👋 **欢迎加入 Archify 社区！**

与其他用户和开发者交流、分享想法、提出功能建议、报告问题、讨论开发，并一起让 Archify 变得更好。

- <img src="docs/assets/community/discord.svg" alt="" width="18" /> [加入 Discord](https://discord.gg/6xWMjgCeUq)
- <img src="docs/assets/community/wechat.svg" alt="" width="18" /> 微信群：扫描下方二维码。微信群二维码会定期失效；如二维码已过期，请通过 Discord 或 QQ 联系管理员获取最新二维码。
- <img src="docs/assets/community/qq.svg" alt="" width="18" /> QQ 群：`1121948602`

<table>
<tr>
  <td align="center"><strong><img src="docs/assets/community/wechat.svg" alt="" width="18" /> 微信群</strong><br/><img src="docs/assets/community/wechat-qr.png" alt="Archify Official 微信群二维码" width="300" height="300" /></td>
  <td align="center"><strong><img src="docs/assets/community/qq.svg" alt="" width="18" /> QQ 群</strong><br/><img src="docs/assets/community/qq-qr.png" alt="Archify Official QQ 群二维码" width="300" height="300" /></td>
</tr>
</table>

<a id="official-services"></a>

## 官方入口与第三方服务

- **开源项目：** 当前源码及由其构建的安装包可按 [Apache-2.0 协议](LICENSE)使用；历史发行版保留原有许可。
- **包名消歧：** `@tt-a1i/archify` 与 `@tt-a1i/archify-mcp` 尚未发布到 npm，Homebrew 公式同样尚未发布；npm 上同名的 `archify@0.0.4` 与本项目**无关**。
- **官方网站：** [archify.si](https://archify.si) 目前提供项目介绍、示例和安装指引。
- **第三方服务：** 是否收费、如何处理数据、提供什么支持，由第三方运营方决定。名称或域名相似不代表官方合作。

## License

[Apache-2.0](LICENSE) —— 可以自由使用、修改和分发。

历史 MIT 授权继续有效，见 [NOTICE](NOTICE) 和 [LICENSE-MIT](LICENSE-MIT)。第三方组件保留各自许可；软件许可不改变用户原创内容的权属，也不授予一般性的 Archify 商标使用权。

## 参与贡献

基于 Archify 做了独立包？[提交到社区目录](community/README.md#中文摘要)。详细步骤和 JSON 示例默认折叠，按需展开即可。

欢迎提交 Issue、Pull Request 和真实场景图。请先阅读[贡献指南](CONTRIBUTING.md)；遇到问题时使用可复现 Bug 表单，也可以通过[社区 Showcase 表单](https://github.com/tt-a1i/archify/issues/new?template=showcase.yml)提交已验证成品。

较大的功能或行为调整请先通过 Issue 对齐价值、兼容边界和非目标，再基于最新 `main` 开发。一个 PR 尽量只解决一个问题；核心代码和回归测试先行，生成物最后统一重建。Archify 坚持 Agent-first，优先完善稳定的机器可读诊断和现有权威合同，避免新增容易与 CLI 漂移的重复说明。克隆源码时推荐使用 `git clone --filter=blob:none https://github.com/tt-a1i/archify.git`，可跳过历史二进制对象大幅提速。&nbsp;·&nbsp;[LINUX&nbsp;DO](https://linux.do)

## 支持 Archify

如果 Archify 对你有帮助，欢迎支持项目的持续开发。谢谢你让这个项目继续走下去 ❤️

<details>
<summary>通过微信赞赏支持</summary>

使用微信扫描下方二维码，或保存图片后在微信中识别。

<p align="center"><img src="docs/assets/support/wechat-pay.png" alt="支持 Archify 作者的微信收款码" width="240" /></p>

</details>

<details>
<summary>通过支付宝赞赏支持</summary>

使用支付宝扫描下方二维码，或保存图片后在支付宝中识别。

<p align="center"><img src="docs/assets/support/alipay.png" alt="支持 Archify 作者的支付宝收款码（姓名已遮挡）" width="240" /></p>

</details>

使用、分享、反馈问题和贡献改进，也都是对项目的支持。

## 贡献者

感谢每一位参与构建 Archify 的人。[欢迎关注他们。](https://github.com/tt-a1i/archify/graphs/contributors) ❤️ · [在 archify.si 搜索并查看你的贡献者卡片 ↗](https://archify.si/zh/contributors)

<p align="center"><a href="https://github.com/tt-a1i/archify/graphs/contributors"><img alt="Archify 贡献者" src="https://raw.githubusercontent.com/tt-a1i/archify/contributors/contributors.svg" width="1000" /></a></p>

## Star History

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/tt-a1i/archify/star-history/assets/star-history-dark.svg" /><img alt="Star History" src="https://raw.githubusercontent.com/tt-a1i/archify/star-history/assets/star-history-light.svg" /></picture></p>
