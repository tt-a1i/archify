# 用 Claude Code、Codex、Cursor 画架构图与流程图实战指南

**先说结论——AI 编程 Agent 画图最实用的工作流是什么？** 在 **Claude Code**、**Codex CLI** 或 **Cursor** 中一次性安装开源 **Archify** 配套 Skill（核心 `archify` + 同伴 `archify-pr`，Apache-2.0）。不用学任何 Mermaid/PlantUML 语法，同一套本地技能即可跑通三条真正落地的工程工作流：（1）一句话生成带离线 `Shift+E` Direct Edit 的**交互式流程图**；（2）分析代码仓生成带文件/行号溯源的**静态架构图**与 8 语言架构诊断；（3）把 **Git PR / GitLab MR diff** 转成带变更标记的交互演练与 `archify-action` CI 防漂移门禁。

如果你还在纠结什么时候保留内嵌 Mermaid、什么时候迁移复杂重试流程图，可配合阅读 [Mermaid 替代方案指南](mermaid-alternative.html)。

<span id="install" class="section-anchor" aria-hidden="true"></span>

## 已核验的安装命令与 Skill 职责（Claude Code / Codex / Cursor）

以下每条命令都从官方规范源 `https://archify.si` 安装**恰好两个 Skill**（先跑 `npx -y skills@latest add https://archify.si --list --full-depth` 应只列出 `archify` 和 `archify-pr`）。若 `archify.si` 超时，可改用 GitHub 源 `tt-a1i/archify`。

| Agent | 已核验全局复制安装命令 | 作用域与目录说明 |
| --- | --- | --- |
| **Claude Code** | `npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent claude-code --global --copy --yes` | 全局：`~/.claude/skills/`；仅当前项目去掉 `--global`，安装到 `.claude/skills/`。完整渲染与校验支持。 |
| **Codex CLI** | `npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent codex --global --copy --yes` | 全局：`~/.agents/skills/`；仅当前项目去掉 `--global`，安装到 `.agents/skills/`。完整渲染与校验支持。 |
| **Cursor** | `npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent cursor --global --copy --yes` | 加 `--global` 跨仓库共享；去掉 `--global` 则严格限定在当前仓库生效。 |

*（同一 CLI 还支持 `opencode`、`github-copilot` 与 `devin`——在原生 Windows 上安装 Devin 请勿使用 `--global`。全部 6 个 Agent 的完整命令见 [Start 快速上手](start.html#install)。）*

### 两个 Skill 的明确分工

- **`archify`（核心 Skill）：** 负责全部 **10 种原生图型**（`architecture`、`workflow`、`sequence`、`dataflow`、`lifecycle`、`erd`、`class`、`tree`、`timeline`、`waterfall`）、四套排版风格的**一页式解答（Explainer）**、**本地架构诊断（Code Analysis）**、**离线 `Shift+E` Direct Edit** 交互 HTML、**8 套 SVG 预设**（含 4 套手绘风）、**10 套查看器语言**、`.excalidraw` 导出以及 Story 视频 / CLI `.pptx` 演示稿。
- **`archify-pr`（同伴 PR/MR Skill，依赖核心 `archify`）：** 评估改动实质性（`pr preflight`），在图上标记 `added` / `modified` / `removed` 变更并保留一跳上下文，生成 GitHub PR 浅/深色 SVG 或 GitLab MR 动态 Story SVG，并在真正 `pr attach` 前支持 `--dry-run` 预览。它**绝不会**自动输出 `SAFE`、`LOW RISK` 或 `MERGEABLE` 等风险结论。

安装完成后，务必对报告的 `<installed-path>` 运行健康检查：

```bash
node <installed-path>/bin/archify.mjs doctor
```

<span id="workflow-flowchart" class="section-anchor" aria-hidden="true"></span>

## 工作流 1：自然语言 → 交互式流程图（零语法 + 离线 `Shift+E` 微调）

适合在写代码之前梳理支付重试路径、审批交接或应急预案。完全无需代码仓库，Agent 只要能读写本地文件并运行 Node.js 即可开工。

### 可直接复制的提示词（支付重试与失败路径）

> 请使用 Archify 为结账支付流程生成一张交互式工作流图，包含三个泳道：Review、Checkout、Payments。节点涵盖 Submit order、Risk screen（`Clear` / `Escalate`）、Manual review（`Approve`、`Reject`、`Incomplete` → Collect proof → `Resubmit`）、Request payment、Bank response（`Paid`、`Retryable` → Back off → `Retry`、`Final` → Log failure → Cancel order）、Issue receipt 与 Release order。不要凭空编造重试次数或 SLA 时长。执行带浏览器检查的 finalize，并同时保存类型化 JSON 与独立 HTML。

### 与纯文本 Mermaid 的核心差异

- **评审者可直接隔离失败路径：** 本地打开生成的 HTML，点击 `Cancel order` 向上游追踪，即可一眼确认 `Reject` 与 `Final` 都会干净终止，不会误回流到 `Request payment`。
- **离线 `Shift+E` Direct Edit 微调：** 图表交付后，同事无需再唤起 Claude Code、Codex 或 Cursor——按 `Shift+E`（或点击查看器工具栏 `Direct Edit`）即可借磁吸对齐参考线调整布局、多选改样式、撤销/重做/重置，并在点 **Done** 前按 **Save（`Ctrl`/`⌘` + `S`）** 直接保存编辑后的独立 HTML。
- **视觉预设与白板交接：** 支持 8 套 SVG 预设（`classic`、`signal-flow`、`blueprint`、`editorial` 及手绘风 `sketch`、`pastel`、`playbook`、`notebook`），也可离线导出 `.excalidraw`：

```bash
archify export-excalidraw checkout.workflow.html checkout.excalidraw --theme light
```

可先打开已校验的 12 节点成品 [`mermaid-migration.workflow.html`](cases/mermaid-migration.workflow.html)（完整回放指标见 [Mermaid 替代方案](mermaid-alternative.html)）。

<span id="workflow-codebase" class="section-anchor" aria-hidden="true"></span>

## 工作流 2：代码仓 → 带源码溯源的架构图 + 本地静态诊断

接手陌生服务或重构前排查耦合时，直接把 Agent 指向一条具体请求链路（比“把整个仓库画出来”更有价值）。Archify 会将架构图与**本地确定性静态代码分析**结合起来（依赖提取阶段零 LLM Token 消耗）。

### 可直接复制的提示词（固定提交源码梳理）

> 请读取当前提交下的代码仓库，使用 Archify 画出 [某条具体请求或任务] 的运行时链路。为关键组件与箭头绑定精确的源码文件路径与行号（箭头源码溯源），记录核查的 commit SHA，对无法从源码确认的部署边界显式标注“未知”而不是臆测。架构图通过检查后，运行 Architecture Diagnosis，帮我查看循环依赖、耦合热点与分层违规。

### 本地诊断 CLI（8 个语言适配器）

```bash
node <installed-path>/bin/archify.mjs code-analysis prepare <repo-root> \
  --out <analysis-dir> \
  --language ts \
  --ir <architecture.json>
```

| 语言参数 | 覆盖范围与前置条件 |
| --- | --- |
| `ts` | JavaScript 与 TypeScript（内置，无需额外工具链） |
| `py` | Python 3.8–3.15，含 PEP 810 `lazy import`（内置） |
| `java` | Java 静态分析（内置） |
| `kotlin` | Kotlin 容错递归下降解析器——**无需 JDK / kotlinc** |
| `go`、`rust`、`c`、`cpp` | 支持本地分析，需预先安装对应语言工具链 |

输出的 `repo.analysis.html` 可离线打开，包含径向依赖星图（Atlas）、可旋转 3D 模型以及带源码行号与可复制修复任务的排序发现。注意所有结果均来自工作树的静态分析，**不等同于线上运行时追踪**。真实固定提交案例可看 [MCO 运行时源码解析](cases/mco-runtime.html)。

<span id="workflow-pr" class="section-anchor" aria-hidden="true"></span>

## 工作流 3：PR Diff → 交互式架构变更演练与 CI 门禁

当 PR 改变了接口语义、队列机制、幂等锁或模块边界时，逐行看 diff 很难察觉架构影响。同一个真实 PR 的四方实测可阅读 [Git 架构评审对比（`tt-a1i/pr-lens-demo#5`）](cases/git-architecture-review.html)。

### 方案 A —— 交互式 Agent 流程（`archify-pr`，覆盖 GitHub 与 GitLab）

准备 PR/MR 时直接向 Agent 提问：

> 请用 `/archify-pr` 解释当前分支相对 merge base 的变更。固定 `baseSha..headSha`，在图上标记 added / modified / removed 组件并保留一跳上下文，执行 `pr validate` 与构建，先运行 `pr attach --dry-run` 让我确认预览再发布，且不要输出 SAFE、LOW RISK 或 MERGEABLE 结论。

底层调用 `node <archify-pr-root>/bin/archify-pr.mjs`：

```bash
# GitHub PR（生成浅色与深色 SVG）
node <archify-pr-root>/bin/archify-pr.mjs pr build <pr-pack.json> --out-dir <out> --repo-root <repo> --json
node <archify-pr-root>/bin/archify-pr.mjs pr attach <github-pr-url> --manifest <out>/pr-pack.receipt.json --dry-run --json

# GitLab MR（生成单个选定主题的动态 Story SVG）
node <archify-pr-root>/bin/archify-pr.mjs pr build <pr-pack.json> --out-dir <out> --repo-root <repo> --platform gitlab --json
node <archify-pr-root>/bin/archify-pr.mjs pr attach <gitlab-mr-url> --manifest <out>/pr-pack.receipt.json --dry-run --json
```

核对预览目标（PR 正文区块或黏性评论）确认无误后，再去掉 `--dry-run` 正式附着。

### 方案 B —— GitHub Actions 自动化防漂移门禁（`archify-action`）

CI 自动检查请引用仓库内置的 **`archify-action`**（`integrations/github-action/action.yml`；注意**不存在**名为 `archify-pr-action` 的 Action）：

```yaml
permissions:
  contents: read
  pull-requests: write    # 维护黏性 PR 评论必需

# ... 放在 job steps 中（actions/checkout 需设 fetch-depth: 0）：
- id: archify
  uses: tt-a1i/archify/integrations/github-action@main
  with:
    mode: auto              # auto、compare 或 code-analysis
    analysis-path: .        # auto 模式下启用源码分析（也可缩小到 src）
    language: ts            # 当前内置：ts、py、java 或 kotlin
    preset: classic         # 支持全部 8 套 SVG 预设
    theme: both             # light、dark 或 both
    fail-on-drift: 'true'   # 遇到回归、新增告警或未声明依赖时失败
    comment-pr: 'true'      # 按 comment-id 维护黏性 PR 评论
    comment-id: architecture
    github-token: ${{ github.token }} # 留空则为 dry run，不会发布评论
    # preview-base-url: https://your-hosted-previews.example/archify/
```

[`integrations/github-action/README.md`](https://github.com/tt-a1i/archify/blob/main/integrations/github-action/README.md) 中有两个关键契约细节需要注意：

- **源码防漂移必须设置 `analysis-path`：** 在 `mode: auto` 且未配置 `analysis-path` 时，仅修改源码（未改动受跟踪 `*.architecture.json`）的 PR 会输出 `drift-status=skipped` 并以退出码 `0` 通过，即使开启了 `fail-on-drift: 'true'` 也不会阻断。若将其作为必需门禁，请区分 `skipped` 与 `clean`。
- **黏性评论需要 Token 与权限：** 仅写 `comment-pr: 'true'` 只会执行 dry run（不发评论）。必须同时传入 `github-token: ${{ github.token }}` 并授予 `permissions: pull-requests: write`。黏性评论中的**内联 SVG 预览图**还需要把生成的 SVG 托管到公开 HTTPS 目录并配置 `preview-base-url`。当前 `archify-action` 内置 `ts`、`py`、`java` 与 `kotlin`；Go、Rust 与 C/C++ 请在本地运行 `code-analysis prepare`。

<span id="tool-choice" class="section-anchor" aria-hidden="true"></span>

## Claude Code 里怎么选：draw.io、Excalidraw、Mermaid 与 Archify

在 Claude Code 中画架构图时，开发者经常在 **draw.io MCP**、**Excalidraw MCP** 与 **Mermaid** 之间犹豫。四者定位清晰，按评审者最终需要的产物来选即可：

| Claude Code 中的工具 | 最适合的场景 | 核心优势 | 局限与边界 |
| --- | --- | --- | --- |
| **draw.io MCP** | 像素级精确手动画图与长期维护 `.drawio` XML | 完整自由手绘 GUI 画布、丰富图标库、人工版式可持久保留 | XML diff 冗长；无内置 8 语言静态代码分析或 `archify-action` CI 漂移门禁 |
| **Excalidraw MCP** | 自由手绘风团队白板协作头脑风暴 | 实时共享画布体验，适合人与 Agent 边聊边画草图 | 不适合密集带源码溯源的架构图或自动化 PR 漂移门禁 |
| **Mermaid** | README 或 PR 正文里的极简内嵌 Markdown 小图 | GitHub/文档平台原生内嵌渲染，零产物构建步骤 | 复杂重试回路连线易重叠；布局引擎随宿主变化；通常静态不可追踪 |
| **Archify `v3.5.0`**（`Apache-2.0`） | 带源码溯源的交互式架构图、复杂工作流与 PR 演练 | 10 种原生图型、箭头源码溯源、8 语言本地静态诊断（含 Kotlin）、离线 `Shift+E` Direct Edit、8 套 SVG 预设（4 套手绘）、`.excalidraw` 导出、CLI `.pptx` 演示稿、`archify-action` CI 防漂移 | 输出为独立 HTML（非内嵌 Markdown）；`.pptx` 仅 CLI；非多人实时白板 |

*实用建议：* 它们完全可以互补——5 节点以内的 README 示意继续留给 **Mermaid**；需要人工长期精雕细琢的图纸交给 **draw.io / Excalidraw**；当 Claude Code 需要生成复杂流程图、代码仓架构图或 PR 变更图供评审者离线追踪与核对源码时，选 **Archify**。

<span id="troubleshooting" class="section-anchor" aria-hidden="true"></span>

## 排障与核验清单

| 常见现象 / 疑问 | 已核验检查与处理方式 |
| --- | --- |
| 某仓库里 Agent 识别不到 Skill | 核对安装作用域：`--global` 写入 `~/.claude/skills/`（Claude Code）或 `~/.agents/skills/`（Codex CLI），项目级去掉 `--global`。对实际 `<installed-path>` 重新运行 `doctor`。 |
| 从早期版本升级后缺少 `archify-pr` | 早期社区文档只装了 `archify`。请显式指定 `--skill archify --skill archify-pr` 从 `https://archify.si` 安装（若目标目录存在未托管文件，先停下来排查冲突）。 |
| 浏览器查看器 Export 菜单里找不到 `.pptx` | 这是 `v3.5.0` 的正常设计：`.pptx` Story 演示稿**仅通过 CLI 提供**，命令为 `archify story pptx <story.json> <output.pptx>`（同样支持 `<choreography.json>`，或 `<native.html> <brief.json> <output.pptx>` / `<plan.json>`），也可通过 [Archify MCP Server](mcp.html) 的 `archify_story_pptx` 调用。浏览器 Export 菜单支持 PNG、JPEG、WebP、SVG、WebM/MP4 Story 视频与 `.excalidraw`。 |
| 工作流引用 `archify-pr-action` 报错 | 该 Action 名称不存在。请改为引用 `integrations/github-action/action.yml`（即 `archify-action`）。 |
| CI 黏性评论里没有内联 SVG 预览图 | 需将 `artifact-dir`（默认 `.archify-action`）生成的 SVG 托管到 HTTPS 地址，并配置 `preview-base-url`。 |
| `archify-action` 不支持 Go / Rust / C++ | 当前已知边界：CI Action 内置 `ts`、`py`、`java` 与 `kotlin`。Go、Rust 与 C/C++ 请在装好对应工具链的本地环境运行 `code-analysis prepare`。 |

下一步：迁移复杂重叠流程图请看 [Mermaid 替代方案](mermaid-alternative.html)，了解离线微调与导出见 [离线拖拽微调、`.excalidraw` 与 `.pptx` 导出指南](offline-edit-excalidraw-pptx.html)，配置 CI 防漂移门禁见 [PR Diff 与 CI 漂移检测指南](pr-diff-ci-drift.html)，查看私有仓隐私边界见 [内网离线与私有代码仓指南](local-offline-private-codebase.html)，核对可复现几何指标请看 [基准测试](benchmark.html)，浏览全部 10 种图型请看 [场景指南](guide.html)，或直接前往 [Start 快速上手](start.html) 复制对应安装命令。
