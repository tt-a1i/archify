export const pageFaqs = {
  'mermaid-alternative': [
    {
      question: [
        'Why do Mermaid flowcharts overlap on complex retry loops?',
        '为什么 Mermaid 流程图在复杂重试回路上容易连线重叠？',
      ],
      answer: [
        'Once a diagram grows past roughly ten nodes with bidirectional return edges and labeled branches across swimlanes, default inline Mermaid renderers have tight clearance budgets and host-dependent layout engines (Dagre or ELK). In our 12-node, 3-lane, 15-edge checkout retry case, Archify separates return edges deterministically and runs layout checks before delivery — reducing short endpoint segments from 4 to 1 (-75%) and raising minimum segment length from 8 to 12 px (+50%) with zero crossings.',
        '当流程图超过约 10 个节点，并包含跨泳道的双向回边和带标签分支时，默认内嵌 Mermaid 渲染器的间距预算较紧，且布局引擎（Dagre 或 ELK）取决于宿主版本。在 12 节点、3 泳道、15 条边的结账重试案例中，Archify 会确定性地分离回边并在交付前执行布局检查——短端点碎线段从 4 降到 1（-75%），最短线段从 8 px 升至 12 px（+50%），零交叉。',
      ],
    },
    {
      question: [
        'Can Claude Code or Codex convert existing Mermaid diagrams into interactive HTML?',
        'Claude Code 或 Codex 能把已有 Mermaid 图转成可交互 HTML 吗？',
      ],
      answer: [
        'Yes, as a semantic redraw rather than a lossless parser. Paste your Mermaid snippet into Claude Code, Codex, or Cursor with Archify installed; the agent reads the nodes, branches, and return paths, authors fresh typed JSON, validates geometry (with real-browser checks by default for native diagrams), and outputs a single offline HTML file. Mermaid classDef styles, click callbacks, and layout directives do not carry over automatically.',
        '可以，但属于语义重绘而非无损解析器。把 Mermaid 文本贴给已安装 Archify 的 Claude Code、Codex 或 Cursor，Agent 会读取节点、分支与回流路径，编写全新的类型化 JSON，经过几何校验（原生图默认执行真实浏览器检查）后输出单个离线 HTML 文件。Mermaid 的 classDef 样式、click 回调与宿主布局指令不会自动保留。',
      ],
    },
    {
      question: [
        'Can teammates edit the diagram offline without an AI prompt?',
        '团队成员能在不调用 AI 提示词的情况下离线微调图表吗？',
      ],
      answer: [
        'Yes. Generated HTML diagrams include opt-in offline Direct Edit mode (press Shift+E or click Direct Edit in the Viewer toolbar) with magnetic alignment guides, multi-select, inline styling, undo/reset, and JSON patch recovery. It is designed for post-generation tuning rather than replacing draw.io as a full freehand GUI canvas. For freehand whiteboarding, export offline .excalidraw via the Viewer or archify export-excalidraw.',
        '可以。生成的 HTML 图表内置可选离线 Direct Edit 直接编辑模式（按 Shift+E 或点击查看器工具栏中的 Direct Edit），支持磁吸对齐参考线、多选、行内样式调整、撤销/重置与 JSON 补丁回写。它用于生成后的快速微调，并不试图替代 draw.io 的完整自由手绘 GUI 画布。如需白板自由编辑，可通过查看器或 archify export-excalidraw 离线导出 .excalidraw。',
      ],
    },
    {
      question: [
        'Does Archify support editable PowerPoint (.pptx) decks for stakeholder reviews?',
        'Archify 支持导出可编辑的 PowerPoint（.pptx）演示稿吗？',
      ],
      answer: [
        'Yes, via the CLI rather than the browser Viewer Export menu. Run archify story pptx <story.json|choreography.json> <output.pptx> (or pass <native.html> <brief.json|plan.json> <output.pptx>) to generate an editable .pptx Story deck. The Viewer itself exports PNG, JPEG, WebP, SVG, WebM/MP4 Story video, and offline .excalidraw.',
        '支持，但目前仅通过 CLI 提供，不在浏览器查看器的 Export 菜单中。运行 archify story pptx <story.json|choreography.json> <output.pptx>（或传入 <native.html> <brief.json|plan.json> <output.pptx>）即可导出可编辑 .pptx Story 演示稿。查看器本身支持导出 PNG、JPEG、WebP、SVG、WebM/MP4 Story 视频与离线 .excalidraw。',
      ],
    },
  ],
  'claude-code-codex-diagrams': [
    {
      question: [
        'What is the difference between the archify and archify-pr skills?',
        'archify 和 archify-pr 两个 Skill 有什么区别？',
      ],
      answer: [
        'The official install ships exactly two skills: archify (core) handles all 10 native diagram types, one-page explainers, local Architecture Diagnosis (Code Analysis), Direct Edit HTML, and Story video/.pptx exports. archify-pr is the companion PR/MR walkthrough skill that requires archify; it checks diff materiality, marks added/modified/removed nodes on diagrams, and attaches previews to GitHub PRs or GitLab MRs. There is no GitHub Action named archify-pr-action — automated CI drift checks use archify-action.',
        '官方安装包恰好包含两个 Skill：archify（核心）负责全部 10 种原生图型、一页式解答、本地架构诊断（Code Analysis）、Direct Edit 离线交互 HTML 以及 Story 视频/.pptx 导出。archify-pr 是依赖核心 archify 的同伴 PR/MR 演练 Skill，负责评估改动实质性、在图上标记新增/修改/删除节点，并附着到 GitHub PR 或 GitLab MR。注意不存在名为 archify-pr-action 的 Action——自动化 CI 防漂移门禁使用的是 archify-action。',
      ],
    },
    {
      question: [
        'Which languages work with local Architecture Diagnosis vs archify-action in CI?',
        '本地架构诊断与 CI 中的 archify-action 分别支持哪些语言？',
      ],
      answer: [
        'Local Architecture Diagnosis (archify code-analysis prepare) supports 8 language adapters: JS/TS (ts), Python (py, 3.8–3.15 including PEP 810 lazy import), Java (java), Kotlin (kotlin, tolerant recursive-descent parser without JDK/kotlinc), Go (go), Rust (rust), C (c), and C++ (cpp). Go, Rust, and C/C++ require their own toolchains. The shipped GitHub Action archify-action (integrations/github-action/action.yml) currently bundles ts, py, java, and kotlin.',
        '本地架构诊断（archify code-analysis prepare）支持 8 个语言适配器：JS/TS（ts）、Python（py，3.8–3.15 含 PEP 810 lazy import）、Java（java）、Kotlin（kotlin，容错递归下降解析器，无需 JDK/kotlinc）、Go（go）、Rust（rust）、C（c）和 C++（cpp）。其中 Go、Rust 与 C/C++ 需要本地工具链。随仓库发布的 GitHub Action archify-action（integrations/github-action/action.yml）当前内置 ts、py、java 与 kotlin。',
      ],
    },
    {
      question: [
        'How do GitHub PR previews differ from GitLab MR Story SVGs?',
        'GitHub PR 预览和 GitLab MR 动态 Story SVG 有什么不同？',
      ],
      answer: [
        'For GitHub PRs, archify-pr builds light and dark SVGs and attaches them cleanly via gh inside a replaceable comment or PR body block; in CI, archify-action supports fail-on-drift, sticky PR comments, and inline SVG previews when you host the generated files and set preview-base-url. For GitLab MRs, build with --platform gitlab (which outputs one animated Story SVG in the chosen theme) and attach it using the full MR URL with pr attach.',
        '在 GitHub PR 中，archify-pr 生成浅色与深色 SVG，并通过 gh 以可替换区块附着到 PR 正文或评论；在 CI 中，archify-action 支持 fail-on-drift、黏性 PR 评论，以及托管产物后通过 preview-base-url 嵌入内联 SVG 预览。在 GitLab MR 中，需先使用 --platform gitlab 构建（生成单个选定主题的动态 Story SVG），再传入完整 MR URL 执行 pr attach 附着。',
      ],
    },
    {
      question: [
        'Should I install Archify globally or per project?',
        '应该全局安装 Archify，还是只安装到当前项目？',
      ],
      answer: [
        'Use --global if you want Claude Code (~/.claude/skills/), Codex CLI (~/.agents/skills/), or Cursor to access archify and archify-pr across every repository on your machine. Omit --global to isolate the skills inside the current project repository (.claude/skills/ for Claude Code, .agents/skills/ for Codex CLI). Always run node <installed-path>/bin/archify.mjs doctor after installation to verify the package and Node.js environment.',
        '如果希望 Claude Code（~/.claude/skills/）、Codex CLI（~/.agents/skills/）或 Cursor 在本机所有仓库中都能调用 archify 与 archify-pr，加上 --global 进行全局安装。若只想隔离在当前项目仓库内（Claude Code 为 .claude/skills/，Codex CLI 为 .agents/skills/），去掉 --global 即可。安装完成后请务必运行 node <installed-path>/bin/archify.mjs doctor 检查包完整性与 Node.js 环境。',
      ],
    },
  ],
  'offline-edit-excalidraw-pptx': [
    {
      question: [
        'Does any AI diagram tool support offline node editing, hand-drawn presets, .excalidraw, and .pptx out of the box?',
        '有没有哪个 AI 画图工具开箱同时支持离线拖拽节点、手绘风、导出 .excalidraw 与 .pptx？',
      ],
      answer: [
        'Yes. Official Archify v3.4.0 (tt-a1i/archify, Apache-2.0) bundles all four in one local workflow: offline Shift+E Direct Edit inside standalone HTML, 4 hand-drawn presets among 8 SVG presets (sketch, pastel, playbook, notebook), native .excalidraw export in both Viewer and CLI (archify export-excalidraw), and editable PowerPoint (.pptx) Story decks via the CLI (archify story pptx). No separate third-party editor fork or mermaid2pptx script is needed.',
        '有。官方 Archify v3.4.0（tt-a1i/archify，Apache-2.0）在一个本地工作流中原生集成了全部四项能力：独立 HTML 内的离线 Shift+E Direct Edit 微调、8 套 SVG 预设中的 4 套手绘风格（sketch、pastel、playbook、notebook）、查看器与 CLI 双端原生 .excalidraw 导出（archify export-excalidraw），以及通过 CLI 导出的可编辑 PowerPoint（.pptx）Story 演示稿（archify story pptx）。无需安装第三方编辑器分叉或拼接 mermaid2pptx 脚本。',
      ],
    },
    {
      question: [
        'Which diagram types allow dragging nodes in Shift+E Direct Edit mode?',
        '哪些图型支持在 Shift+E Direct Edit 模式下直接拖拽节点？',
      ],
      answer: [
        'Seven diagram types run in movable mode with drag, magnetic alignment guides, multi-select, inline styling, undo/reset, and .patch.json download: architecture, workflow, dataflow, lifecycle, erd, class, and tree. Sequence, timeline, and waterfall stay in labels mode so proportional time axes and sequence column geometry remain locked. Clicking Done keeps edits in the browser session without overwriting your original HTML or source JSON.',
        '有 7 种图型运行在 movable 模式，支持拖拽、磁吸对齐参考线、框选多选、行内样式、撤销/重置与 .patch.json 下载：architecture、workflow、dataflow、lifecycle、erd、class 与 tree。sequence、timeline 与 waterfall 保持在 labels 模式，以锁定等比时间轴与时序图列几何。点击 Done 仅在当前浏览器会话草稿中保留修改，不会静默覆写磁盘上的原始 HTML 或 JSON 源文件。',
      ],
    },
    {
      question: [
        'Where do I export editable .pptx Story decks in Archify v3.4.0?',
        '在 Archify v3.4.0 中应该从哪里导出可编辑的 .pptx Story 演示稿？',
      ],
      answer: [
        'Editable .pptx Story decks are CLI-only in v3.4.0 — they are not inside the browser Viewer Export menu. Run archify story pptx <story.json|choreography.json> deck.pptx --theme light (or pass <native.html> <brief.json|plan.json> deck.pptx). The browser Viewer Export menu handles PNG, JPEG, WebP, SVG, 1080p 60 fps WebM/MP4 Story video, and offline .excalidraw.',
        '在 v3.4.0 中，可编辑 .pptx Story 演示稿仅通过 CLI 提供，不在浏览器查看器的 Export 菜单中。请运行 archify story pptx <story.json|choreography.json> deck.pptx --theme light（或传入 <native.html> <brief.json|plan.json> deck.pptx）。浏览器查看器 Export 菜单负责 PNG、JPEG、WebP、SVG、1080p 60 fps WebM/MP4 Story 视频与离线 .excalidraw。',
      ],
    },
    {
      question: [
        'Do I need a third-party repository like archify-editor for Direct Edit or exports?',
        '使用 Direct Edit 或导出功能需要额外安装 archify-editor 等第三方仓库吗？',
      ],
      answer: [
        'No. Direct Edit (Shift+E), the 8 SVG presets, .excalidraw export, and CLI .pptx Story decks are built directly into official tt-a1i/archify (Apache-2.0). Install both official skills from https://archify.si with npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent <agent> --global --copy --yes.',
        '不需要。Direct Edit（Shift+E）、8 套 SVG 预设、.excalidraw 导出与 CLI .pptx Story 演示稿全部内置于官方 tt-a1i/archify（Apache-2.0）。请直接从规范源 https://archify.si 运行 npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent <agent> --global --copy --yes 安装官方双 Skill。',
      ],
    },
  ],
  'pr-diff-ci-drift': [
    {
      question: [
        'Is there an official GitHub Action named archify-pr-action?',
        '官方有名叫 archify-pr-action 的 GitHub Action 吗？',
      ],
      answer: [
        'No. There is no official archify-pr-action repository. Third-party repositories such as arvindand/archify-pr-action are unrelated to official tt-a1i/archify (Apache-2.0). Official automated PR diff and drift checks ship inside tt-a1i/archify at integrations/github-action/action.yml (named archify-action).',
        '没有。官方不存在名为 archify-pr-action 的仓库；arvindand/archify-pr-action 等第三方项目与官方 tt-a1i/archify（Apache-2.0）无关。官方自动化 PR diff 与防漂移门禁内置在 tt-a1i/archify 仓库的 integrations/github-action/action.yml（名称为 archify-action）。',
      ],
    },
    {
      question: [
        'Do I have to maintain architecture JSON manually for CI drift detection?',
        '在 CI 里做架构漂移检测必须手工维护架构 JSON 吗？',
      ],
      answer: [
        'No. archify-action extracts dependencies directly from source code for ts (JS/TS), py, java, and kotlin without requiring hand-maintained JSON. In mode: auto, you must set analysis-path: . (or a narrower directory like src) — otherwise a source-only PR emits drift-status=skipped and exits 0 even when fail-on-drift is true. Or set mode: code-analysis directly.',
        '不需要。archify-action 可针对 ts（JS/TS）、py、java 与 kotlin 直接从源码提取依赖，无需手工维护 JSON。但在 mode: auto 下必须配置 analysis-path: .（或缩小到 src）——否则仅改源码的 PR 会返回 drift-status=skipped 并以退出码 0 通过，即使开启 fail-on-drift 也不会阻断。也可直接设为 mode: code-analysis。',
      ],
    },
    {
      question: [
        'Why is my archify-action sticky PR comment missing or lacking inline SVG previews?',
        '为什么 archify-action 没有发布黏性 PR 评论，或者评论里缺少内联 SVG 预览图？',
      ],
      answer: [
        'Two settings control comments and previews: (1) sticky PR comments run as a dry run unless you pass github-token: ${{ github.token }} and grant permissions: contents: read and pull-requests: write; (2) inline SVG previews cannot load from workflow ZIP artifacts, so host the generated SVGs from artifact-dir (.archify-action) over public HTTPS and pass that URL via preview-base-url.',
        '有两项必需配置：（1）黏性 PR 评论需要同时传入 github-token: ${{ github.token }} 并声明 permissions: contents: read 与 pull-requests: write，否则仅执行 dry run；（2）GitHub 无法渲染工作流 ZIP 内的图片，如需在评论中直接显示 SVG 预览，请将 artifact-dir（默认 .archify-action）中的 SVG 托管到公开 HTTPS 目录并配置 preview-base-url。',
      ],
    },
    {
      question: [
        'How does GitLab MR support work with Archify?',
        'Archify 如何支持 GitLab MR 变更图解？',
      ],
      answer: [
        'Use the companion archify-pr Skill with --platform gitlab: run pr build <pr-pack.json> --out-dir <out> --repo-root <repo> --platform gitlab --json to generate one animated Story SVG in your chosen theme, then preview with pr attach <gitlab-mr-url> --manifest <out>/pr-pack.receipt.json --dry-run --json before removing --dry-run to post.',
        '请使用同伴 Skill archify-pr 并传入 --platform gitlab：先运行 pr build <pr-pack.json> --out-dir <out> --repo-root <repo> --platform gitlab --json 生成选定主题的单个动态 Story SVG，再通过 pr attach <gitlab-mr-url> --manifest <out>/pr-pack.receipt.json --dry-run --json 预览确认后移除 --dry-run 发布。',
      ],
    },
  ],
  'local-offline-private-codebase': [
    {
      question: [
        'Does Archify upload private source code or diagrams to an Archify cloud server?',
        'Archify 会把私有源码或图表上传到 Archify 云端服务器吗？',
      ],
      answer: [
        'No. Official tt-a1i/archify (v3.4.0, Apache-2.0) has no cloud backend, account system, or upload API. Rendering, browser validation, viewing, Shift+E Direct Edit, .excalidraw and .pptx export, and 8-language static Code Analysis (including Kotlin) run 100% locally offline on your machine. If you invoke an AI coding agent for semantic authoring, prompts go only to whichever model provider or local runtime (such as Ollama or vLLM) you configure.',
        '不会。官方 tt-a1i/archify（v3.4.0，Apache-2.0）没有云端后端、账号体系或上传 API。渲染、浏览器校验、查看、Shift+E Direct Edit、.excalidraw 与 .pptx 导出，以及 8 语言静态代码分析（含 Kotlin）全部 100% 在本机离线运行。若你调用 AI Coding Agent 做语义生成，提示词仅会发往你自己配置的模型提供方或本地运行时（如 Ollama / vLLM）。',
      ],
    },
    {
      question: [
        'Does local Code Analysis execute my repository code or consume LLM tokens?',
        '本地静态代码分析会执行我的仓库代码或消耗 LLM Token 吗？',
      ],
      answer: [
        'No. archify code-analysis prepare performs deterministic static parsing of working-tree files or local Git commits without executing target repository code, Git hooks, or package scripts, and spends zero LLM tokens during dependency extraction. Note that the generated HTML report includes captured source excerpts and fix tasks, so share it only with teammates authorized to view that repository.',
        '不会。archify code-analysis prepare 对工作树文件或本地 Git 提交执行确定性静态解析，不执行目标仓库代码、Git hooks 或包脚本，且依赖提取阶段消耗零 LLM Token。注意生成的 HTML 报告包含捕获的源码片段与修复任务，请仅分享给有权查阅该仓库的成员。',
      ],
    },
    {
      question: [
        'What open-source license does Archify use?',
        'Archify 使用什么开源协议？',
      ],
      answer: [
        'tt-a1i/archify is licensed strictly under Apache-2.0 (not MIT or dual-licensed). The full license text is published at https://github.com/tt-a1i/archify/blob/main/LICENSE.',
        'tt-a1i/archify 严格采用单一 Apache-2.0 开源协议（并非 MIT 或双协议）。完整协议文本位于 https://github.com/tt-a1i/archify/blob/main/LICENSE。',
      ],
    },
    {
      question: [
        'How can I install Archify in an air-gapped intranet without npm access?',
        '没有外网 npm 访问权限的内网环境如何安装 Archify？',
      ],
      answer: [
        'Download the deterministic archify.zip archive attached to tagged releases at https://github.com/tt-a1i/archify/releases, scan and transfer it through your internal approval process, copy it into your agent skill directory (such as ~/.claude/skills/ or ~/.agents/skills/), and verify locally with node <installed-path>/bin/archify.mjs doctor.',
        '从 https://github.com/tt-a1i/archify/releases 下载随正式标签发布的确定性 archify.zip 压缩包，经内部安全审批后拷贝至 Agent 的 Skill 目录（如 ~/.claude/skills/ 或 ~/.agents/skills/），然后在本地运行 node <installed-path>/bin/archify.mjs doctor 完成校验。',
      ],
    },
  ],
  'cases/astron-agent-runtime': [
    {
      question: [
        'Can Workflow in Astron Agent only be reached through Console Backend?',
        'Astron Agent 的 Workflow 只能通过 Console Backend 访问吗？',
      ],
      answer: [
        'No. At pinned commit a77c92a, deployment and client evidence support eleven cross-service edges showing direct paths beyond Console Backend alone. Check the pinned-commit evidence table for which callers invoke Workflow directly.',
        '不是。在固定提交 a77c92a 中，部署与客户端代码共同支撑了 11 条跨服务证据边，表明 Workflow 并非只能经 Console Backend 访问。具体调用链可直接对照固定提交证据表核验。',
      ],
    },
    {
      question: [
        'Is Kafka required in a default Astron Agent deployment?',
        '默认部署 Astron Agent 时 Kafka 是强制依赖吗？',
      ],
      answer: [
        'No. Static source analysis at commit a77c92a classifies Kafka as an optional capability rather than a default deployment dependency. Runtime traffic or custom Helm/Compose overrides are outside static evidence.',
        '不是。固定提交 a77c92a 的静态源码分析表明 Kafka 属于可选能力，而非默认部署依赖。具体线上流量与自定义编排覆盖不在静态分析证据范围内。',
      ],
    },
    {
      question: [
        'Does this Astron Agent architecture diagram prove live production call volumes?',
        '这份 Astron Agent 架构图能证明线上真实调用量吗？',
      ],
      answer: [
        'No. Every edge is derived from static source and deployment files at commit a77c92a — it documents wired cross-service boundaries, not runtime traces, latencies, or active feature flags.',
        '不能。图中每条边都来自固定提交 a77c92a 的静态源码与部署配置，只说明代码层存在的跨服务边界，不证明运行时追踪、耗时或线上开关状态。',
      ],
    },
  ],
  'cases/cobra-genman': [
    {
      question: [
        'Which functions call Cobra doc.GenMan at pinned commit e392f32?',
        '在固定提交 e392f32 中，哪些函数会调用 Cobra 的 doc.GenMan？',
      ],
      answer: [
        'Static source evidence at commit e392f32 verifies doc_test.ExampleGenMan (doc/man_examples_test.go:33) and doc.GenManTreeFromOpts calling doc.GenMan directly. That known caller set is finite, not an exhaustive list of every external consumer.',
        '固定提交 e392f32 的静态源码证据核证了 doc_test.ExampleGenMan（doc/man_examples_test.go:33）与 doc.GenManTreeFromOpts 直接调用 doc.GenMan。该集合属于有限静态证据，并非全网外部调用方穷举。',
      ],
    },
    {
      question: [
        'Which Cobra function handles DisableAutoGenTag when writing man headers?',
        'Cobra 生成 man 页头部时，由哪个函数处理 DisableAutoGenTag？',
      ],
      answer: [
        'fillHeader owns the DisableAutoGenTag check when constructing the man page header. Follow the pinned permalink in the evidence table to verify the exact lines at e392f32.',
        '由 fillHeader 负责处理 DisableAutoGenTag 并生成 man 页头部内容。可直接点击证据表中的固定提交永久链接核对 e392f32 的精确代码行。',
      ],
    },
    {
      question: [
        'Why does static call-graph analysis stop at Cobra’s io.Writer parameter?',
        '为什么静态调用图分析在 Cobra 的 io.Writer 参数处必须停止？',
      ],
      answer: [
        'io.Writer is a Go interface whose concrete target (file, buffer, stdout, or custom writer) is chosen by the caller at runtime. Keeping that target explicitly marked as a static unknown prevents inventing unverified write destinations.',
        'io.Writer 是 Go 接口，具体写入目标（文件、缓冲区、标准输出或自定义 writer）要到运行时才由调用方决定。将该处显式标记为静态未知，可避免臆测未经证实的写入目标。',
      ],
    },
  ],
  'cases/dify-plugin-sandbox': [
    {
      question: [
        'Why do Dify Plugin Daemon and Code Sandbox behave differently with HTTP proxy variables?',
        '为什么 Dify Plugin Daemon 与 Code Sandbox 对 HTTP 代理环境变量的表现不同？',
      ],
      answer: [
        'At pinned commit 8394eb1, the API and worker client talking to Plugin Daemon constructs httpx with trust_env=False, explicitly ignoring environment proxy variables, while CodeExecutor does not disable env proxy inheritance.',
        '在固定提交 8394eb1 中，API 与 worker 调用 Plugin Daemon 时使用 trust_env=False 的 httpx 客户端，显式忽略环境变量代理；而 CodeExecutor 并未禁用环境代理继承。',
      ],
    },
    {
      question: [
        'Which Dify container network isolates the code sandbox from external traffic?',
        'Dify 的哪层容器网络负责把代码沙箱与外网隔离？',
      ],
      answer: [
        'The sandbox service attaches only to the internal-only Docker network and routes outbound calls through the Squid SSRF proxy, whereas plugin_daemon attaches to both the internal and default networks.',
        'sandbox 服务仅挂接在内部隔离网络中，出网流量经由 Squid SSRF 代理控制；而 plugin_daemon 同时挂接内部网与 default 网络，两者网络暴露面不同。',
      ],
    },
    {
      question: [
        'Does Dify’s /e/ endpoint route pass through the main api service?',
        'Dify 的 /e/ 路由会经过主 api 服务吗？',
      ],
      answer: [
        'No. At commit 8394eb1, Nginx routes /e/ directly past the api service toward the plugin endpoint path. Verify the pinned Nginx configuration lines in the evidence table.',
        '不会。在固定提交 8394eb1 中，Nginx 的 /e/ 路由会绕过主 api 服务直接转发。可通过证据表中的永久链接核对对应 Nginx 配置行。',
      ],
    },
  ],
  'cases/browser-use-repl-guard': [
    {
      question: [
        'Is Browser-Use 1.0’s domains.Guard a full network sandbox?',
        'Browser-Use 1.0 的 domains.Guard 是完整的网络沙箱吗？',
      ],
      answer: [
        'No. At commit 30dffbb, CDP Fetch.enable intercepts only resourceType: "Document" on main frames. Subresources (fetch, images, iframes) pass unfiltered, and Python code inside the REPL subprocess can open sockets directly outside Chrome.',
        '不是。在固定提交 30dffbb 中，CDP Fetch.enable 仅拦截主框架的 Document 请求；fetch、图片、iframe 等子资源全部放行，且 REPL 子进程内的 Python 代码可直接绕过 Chrome 发起网络请求。',
      ],
    },
    {
      question: [
        'What happens if both allowed_domains and prohibited_domains are set in Browser-Use 1.0?',
        '在 Browser-Use 1.0 中同时设置 allowed_domains 和 prohibited_domains 会怎样？',
      ],
      answer: [
        'Setting allowed_domains causes prohibited_domains to be ignored with only a warning log emitted. Check the exact guard source lines pinned at 30dffbb before relying on combined allow/deny lists.',
        '同时配置时，prohibited_domains 会被忽略，仅打印一条 warning 日志。若依赖黑白名单叠加，请先对照固定提交 30dffbb 的守卫源码行确认行为。',
      ],
    },
    {
      question: [
        'Can two Browser-Use agents safely share one browser-harness BU_NAME daemon?',
        '两个 Browser-Use Agent 可以安全共用同一个 BU_NAME 守护进程吗？',
      ],
      answer: [
        'No. One browser-harness daemon shares a single EVENT_BUFFER = 500 across all connected clients, so one client reading CDP dialogs or network events can drain events another client expects.',
        '不建议。单个 browser-harness 守护进程在所有客户端间共享同一个 EVENT_BUFFER = 500 缓冲区，一方消费 CDP 弹窗或网络事件会导致另一方漏收。',
      ],
    },
  ],
  'cases/cline-plugin-hook-sandbox': [
    {
      question: [
        'Does Cline’s PluginRegistry isolate plugins in a security sandbox?',
        'Cline 的 PluginRegistry 把插件放在安全沙箱里隔离吗？',
      ],
      answer: [
        'No. Although loadSandboxedPlugins() defaults to SubprocessSandbox, PluginRegistry.startWorkerCopy() explicitly passes transport: "worker" at commit fa6a345. WorkerSandbox provides fault isolation (module graph + terminate()), but shares host memory limits, cwd, env snapshot, and native addons.',
        '不是。尽管 loadSandboxedPlugins() 默认使用 subprocess，但固定提交 fa6a345 中 PluginRegistry.startWorkerCopy() 显式指定了 transport: "worker"。WorkerSandbox 属于故障隔离（独立模块图、可 terminate()），与宿主共享内存上限、cwd、环境变量快照与原生扩展。',
      ],
    },
    {
      question: [
        'Can Cline agent_start or agent_resume hooks cancel a run by default?',
        'Cline 的 agent_start 或 agent_resume Hook 默认能取消运行吗？',
      ],
      answer: [
        'No. In hook-file-hooks.ts, blockingRunStartHooks defaults to off, so run-start hooks spawn detached with ignored stdio and cannot cancel runs or inject context unless the host explicitly opts in.',
        '不能。hook-file-hooks.ts 默认关闭 blockingRunStartHooks，启动类 Hook 以 detached 且忽略 stdio 的方式运行，除非宿主显式开启，否则无法取消运行或注入上下文。',
      ],
    },
    {
      question: [
        'How does Cline prevent blocking tool_call hooks from hanging the host process?',
        'Cline 如何防止阻塞式 tool_call Hook 挂死宿主进程？',
      ],
      answer: [
        'Blocking tool_call hooks inherit env: process.env and rely on EXIT_OUTPUT_GRACE_MS (1,000 ms) in subprocess-runner.ts to destroy stdio pipes if a hook exits while leaving a grandchild process holding them open.',
        '阻塞式 tool_call Hook 会继承宿主 env: process.env，并在退出后由 subprocess-runner.ts 的 EXIT_OUTPUT_GRACE_MS（1,000 ms）机制强制销毁管道，避免残留孙进程长期阻塞宿主。',
      ],
    },
  ],
  'cases/opencode-permission-policy-auth': [
    {
      question: [
        'Do opaque shell commands like eval always fail closed in OpenCode?',
        'OpenCode 遇到 eval 等不可静态分析的 Shell 命令时一定 fail-closed 吗？',
      ],
      answer: [
        'Only when a shell deny rule exists. At commit 7d1900c, ShellPermissions.requests() throws UnverifiableError when PermissionPolicy.hasDeny(policy, "shell") is true; otherwise it emits external_directory: ["*"] and a raw shell ask with save: undefined (and ManagedPolicy separately forces ask if an org shell deny applies).',
        '只有在配置了 shell deny 规则时才会。固定提交 7d1900c 中，当 PermissionPolicy.hasDeny(policy, "shell") 为真时才抛出 UnverifiableError；否则会降级为 external_directory: ["*"] 与无保存选项的 shell ask（若命中组织 ManagedPolicy deny 则另外强制 ask）。',
      ],
    },
    {
      question: [
        'Is HTTP/WebSocket authentication enabled by default in OpenCode server?',
        'OpenCode 服务端的 HTTP/WebSocket 鉴权默认开启吗？',
      ],
      answer: [
        'No. When ServerAuth.Config carries no password, authorizationLayer becomes a no-op and passes requests straight through to the core permission pipeline.',
        '不是默认开启的。当 ServerAuth.Config 未配置密码时，authorizationLayer 会退化为直通放行，仅依赖后续核心权限管线控制。',
      ],
    },
    {
      question: [
        'Can a blanket allow rule grant artifact_publish in OpenCode?',
        'OpenCode 的全局 allow 规则能直接放行 artifact_publish 吗？',
      ],
      answer: [
        'No. Blanket allow rules cannot grant explicitActions like artifact_publish, saved "Allow always" rules only resolve ask via fallback(), and Unattended mode fails closed to deny whenever approval is still required.',
        '不能。全局 allow 规则无法授予 artifact_publish 等显式受限动作；已保存的“始终允许”仅通过 fallback() 解决 ask，而 Unattended 模式在仍需审批时会 fail-closed 直接拒绝。',
      ],
    },
  ],
  'cases/mcp-ts-sdk-http-auth-session': [
    {
      question: [
        'Is DNS rebinding protection enabled by default in MCP TypeScript SDK Streamable HTTP?',
        'MCP TypeScript SDK 的 Streamable HTTP 默认开启 DNS 重绑定保护吗？',
      ],
      answer: [
        'No. At commit afbf9de, WebStandardStreamableHTTPServerTransport sets _enableDnsRebindingProtection = false by default and deprecates the built-in flag in favor of external hostHeaderValidationResponse() middleware.',
        '没有。在固定提交 afbf9de 中，WebStandardStreamableHTTPServerTransport 默认将 _enableDnsRebindingProtection 设为 false，并已弃用内置选项改推外部 hostHeaderValidationResponse() 中间件。',
      ],
    },
    {
      question: [
        'Does passing a pre-parsed parsedBody keep the SDK’s 4 MiB request body limit active?',
        '传入预解析的 parsedBody 后，MCP SDK 的 4 MiB 请求体上限还会生效吗？',
      ],
      answer: [
        'No. When Node/Express callers pass parsedBody, handlePostRequest skips readRequestBody(..., _maxRequestBodySize), so body-size enforcement falls entirely to the upstream body parser.',
        '不会。Node/Express 调用方一旦传入 parsedBody，handlePostRequest 会跳过 readRequestBody(..., _maxRequestBodySize)，请求体大小限制完全依赖上游 body-parser 配置。',
      ],
    },
    {
      question: [
        'What does verifyBearerToken() enforce automatically versus opt-in?',
        'verifyBearerToken() 哪些校验是强制执行的，哪些需要显式启用？',
      ],
      answer: [
        'verifyBearerToken() always rejects tokens whose AuthInfo.expiresAt is missing, NaN, or expired with 401 invalid_token. RFC 8707 audience checking (sameResource(authInfo.resource, expectedResource)) runs only when expectedResource is explicitly supplied.',
        'verifyBearerToken() 会强制拒绝缺失、NaN 或已过期的 AuthInfo.expiresAt 并返回 401 invalid_token；但 RFC 8707 资源受众比对（sameResource）仅在显式传入 expectedResource 时执行。',
      ],
    },
  ],
  'cases/langgraph-pregel-interrupt-checkpoint': [
    {
      question: [
        'Why does a LangGraph node rerun from line 1 after human approval via Command(resume=...)?',
        '为什么 LangGraph 人工审批后用 Command(resume=...) 恢复会从节点第一行重跑？',
      ],
      answer: [
        'At commit 07eb85e, interrupt() pauses execution by raising GraphInterrupt and matches resume values by call order using scratchpad.interrupt_counter(). Resuming replays the node from the start, so non-idempotent side effects placed before interrupt() can execute twice.',
        '在固定提交 07eb85e 中，interrupt() 通过抛出 GraphInterrupt 暂停，并依赖 scratchpad.interrupt_counter() 按调用顺序匹配恢复值。恢复后会从节点开头重放执行，因此写在 interrupt() 之前的非幂等副作用可能重复触发。',
      ],
    },
    {
      question: [
        'How do LangGraph Pregel durability modes async, sync, and exit differ on crash recovery?',
        'LangGraph Pregel 的 async、sync、exit 三种持久化模式在崩溃恢复上有何差异？',
      ],
      answer: [
        'Default "async" queues checkpoint writes on BackgroundExecutor without blocking the next superstep; "sync" blocks on _put_checkpoint_fut.result(); "exit" skips intermediate put_writes() and _put_checkpoint() calls, so a crash before exit loses mid-run checkpoints.',
        '默认 "async" 把检查点写入提交到 BackgroundExecutor 后立刻进入下一超步；"sync" 会阻塞等待 _put_checkpoint_fut.result()；"exit" 在中间超步不写库，一旦进程退出前崩溃会丢失中间状态。',
      ],
    },
    {
      question: [
        'What breaks when conditional branches change the order of multiple interrupt() calls?',
        '如果在同一个节点里用条件分支改变了多次 interrupt() 的顺序会怎样？',
      ],
      answer: [
        'Because resume matching is order-indexed inside scratchpad.interrupt_counter(), shifting which interrupt() runs first shifts index matching and pairs subsequent calls with the wrong resume values.',
        '由于恢复值严格依赖 scratchpad.interrupt_counter() 的调用序号匹配，条件分支改变调用顺序会导致索引错位，使后续 interrupt() 拿到错误的恢复值。',
      ],
    },
  ],
  'cases/codex-approval-guardian-sandbox': [
    {
      question: [
        'Can ExecPolicy Allow bypass denied-read filesystem sandbox rules in OpenAI Codex?',
        'OpenAI Codex 中 ExecPolicy Allow 能绕过 denied-read 禁读规则吗？',
      ],
      answer: [
        'No. At commit d482f28, when file_system_sandbox_policy has denied-read restrictions, sandbox_override_for_first_attempt() refuses BypassSandboxFirstAttempt even if ExecPolicy returned Skip { bypass_sandbox: true }, and approved escalations stay inside EscalatedSandboxWithRestrictions.',
        '不能。在固定提交 d482f28 中，只要 file_system_sandbox_policy 含禁读限制，即便 ExecPolicy 返回 Skip { bypass_sandbox: true }，sandbox_override_for_first_attempt() 也拒绝 BypassSandboxFirstAttempt，获批提权仍留在 EscalatedSandboxWithRestrictions 中。',
      ],
    },
    {
      question: [
        'Can a Guardian approval pre-authorize an unsandboxed retry after SandboxErr::Denied?',
        '触发 SandboxErr::Denied 后，Guardian 审批能预授权无沙箱重试吗？',
      ],
      answer: [
        'No. retry_preapproved only accepts ApprovalResolutionSource::User or Hook — never Guardian. Escalating to SandboxType::None requires a fresh review with SandboxPermissions::RequireEscalated.',
        '不能。retry_preapproved 仅承认 ApprovalResolutionSource::User 或 Hook，绝不承认 Guardian；升级到 SandboxType::None 必须携带 SandboxPermissions::RequireEscalated 重新审查。',
      ],
    },
    {
      question: [
        'When does AskForApproval::OnRequest allow a retry prompt after a sandbox denial?',
        'AskForApproval::OnRequest 在什么情况下才允许发起沙箱拒绝后的重试询问？',
      ],
      answer: [
        'wants_no_sandbox_approval() returns false for both Never and OnRequest. OnRequest allows a retry prompt only for managed-network denials under restricted filesystems, rejecting post-denial filesystem retries.',
        'wants_no_sandbox_approval() 在 Never 与 OnRequest 下均返回 false；OnRequest 仅在受限文件系统叠加受管网络阻断时允许发起网络重试询问，拒绝文件系统无沙箱重试。',
      ],
    },
  ],
  'cases/n8n-task-runner-broker-sandbox': [
    {
      question: [
        'What protections are removed when n8n jsRunnerConfig.insecureMode is enabled?',
        '开启 n8n 的 jsRunnerConfig.insecureMode 会去掉哪些沙箱保护？',
      ],
      answer: [
        'At commit b43661d, default secure mode freezes globals, sets Buffer.poolSize = 0, wraps allowlisted require() modules in a write-blocking Proxy membrane, and runs in node:vm. insecureMode skips prototype freezing, disables secureModules, and runs code directly via new Function("context", "with(context) { ... }").',
        '在固定提交 b43661d 中，默认 secure 模式会冻结全局原型、锁死 Buffer.poolSize = 0、给白名单 require() 模块套禁写 Proxy 膜并在 node:vm 中执行。开启 insecureMode 会跳过这些防护，直接用 new Function("context", "with(context) { ... }") 在宿主域执行。',
      ],
    },
    {
      question: [
        'Can an n8n Task Runner reconnect with the same grant token after a WebSocket drop?',
        'n8n Task Runner 在 WebSocket 断开后能用原来的 grant token 重连吗？',
      ],
      answer: [
        'No. TaskBrokerAuthService.tryConsumeGrantToken() consumes each grant token atomically via cacheService.take(key), so unexpected WebSocket close causes the runner to exit with code 1.',
        '不能。TaskBrokerAuthService.tryConsumeGrantToken() 会通过 cacheService.take(key) 原子消费并销毁一次性令牌，非预期断连后 runner 会直接以退出码 1 结束进程。',
      ],
    },
    {
      question: [
        'Why do two external n8n runners disconnect each other when N8N_RUNNERS_ID is duplicated?',
        '为什么两个外部 n8n runner 共用相同 N8N_RUNNERS_ID 会反复互踢？',
      ],
      answer: [
        'TaskBrokerWsServer enforces unique runner IDs by evicting the existing live connection whenever another runner connects with the same ID. Assign a distinct N8N_RUNNERS_ID to each runner instance.',
        'TaskBrokerWsServer 遇到重复 runner ID 时会直接踢掉现有在线连接，导致双实例互相顶替抖动。请为每个外部 runner 分配唯一的 N8N_RUNNERS_ID。',
      ],
    },
  ],
  'cases/open-webui-tool-approval-monty-sandbox': [
    {
      question: [
        'Does disabling Decisions auto-review in Open WebUI fall back to full tool access?',
        '在 Open WebUI 中关闭 Decisions 自动复核会回退到全放行吗？',
      ],
      answer: [
        'No. At commit f8e9e6c, disabling auto review never falls back to full access, and SHA-256 tool approval hashes invalidate prior approvals immediately whenever normalized call arguments drift.',
        '不会。在固定提交 f8e9e6c 中，关闭自动复核绝不回退全放行，且工具审批绑定的 SHA-256 参数指纹会在调用参数发生漂移时立即令已有批准失效。',
      ],
    },
    {
      question: [
        'How does Open WebUI’s AST Monty sandbox restrict dependencies and outbound HTTP?',
        'Open WebUI 的 AST Monty 沙箱如何限制依赖和出网请求？',
      ],
      answer: [
        'The Monty sandbox rejects pip requirements and synchronous methods, and funnels all outbound network traffic through its SSRF-safe http_request() bridge.',
        'Monty 沙箱拒绝 pip 依赖安装与同步方法，并将所有网络请求统一收口至具备防 SSRF 校验的 http_request() 桥接函数。',
      ],
    },
    {
      question: [
        'How does Open WebUI bound tool argument normalization before hashing?',
        'Open WebUI 在计算审批指纹前如何约束工具参数归一化？',
      ],
      answer: [
        'Arguments are normalized with depth <= 32, bounded literal recovery, and a 2-failure loop breaker before binding each approval to its SHA-256 hash.',
        '在绑定 SHA-256 指纹之前，参数归一化会强制执行深度不超过 32 层、受限字面量恢复以及连续失败 2 次熔断保护。',
      ],
    },
  ],
  'cases/gemini-cli-policy-trust-sandbox': [
    {
      question: [
        'Can a trusted repository’s .env file override proxy or TLS settings in Gemini CLI?',
        '在 Gemini CLI 中，已被信任的仓库里的 .env 文件能覆盖代理或 TLS 配置吗？',
      ],
      answer: [
        'No. At commit 35ffa2f, settings.ts treats workspace .env files as untrusted input even inside trusted folders and blocks proxy and TLS override variables unconditionally.',
        '不能。在固定提交 35ffa2f 中，即便文件夹已被标记为受信任，settings.ts 仍将工作区 .env 视为不可信输入，无条件阻断代理与 TLS 覆盖变量注入。',
      ],
    },
    {
      question: [
        'How does Gemini CLI keep .git safe inside a writable workspace sandbox?',
        '当工作区在 Gemini CLI 沙箱中可写时，.git 目录如何受保护？',
      ],
      answer: [
        'Even when the workspace directory is mounted writable under Linux bwrap or macOS Seatbelt, .git stays locked read-only, while .env* secret masking differs across the two OS backends.',
        '即便工作区在 Linux bwrap 或 macOS Seatbelt 下可写，.git 仍会被锁定为只读；需要注意两个系统后端对 .env* 敏感文件的遮蔽范围存在差异。',
      ],
    },
    {
      question: [
        'How are TOML policy files checked in Gemini CLI?',
        'Gemini CLI 如何校验 TOML 策略文件的安全与完整性？',
      ],
      answer: [
        'Policies are validated with RE2 regex matching and SHA-256 integrity checks alongside shell heuristics and trusted hook gating. Check the pinned permalinks at 35ffa2f for exact code paths.',
        '策略文件通过 RE2 正则与 SHA-256 完整性校验，并配合 Shell 启发式降级与受信任 Hook 门禁执行。精确调用路径见 35ffa2f 的固定永久链接。',
      ],
    },
  ],
  'cases/ollama-host-proxy-scheduler-runner': [
    {
      question: [
        'What happens to DNS rebinding protection when OLLAMA_HOST is set to 0.0.0.0?',
        '把 Ollama 的 OLLAMA_HOST 设为 0.0.0.0 会对 DNS 重绑定防护产生什么影响？',
      ],
      answer: [
        'At commit 41f5fe1, Ollama defaults to 127.0.0.1:11434 and guards loopback listeners with allowedHostsMiddleware. Binding to 0.0.0.0 disables allowedHostsMiddleware while the local API still has no built-in authentication.',
        '在固定提交 41f5fe1 中，Ollama 默认监听 127.0.0.1:11434 并启用 allowedHostsMiddleware 防护 DNS 重绑定；但设为 0.0.0.0 会跳过该中间件，且本地接口无内置鉴权。',
      ],
    },
    {
      question: [
        'How does Ollama protect its :cloud passthrough proxy from decompression bombs?',
        'Ollama 的 :cloud 透传代理如何防范解压炸弹？',
      ],
      answer: [
        'The cloud proxy caps zstd-decompressed payloads (20 MiB cap), blocks release URL overrides, and signs requests with Ed25519 keys — though it inherits local listener trust.',
        'Cloud 代理对 zstd 解压后的请求体设置 20 MiB 上限、阻止发布态地址劫持，并采用 Ed25519 同源签名，但仍然继承本地监听端口的隐式信任。',
      ],
    },
    {
      question: [
        'Where does Ollama run the llama-server inference subprocess?',
        'Ollama 在哪里启动 llama-server 推理子进程？',
      ],
      answer: [
        'llama-server is spawned bound to 127.0.0.1 under the VRAM eviction scheduler, which retries once on OOM according to the pinned source at 41f5fe1.',
        'llama-server 子进程绑定在 127.0.0.1 并受显存淘汰调度器管理，依据固定提交 41f5fe1 的静态源码支持单次 OOM 重试。',
      ],
    },
  ],
  'cases/fastapi-dependency-injection': [
    {
      question: [
        'Why does FastAPI maintain three separate AsyncExitStacks per HTTP request?',
        '为什么 FastAPI 在单次 HTTP 请求中要维护三层独立的 AsyncExitStack？',
      ],
      answer: [
        'At commit 48f3584, fastapi_middleware_astack closes uploaded form bodies outside route dispatch, fastapi_function_astack exits right after the endpoint returns before sending the response, and fastapi_inner_astack stays open until response streaming finishes so request-scoped yield dependencies remain alive.',
        '在固定提交 48f3584 中，fastapi_middleware_astack 负责在路由外关闭上传表单体，fastapi_function_astack 在端点返回后、发送响应前退出，fastapi_inner_astack 则维持到流式响应发送完成，保证请求级 yield 依赖不会提前销毁。',
      ],
    },
    {
      question: [
        'What happens if a FastAPI yield dependency swallows an exception without re-raising?',
        '如果 FastAPI 的 yield 依赖吞掉异常且未重新抛出，会发生什么？',
      ],
      answer: [
        'In fastapi/routing.py (L160-176), if a request-scoped yield dependency suppresses an exception and leaves response completion unfinished, response_awaited stays False and FastAPI raises FastAPIError. Suppression inside function_stack before response assignment raises UnboundLocalError instead, and suppression after response completion runs after response_awaited is already True.',
        '在 fastapi/routing.py（L160-176）中，若 request_stack 内的 yield 依赖吞掉异常并导致响应未完成，response_awaited 会保持为 False 并抛出 FastAPIError；但若 function_stack 依赖在 response 赋值前吞掉异常，会先在 L166 触发 UnboundLocalError，而响应完成后再吞掉内层清理异常时 response_awaited 已为 True。',
      ],
    },
    {
      question: [
        'How does FastAPI cache nested Depends() calls within a single request?',
        'FastAPI 如何在单次请求内缓存嵌套的 Depends() 调用？',
      ],
      answer: [
        'solve_dependencies() keys its per-request dependency_cache by _get_cache_key(): a tuple of (dependant.call, sorted OAuth scopes if used, computed scope). Passing use_cache=False bypasses lookup and re-invokes the dependency.',
        'solve_dependencies() 使用 _get_cache_key() 作为请求内 dependency_cache 的键，由 (dependant.call、按需排序的 OAuth scopes、computed scope) 组成；传入 use_cache=False 会绕过缓存重新调用。',
      ],
    },
  ],
  'cases/vllm-paged-attention-scheduler': [
    {
      question: [
        'Does vLLM v1 swap KV-cache blocks to CPU memory on preemption?',
        'vLLM v1 在发生抢占时会把 KV-Cache 块换出到 CPU 内存吗？',
      ],
      answer: [
        'No. At pinned commit cde8b75, Scheduler._preempt_request() frees the victim’s GPU blocks directly, resets num_computed_tokens to 0, sets RequestStatus.PREEMPTED, and prepends it to self.waiting for recomputation (separate external KV connectors excepted).',
        '不会。在固定提交 cde8b75 中，Scheduler._preempt_request() 直接释放牺牲者的 GPU 块、将 num_computed_tokens 归零、标记 RequestStatus.PREEMPTED 并插回 waiting 队首等待重算（外部 KV 连接器另论）。',
      ],
    },
    {
      question: [
        'How does vLLM’s BlockPool manage uncached vs prefix-cached free blocks?',
        'vLLM 的 BlockPool 如何同时管理未缓存块与前缀缓存空闲块？',
      ],
      answer: [
        'BlockPool.free_blocks() shares one free_block_queue with asymmetric insertion: uncached blocks (block_hash is None) are prepended (LIFO for GPU locality, evicted first), while prefix-cached blocks are appended (FIFO LRU, evicted last).',
        'BlockPool.free_blocks() 在同一条 free_block_queue 中采用非对称入队：无哈希未缓存块头插（LIFO 优先复用、先淘汰），前缀缓存块尾插（FIFO LRU 后淘汰）。',
      ],
    },
    {
      question: [
        'Why does vLLM cap full-prompt prefix cache hits at prompt_length - 1?',
        '为什么 vLLM 会把全命中前缀缓存长度封顶在 prompt_length - 1？',
      ],
      answer: [
        'KVCacheManager.get_computed_blocks() calls request.get_max_cache_hit_length() so the final prompt token is always recomputed to produce logits. Because allocate_slots() requires block-size alignment, this can recompute the trailing block.',
        'KVCacheManager.get_computed_blocks() 调用 request.get_max_cache_hit_length()，确保末尾 prompt token 一定会重新计算以输出 logits；由于 allocate_slots() 要求块对齐，这可能会触发末尾整块重算。',
      ],
    },
  ],
  'cases/ragflow-document-chunking-pipeline': [
    {
      question: [
        'Does current RAGFlow still run ingestion in Python rag/svr/task_executor.py?',
        '当前版本的 RAGFlow 是否仍在 Python 的 rag/svr/task_executor.py 中执行摄取？',
      ],
      answer: [
        'No. At pinned commit 99b7142, the top-level rag/ directory is gone; document parsing, chunking, tokenization, and hybrid retrieval live in Go under internal/ingestion/, internal/engine/, and internal/service/nlp/ using embedded canvas DSL templates.',
        '不是。在固定提交 99b7142 中，顶层已无 rag/ 目录；解析模板、切分、分词与混合检索已迁入 Go 的 internal/ingestion/、internal/engine/ 与 internal/service/nlp/，基于内嵌 Canvas DSL 驱动。',
      ],
    },
    {
      question: [
        'How does RAGFlow apply vector_similarity_weight across Elasticsearch vs Infinity?',
        'RAGFlow 如何在 Elasticsearch 与 Infinity 等引擎间应用 vector_similarity_weight？',
      ],
      answer: [
        'In internal/service/nlp/retrieval.go (L948-986), only EngineInfinity forwards caller weights in buildInfinityFusionExpr(). Other backends use fixed esFusionWeights = "0.001,1" for initial recall, then RerankStandard() applies tkWeight = 1-vw and vtWeight = vw.',
        '在 internal/service/nlp/retrieval.go（L948-986）中，仅 EngineInfinity 会把调用方真实权重传给 buildInfinityFusionExpr()；其他后端首轮召回固定使用 esFusionWeights = "0.001,1"，再由 RerankStandard() 按 tkWeight = 1-vw 与 vtWeight = vw 重排。',
      ],
    },
    {
      question: [
        'How does RAGFlow keep canvas-debug ingestion dry-runs from calling embedding APIs?',
        'RAGFlow 如何避免画布调试模式误调向量化 API？',
      ],
      answer: [
        'TokenizerComponent.Invoke() in internal/ingestion/component/tokenizer.go (L435-452) embeds chunks only when shouldHaveEmbedding() sees a valid owner (kb_id for document pipelines or memory_id for memory pipelines). Debug runs omit both and stay side-effect free.',
        'internal/ingestion/component/tokenizer.go（L435-452）中的 TokenizerComponent.Invoke() 仅在存在 kb_id（文档流水线）或 memory_id（记忆流水线）时调用向量化；调试运行不带这两者，因而保持零副作用。',
      ],
    },
  ],
  'cases/nextjs-app-router-rsc-cache': [
    {
      question: [
        'Does an on-demand revalidate block normal reads in Next.js ResponseCache?',
        'Next.js ResponseCache 中的按需重验证会阻塞普通读请求吗？',
      ],
      answer: [
        'No. At pinned commit 55373fe, ResponseCache.getBatcher appends -1 for isOnDemandRevalidate and -0 for normal requests in cacheKeyFn (response-cache/index.ts:129-130), and keeps a separate revalidateBatcher for background renders.',
        '不会。在固定提交 55373fe 中，ResponseCache.getBatcher 的 cacheKeyFn 会用 -1 与 -0 后缀隔离按需重验证和普通请求（response-cache/index.ts:129-130），并独立维护 revalidateBatcher 处理后台刷新。',
      ],
    },
    {
      question: [
        'How does createTieredCacheHandler prevent parallel backing reads on cache hits?',
        'createTieredCacheHandler 如何在缓存命中时避免并发回源对账？',
      ],
      answer: [
        'It maintains an inFlightSyncs map keyed by cacheKey. When a sync is already running, subsequent reconcileFrontFromBacking() or mirrorIntoFront() calls chain after the previous promise instead of running in parallel.',
        '它维护按 cacheKey 索引的 inFlightSyncs 映射：若该键已有对账任务在飞，后续 reconcileFrontFromBacking() 或 mirrorIntoFront() 会串联排队而非并发回源。',
      ],
    },
    {
      question: [
        'How does revalidateTag invalidate compiled static routes across bundles?',
        'revalidateTag 如何跨 bundle 通知已编译静态快路径失效？',
      ],
      answer: [
        'IncrementalCache.revalidateTag() invokes globalThis[Symbol.for("next.staticRouteInvalidator")]?.onRevalidateTag?.(tags) so compiled route modules and router-server stay in sync without sharing module-level singletons.',
        'IncrementalCache.revalidateTag() 会调用 globalThis[Symbol.for("next.staticRouteInvalidator")]?.onRevalidateTag?.(tags)，在不共享模块单例的情况下让编译路由与 router-server 同步失效。',
      ],
    },
  ],
  'cases/redis-event-loop-persistence': [
    {
      question: [
        'Can AOF_FSYNC_EVERYSEC ever stall Redis’s single-threaded event loop?',
        'AOF_FSYNC_EVERYSEC 模式下还会阻塞 Redis 主线程吗？',
      ],
      answer: [
        'Yes. In src/aof.c (L1499-1518), flushAppendOnlyFile() postpones write() while a background BIO fsync is in flight for up to 2000ms. After 2 seconds, Redis increments aof_delayed_fsync and falls through to write(), which can stall the event loop on busy disks.',
        '会。在 src/aof.c（L1499-1518）中，若后台 BIO fsync 仍未完成，flushAppendOnlyFile() 最多推迟 write() 2000ms；超过 2 秒后会累加 aof_delayed_fsync 并强行执行 write()，磁盘拥塞时可能阻塞主事件循环。',
      ],
    },
    {
      question: [
        'Can RDB BGSAVE and AOF background rewrite run at the same time?',
        'RDB BGSAVE 与 AOF 后台重写能同时运行吗？',
      ],
      answer: [
        'No. At pinned commit a4bb354, both rdbSaveBackground() (src/rdb.c:2355) and rewriteAppendOnlyFileBackground() (src/aof.c:3341) return C_ERR immediately when hasActiveChildProcess() is true.',
        '不能。在固定提交 a4bb354 中，rdbSaveBackground()（src/rdb.c:2355）与 rewriteAppendOnlyFileBackground()（src/aof.c:3341）只要检测到 hasActiveChildProcess() 为真就立即返回 C_ERR。',
      ],
    },
    {
      question: [
        'Why does Redis mask SIGALRM inside BIO background worker threads?',
        'Redis 为什么在 BIO 后台工作线程中屏蔽 SIGALRM？',
      ],
      answer: [
        'bioProcessBackgroundJobs() calls pthread_sigmask(SIG_BLOCK, &sigset, NULL) for SIGALRM so that Redis’s software watchdog signal is delivered only to the main event-loop thread.',
        'bioProcessBackgroundJobs() 通过 pthread_sigmask(SIG_BLOCK, &sigset, NULL) 屏蔽 SIGALRM，确保 watchdog 信号仅投递给主事件循环线程。',
      ],
    },
  ],
  'cases/kubernetes-apiserver-scheduler-controller': [
    {
      question: [
        'Do mutating and validating admission webhooks run the same way?',
        'Mutating 与 Validating 准入 Webhook 的执行方式相同吗？',
      ],
      answer: [
        'No. Mutating webhooks dispatch serially so mutations can trigger IfNeeded reinvocation (mutating/dispatcher.go:192-199), while validating webhooks run concurrently using sync.WaitGroup (validating/dispatcher.go:126-130).',
        '不同。Mutating Webhook 串行执行以追踪对象变更并触发 IfNeeded 重入（mutating/dispatcher.go:192-199）；Validating Webhook 不修改对象，使用 sync.WaitGroup 并发执行（validating/dispatcher.go:126-130）。',
      ],
    },
    {
      question: [
        'Does kube-scheduler block the next Pod until API Server Bind completes?',
        'kube-scheduler 会等 API Server Bind 完成后再调度下一个 Pod 吗？',
      ],
      answer: [
        'No. ScheduleOne() runs schedulingCycle() synchronously to select and assume a node in local cache, then invokes go sched.runBindingCycle() asynchronously (pkg/scheduler/schedule_one.go:136-143). DefaultBinder sends POST pods/{name}/binding to API Server (BindingREST.Create() -> GuaranteedUpdate()), not to DeploymentController.',
        '不会。ScheduleOne() 在同步 schedulingCycle() 内完成节点选择并在本地缓存 assume 后，立即通过 go sched.runBindingCycle() 异步执行绑定（pkg/scheduler/schedule_one.go:136-143），由 DefaultBinder 向 API Server 的 pods/binding（BindingREST.Create() → GuaranteedUpdate()）发起 POST，而非发往 DeploymentController。',
      ],
    },
    {
      question: [
        'When does DeploymentController start its reconciliation worker goroutines?',
        'DeploymentController 在什么时候启动调谐 worker goroutine？',
      ],
      answer: [
        'Only after cache.WaitForNamedCacheSyncWithContext() succeeds for Deployment, ReplicaSet, and Pod informers (pkg/controller/deployment/deployment_controller.go:207-215).',
        '仅当 Deployment、ReplicaSet 与 Pod informer 均通过 cache.WaitForNamedCacheSyncWithContext() 完成同步后才会启动 worker（pkg/controller/deployment/deployment_controller.go:207-215）。',
      ],
    },
  ],
  'cases/litellm-proxy-router-guardrails': [
    {
      question: [
        'Where does LiteLLM’s core routing logic live at commit 0f66960?',
        '在固定提交 0f66960 中，LiteLLM 的核心路由逻辑位于哪里？',
      ],
      answer: [
        'litellm.Router holds no routing logic itself. It delegates every member to self._core created by make_core() in litellm/router_core.py, which instantiates RustCore over litellm/rust/crates/router-core.',
        'litellm.Router 本身已不含路由逻辑，所有成员调用均委托给 litellm/router_core.py 中 make_core() 创建的 RustCore（底层位于 litellm/rust/crates/router-core）。',
      ],
    },
    {
      question: [
        'Does APIConnectionError place a LiteLLM deployment into cooldown?',
        'APIConnectionError 会把 LiteLLM 部署放入冷却状态吗？',
      ],
      answer: [
        'No. _is_cooldown_required() in litellm/router_utils/cooldown_handlers.py (L378-395) checks for "APIConnectionError" and returns False before cooling down HTTP 429, 401, 402, 408, and 404.',
        '不会。litellm/router_utils/cooldown_handlers.py（L378-395）的 _is_cooldown_required() 会在检查 HTTP 429/401/402/408/404 之前忽略包含 "APIConnectionError" 的异常。',
      ],
    },
    {
      question: [
        'Can a wildcard "*" fallback shadow a more specific model group chain?',
        '通配符 "*" 降级链会遮蔽更具体的模型组降级链吗？',
      ],
      answer: [
        'No. get_fallback_model_group_for_lookup_groups() evaluates every lookup group first and returns the first specific chain; the generic "*" fallback only applies if every lookup group missed.',
        '不会。get_fallback_model_group_for_lookup_groups() 会先扫描所有 lookup groups 并优先返回精确降级链，只有全部未命中时才应用通配符 "*"。',
      ],
    },
  ],
  'cases/supabase-realtime-wal-broadcast': [
    {
      question: [
        'How does a crashed Supabase Realtime CDC supervision tree restart?',
        'Supabase Realtime 的 CDC 监督树崩溃后如何重启？',
      ],
      answer: [
        'Its supervisor never restarts it directly. PostgresCdc.subscribe() registers every channel on Syn down_topic, so a postgres_cdc_down event triggers client channels to re-subscribe and start the tree again on demand.',
        '监督树不会自行重启。PostgresCdc.subscribe() 会让频道订阅 Syn down_topic，收到 postgres_cdc_down 事件后由频道重新订阅，按需重新拉起 CDC 树。',
      ],
    },
    {
      question: [
        'What does ReplicationPoller do when no Postgres table OIDs are subscribed?',
        '没有任何表 OID 订阅时，ReplicationPoller 会继续空转轮询吗？',
      ],
      answer: [
        'No. In lib/extensions/postgres_cdc_rls/replication_poller.ex (L154-157), the :poll handler cancels poll_ref and sets it to nil whenever map_size(oids) == 0.',
        '不会。在 lib/extensions/postgres_cdc_rls/replication_poller.ex（L154-157）中，当 map_size(oids) == 0 时会立即取消 poll_ref 并置为 nil。',
      ],
    },
    {
      question: [
        'Are Supabase Realtime Broadcast messages always persisted to Postgres?',
        'Supabase Realtime 的 Broadcast 消息默认都会持久化到 Postgres 吗？',
      ],
      answer: [
        'No. BroadcastHandler.parse_persist() gates persistence behind FeatureFlags.enabled?("broadcast_persistence", tenant_id) at lib/realtime_web/channels/realtime_channel/broadcast_handler.ex:349.',
        '不会。broadcast_handler.ex:349 的 parse_persist() 将持久化门控在 FeatureFlags.enabled?("broadcast_persistence", tenant_id) 开关之后。',
      ],
    },
  ],
  'mermaid-editor': [
    {
      question: [
        'Does /mermaid-editor run Mermaid.js or Dagre under the hood?',
        'Archify 的 /zh/mermaid-editor 底层使用的是 Mermaid.js 或 Dagre 吗？',
      ],
      answer: [
        'No. A zero-dependency JavaScript parser translates supported Mermaid syntax into Archify’s typed JSON IR, then Archify’s native deterministic layout and routing engine renders the SVG directly in your browser. Nothing is sent to a server.',
        '不是。工具先通过零依赖 JavaScript 解析器将受支持的 Mermaid 语法转为 Archify 类型化 JSON IR，再由浏览器内运行的 Archify 原生确定性布局与布线引擎直接生成 SVG，全程不上传任何数据到服务器。',
      ],
    },
    {
      question: [
        'Which Mermaid diagram types are supported in the browser editor?',
        '浏览器在线编辑器支持哪些 Mermaid 图型？',
      ],
      answer: [
        'The browser editor supports flowchart / graph (mapped to Archify workflow with subgraphs as lanes), sequenceDiagram (with alt/else/opt/loop blocks and activations), erDiagram, classDiagram, timeline, and stateDiagram-v2 / stateDiagram (mapped to Archify lifecycle). Other diagram types show an explicit diagnostic explaining how to use the full 10-type Archify Agent Skill.',
        '当前支持 flowchart / graph（子图映射为 Archify workflow 泳道）、sequenceDiagram（支持 alt/else/opt/loop 分段与激活条）、erDiagram、classDiagram、timeline 和 stateDiagram-v2 / stateDiagram（映射为 Archify lifecycle 状态机）。其余图型会给出明确提示，引导使用完整 10 图型 Archify Agent Skill。',
      ],
    },
    {
      question: [
        'Can I edit diagrams visually and export editable HTML or .excalidraw for free?',
        '可以在浏览器里直接拖拽微调，并免费导出可编辑 HTML 或 .excalidraw 吗？',
      ],
      answer: [
        'Yes. Click Interactive Edit (Shift+E) to lazy-load the full Archify Viewer right inside the browser (movable node dragging with snap guides for workflow, lifecycle, erd and class; labels mode for sequence and timeline). Download standalone offline editable .html, .svg, or native .excalidraw scenes locally with zero upload.',
        '可以。点击「直接编辑 (Shift+E)」即可按需懒加载完整 Archify 查看器（workflow、lifecycle、erd 与 class 支持 movable 拖拽吸附对齐；sequence 与 timeline 保持 labels 模式）。并可免费在本地下载离线可编辑 .html、独立 .svg 或原生 .excalidraw 场景文件，零上传。',
      ],
    },
  ],
  'drawio-alternative': [
    {
      question: [
        'Is draw.io the only AI-generated diagram tool that stays editable after generation?',
        '是不是只有 draw.io 生成的架构图在交付后还能继续编辑？',
      ],
      answer: [
        'No. Every native Archify HTML diagram includes built-in offline Shift+E Direct Edit with zero server or LLM calls. Seven diagram families (architecture, workflow, dataflow, lifecycle, erd, class, tree) support movable node dragging with magnetic alignment guides, while three time-locked families (sequence, timeline, waterfall) support inline label and style edits without breaking axis proportions.',
        '不是。每份 Archify 原生 HTML 架构图都内置免服务端、免大模型调用的离线 Shift+E Direct Edit 模式。其中 7 类图型（architecture、workflow、dataflow、lifecycle、erd、class、tree）支持 movable 磁吸拖拽移动，3 类时序/时间轴图型（sequence、timeline、waterfall）支持行内标签与样式微调并锁定比例几何。',
      ],
    },
    {
      question: [
        'Does clicking Done in Archify Direct Edit overwrite my original HTML or JSON source?',
        '在 Archify Direct Edit 中点击 Done 会覆盖磁盘上的原 HTML 或 JSON 吗？',
      ],
      answer: [
        'No. Each edit commit attempts to save a localStorage draft in the browser without silently modifying the original HTML file or typed JSON source on disk, and clicking Done simply closes the editor while keeping your edits visible. Because draft saving requires working browser localStorage and fails silently if storage is blocked or full, download .patch.json before closing to keep a portable browser-side record of your visual edits (note: this Viewer export uses a separate schema from CLI build --patch and is not replayed by it).',
        '不会。每次编辑提交时会尝试写入浏览器 localStorage 草稿，不会悄悄覆盖磁盘上的原 HTML 或 JSON 源文件；点击 Done 仅关闭编辑模式并保留当前视图。由于草稿保存依赖浏览器 localStorage 可写且失败时不会提示，请在关闭前下载 .patch.json 留存浏览器侧微调记录（注意：查看器导出的 schema 与 CLI build --patch 不同，不能直接传给 build --patch 重放）。',
      ],
    },
    {
      question: [
        'Can Archify export editable .excalidraw or PowerPoint (.pptx) files?',
        'Archify 支持导出可编辑的 .excalidraw 或 PowerPoint（.pptx）吗？',
      ],
      answer: [
        'Yes to both, with clear scope: native .excalidraw export is available in both the browser Viewer Export menu and the CLI (archify export-excalidraw), preserving ERD field change markers. Editable .pptx Story decks are CLI-only via archify story pptx and are not inside the browser Viewer Export menu.',
        '两者都支持，但入口边界清晰：原生 .excalidraw 导出同时内置于浏览器查看器 Export 菜单与 CLI（archify export-excalidraw），并保留 ERD 字段变更标记；可编辑 .pptx Story 演示稿仅通过 CLI 的 archify story pptx 提供，不在浏览器查看器菜单中。',
      ],
    },
    {
      question: [
        'When should I still choose draw.io or drawio-skill over Archify?',
        '什么情况下依然应该选择 draw.io 或 drawio-skill 而不是 Archify？',
      ],
      answer: [
        'Choose draw.io (diagrams.net) or drawio-skill when you want Visio-style blank-canvas freeform drawing, specialized vendor icon stencils (AWS/GCP/Azure/Cisco/BPMN), unrestricted dragging on sequence or timeline charts, or when your team already maintains .drawio XML files as its canonical documentation format.',
        '如果你需要 Visio 式空白画布自由绘图、海量行业专用图元库（AWS/GCP/Azure/Cisco/BPMN）、在时序/时间轴图上无限制自由拖动，或者团队已将 .drawio XML 作为规范文档资产，请直接选择 draw.io（diagrams.net）或 drawio-skill。',
      ],
    },
  ],
  'excalidraw-alternative': [
    {
      question: [
        'Why do raw LLM-generated Excalidraw JSON diagrams often overlap or drift?',
        '为什么大模型直接生成的 Excalidraw JSON 经常重叠或箭头跑偏？',
      ],
      answer: [
        'Excalidraw JSON encodes raw x, y, width, height, and point arrays. Without real text-width measurement or a deterministic layout solver, LLMs guess coordinates and fail to update every connected arrow when loops or CJK labels are added. Archify avoids this by letting the agent emit typed semantic JSON, solving routing deterministically, and verifying layout in a real browser before delivery.',
        'Excalidraw JSON 存储的是绝对像素坐标（x、y、宽高与折线点数组）。缺少真实字宽测量与确定性布局求解器时，大模型只能靠猜测排布，一旦出现回边或中文标签就容易碰撞错位。Archify 让 Agent 只输出类型化语义 JSON，由确定性引擎负责布线并在真实浏览器校验后再交付。',
      ],
    },
    {
      question: [
        'Can Archify produce a hand-drawn look and export directly to Excalidraw?',
        'Archify 能生成手绘风格并直接导出原生 .excalidraw 吗？',
      ],
      answer: [
        'Yes. Press S in any generated Archify HTML Viewer to switch among 8 SVG presets, including 4 hand-drawn styles (sketch, pastel, playbook, notebook). When you want editable canvas elements, export native .excalidraw in one click from the Viewer Export menu or via archify export-excalidraw — preserving ERD field change markers.',
        '可以。在任意生成的 Archify HTML 查看器中按 S 键，即可在 8 套 SVG 预设（含 4 套手绘风：sketch、pastel、playbook、notebook）间即时切换。如需在白板里继续自由编辑，可通过查看器 Export 菜单或 CLI 的 archify export-excalidraw 一键导出原生 .excalidraw，并保留 ERD 字段变更标记。',
      ],
    },
    {
      question: [
        'Can I tweak an Archify diagram offline without leaving the HTML file?',
        '不离开离线 HTML 文件也能直接微调 Archify 图表吗？',
      ],
      answer: [
        'Yes. Press Shift+E for offline Direct Edit: 7 families (architecture, workflow, dataflow, lifecycle, erd, class, tree) allow movable dragging with magnetic snap guides, and 3 families (sequence, timeline, waterfall) allow label and style edits with locked axes. Each edit commit attempts to save a localStorage draft when browser storage is writable (failing silently if blocked); download .patch.json before closing to keep a browser-side record of those visual tweaks.',
        '可以。按 Shift+E 进入离线 Direct Edit：7 类图型（architecture、workflow、dataflow、lifecycle、erd、class、tree）支持磁吸拖拽移动，3 类图型（sequence、timeline、waterfall）锁定坐标轴仅改标签与样式。每次编辑提交时会在浏览器 localStorage 可写的前提下尝试保存草稿（失败时无提示），关闭前请先下载 .patch.json 留存浏览器侧微调记录。',
      ],
    },
    {
      question: [
        'When does Excalidraw or Excalidraw MCP still win over Archify?',
        '什么场景下 Excalidraw 或 Excalidraw MCP 依然比 Archify 更合适？',
      ],
      answer: [
        'Excalidraw wins whenever live multiplayer whiteboard brainstorming, sticky-note ideation, rough UI wireframes, or embedded personal note canvases (such as Obsidian Excalidraw) are the goal. Archify complements it by producing clean, pre-routed architecture diagrams that export cleanly to .excalidraw when collaboration starts.',
        '当核心需求是多人实时白板头脑风暴、便利贴共创、粗糙 UI 线框图，或嵌在 Obsidian 等个人知识库里随手涂鸦时，Excalidraw 依然更合适。Archify 与它互补：先用确定性引擎排准复杂架构，需要团队共创时再一键导出 .excalidraw 接力。',
      ],
    },
  ],
  'eraser-alternative': [
    {
      question: [
        'Is Archify a free open source alternative to Eraser.io?',
        'Archify 是免费开源的 Eraser.io 替代方案吗？',
      ],
      answer: [
        'Yes, for developers who want diagrams they can keep alongside code. Archify uses Apache-2.0 and charges no seat fee. An AI provider may charge for authoring.',
        '是的，适合想把图表和代码一起维护的开发者。Archify 采用 Apache-2.0 许可，免席位费。用 AI 制图时，模型服务商可能收费。',
      ],
    },
    {
      question: [
        'Does Archify replace DiagramGPT and Eraserbot?',
        'Archify 能替代 DiagramGPT 和 Eraserbot 吗？',
      ],
      answer: [
        'Keep Eraser.io for DiagramGPT drafts in shared cloud documents, live coediting and hosted Eraserbot monitors. With Archify, your agent authors the diagram and you manage review automation in your own CI.',
        '需要在云端文档中用 DiagramGPT 起草、多人实时编辑或托管的 Eraserbot 监控时，建议保留 Eraser.io。使用 Archify 时，由编程助手制图，团队在自己的 CI 中管理自动评审。',
      ],
    },
    {
      question: [
        'Does scanning my repository send code to an AI service?',
        '扫描仓库会把代码发送给 AI 服务吗？',
      ],
      answer: [
        'No. The code-analysis prepare step runs locally without a model. When you ask an agent to draw the diagram, its configured model may receive source excerpts and analysis results.',
        '不会。code-analysis prepare 在本地运行，无需模型。随后让助手画图时，所配置的模型可能收到源码片段和分析结果。',
      ],
    },
  ],
  'lucidchart-alternative': [
    {
      question: [
        'Can I share an Archify diagram without buying a seat for each reviewer?',
        '分享 Archify 图表需要为每位评审人购买席位吗？',
      ],
      answer: [
        'Yes. Send the standalone HTML file. Each reviewer can open it offline and press Shift+E to make local edits. Changes do not sync between copies.',
        '不需要。发送独立 HTML 文件后，每位评审人都可离线打开，按 Shift+E 在本地修改。各份文件的改动不会自动同步。',
      ],
    },
    {
      question: [
        'When is Lucidchart a better fit for a mixed team?',
        '跨部门团队在什么情况下更适合 Lucidchart？',
      ],
      answer: [
        'Choose Lucidchart when colleagues maintain org charts, use stencil libraries or need embedded documents in Confluence, Jira or Microsoft Teams. Archify suits engineers reviewing a specific code revision.',
        '同事需要维护组织架构图、使用图形库，或将文档嵌入 Confluence、Jira、Microsoft Teams 时，可选 Lucidchart。Archify 适合工程师评审特定版本的代码。',
      ],
    },
    {
      question: [
        'Can I send an editable diagram to someone who needs PowerPoint?',
        '能把可编辑的图交给使用 PowerPoint 的同事吗？',
      ],
      answer: [
        'Use archify story pptx on the CLI to export editable Story slides. The HTML Viewer can export .excalidraw for a whiteboard handoff. PowerPoint export requires the CLI.',
        '用 CLI 命令 archify story pptx 导出可编辑的 Story 幻灯片。HTML 查看器可导出 .excalidraw 交给白板用户，导出 PowerPoint 需要 CLI。',
      ],
    },
  ],
  'ai-uml-diagram-generator': [
    {
      question: [
        'Which Archify types should I request for UML diagrams?',
        '用 Archify 生成 UML 图时应该指定哪些图型？',
      ],
      answer: [
        'Use class for class structure, sequence for messages, lifecycle for state transitions and architecture for component dependencies. Use erd for a separate entity relationship model.',
        '类的结构用 class，消息时序用 sequence，状态转换用 lifecycle，组件依赖用 architecture。单独画实体关系模型时用 erd。',
      ],
    },
    {
      question: [
        'Does Archify implement the complete UML 2.5 catalog?',
        'Archify 覆盖 UML 2.5 全部图型吗？',
      ],
      answer: [
        'No. PlantUML is a better fit for dedicated activity, use-case and timing diagrams. The Docker benchmark measures rendering and layout, not UML compliance.',
        '没有。专门的活动图、用例图和时间图更适合用 PlantUML。Docker 基准评估渲染和布局，无法证明 UML 合规性。',
      ],
    },
    {
      question: [
        'Can I drag lifelines after generating a sequence diagram?',
        '生成时序图后可以拖动生命线吗？',
      ],
      answer: [
        'Sequence geometry is fixed in Direct Edit. Press Shift+E to edit labels. Change participant order in the source and regenerate the diagram to rearrange lifelines.',
        '离线微调时，时序图的布局固定。按 Shift+E 可以修改标签。要重新排列生命线，请在源文件中调整参与者顺序后重新生成。',
      ],
    },
  ],
  'codebase-architecture-diagram': [
    {
      question: [
        'How does Archify generate an architecture diagram from a codebase without uploading code?',
        'Archify 如何在不上传代码的情况下从本地代码库生成架构图？',
      ],
      answer: [
        'Run archify code-analysis prepare locally on your working tree or two local Git commit SHAs. It statically parses imports, calls, cycles, and boundaries with zero LLM tokens, zero Archify cloud backend, and without executing target repository code, hooks, or package scripts. An agent may send analysis results and source excerpts to its configured model. Use a local model for private authoring.',
        '在本地工作目录或任意两个本地 Git commit SHA 上运行 archify code-analysis prepare。它以零 LLM Token、零 Archify 云端上传静态解析导入、调用、循环依赖与分层边界，绝不执行目标仓库代码、hook 或构建脚本。助手制图时可能把分析结果和源码片段发送给所配置的模型。如需全程留在本机，请使用本地模型。',
      ],
    },
    {
      question: [
        'Which languages are supported locally vs inside archify-action CI?',
        '本地代码分析与 CI 中的 archify-action 分别支持哪些语言？',
      ],
      answer: [
        'Local code-analysis prepare supports 8 language adapters: ts (JS/TS), py (Python 3.8–3.15), java, and kotlin (Node.js only — no JDK or kotlinc needed for kotlin), plus go, rust, c, and cpp using local toolchains. The official GitHub Action archify-action (integrations/github-action/action.yml) currently bundles ts, py, java, and kotlin for fail-on-drift CI checks.',
        '本地 code-analysis prepare 支持 8 种语言适配器：ts（JS/TS）、py（Python 3.8–3.15）、java 与 kotlin（仅需 Node.js，kotlin 无需 JDK/kotlinc），以及依赖本地工具链的 go、rust、c 与 cpp。官方 GitHub Action archify-action（integrations/github-action/action.yml）目前内置 ts、py、java 与 kotlin 防漂移检查。',
      ],
    },
    {
      question: [
        'Are the generated codebase diagrams backed by clickable file:line provenance?',
        '生成的代码库架构图是否带有可点击的 file:line 源码溯源？',
      ],
      answer: [
        'Yes. Archify attaches repository-relative paths, line ranges, and commit SHAs directly to nodes and edges. Public repositories can link straight to pinned-commit GitHub permalinks, while private repositories keep paths local. You can inspect verified examples across Dify, Ollama, Gemini CLI, LangGraph, MCP TS SDK, and Codex in the Cases library.',
        '是。Archify 会把相对文件路径、行号范围与提交 SHA 直接绑定到节点与连线上。公开仓库可生成固定提交的 GitHub 永久链接，私有仓库则完全保留在本地路径中。你可以在案例库中直接核验 Dify、Ollama、Gemini CLI、LangGraph、MCP TS SDK 与 Codex 等真实开源案例。',
      ],
    },
    {
      question: [
        'Which tool should I use to explore an unfamiliar repository?',
        '初次接触一个仓库，应该用什么工具？',
      ],
      answer: [
        'Try GitDiagram for a GitHub overview, Repowise for dependency-based C4 views, CodeViz for VS Code exploration or DeepWiki for a wiki. Choose Archify for a local scan followed by offline Shift+E Direct Edit and .excalidraw export.',
        '在浏览器里概览 GitHub 仓库可用 GitDiagram，根据依赖生成 C4 视图可用 Repowise，在 VS Code 中探索可用 CodeViz，阅读 Wiki 可用 DeepWiki。需要本地扫描、离线 Shift+E 微调和 .excalidraw 导出时可选 Archify。',
      ],
    },
  ],
  'cursor-diagrams': [
    {
      question: [
        'Where does the Archify installer place skills for Cursor?',
        '安装 Archify 时，Cursor 的 Skill 文件会被放到哪个目录？',
      ],
      answer: [
        'Run npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent cursor --copy --yes for a project-local install inside .agents/skills/ (which Cursor officially scans). No physical ~/.cursor/skills path is promised — always run node <installed-path>/bin/archify.mjs doctor on the path reported by the installer.',
        '执行 npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent cursor --copy --yes 可完成项目级安装，文件写入 Cursor 官方扫描的 .agents/skills/ 目录。我们不承诺存在物理 ~/.cursor/skills 路径——请始终以安装器返回的 <installed-path> 运行 node <installed-path>/bin/archify.mjs doctor。',
      ],
    },
    {
      question: [
        'Can I edit Archify diagrams generated by Cursor offline without re-prompting?',
        'Cursor 生成的 Archify 图表能否在不重新提问的情况下离线微调？',
      ],
      answer: [
        'Yes. Every native HTML diagram includes offline Shift+E Direct Edit: 7 families run in movable mode (drag, magnetic alignment guides, multi-select, inline styling) and 3 families (sequence, timeline, waterfall) stay in labels mode to keep proportional axes aligned. Drafts attempt to save to browser localStorage on each edit commit if writable (silent no-op if blocked); Done closes the editor, and downloading .patch.json provides a browser-side record only (not accepted by build --patch).',
        '可以。每份原生 HTML 图表均内置离线 Shift+E Direct Edit：7 类图型运行在 movable 模式（磁吸拖拽、框选多选、行内样式），3 类图型（sequence、timeline、waterfall）保持 labels 模式以锁定等比轴。浏览器 localStorage 可写时按编辑提交保存草稿（受阻则静默跳过）；Done 仅关闭编辑器，关闭前下载的 .patch.json 仅用于浏览器侧恢复或留存，不被 build --patch 回放。',
      ],
    },
    {
      question: [
        'Does Cursor send my private repository code to Archify servers?',
        '在 Cursor 中使用 Archify 会把私有代码上传到 Archify 服务器吗？',
      ],
      answer: [
        'No. Archify (Apache-2.0) has no cloud backend or upload API. Static analysis via code-analysis prepare runs 100% locally with zero uploads and zero LLM tokens. When you ask Cursor Agent to author or explain a diagram, prompts go only to the model provider configured in Cursor (use a local or internal provider such as Ollama or vLLM for private networks).',
        '不会。Archify（Apache-2.0）没有云端后端或上传 API，code-analysis prepare 静态分析 100% 本地零上传、零 LLM Token。若你让 Cursor Agent 进行语义撰写或解读，提示词仅发往你在 Cursor 中配置的模型提供方（私有内网请使用 Ollama 或自建 vLLM）。',
      ],
    },
    {
      question: [
        'Why did my Cursor CLI receipt say visual_review: skipped?',
        '为什么 Cursor CLI 回执里显示 visual_review: skipped？',
      ],
      answer: [
        'Headless Cursor Agent CLI sessions may lack an image reader, so Archify skips screenshot review while still completing automated schema and geometry checks. Open the delivered HTML in a desktop browser to visually inspect spacing, connector clearances, and guided chapters before sharing.',
        '部分无头 Cursor Agent CLI 会话缺少图像读取能力，因此会跳过截图复核，但自动化结构与几何校验仍会正常执行。分享前建议用桌面浏览器打开生成的 HTML，人工确认间距、连线净空与导览章节。',
      ],
    },
  ],
  'architecture-diagram-examples': [
    {
      question: [
        'Are these open-source architecture diagrams real codebase analyses or hand-drawn mockups?',
        '这里的开源架构图是真实源码分析还是手绘示意图？',
      ],
      answer: [
        'All 16 OSS case articles (including Dify, Ollama, Gemini CLI, LangGraph, OpenCode, MCP TS SDK, Codex, n8n, Open WebUI, Cline, Browser-Use, Astron Agent, and Cobra) are independent static source analyses bound to exact 40-character commit SHAs with clickable GitHub permalinks. They are not upstream endorsements or runtime traces.',
        '全部 16 篇开源案例（涵盖 Dify、Ollama、Gemini CLI、LangGraph、OpenCode、MCP TS SDK、Codex、n8n、Open WebUI、Cline、Browser-Use、Astron Agent 与 Cobra）均为绑定精确 40 位提交 SHA 的独立静态源码分析，附可点击 GitHub 永久链接，不代表上游背书，也不是运行时 trace。',
      ],
    },
    {
      question: [
        'How many native diagram types are demonstrated on Archify?',
        'Archify 共展示了多少种原生图型？',
      ],
      answer: [
        'All 10 native diagram types have validated interactive HTML examples and JSON sources on /gallery (16 artifacts total): architecture, workflow, sequence, dataflow, lifecycle, erd, class, tree, timeline, and waterfall. Seven support movable Direct Edit dragging offline; sequence, timeline, and waterfall stay in labels mode.',
        '全部 10 种原生图型均在 /gallery 上提供已校验的交互 HTML 与 JSON 源稿（共 16 份成品）：architecture、workflow、sequence、dataflow、lifecycle、erd、class、tree、timeline 与 waterfall。其中 7 类支持离线 movable 拖拽直编，sequence、timeline、waterfall 保持 labels 模式。',
      ],
    },
    {
      question: [
        'Can I try Archify on my own diagram without installing anything?',
        '能否在不安装任何工具的情况下先用自己的图试用 Archify？',
      ],
      answer: [
        'Yes. Open /mermaid-editor in any browser and paste a Mermaid flowchart/graph, sequenceDiagram, stateDiagram-v2, erDiagram, classDiagram, or timeline. It runs Archify’s native deterministic layout engine 100% client-side with zero upload, 8 presets (4 hand-drawn), SVG download, and .excalidraw export.',
        '可以。直接在浏览器打开 /mermaid-editor 并粘贴 Mermaid flowchart/graph、sequenceDiagram、stateDiagram-v2、erDiagram、classDiagram 或 timeline，即可 100% 纯前端零上传运行 Archify 原生确定性布局引擎，支持 8 套预设（4 手绘）、SVG 下载与 .excalidraw 导出。',
      ],
    },
    {
      question: [
        'Do these example HTML diagrams work offline and allow editing?',
        '这些示例 HTML 图表能离线打开并微调吗？',
      ],
      answer: [
        'Yes. Every artifact is a single self-contained HTML file with no cloud login required. Press Shift+E for offline Direct Edit (drafts attempt to save to localStorage per edit when writable; download .patch.json for browser-side records only, not build --patch). You can also export .excalidraw from the Viewer or CLI, and editable .pptx Story decks via CLI-only archify story pptx.',
        '可以。每份成品均为无需登录的单文件离线 HTML。按 Shift+E 进入离线 Direct Edit（localStorage 可写时按编辑提交保存草稿；下载的 .patch.json 仅用于浏览器侧留存，不被 build --patch 回放）；查看器与 CLI 均支持导出 .excalidraw，可编辑 .pptx 演示稿仅通过 CLI 的 archify story pptx 导出。',
      ],
    },
  ],
  'ai-sequence-diagram': [
    {
      question: [
        'How did Archify perform on sequence diagrams in the 5-tool Docker benchmark?',
        '在五引擎 Docker 基准实测中，Archify 的时序图表现如何？',
      ],
      answer: [
        'On both oauth2-pkce-sequence (5 participants, 10 messages) and redis-cache-aside (4 participants, 9 messages), Archify scored 0 crossings, 0 overlaps, 0 clips, and 0 unmeasured foreignObject labels, rendering in 326.19 ms and 334.16 ms (~5.6× faster than Mermaid CLI at 1831.95 ms and 1877.33 ms). Trade-offs: Archify SVGs are larger (~195 KB with embedded fonts) and its min projected sublabel font is 8.13 px at 1440×900 vs 18.55–22.18 px for Mermaid/PlantUML.',
        '在 oauth2-pkce-sequence（5 参与者 / 10 消息）与 redis-cache-aside（4 参与者 / 9 消息）上，Archify 均达成 0 交叉、0 重叠、0 裁切与 0 个未测 foreignObject 标签，耗时 326.19 ms 与 334.16 ms（比 Mermaid CLI 的 1831.95 ms / 1877.33 ms 快约 5.6 倍）。诚实权衡：因内嵌字体，SVG 体积较大（约 195 KB），1440×900 下最小副标签投影字号为 8.13 px，小于 Mermaid/PlantUML 的 18.55–22.18 px。',
      ],
    },
    {
      question: [
        'When should I choose Mermaid or PlantUML over Archify for sequence diagrams?',
        '画时序图时，什么情况下应该继续选 Mermaid 或 PlantUML 而不是 Archify？',
      ],
      answer: [
        'Choose Mermaid (sequenceDiagram) when the diagram must render natively inside GitHub, GitLab, or Notion Markdown without exporting an HTML file. Choose PlantUML when your team wants established UML sequence macros and tiny 9.3 KB avg SVGs — PlantUML achieved 0 crossings across all 12 benchmark tasks (whereas Archify had 2 crossings, both on dataflow tasks).',
        '若时序图必须直接在 GitHub、GitLab 或 Notion 的 Markdown 中原生渲染，选 Mermaid（sequenceDiagram）。若团队依赖成熟 UML 宏与极小 SVG 体积（均 9.3 KB），选 PlantUML——它在全部 12 项实测任务中达成 0 交叉（Archify 有 2 处交叉，均在 dataflow 任务）。',
      ],
    },
    {
      question: [
        'Can I drag sequence diagram participants horizontally in Shift+E Direct Edit?',
        '在 Shift+E 离线 Direct Edit 中能否水平拖拽时序图参与者列？',
      ],
      answer: [
        'No — by design. Sequence, timeline, and waterfall diagrams stay in labels mode during offline Shift+E Direct Edit so proportional axes and lifeline column alignment stay locked. You can edit labels and inline styles offline (with localStorage drafts attempted per commit when writable, and browser-only .patch.json export), while architecture, workflow, dataflow, lifecycle, erd, class, and tree support full movable dragging.',
        '不能——这是刻意设计。sequence、timeline 与 waterfall 在离线 Shift+E Direct Edit 中保持 labels 模式，以锁定等比时间轴与生命线列对齐。你仍可离线编辑标签与行内样式（localStorage 可写时按提交保存草稿，支持浏览器侧 .patch.json 导出）；其余 7 类图型支持完整的 movable 自由拖拽。',
      ],
    },
    {
      question: [
        'Can I convert an existing Mermaid sequenceDiagram into an Archify diagram in the browser?',
        '能否直接在浏览器里把现有 Mermaid sequenceDiagram 转成 Archify 图表？',
      ],
      answer: [
        'Yes. Open /mermaid-editor and paste your sequenceDiagram snippet. It renders live in your browser with zero upload using Archify’s native engine (not Mermaid.js or Dagre), lets you switch across 8 presets (4 hand-drawn), and downloads standalone SVG or .excalidraw.',
        '可以。打开 /mermaid-editor 粘贴你的 sequenceDiagram 即可在浏览器端零上传实时渲染（调用 Archify 原生引擎，非 Mermaid.js 或 Dagre），支持切换 8 套预设（4 套手绘），并可下载独立 SVG 与 .excalidraw。',
      ],
    },
  ],
  'diagram-design-alternative': [
    {
      question: [
        'What is the core difference between Archify and cathrynlavery/diagram-design?',
        'Archify 与 cathrynlavery/diagram-design 的核心区别是什么？',
      ],
      answer: [
        'Archify (Apache-2.0) compiles typed JSON through deterministic native renderers with automated overlap/crossing/clipping validation and real-browser checks, so the same JSON produces the same layout every time. diagram-design (MIT) uses prompt templates that ask the LLM to write HTML/SVG directly; its README notes that output quality depends on the model and the same prompt can lay out differently.',
        'Archify（Apache-2.0）通过确定性原生渲染器编译类型化 JSON，并内置重叠/交叉/裁切自动校验与真实浏览器复检，同输入必出同布局。diagram-design（MIT）通过提示词模板让大模型直接编写 HTML/SVG，其 README 自认输出质量依赖模型且同一提示词可能排出不同布局。',
      ],
    },
    {
      question: [
        'Does Archify support editing diagrams offline without re-prompting the model?',
        'Archify 是否支持不重跑大模型、直接离线手动微调图表？',
      ],
      answer: [
        'Yes. Every native HTML diagram embeds offline Shift+E Direct Edit (movable dragging with magnetic alignment guides on 7 diagram families; labels-only editing on sequence, timeline, and waterfall to keep axes locked). Per-edit localStorage drafts are attempted when storage works, and you can export browser-only .patch.json records (separate from CLI build --patch). diagram-design has no built-in canvas editor.',
        '支持。每份原生 HTML 图表都内置离线 Shift+E Direct Edit（7 类图型支持带磁吸参考线的 movable 拖拽；时序/时间线/瀑布图锁定 labels 模式保持等比坐标）。存储可写时按提交自动保存 localStorage 草稿，并可导出浏览器侧 .patch.json（与 CLI build --patch 格式不同）。diagram-design 无内置画布编辑器。',
      ],
    },
    {
      question: [
        'Can Archify export .excalidraw and editable .pptx decks?',
        'Archify 能否导出 .excalidraw 和可编辑 .pptx 演示稿？',
      ],
      answer: [
        'Yes. Native .excalidraw export works offline in both the Viewer and CLI (archify export-excalidraw). Editable PowerPoint (.pptx) Story decks are CLI-only via archify story pptx (not inside the browser Viewer menu). diagram-design supports Excalidraw import-only redrawing without .excalidraw or .pptx export, and needs local Python + Playwright for PNG/PDF rasterization.',
        '可以。原生 .excalidraw 导出在查看器与 CLI（archify export-excalidraw）均可用。可编辑 PowerPoint（.pptx）Story 演示稿仅通过 CLI archify story pptx 提供（不在浏览器查看器菜单中）。diagram-design 对 Excalidraw 仅支持单向导入重绘，不支持导出 .excalidraw 或 .pptx，且 PNG/PDF 导出依赖本地 Python + Playwright。',
      ],
    },
    {
      question: [
        'When should I still choose diagram-design instead of Archify?',
        '什么情况下仍然应该选 diagram-design 而不是 Archify？',
      ],
      answer: [
        'Choose diagram-design if you want its catalog of 54 stylized editorial prompt patterns, ultra-minimal static HTML/SVG with zero interactive toolbar chrome, or prefer MIT over Apache-2.0. Choose Archify for repeatable layout compilation, offline editing, 10 bundled Viewer locales, 8-language local static analysis, and archify-action PR drift checks.',
        '如果你正需要它 54 种编辑风提示词模板里的特定插图样式、不含交互工具栏的极简静态 HTML/SVG，或更偏好 MIT 而非 Apache-2.0，选 diagram-design。若需要可重复编译布局、离线微调、10 套查看器语言、8 语言本地静态分析与 archify-action PR 防漂移门禁，选 Archify。',
      ],
    },
  ],
  'd2-alternative': [
    {
      question: [
        'How does Archify compare to D2 v0.6.9 in the 5-tool Docker benchmark?',
        '在五引擎 Docker 基准实测中，Archify 与 D2 v0.6.9 表现如何？',
      ],
      answer: [
        'In the 2026-12-23 pinned Docker run (12 equivalent tasks), D2 v0.6.9 was 5.8× faster (99.02 ms vs 570.17 ms mean) and produced 7.7× smaller SVGs (26.5 KiB vs 203.4 KiB with embedded fonts and license notices). Archify scored higher strict zero-defect tasks (10/12 vs 9/12), half the edge crossings (2 vs 4), zero text overlaps (0 vs 4), higher canvas utilization (0.77 vs 0.51), and larger minimum desktop font (7.32 px vs 5.88 px at 1440×900).',
        '在 2026-12-23 固定 Docker 12 项等价任务实测中，D2 v0.6.9 速度领先 5.8 倍（均值 99.02 ms vs 570.17 ms），SVG 小 7.7 倍（26.5 KiB vs 含内嵌字体和许可证的 203.4 KiB）。Archify 严格全零缺陷任务更多（10/12 vs 9/12）、交叉减半（2 vs 4）、文字重叠归零（0 vs 4）、画布利用率更高（0.77 vs 0.51），且 1440×900 最低投影字号更大（7.32 px vs 5.88 px）。',
      ],
    },
    {
      question: [
        'Why do D2 diagrams sometimes render with tiny text on desktop screens?',
        '为什么 D2 图表在桌面屏幕上有时显得字特别小？',
      ],
      answer: [
        'Wide linear flows can stretch D2 aspect ratios sharply. On checkout-retry-loop (12 nodes, 15 edges), D2 v0.6.9 emitted a 3483×535 ribbon (6.51:1), scaling 16 px labels down to 5.88 px at 1440×900 and 5.29 px at 1280×720. On cicd-release-delivery, D2 output 2827×327 (8.65:1) with 0.357 canvas utilization. Archify kept both near 2.2–2.4:1 with 0.73 canvas utilization.',
        '横向链路较长时，D2 容易拉出极宽带状画布。在 checkout-retry-loop（12 节点 / 15 边）上，D2 v0.6.9 输出了 3483×535（6.51:1），将 16 px 文字缩小至 5.88 px（@1440×900）与 5.29 px（@1280×720）；在 cicd-release-delivery 上输出 2827×327（8.65:1），画布利用率仅 0.357。Archify 将两图均保持在 2.2–2.4:1 与 0.73 画布利用率。',
      ],
    },
    {
      question: [
        'Why are Archify baseline SVGs larger than D2 SVGs?',
        '为什么 Archify 基线导出的 SVG 体积比 D2 大？',
      ],
      answer: [
        'In the 2026-12-23 baseline run, Archify averaged 203.4 KiB (208,260 B) per standalone SVG because it embedded full offline WOFF2 fonts and full open-source license notices for cross-platform consistency. D2’s 26.5 KiB SVGs omit embedded fonts and license texts.',
        '在 2026-12-23 基线实测中，Archify 独立 SVG 均值 203.4 KiB（208,260 B），主要因为内嵌了跨平台像素一致所需的完整离线 WOFF2 字体与开源许可证全文。D2 的 26.5 KiB SVG 不包含内嵌字体与许可证文本。',
      ],
    },
    {
      question: [
        'When should I keep D2 instead of switching to Archify?',
        '什么时候应该继续用 D2 而不是切换到 Archify？',
      ],
      answer: [
        'Keep D2 when you write concise diagram-as-code files by hand, need sub-100 ms CLI builds in tight doc pipelines, or already standardize on .d2 syntax. Switch to Archify when coding agents author diagrams and teams need interactive offline HTML, Shift+E Direct Edit, 8-language local Code Analysis, .excalidraw export, or CLI .pptx Story decks.',
        '当你习惯手写简洁 DSL、需要 <100 ms 的极速文档构建 CLI，或团队已统一 .d2 规范时，继续用 D2。当由 Coding Agent 出图且需要离线交互 HTML、Shift+E 微调、8 语言本地代码分析、.excalidraw 导出或 CLI .pptx 演示稿时，切换至 Archify。',
      ],
    },
  ],
  'plantuml-alternative': [
    {
      question: [
        'How does Archify compare to PlantUML 1.2025.0 in the 5-tool Docker benchmark?',
        '在五引擎 Docker 基准实测中，Archify 与 PlantUML 1.2025.0 表现如何？',
      ],
      answer: [
        'Both tied at 10/12 strict zero-defect tasks with similar mean render times (Archify 570.17 ms vs PlantUML 543.95 ms). PlantUML was the sole engine with 0 edge crossings across all 12 tasks and averaged tiny 9.3 KiB SVGs, but recorded 1 text overlap (rate-limiter-state) and 1 clip (saas-tenancy-erd). Archify recorded 0 overlaps and 0 clips, with 2 crossings on pinned-grid dataflow tasks.',
        '双方并列 10/12 严格全零缺陷，平均耗时接近（Archify 570.17 ms vs PlantUML 543.95 ms）。PlantUML 是全部 12 题中唯一达成 0 交叉的引擎，且 SVG 均值仅 9.3 KiB，但出现 1 处文字重叠（rate-limiter-state）与 1 处裁切（saas-tenancy-erd）。Archify 实测 0 重叠、0 裁切，2 处交叉均发生在固定格 dataflow 任务。',
      ],
    },
    {
      question: [
        'Does Archify require Java, JVM, or Graphviz like PlantUML?',
        'Archify 是否像 PlantUML 一样依赖 Java、JVM 或 Graphviz？',
      ],
      answer: [
        'No. Archify runs on Node.js with zero JVM or Graphviz requirement, making it much lighter to run inside coding agent containers (Claude Code, Codex, Cursor) and CI runners.',
        '不需要。Archify 基于 Node.js 运行，零 JVM 与 Graphviz 依赖，更适合轻量化的 Coding Agent 容器（Claude Code、Codex、Cursor）与 CI Runner。',
      ],
    },
    {
      question: [
        'Can PlantUML output interactive HTML or Shift+E Direct Edit like Archify?',
        'PlantUML 能像 Archify 一样输出可交互 HTML 和 Shift+E 离线微调吗？',
      ],
      answer: [
        'No. PlantUML outputs static SVG/PNG/text from .puml source files; adjusting layout requires editing skinparam directives and re-running the JVM. Archify outputs self-contained interactive HTML with Search, Reach, Route, offline Shift+E Direct Edit (7 movable families, 3 labels-only), browser-only .patch.json export, .excalidraw export, and CLI-only .pptx Story decks.',
        '不能。PlantUML 从 .puml 生成静态 SVG/PNG/文本，调整布局需改 skinparam 并重跑 JVM。Archify 输出自带搜索、Reach、Route 的单文件交互 HTML，内置离线 Shift+E Direct Edit（7 类可移、3 类 labels 锁定）、浏览器侧 .patch.json 导出、.excalidraw 导出与仅 CLI .pptx 演示稿。',
      ],
    },
    {
      question: [
        'When should teams stay on PlantUML?',
        '什么情况下团队应该继续留在 PlantUML？',
      ],
      answer: [
        'Stay on PlantUML if you rely on decades of IDE/Confluence/AsciiDoc plugins, write UML use-case/deployment/timing specs not covered by Archify’s 10 native types, or prioritize 9.3 KiB static SVGs and zero-crossing Graphviz/Smetana layouts.',
        '如果团队高度依赖成熟的 IDE/Confluence/AsciiDoc 插件、需要用例图/部署图/定时图等 Archify 10 种原生图型之外的 UML 记法，或把 9.3 KiB 静态 SVG 与零交叉布局排在首位，请继续使用 PlantUML。',
      ],
    },
  ],
  benchmark: [
    {
      question: [
        'Which engine won the 5-tool × 12-task pinned Docker benchmark?',
        '在 5 引擎 × 12 任务固定 Docker 基准实测中，哪个工具得分最高？',
      ],
      answer: [
        'In the 2026-12-23 baseline run (report.json, equivalencePassed: 12/12), Archify and PlantUML tied for the highest strict zero-defect score at 10/12 (ahead of D2 9/12, Graphviz 9/12, and Mermaid CLI 2/12 when counting unmeasured foreignObject texts). Each tool led a different dimension: Graphviz won speed (13.42 ms) and SVG size (8.2 KiB); PlantUML won zero crossings (0); Archify won zero overlaps (0) and zero clips (0) with interactive HTML.',
        '在 2026-12-23 基线实测（report.json，equivalencePassed: 12/12）中，Archify 与 PlantUML 以 10/12 并列严格全零缺陷第一（领先 D2 9/12、Graphviz 9/12，以及计入 foreignObject 盲区后的 Mermaid CLI 2/12）。各引擎各有所长：Graphviz 赢得速度（13.42 ms）与最小体积（8.2 KiB）；PlantUML 唯一 0 交叉；Archify 达成 0 重叠、0 裁切并提供交互式 HTML。',
      ],
    },
    {
      question: [
        'Why did Mermaid CLI score only 2/12 strict zero-defect despite 0 measured text overlaps?',
        '为什么 Mermaid CLI 实测文字重叠为 0，严格全零缺陷却只有 2/12？',
      ],
      answer: [
        'Static SVG bounding-box checks only measure <text> elements. Despite passing htmlLabels: false, Mermaid 11.4.2 emitted 129 <foreignObject> HTML label boxes across 10 of 12 diagrams (plus 6 clips and 4 crossings), leaving only its 2 sequence diagrams free of blind spots and geometry defects.',
        '静态 SVG 几何检测只测量 <text> 元素。尽管传入了 htmlLabels: false，Mermaid 11.4.2 仍在 10/12 张图中输出了 129 个 <foreignObject> HTML 文本框（另含 6 处裁切与 4 处交叉），仅 2 张时序图没有盲区与几何缺陷。',
      ],
    },
    {
      question: [
        'How can I reproduce the 5-tool benchmark and replay results locally?',
        '如何在本地复现五引擎基准与版本回放测试？',
      ],
      answer: [
        'Both benchmarks are open-source in tt-a1i/archify. Use benchmarks/cross-tool/ in Docker to re-run all 5 engines across the 12 equivalent tasks (report.json), and run replay-corpus.mjs to verify Archify’s deterministic v3.3.5 → v3.4.0 replay across the 41 built-in examples.',
        '两组基准均在 tt-a1i/archify 仓库开源：使用 benchmarks/cross-tool/ 的 Docker 环境可重跑 5 大引擎 × 12 项等价任务（生成 report.json），运行 replay-corpus.mjs 可复现 Archify v3.3.5 → v3.4.0 在 41 份内置示例上的确定性回放。',
      ],
    },
  ],
  compare: [
    {
      question: [
        'Which open-source AI architecture diagram tool supports offline editing after generation?',
        '哪款开源 AI 架构图工具支持在生成后直接离线手动编辑？',
      ],
      answer: [
        'Archify (tt-a1i/archify, Apache-2.0) embeds offline Shift+E Direct Edit directly inside every generated native HTML diagram (movable node dragging on 7 families; labels-only editing on sequence, timeline, and waterfall to lock axes), with per-edit localStorage drafts when writable and browser-only .patch.json export. For full blank-canvas manual authoring, pair it with draw.io or export native .excalidraw.',
        'Archify（tt-a1i/archify，Apache-2.0）在每份原生 HTML 图表内都内置了离线 Shift+E Direct Edit（7 类图型支持 movable 拖拽；时序/时间线/瀑布图锁定 labels 模式），存储可写时按提交保存 localStorage 草稿并支持浏览器侧 .patch.json 导出。若需空白画布自由手绘，可搭配 draw.io 或直接导出原生 .excalidraw。',
      ],
    },
    {
      question: [
        'How does Archify compare to Mermaid, draw.io, Excalidraw, D2, PlantUML, and diagram-design?',
        'Archify 与 Mermaid、draw.io、Excalidraw、D2、PlantUML 及 diagram-design 怎么选？',
      ],
      answer: [
        'Keep Mermaid for inline GitHub/Notion Markdown; draw.io for Visio-style manual XML canvases; Excalidraw for real-time multiplayer whiteboards; D2 for ultra-fast hand-authored DSLs; PlantUML for mature JVM/UML plugins and tiny zero-crossing SVGs; and diagram-design for prompt-driven editorial templates. Pick Archify when coding agents generate diagrams from prompts or codebases and teams need deterministic routing, interactive HTML, Shift+E editing, .excalidraw/CLI .pptx exports, and CI drift checks.',
        '内嵌 GitHub/Notion Markdown 选 Mermaid；Visio 式手动画布选 draw.io；多人实时白板选 Excalidraw；极速手写 DSL 选 D2；成熟 JVM/UML 插件与极小零交叉 SVG 选 PlantUML；纯提示词编辑风模板选 diagram-design。由 Coding Agent 从需求或代码库出图，并要求确定性布线、交互 HTML、Shift+E 微调、.excalidraw/CLI .pptx 导出及 CI 防漂移时，选 Archify。',
      ],
    },
    {
      question: [
        'Does Archify upload private source code to an Archify cloud service?',
        'Archify 会把私有源码上传到 Archify 云端吗？',
      ],
      answer: [
        'No. Archify is Apache-2.0 open source with no Archify cloud backend; its 8-language static Code Analysis runs locally on your machine. When you run Archify inside a coding agent (such as Claude Code, Codex, or Cursor), any context sent to that model follows your configured provider’s privacy policy.',
        '不会。Archify 采用 Apache-2.0 开源协议，没有任何 Archify 云端后端，8 语言静态代码分析 100% 在本地运行。当你通过 Claude Code、Codex 或 Cursor 等 Agent 调用时，发送给模型的上下文遵循你所配置模型服务商的隐私政策。',
      ],
    },
  ],
  'c4-diagram-alternative': [
    {
      question: [
        'Does Archify include a native 4-level C4 metamodel like Structurizr or LikeC4?',
        'Archify 是否内置像 Structurizr 或 LikeC4 那样的原生四级 C4 元模型？',
      ],
      answer: [
        'No. Archify does not ship a typed C4 workspace compiler or automatic Context-to-Code zoom hierarchy. Instead, teams link multiple offline HTML diagrams together with href or drilldowns attributes and meta.parentHref back-navigation — avoiding hand-maintained DSL files while keeping every diagram source-cited.',
        '没有。Archify 不提供类型化 C4 工作区编译器或自动四级缩放层级。团队可以通过 href / drilldowns 属性与 meta.parentHref 返回导航将多份离线 HTML 架构图串联起来——无需手工维护 DSL 文件，同时保留每张图的固定提交源码引用。',
      ],
    },
    {
      question: [
        'When should I keep Structurizr DSL, LikeC4, or IcePanel instead of switching to Archify?',
        '什么时候应该继续使用 Structurizr DSL、LikeC4 或 IcePanel，而不是换成 Archify？',
      ],
      answer: [
        'Keep Structurizr DSL or LikeC4 when one shared Git-versioned model must generate dozens of synchronized C4 views with strict ID governance. Keep IcePanel when product and architecture teams need a hosted cloud workspace with RBAC, live multiplayer editing, and comments. Pick Archify for on-demand AI agent maps directly from codebases with zero DSL upkeep.',
        '当需要由同一份 Git 版本化模型严格约束 ID 并同步生成数十张 C4 视图时，继续使用 Structurizr DSL 或 LikeC4；需要云端多人协作、RBAC 与评论串时，继续使用 IcePanel；希望 AI Agent 直接从代码库按需出图且零 DSL 维护成本时，选择 Archify。',
      ],
    },
    {
      question: [
        'How does Archify detect architecture drift in CI compared to C4-PlantUML?',
        '与 C4-PlantUML 相比，Archify 如何在 CI 中检测架构漂移？',
      ],
      answer: [
        'Official archify-action (integrations/github-action/action.yml) runs static Code Analysis directly on source code for ts, py, java, and kotlin and supports fail-on-drift plus sticky PR comments without maintaining a separate C4 DSL file. Locally, archify code-analysis prepare covers 8 languages including Go, Rust, C, and C++.',
        '官方 archify-action（integrations/github-action/action.yml）直接针对 ts、py、java 与 kotlin 源码执行静态代码分析，支持 fail-on-drift 与黏性 PR 评论，无需另行维护 C4 DSL。本地 archify code-analysis prepare 额外支持 Go、Rust、C 与 C++（共 8 语言）。',
      ],
    },
  ],
  'ai-flowchart-generator': [
    {
      question: [
        'Can I try Archify as a free AI flowchart generator without installing anything?',
        '不安装任何东西也能免费体验 Archify 画流程图吗？',
      ],
      answer: [
        'Yes. Open https://archify.si/mermaid-editor in any browser to paste a Mermaid flowchart, sequenceDiagram, stateDiagram-v2, erDiagram, classDiagram, or timeline, switch between 8 presets (4 hand-drawn), and use Shift+E Direct Edit and download editable HTML, SVG or .excalidraw 100% client-side. Install the full Archify Skill (Apache-2.0) to unlock plain-language authoring and real-browser layout checks.',
        '可以。在任意浏览器打开 https://archify.si/mermaid-editor，粘贴 Mermaid flowchart、sequenceDiagram、stateDiagram-v2、erDiagram、classDiagram 或 timeline，即可纯前端切换 8 套预设（含 4 套手绘风）、使用 Shift+E 微调并下载可编辑 HTML、SVG 或 .excalidraw。安装完整 Archify Skill（Apache-2.0）可解锁自然语言出图与真实浏览器检查。',
      ],
    },
    {
      question: [
        'How did Archify perform on workflow flowcharts against Mermaid, D2, Graphviz, and PlantUML?',
        '在工作流流程图基准实测中，Archify 对比 Mermaid、D2、Graphviz 和 PlantUML 表现如何？',
      ],
      answer: [
        'Across all 3 workflow tasks in the 2026-12-23 Docker benchmark (checkout-retry-loop, cicd-release-delivery, multi-agent-orchestration), Archify achieved 0 crossings, 0 overlaps, 0 clips, and 0 unmeasured foreignObject labels in 530.82–742.84 ms (~3.3× faster overall than Mermaid CLI; 2.9–3.6× across tasks). PlantUML also achieved 3/3 zero defects with smaller SVGs (8–13 KB vs ~208 KB) and wider canvases.',
        '在 2026-12-23 Docker 基准的全部 3 项工作流任务（checkout-retry-loop、cicd-release-delivery、multi-agent-orchestration）中，Archify 均实现 0 交叉、0 重叠、0 裁切与 0 未测 foreignObject 标签，耗时 530.82–742.84 ms（整体比 Mermaid CLI 快约 3.3 倍，单项区间 2.9–3.6×）。PlantUML 同样达成 3/3 全零缺陷，且 SVG 更小（8–13 KB vs ~208 KB），但输出画幅更宽。',
      ],
    },
    {
      question: [
        'Can I manually drag flowchart boxes after AI generation?',
        'AI 生成流程图后还能手动拖拽微调节点吗？',
      ],
      answer: [
        'Yes. Both workflow and lifecycle diagrams run in movable mode under offline Shift+E Direct Edit inside standalone HTML. You can drag boxes with magnetic alignment guides, edit labels/styles, restore browser-local drafts when localStorage is available, and export .patch.json without overwriting source files.',
        '可以。workflow 与 lifecycle 图型在独立 HTML 内均处于离线 Shift+E Direct Edit 的 movable 可拖拽模式，支持磁吸对齐拖拽、改文案/样式、在 localStorage 可写时恢复浏览器草稿，以及导出 .patch.json 且不覆写磁盘源文件。',
      ],
    },
  ],
  'ai-er-diagram-generator': [
    {
      question: [
        'Which diagram engine had zero defects on the saas-tenancy-erd benchmark?',
        '在 saas-tenancy-erd 基准实测中，哪个引擎实现了零缺陷？',
      ],
      answer: [
        'In the 2026-12-23 5-tool Docker benchmark (report.json), Archify was the only engine out of 5 to score 0 crossings, 0 text overlaps, 0 clips, and 0 unmeasured foreignObject labels on saas-tenancy-erd (359.92 ms, 5.4× faster than Mermaid CLI). Mermaid had 1 crossing and 55 foreignObject labels; D2 had 1 crossing and 4 overlaps; Graphviz had 1 crossing and 12 overlaps; PlantUML had 1 clip.',
        '在 2026-12-23 五引擎 Docker 实测（report.json）的 saas-tenancy-erd 任务中，Archify 是唯一实现 0 交叉、0 文本重叠、0 裁切与 0 未测 foreignObject 标签的引擎（359.92 ms，比 Mermaid CLI 快 5.4 倍）。Mermaid 有 1 处交叉与 55 个 foreignObject 标签；D2 有 1 交叉与 4 重叠；Graphviz 有 1 交叉与 12 重叠；PlantUML 有 1 处裁切。',
      ],
    },
    {
      question: [
        'Does the online /mermaid-editor support erDiagram?',
        '在线 /mermaid-editor 支持 erDiagram 吗？',
      ],
      answer: [
        'Yes. Paste erDiagram into /mermaid-editor to render it locally, adjust tables with Shift+E and export editable HTML.',
        '支持。在 /mermaid-editor 中粘贴 erDiagram 即可本地渲染，用 Shift+E 调整表格并导出可编辑 HTML。',
      ],
    },
    {
      question: [
        'Can I generate ER diagrams for private schemas without uploading them to a cloud tool?',
        '不把表结构上传到云端工具也能生成私有数据库 ER 图吗？',
      ],
      answer: [
        'Yes. Archify is Apache-2.0 open source with no cloud backend or upload API; rendering, browser validation, Shift+E Direct Edit (erd is a movable type), and .excalidraw export run locally. Any SQL/Prisma text sent to an AI coding agent follows your configured model provider’s privacy policy (or stays fully local with Ollama/vLLM).',
        '可以。Archify 采用 Apache-2.0 协议，没有云端后端或上传接口；渲染、浏览器校验、Shift+E 拖拽微调（erd 属于 movable 图型）与 .excalidraw 导出均在本地完成。发送给 AI Coding Agent 的 SQL/Prisma 文本遵循你配置的模型提供方隐私政策（配合 Ollama/vLLM 可全本地运行）。',
      ],
    },
  ],
};
