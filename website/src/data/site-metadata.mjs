import { canonicalUrl, canonicalOrigin } from './site-urls.mjs';
import { taskCases } from './task-cases.mjs';
import { sourceCases } from './source-cases.mjs';
import { faqFacts } from './faq-facts.mjs';
import { pageFaqs } from './page-faqs.mjs';
const taskDescriptions = Object.fromEntries(taskCases.map(item => [item.page, {
  en: [item.en.title, item.en.description],
  zh: [item.zh.title, item.zh.description],
}]));
const sourceDescriptions = Object.fromEntries(sourceCases.map(item => [item.page, {
  en: [item.en.title, item.en.description],
  zh: [item.zh.title, item.zh.description],
}]));
const descriptions = {
  ...taskDescriptions,
  ...sourceDescriptions,
  'cases/mco-runtime': {
    en: ['Archify MCO Runtime Case — Source-backed Architecture', 'Follow output decoding, streamed answer writes, and artifact retention in the Archify diagram and pinned MCO source at 9f1a1cf. Evidence is static only.'],
    zh: ['Archify MCO 运行时案例 — 对照源码阅读架构', '想知道 MCO 怎样解码输出、流式写入答案，以及何时保留产物？打开 Archify 交互架构图，对照固定提交 9f1a1cf 的源码，查看调用运行时与报告写入器各自负责什么，并追踪关闭持久化后临时目录如何清理。文中给出源码链接和复核步骤，结论仅限该版本的静态证据。'],
  },
  'cases/git-architecture-review': {
    en: ['Mermaid vs draw.io vs D2 vs Archify for Git Architecture Reviews', 'Compare Mermaid, draw.io, D2, and Archify on one real GitHub PR diff: test 3 concrete review questions against pinned source code and pick the right tool.'],
    zh: ['Mermaid、draw.io、D2 与 Archify 怎么选？用同一个 Git PR 实测', '用同一个真实 GitHub PR（pr-lens-demo#5 @ 8bcb443e）横向对比 Mermaid、draw.io、D2 与 Archify：围绕 202 响应语义、幂等锁占位与队列持久化三道可核验代码评审题，拆解四种工具在 Git 架构评审中的真实边界与选型建议。'],
  },
  'agent-diagrams': {
    en: ['Editable AI Agent Architecture Diagram Skill — Archify', 'Use Archify with Claude Code, Codex, or Cursor: 10 editable interactive HTML diagram types, offline Shift+E Direct Edit, diagnosis & PR walkthroughs.'],
    zh: ['Agent 画图工具推荐：Claude Code、Codex 可交互、可编辑架构图 Skill — Archify', 'Agent 画图有没有什么工具推荐？在 Claude Code、Codex CLI、Cursor 或 OpenCode 中安装开源 Archify Skill，生成 10 种防重叠、可离线交互与 Shift+E 微调（生成后支持手动微调）的 HTML 架构图、静态诊断与 PR 变更图。'],
  },
  compare: {
    en: ['Mermaid Alternatives for AI Agents: Editable — Archify', 'Compare Archify vs diagram-design, drawio-skill, Mermaid, draw.io, Excalidraw & D2: editable AI architecture diagrams with offline Shift+E Direct Edit.'],
    zh: ['Mermaid 替代与可编辑 AI 架构图对比：Archify、draw.io、D2 与 ProcessOn', '找 Mermaid 替代或对比 AI 架构图与流程图工具？全面对照 Archify 与 Mermaid、draw.io、Excalidraw、PlantUML、D2、LikeC4、ProcessOn 及开源 Agent Skill，看何时选支持离线 Shift+E 微调的交互 HTML 或手动画布。'],
  },
  benchmark: {
    en: ['Benchmark: Archify vs Mermaid, D2, Graphviz, PlantUML', 'Real 5-tool × 12-task SVG benchmark (Archify, Mermaid, D2, Graphviz, PlantUML) in pinned Docker, plus Archify v3.4.0 replay & honest trade-offs.'],
    zh: ['画图工具基准实测：Archify 对比 Mermaid、D2、Graphviz 与 PlantUML', '固定 Docker 环境下 5 大引擎 × 12 项等价任务的真实 SVG 几何基准实测（Archify、Mermaid CLI、D2、Graphviz 与 PlantUML），公开交叉、重叠、裁切、foreignObject 盲区与耗时权衡，并列 Archify v3.4.0 确定性回放。'],
  },
  'mermaid-alternative': {
    en: ['Mermaid Alternative: Editable AI Diagrams | Archify', 'When to keep Mermaid vs switch to Archify: 12-node retry replay (4→1 short segs, 8→12 px), offline Shift+E Direct Edit, .excalidraw & CLI .pptx export.'],
    zh: ['AI Agent 画图的 Mermaid 替代方案：可编辑架构图、离线微调与源码溯源 — Archify', '什么时候继续用 Mermaid，什么时候换到 Archify？拆解 12 节点重试回路回放实测（短端点 4→1、最短线段 8→12 px，诚实披露 8.00→7.37 px 权衡）、生成后支持 Shift+E 手动微调、8 套预设与 .excalidraw / CLI .pptx 导出。'],
  },
  'mermaid-editor': {
    en: ['Free Online Mermaid to HTML & Excalidraw Converter — Archify', 'Free online Mermaid to interactive HTML, SVG & .excalidraw converter. No sign-up, zero upload, Apache-2.0, native layout & Shift+E Direct Edit in browser.'],
    zh: ['免费在线 Mermaid 转交互 HTML 与 Excalidraw 转换器 — Archify', '免费免登录、零上传、Apache-2.0 开源的在线 Mermaid 转交互 HTML、SVG 与 .excalidraw 转换器：浏览器本地运行 Archify 原生确定性引擎，支持 flowchart、时序图、状态机、ER 与类图，支持 Shift+E 拖拽微调及 8 套预设。'],
  },
  mcp: {
    en: ['Archify MCP Server — Local Stdio Diagram Tools | Archify', 'Zero-dependency Node.js stdio MCP server (Apache-2.0) for Claude Code, Codex & Cursor: 8 deterministic tools incl. finalize, .excalidraw, .pptx & compare.'],
    zh: ['Archify MCP Server — Claude Code / Codex / Cursor 本地 stdio 绘图工具', '零依赖纯 Node.js stdio MCP Server（Apache-2.0）：为 Claude Code、Codex 与 Cursor 提供模板获取、校验、渲染、交付、.excalidraw、静态分析、.pptx 与 compare 八大确定性工具。'],
  },
  'drawio-alternative': {
    en: ['draw.io Alternative for AI Coding Agents — Archify', 'Archify vs draw.io & drawio-skill for AI agents: offline Shift+E Direct Edit, Save (Ctrl/⌘+S) HTML, localStorage drafts, .excalidraw & drift checks.'],
    zh: ['AI Agent 画图的 draw.io 替代方案：离线拖拽、微调导出与防漂移 — Archify', '还在以为只有 draw.io 可编辑？对比 Archify 与 draw.io / drawio-skill：详解离线 Shift+E 拖拽（7 类可移、3 类锁几何）、Save（Ctrl/⌘+S）保存 HTML、localStorage 草稿恢复与 .excalidraw，诚实说明 draw.io 占优场景。'],
  },
  'excalidraw-alternative': {
    en: ['Excalidraw Alternative for AI Coding Agents — Archify', 'Archify vs Excalidraw & Excalidraw MCP: fix raw LLM JSON overlaps with deterministic routing, 4 hand-drawn sketch presets & 1-click .excalidraw export.'],
    zh: ['AI Agent 画图的 Excalidraw 替代与协作方案：确定性布局 + 原生导出 — Archify', '对比 Archify 与 Excalidraw / Excalidraw MCP：为什么大模型直出 Excalidraw JSON 易重叠跑偏？看 Archify 如何用确定性布线、4 套手绘预设与一键原生 .excalidraw 导出实现二者协作，并诚实说明多人实时白板仍应选 Excalidraw。'],
  },
  'diagram-design-alternative': {
    en: ['diagram-design Alternative: Deterministic — Archify', 'Compare Archify (Apache-2.0) vs cathrynlavery/diagram-design (MIT): deterministic JSON IR, offline Shift+E Direct Edit, .excalidraw, CLI .pptx & 10 locales.'],
    zh: ['diagram-design 替代方案：确定性布局与离线微调 — Archify', '对比 Archify（Apache-2.0）与 cathrynlavery/diagram-design（MIT）：详解确定性 JSON IR、离线 Shift+E Direct Edit、.excalidraw 与 CLI .pptx 导出、10 套查看器语言与双方适用边界。'],
  },
  'd2-alternative': {
    en: ['D2 Alternative: Benchmark & AI Agent Guide — Archify', 'Archify vs D2 v0.6.9 in pinned Docker (12 tasks): 10/12 vs 9/12 zero-defect, 0.77 vs 0.51 canvas use, 7.32 vs 5.88 px font, vs D2’s 99 ms speed & 26.5 KiB SVG.'],
    zh: ['D2 替代方案：五引擎基准实测与 AI Agent 选型 — Archify', '基于 2026-12-23 固定 Docker 12 任务实测对比 Archify 与 D2 v0.6.9：公开 10/12 vs 9/12 全零缺陷、画布利用率（0.77 vs 0.51）、桌面投影字号（7.32 vs 5.88 px）与 D2 的 99 ms 速度及 26.5 KiB 体积优势。'],
  },
  'plantuml-alternative': {
    en: ['PlantUML Alternative: No-JVM AI Diagrams — Archify', 'Archify vs PlantUML 1.2025.0 (12-task Docker run): both 10/12 zero-defect; PlantUML leads 0 crossings & 9.3 KiB SVG, Archify adds 0 overlaps, no JVM & Shift+E.'],
    zh: ['PlantUML 替代方案：免 JVM 的 AI 架构图与实测 — Archify', '基于 2026-12-23 固定 Docker 12 任务实测对比 Archify 与 PlantUML 1.2025.0：双方并列 10/12 全零缺陷；如实认可 PlantUML 0 交叉与 9.3 KiB 体积优势，详解 Archify 免 JVM、零重叠与离线 Shift+E 微调。'],
  },
  'c4-diagram-alternative': {
    en: ['C4 Diagram Alternative: Structurizr & LikeC4 — Archify', 'Archify vs Structurizr, LikeC4, C4-PlantUML & IcePanel: interactive HTML maps, drilldown links, local 8-language analysis & honest C4 limits.'],
    zh: ['C4 架构图替代方案：对比 Structurizr、LikeC4 与 IcePanel — Archify', '对比 Archify（Apache-2.0）与 Structurizr、LikeC4、C4-PlantUML 及 IcePanel：如实说明无原生四级缩放 C4 模型，详解 drilldowns 钻取跳转、8 语言本地分析、离线 Shift+E 微调与 PR 防漂移 CI。'],
  },
  'ai-flowchart-generator': {
    en: ['AI Flowchart Generator for Developers (Free) — Archify', 'Free Apache-2.0 AI flowchart generator for Claude Code, Codex & Cursor: 3/3 zero-defect workflow runs, Shift+E editing, .excalidraw & /mermaid-editor.'],
    zh: ['AI 流程图生成器推荐：防重叠、可离线微调 — Archify', '免费开源（Apache-2.0）AI 流程图生成器：3 项工作流基准实测全零交叉/重叠/裁切，支持离线 Shift+E 拖拽微调、4 套手绘风预设、.excalidraw 导出与纯前端 /mermaid-editor，客观对比 Mermaid 与 ProcessOn。'],
  },
  'ai-er-diagram-generator': {
    en: ['AI ER Diagram Generator & Schema Benchmark — Archify', 'Free local-first AI ER diagram generator: sole 0/0/0/0 engine on saas-tenancy-erd vs Mermaid, D2, Graphviz & PlantUML, plus Shift+E & .excalidraw.'],
    zh: ['AI 数据库 ER 图生成器：五引擎唯一零缺陷 — Archify', '免费开源本地优先 AI 数据库 ER 图生成器：在 saas-tenancy-erd 五引擎实测中唯一达成零交叉、零重叠、零裁切与零 foreignObject，支持私有表结构零上传、Shift+E 拖拽微调与原生 .excalidraw 导出，客观对比 Mermaid 与 D2。'],
  },
  'eraser-alternative': {
    en: ['Free Open Source Eraser.io Alternative for Developers | Archify', 'Compare local code analysis and offline HTML editing in Archify with Eraser.io multiplayer docs, DiagramGPT and hosted Eraserbot PR updates.'],
    zh: ['开发者的免费开源 Eraser.io 替代方案 — Archify', '对比 Archify 的 8 种语言本地静态分析、离线 Shift+E 微调与 .excalidraw 导出，了解何时保留 Eraser.io 多人协作、DiagramGPT 云端文档和 Eraserbot。以结账请求为例，核对固定提交的调用路径，区分零上传扫描与模型制图。'],
  },
  'lucidchart-alternative': {
    en: ['Free Open Source Lucidchart Alternative for Developers | Archify', 'Share code-backed HTML diagrams without per-seat fees. Compare Archify offline editing with Lucidchart org charts, shape libraries and live embeds.'],
    zh: ['开发者的免费开源 Lucidchart 替代方案 — Archify', '用 Archify 生成可追溯到源码的 HTML 架构图，免席位费，支持离线微调。对比 Lucidchart 企业组织架构图、图形库及 Confluence、Jira、Microsoft 365 集成。以订单服务为例，演示怎样核对写库与入队调用，并交付可编辑的幻灯片。'],
  },
  'ai-uml-diagram-generator': {
    en: ['AI UML Diagram Generator for Class, Sequence & State | Archify', 'Map class, sequence, state, component and ERD requests to Archify types. Compare 12 Docker tasks with PlantUML, Mermaid, D2 and Graphviz.'],
    zh: ['AI UML 图生成器：类图、时序图、状态图与组件图 — Archify', '从代码生成类图、时序图、状态图、组件视图和 ER 图。查看 Archify、PlantUML、Mermaid、D2 与 Graphviz 的 12 项 Docker 实测数据及 UML 支持边界。用支付超时案例核对消息顺序与状态变化，了解哪些图型可以离线拖动节点。'],
  },
  'codebase-architecture-diagram': {
    en: ['Generate Architecture Diagrams from Any Codebase — Archify', 'Compare Archify with GitDiagram, Repowise, CodeViz and DeepWiki. Run local static analysis across 8 languages and review file:line links offline.'],
    zh: ['从任意代码库本地生成交互式架构图（Claude Code / Codex / Cursor）— Archify', '对比 Archify、GitDiagram、Repowise、CodeViz 与 DeepWiki。了解 8 种语言本地静态分析与模型生成的隐私边界，离线核对 file:line 源码并微调架构图。查看固定提交的开源项目案例，使用 archify-action 在 CI 中检查架构漂移。'],
  },
  'cursor-diagrams': {
    en: ['Architecture Diagrams in Cursor (Skill Guide) — Archify', 'Install Archify in Cursor (--agent cursor): .agents/skills setup, real prompts, Shift+E offline editing, troubleshooting, /mermaid-editor & MCP comparison.'],
    zh: ['用 Cursor 画可交互架构图与流程图（Skill 实战指南）— Archify', '在 Cursor 中安装开源 Archify Skill（--agent cursor）：详解 .agents/skills 发现路径、3 组可复制提示词、离线 Shift+E 微调、排障清单、免安装 /mermaid-editor，并客观对比 Mermaid 与 Excalidraw MCP。'],
  },
  'architecture-diagram-examples': {
    en: ['21+ Architecture Diagram Examples (Real Code) — Archify', 'Browse 21+ interactive software architecture diagram examples: 16 pinned-commit OSS repos, 10 native types on /gallery, JSON sources & /mermaid-editor.'],
    zh: ['21+ 真实开源架构图与 10 种原生图型示例库 — Archify', '浏览 21+ 可交互软件架构图示例：16 篇固定提交开源源码架构图（Dify、Ollama、LangGraph、OpenCode、Gemini CLI 等）、10 种原生图型（/gallery）、JSON 源稿与 /mermaid-editor 在线转换。'],
  },
  'ai-sequence-diagram': {
    en: ['AI Sequence Diagram Generator (Benchmark) — Archify', 'AI sequence diagram generator for coding agents: 5-tool Docker benchmark (oauth2-pkce, redis-cache-aside), honest labels-mode limits & /mermaid-editor.'],
    zh: ['AI 时序图生成器对比：Archify、Mermaid 与 PlantUML — Archify', '面向 Coding Agent 的 AI 时序图生成器：基于 5 引擎 Docker 实测（oauth2-pkce 与 redis-cache-aside），详解零重叠/零裁切、labels 模式限制、Mermaid 与 PlantUML 权衡及 /mermaid-editor。'],
  },
  'claude-code-codex-diagrams': {
    en: ['Diagrams in Claude Code, Codex & Cursor — Archify', 'Install Archify in Claude Code, Codex & Cursor: 3 concrete workflows for flowcharts, source-cited codebase maps & PR diffs (archify-action + GitLab MR).'],
    zh: ['用 Claude Code、Codex、Cursor 画架构图与流程图实战指南 — Archify', '面向 Claude Code、Codex 与 Cursor 的 Archify 实战指南：对比安装路径与 archify / archify-pr 职责，串联流程图、8 语言静态架构诊断与 GitHub archify-action / GitLab MR 变更图解三大工程工作流。'],
  },
  'offline-edit-excalidraw-pptx': {
    en: ['Offline Diagram Edit, Excalidraw & PPTX Export — Archify', 'Official Archify v3.5.0 combines offline Shift+E Direct Edit, 8 SVG presets (4 hand-drawn), .excalidraw export, and CLI-only editable .pptx Story decks.'],
    zh: ['离线拖拽微调、手绘风格、.excalidraw 与 .pptx 导出指南 — Archify', '官方 Archify v3.5.0（Apache-2.0）单一工具内置离线 Shift+E Direct Edit、8 套 SVG 预设（4 套手绘）、原生 .excalidraw 导出与 CLI 可编辑 .pptx Story 演示稿，无需第三方编辑器分叉。'],
  },
  'pr-diff-ci-drift': {
    en: ['PR Diff Diagrams & CI Drift Guard — Archify Action', 'Official tt-a1i/archify integrations/github-action YAML with analysis-path: ., fail-on-drift, ts/py/java/kotlin checks, plus GitLab MR Story SVGs.'],
    zh: ['PR Diff 自动生成架构图与 CI 防漂移门禁（archify-action）— Archify', '官方 tt-a1i/archify 内置 archify-action（无官方 archify-pr-action）：可复制 YAML、analysis-path: .、fail-on-drift、黏性 PR 评论与 GitLab MR 动态 Story SVG 演练。'],
  },
  'local-offline-private-codebase': {
    en: ['Offline Architecture Diagrams for Private Repos — Archify', 'Apache-2.0 local-first diagramming with zero Archify cloud backend: 8-language static Code Analysis (incl. Kotlin), offline HTML & Shift+E Direct Edit.'],
    zh: ['内网离线与私有代码仓画架构图指南（代码不上传云端）— Archify', '面向私有与隔离内网的 Archify v3.5.0（Apache-2.0）：零云端上传、8 语言零 Token 静态代码分析（含 Kotlin）、单文件离线 HTML 与 Shift+E 微调，并透明说明 Agent 模型隐私边界及 archify.zip 离线安装。'],
  },
  index: {
    en: ['Archify — Interactive & Editable AI Architecture Diagrams', 'Open-source Agent Skill (Apache-2.0): editable, interactive HTML architecture diagrams with offline Shift+E Direct Edit, .excalidraw & CLI .pptx export.'],
    zh: ['Archify — AI Agent 可交互、可编辑的架构图与流程图工具', '开源免费（Apache-2.0）的 AI Agent 绘图 Skill，适配 Claude Code、Codex 与 Cursor：生成可交互、可离线编辑的 HTML 架构图，支持 Shift+E 拖拽微调、.excalidraw 与 CLI .pptx 导出、手绘预设与架构诊断。'],
  },
  guide: {
    en: ['Archify Scenario Guide — 10 Diagram Types Beyond Code', 'Choose among 10 interactive diagram types for everyday plans, concepts, and software systems. Copy a starter prompt and inspect a validated example.'],
    zh: ['Archify 场景指南 — 十种原生图型，从生活到系统都能画', '不知道该用哪种图来解释手头的问题？按生活规划、知识拆解和软件工程场景选择图型，了解架构、工作流、时序、数据流、状态、ER、类图、树图、时间线和瀑布图各自适合表达什么。复制入门提示词交给 Agent，再对照已校验的交互成品，判断它能否讲清你关心的步骤、关系或时间顺序。'],
  },
  start: {
    en: ['Archify Start — Free Claude Code, Codex & Cursor Diagram Skill', 'Install Archify (Apache-2.0) for Claude Code, Codex, Cursor, OpenCode, or Copilot. CLI + local MCP, or try the free zero-install /mermaid-editor converter.'],
    zh: ['Archify 快速上手 — Claude Code、Codex 与 Cursor 免费开源画图 Skill', '几分钟安装 Apache-2.0 开源 Archify，适配 Claude Code、Codex、Cursor、OpenCode 与 Copilot，内置本地 stdio MCP Server；也可以免安装直接体验零上传、免登录的 /zh/mermaid-editor 在线转换器。'],
  },
  gallery: {
    en: ['Archify Proof Lab — Validated Diagram Gallery', 'Explore 10 diagram types and one-page explainers in interactive HTML. Inspect their sources, automated validation, and separate human visual review status.'],
    zh: ['Archify 验证作品集 — 可探索的图表成品', '想先看成品再决定用哪种图？在 Archify 作品集按用途浏览 10 种原生图型和四种风格的一页式解答，打开离线可交互 HTML，再查看对应的 JSON 或 Markdown 源文件。每件作品分别标明结构与布局的自动验证结果和人工视觉评审状态，方便核对已经完成哪些检查。'],
  },
  cases: {
    en: ['Archify Cases — 21 OSS Architecture Diagrams & Reviews', 'Browse 21 Archify cases: 16 pinned-commit OSS architecture diagrams, 2 deep architectural walkthroughs, and 3 verified task answers with JSON sources.'],
    zh: ['Archify 案例库 — 21 个开源源码架构图与评审专题', '浏览全部 21 个 Archify 真实案例：16 篇绑定固定提交与永久链接的开源项目架构图（涵盖 FastAPI、vLLM、RAGFlow、Dify、OpenCode、LangGraph、Codex 等）、2 篇深度架构评审与 3 篇已校验任务答案，均附离线可交互 HTML 与源文件。'],
  },
  community: {
    en: ['Archify Community — Packages Built on Archify', 'Explore independent packages built on Archify: skills, recipes, themes, locales, and CLI wrappers, with source, license, compatibility, and evidence.'],
    zh: ['Archify 社区 — 基于 Archify 的独立包', '想为 Archify 找到适合自己场景的扩展？浏览社区独立维护的 Agent 技能、场景配方、视觉主题、本地化包和 CLI 封装，查看各项目的源码仓库、许可证、兼容版本和验证证据。先按包类型筛选，再打开条目中的证据链接核对使用条件和示例，判断它能否用于你现有的工作流。'],
  },
};
const websiteId = `${canonicalOrigin}/#website`;
const organizationId = `${canonicalOrigin}/#organization`;
const softwareId = `${canonicalOrigin}/#software`;
const sourceId = `${canonicalOrigin}/#source`;
const softwareSameAs = [
  'https://github.com/tt-a1i/archify',
  'https://skills.sh/tt-a1i/archify/archify',
  'https://www.youtube.com/watch?v=rzNSsEfVAq0',
];
const socialImage = `${canonicalOrigin}/assets/archify-social-preview.png`;
const sourceCasePublishedDates = {
  'cases/astron-agent-runtime': '2026-12-06',
  'cases/cobra-genman': '2026-12-06',
  'cases/dify-plugin-sandbox': '2026-12-06',
  'cases/browser-use-repl-guard': '2026-12-06',
  'cases/cline-plugin-hook-sandbox': '2026-12-07',
  'cases/opencode-permission-policy-auth': '2026-12-08',
  'cases/mcp-ts-sdk-http-auth-session': '2026-12-09',
  'cases/langgraph-pregel-interrupt-checkpoint': '2026-12-09',
  'cases/codex-approval-guardian-sandbox': '2026-12-09',
  'cases/n8n-task-runner-broker-sandbox': '2026-12-09',
  'cases/open-webui-tool-approval-monty-sandbox': '2026-12-09',
  'cases/gemini-cli-policy-trust-sandbox': '2026-12-10',
  'cases/ollama-host-proxy-scheduler-runner': '2026-12-11',
  'cases/fastapi-dependency-injection': '2026-12-19',
  'cases/vllm-paged-attention-scheduler': '2026-12-19',
  'cases/ragflow-document-chunking-pipeline': '2026-12-19',
};
const articlePages = ['agent-diagrams', 'compare', 'benchmark', 'mermaid-alternative', 'mcp', 'drawio-alternative', 'excalidraw-alternative', 'diagram-design-alternative', 'd2-alternative', 'plantuml-alternative', 'c4-diagram-alternative', 'ai-flowchart-generator', 'ai-er-diagram-generator', 'eraser-alternative', 'lucidchart-alternative', 'ai-uml-diagram-generator', 'codebase-architecture-diagram', 'cursor-diagrams', 'architecture-diagram-examples', 'ai-sequence-diagram', 'claude-code-codex-diagrams', 'offline-edit-excalidraw-pptx', 'pr-diff-ci-drift', 'local-offline-private-codebase', 'cases/mco-runtime', 'cases/git-architecture-review', ...taskCases.map(item => item.page), ...sourceCases.map(item => item.page)];
export const articleDates = {
  mcp: { datePublished: '2026-12-31', dateModified: '2026-12-31' },
  'agent-diagrams': { datePublished: '2026-10-16', dateModified: '2026-12-19' },
  compare: { datePublished: '2026-11-15', dateModified: '2026-12-25' },
  benchmark: { datePublished: '2026-12-19', dateModified: '2026-12-25' },
  'mermaid-alternative': { datePublished: '2026-12-19', dateModified: '2026-12-19' },
  'drawio-alternative': { datePublished: '2026-12-24', dateModified: '2026-12-24' },
  'excalidraw-alternative': { datePublished: '2026-12-24', dateModified: '2026-12-24' },
  'diagram-design-alternative': { datePublished: '2026-12-25', dateModified: '2026-12-25' },
  'd2-alternative': { datePublished: '2026-12-25', dateModified: '2026-12-25' },
  'plantuml-alternative': { datePublished: '2026-12-25', dateModified: '2026-12-25' },
  'c4-diagram-alternative': { datePublished: '2026-12-26', dateModified: '2026-12-26' },
  'ai-flowchart-generator': { datePublished: '2026-12-26', dateModified: '2026-12-26' },
  'ai-er-diagram-generator': { datePublished: '2026-12-26', dateModified: '2026-12-26' },
  'eraser-alternative': { datePublished: '2026-12-26', dateModified: '2026-12-26' },
  'lucidchart-alternative': { datePublished: '2026-12-26', dateModified: '2026-12-26' },
  'ai-uml-diagram-generator': { datePublished: '2026-12-26', dateModified: '2026-12-26' },
  'codebase-architecture-diagram': { datePublished: '2026-12-24', dateModified: '2026-12-26' },
  'cursor-diagrams': { datePublished: '2026-12-25', dateModified: '2026-12-25' },
  'architecture-diagram-examples': { datePublished: '2026-12-25', dateModified: '2026-12-25' },
  'ai-sequence-diagram': { datePublished: '2026-12-25', dateModified: '2026-12-25' },
  'claude-code-codex-diagrams': { datePublished: '2026-12-19', dateModified: '2026-12-19' },
  'offline-edit-excalidraw-pptx': { datePublished: '2026-12-19', dateModified: '2026-12-19' },
  'pr-diff-ci-drift': { datePublished: '2026-12-19', dateModified: '2026-12-19' },
  'local-offline-private-codebase': { datePublished: '2026-12-19', dateModified: '2026-12-19' },
  'cases/mco-runtime': { datePublished: '2026-10-16', dateModified: '2026-11-21' },
  'cases/git-architecture-review': { datePublished: '2026-12-16', dateModified: '2026-12-19' },
  ...Object.fromEntries(taskCases.map(item => [item.page, { datePublished: '2026-12-06', dateModified: '2026-12-06' }])),
  ...Object.fromEntries(sourceCases.map(item => [item.page, {
    ...(sourceCasePublishedDates[item.page] ? { datePublished: sourceCasePublishedDates[item.page] } : {}),
    dateModified: '2026-12-19',
  }])),
};
const caseCollectionPages = [...sourceCases.map(item => item.page), 'cases/git-architecture-review', 'cases/mco-runtime', ...taskCases.map(item => item.page)];
const breadcrumbNames = {
  ...Object.fromEntries(taskCases.map(item => [item.page, {
    en: item.en.title.split(':')[0].replace(/ — Archify$/, ''),
    zh: item.zh.title.replace(/[？?].*$/, '').replace(/ — Archify$/, ''),
  }])),
  ...Object.fromEntries(sourceCases.map(item => [item.page, {
    en: item.en.title.replace(/ — Archify$/, ''),
    zh: item.zh.title.replace(/ — Archify$/, ''),
  }])),
  index: { en: 'Home', zh: '首页' },
  'cases/mco-runtime': { en: 'MCO Case', zh: 'MCO 案例' },
  'cases/git-architecture-review': { en: 'Git Review Case', zh: 'Git 评审对比' },
  'agent-diagrams': { en: 'Agent Diagrams', zh: 'Agent 画图' },
  compare: { en: 'Compare', zh: '工具对比' },
  benchmark: { en: 'Benchmark', zh: '基准测试' },
  'mermaid-alternative': { en: 'Mermaid Alternative', zh: 'Mermaid 替代方案' },
  'mermaid-editor': { en: 'Mermaid Editor', zh: 'Mermaid 在线编辑器' },
  mcp: { en: 'MCP Server', zh: 'MCP Server' },
  'drawio-alternative': { en: 'draw.io Alternative', zh: 'draw.io 替代方案' },
  'excalidraw-alternative': { en: 'Excalidraw Alternative', zh: 'Excalidraw 替代方案' },
  'diagram-design-alternative': { en: 'diagram-design Alternative', zh: 'diagram-design 替代方案' },
  'd2-alternative': { en: 'D2 Alternative', zh: 'D2 替代方案' },
  'plantuml-alternative': { en: 'PlantUML Alternative', zh: 'PlantUML 替代方案' },
  'c4-diagram-alternative': { en: 'C4 Diagram Alternative', zh: 'C4 架构图替代方案' },
  'ai-flowchart-generator': { en: 'AI Flowchart Generator', zh: 'AI 流程图生成器' },
  'ai-er-diagram-generator': { en: 'AI ER Diagram Generator', zh: 'AI ER 图生成器' },
  'eraser-alternative': { en: 'Eraser.io Alternative', zh: 'Eraser.io 替代方案' },
  'lucidchart-alternative': { en: 'Lucidchart Alternative', zh: 'Lucidchart 替代方案' },
  'ai-uml-diagram-generator': { en: 'AI UML Diagram Generator', zh: 'AI UML 图生成器' },
  'codebase-architecture-diagram': { en: 'Codebase Architecture Diagram', zh: '代码库架构图' },
  'cursor-diagrams': { en: 'Cursor Diagrams', zh: 'Cursor 架构图指南' },
  'architecture-diagram-examples': { en: 'Architecture Diagram Examples', zh: '架构图示例库' },
  'ai-sequence-diagram': { en: 'AI Sequence Diagram', zh: 'AI 时序图对比' },
  'claude-code-codex-diagrams': { en: 'Claude Code, Codex & Cursor', zh: 'Claude Code / Codex / Cursor 指南' },
  'offline-edit-excalidraw-pptx': { en: 'Offline Edit & Exports', zh: '离线编辑与导出' },
  'pr-diff-ci-drift': { en: 'PR Diff & CI Drift', zh: 'PR Diff 与 CI 门禁' },
  'local-offline-private-codebase': { en: 'Local & Offline', zh: '内网离线与私有仓' },
  gallery: { en: 'Proof Lab', zh: '验证作品集' },
  cases: { en: 'Cases', zh: '案例库' },
  guide: { en: 'Guide', zh: '场景指南' },
  start: { en: 'Get started', zh: '开始使用' },
  community: { en: 'Community', zh: '社区包' },
};
const featureLists = {
  en: [
    '10 native diagram types in editable, offline interactive HTML with Shift+E Direct Edit (7 movable types with magnetic alignment guides; sequence, timeline & waterfall stay in labels mode; Save edited HTML with Ctrl/⌘+S before Done, plus recoverable browser-local drafts)',
    '8 SVG visual presets (4 engineering: classic, signal-flow, blueprint, editorial; 4 hand-drawn: sketch, pastel, playbook, notebook)',
    'Offline .excalidraw export (Viewer + CLI), CLI-only editable PowerPoint (.pptx) decks via archify story pptx with Stage presenter mode, and 1080p Story video export (60 fps)',
    'PR walkthroughs for GitHub (archify-action fail-on-drift CI guard) and GitLab MR Story walkthroughs',
    '8-language Code Analysis & Architecture Diagnosis (JS/TS, Python, Java, Kotlin, Go, Rust, C, C++)',
    '10 bundled Viewer locales (en, zh-CN, zh-TW, es, ko, ar, ru, th, ja, pt-BR)',
    'One-page explainers in four presentation styles with cited sources and pinned code excerpts',
  ],
  zh: [
    '10 种可离线交互、可编辑的原生 HTML 图型，内置 Shift+E Direct Edit（7 种图型支持磁吸拖拽；时序/时间线/瀑布图锁定坐标保持 labels 模式；点 Done 前按 Save / Ctrl/⌘+S 保存编辑后的独立 HTML，存储可写时可恢复浏览器本地草稿）',
    '8 套 SVG 视觉预设（4 套工程风：classic、signal-flow、blueprint、editorial；4 套手绘风：sketch、pastel、playbook、notebook）',
    '离线 .excalidraw 导出（查看器与 CLI）、仅 CLI 通过 archify story pptx 导出可编辑 .pptx 演示稿与 Stage 逐步演练模式，以及 1080p Story 视频导出（60 fps）',
    'GitHub PR 架构变更对比与 archify-action（fail-on-drift）门禁，以及 GitLab MR Story 演练',
    '8 语言静态代码分析与架构诊断（JS/TS、Python、Java、Kotlin、Go、Rust、C、C++）',
    '10 套内置 Viewer 语言包（en、zh-CN、zh-TW、es、ko、ar、ru、th、ja、pt-BR）',
    '四种排版风格的一页式解答，附编号引用与固定提交源码摘录',
  ],
};
const language = lang => (lang === 'zh' ? 'zh-Hans' : 'en');
function answerFact(fact, lang) {
  const index = lang === 'zh' ? 1 : 0;
  return { question: fact.question[index], answer: fact.answer[index] };
}
export function pageMetadata(page, lang, version) {
  const [title, description] = descriptions[page][lang];
  const canonical = canonicalUrl(page, lang);
  const isArticle = articlePages.includes(page);
  const breadcrumbs = page === 'index' ? [] : [{
    '@type': 'BreadcrumbList',
    itemListElement: ['index', page].map((crumb, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: breadcrumbNames[crumb][lang],
      item: canonicalUrl(crumb, lang),
    })),
  }];
  const faqItems = page === 'index' ? faqFacts : pageFaqs[page];
  const faq = faqItems ? [{
    '@type': 'FAQPage',
    '@id': page === 'index' ? `${canonicalOrigin}/#faq-${language(lang)}` : `${canonical}#faq`,
    url: canonical,
    inLanguage: language(lang),
    isPartOf: { '@id': websiteId },
    about: { '@id': softwareId },
    mainEntity: faqItems.map(fact => {
      const { question, answer } = answerFact(fact, lang);
      return { '@type': 'Question', name: question, acceptedAnswer: { '@type': 'Answer', text: answer } };
    }),
  }] : [];
  const collection = page === 'cases' ? [
    {
      '@type': 'CollectionPage',
      '@id': `${canonical}#collection`,
      url: canonical,
      name: title,
      description,
      inLanguage: language(lang),
      isPartOf: { '@id': websiteId },
      about: { '@id': softwareId },
      publisher: { '@id': organizationId },
      mainEntity: { '@id': `${canonical}#itemlist` },
    },
    {
      '@type': 'ItemList',
      '@id': `${canonical}#itemlist`,
      numberOfItems: caseCollectionPages.length,
      itemListElement: caseCollectionPages.map((casePage, position) => ({
        '@type': 'ListItem',
        position: position + 1,
        name: descriptions[casePage][lang][0].replace(/ — Archify$/, ''),
        url: canonicalUrl(casePage, lang),
      })),
    },
  ] : [];
  const dates = isArticle ? articleDates[page] : null;
  return { title, description, canonical, ogType: isArticle ? 'article' : 'website', image: socialImage,
    schema: { '@context': 'https://schema.org', '@graph': [
      { '@type': 'WebSite', '@id': websiteId, url: `${canonicalOrigin}/`, name: 'Archify', inLanguage: ['en', 'zh-Hans'], publisher: { '@id': organizationId } },
      { '@type': 'SoftwareSourceCode', '@id': sourceId, name: 'Archify', codeRepository: 'https://github.com/tt-a1i/archify', url: 'https://github.com/tt-a1i/archify', license: 'https://github.com/tt-a1i/archify/blob/main/LICENSE', version, programmingLanguage: 'JavaScript', description: descriptions.index[lang][1], targetProduct: { '@id': softwareId } },
      { '@type': 'SoftwareApplication', '@id': softwareId, name: 'Archify', url: `${canonicalOrigin}/`, applicationCategory: 'DeveloperApplication', operatingSystem: 'macOS, Linux, Windows', isAccessibleForFree: true, license: 'https://www.apache.org/licenses/LICENSE-2.0', softwareVersion: version, description: descriptions.index[lang][1], featureList: featureLists[lang], offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' }, author: { '@id': organizationId }, publisher: { '@id': organizationId }, sameAs: softwareSameAs, subjectOf: [
        { '@type': 'NewsArticle', name: 'GitHub最热架构图Agent，开发者故事看哭了', url: 'https://www.qbitai.com/2026/09/482469.html', datePublished: '2026-09-01', inLanguage: 'zh-Hans', publisher: { '@type': 'Organization', name: 'QbitAI (量子位)' } },
        { '@type': 'NewsArticle', name: 'GitHub三榜第一背后，一个“专升本”工程师的十年', url: 'https://www.qbitai.com/2026/09/488519.html', datePublished: '2026-09-13', inLanguage: 'zh-Hans', publisher: { '@type': 'Organization', name: 'QbitAI (量子位)' } },
        { '@type': 'CreativeWork', name: 'Click an AI Architecture Diagram to Find the Bug | Archify (Mermaid Alternative for Claude Code)', url: 'https://www.youtube.com/watch?v=rzNSsEfVAq0' },
      ] },
      { '@type': 'Organization', '@id': organizationId, name: 'Archify', url: canonicalOrigin, logo: socialImage, founder: { '@type': 'Person', name: 'tt-a1i', url: 'https://github.com/tt-a1i', sameAs: ['https://github.com/tt-a1i', 'https://dev.to/tta1i', 'https://medium.com/@t20000622yy', 'https://x.com/t20000622yy'] } },
      ...(isArticle ? [{ '@type': 'TechArticle', '@id': `${canonical}#article`, url: canonical, mainEntityOfPage: canonical, headline: title, description, image: socialImage, inLanguage: language(lang), ...(dates || {}), author: { '@id': organizationId }, publisher: { '@id': organizationId }, isPartOf: { '@id': websiteId }, about: { '@id': softwareId } }] : []),
      ...(page === 'mermaid-editor' ? [{ '@type': 'WebApplication', '@id': `${canonical}#app`, name: lang === 'zh' ? 'Mermaid 转 Archify 在线编辑器' : 'Mermaid to Archify Editor', url: canonical, applicationCategory: 'DeveloperApplication', operatingSystem: 'Any (Web Browser)', isAccessibleForFree: true, browserRequirements: 'Requires JavaScript', inLanguage: language(lang), datePublished: '2026-12-19', dateModified: '2026-12-19', author: { '@id': organizationId }, publisher: { '@id': organizationId }, description, isPartOf: { '@id': websiteId }, about: { '@id': softwareId }, offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' } }] : []),
      ...collection,
      ...breadcrumbs,
      ...faq,
    ] },
  };
}
