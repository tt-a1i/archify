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
};
