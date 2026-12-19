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
};
