# 从任意代码库本地生成交互式架构图（Claude Code / Codex / Cursor）

在本地仓库中运行 **Archify**（`Apache-2.0`）的 `code-analysis prepare` 即可追踪依赖。它支持 **8 种语言适配器**，静态分析在本地完成，零上传、无需调用模型。接下来可以自己编写图表，也可以请编程助手根据证据生成交互式 HTML。处理私有代码时，先确认哪些模型会收到这些证据。

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## 哪些步骤在本地完成？

- **本地处理：** Archify 在本机分析源码、计算布局并渲染 HTML。打开文件后可以离线查看和编辑。
- **8 语言零 Token 静态分析：** 在消耗任何大模型 Token 之前，确定性提取依赖图、循环依赖、耦合热点与分层违规。
- **可点击的 `file:line` 源码溯源：** 组件和连线可以绑定相对文件路径、行号范围与提交 SHA。
- **离线微调和导出：** 按 `Shift+E` 进入 Direct Edit。7 类图可移动节点，另 3 类 sequence、timeline、waterfall 仅可改标签。`localStorage` 可用时，查看器能恢复浏览器草稿；点击 **Done** 前按 **Save（`Ctrl`/`⌘` + `S`）** 即可直接保存编辑后的独立 HTML。查看器和 CLI 都能导出 `.excalidraw`，可编辑的 `.pptx` 只能通过 CLI 命令 `archify story pptx` 导出。

<span id="local-pipeline" class="section-anchor" aria-hidden="true"></span>

## 三步实操：Claude Code、Codex 与 Cursor 本地工作流

从官方 `https://archify.si` 安装 `archify` 与同伴 Skill `archify-pr`：

```bash
# 将 <agent> 替换为 claude-code、codex、cursor、opencode、github-copilot 或 devin
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent <agent> --global --copy --yes
node <installed-path>/bin/archify.mjs doctor
```

在任意本地仓库运行零 Token 确定性静态分析（无需 GitHub Token）：

```bash
node <installed-path>/bin/archify.mjs code-analysis prepare /path/to/repo \
  --out ./out/analysis \
  --language ts
```

直接读取本地 Git 对象对比任意两次提交：

```bash
node <installed-path>/bin/archify.mjs code-analysis prepare /path/to/repo \
  --base <40位-base-sha> --head <40位-head-sha> --language kotlin \
  --out ./out/pr-review
```

**让助手制图之前**，请检查助手可读取的文件范围。助手可能将 `./out/analysis` 和源码片段发送给配置的大模型。如果代码必须留在内网，请先配置获准的本地或内部模型服务，例如 Ollama 或自建 vLLM。

接着再让你的 Agent 执行：

> 读取 `./out/analysis` 与其中引用的 `file:line` 源码位置，使用 Archify 生成一份经过浏览器校验的交互式核心请求链路架构图。保留精确文件路径、行号与提交 SHA，并标注循环依赖和分层边界突破点。

<span id="languages-provenance" class="section-anchor" aria-hidden="true"></span>

## 8 语言本地静态分析与 `file:line` 源码溯源矩阵

Archify 在静态分析阶段**绝不执行**目标仓库的代码、Git hook 或构建脚本。具体适配器与环境要求如下：

| 语言适配器 | 本地运行依赖 | CI `archify-action` 支持 | 静态分析提取内容 |
| --- | --- | --- | --- |
| `ts`（JS/TS）、`py`（Python 3.8–3.15）、`java`、`kotlin` | 仅需 Node.js（`kotlin` 无需 JDK 或 `kotlinc`） | **支持（`ts`、`py`、`java`、`kotlin`）** | 导入依赖、模块边界、调用关系、循环依赖、耦合热点、`file:line` 溯源 |
| `go`、`rust`、`c`、`cpp` | 需本地工具链（`go`、`cargo`/`rustc`，或 `compile_commands.json` + 带匹配 `clang` 绑定的 Python + `libclang`） | 本地 CLI（暂未内置到 `archify-action`） | 静态依赖图、分层边界与源码证据，不执行仓库二进制 |

分享前逐条核对引用的源码范围。公开仓库可用固定提交的 GitHub 永久链接，私有仓库评审可用仓库相对路径。

<span id="oss-cases" class="section-anchor" aria-hidden="true"></span>

## 真实开源项目固定提交架构图案例

以下交互式 HTML 案例均绑定固定 commit SHA 与可点击 `file:line` 源码证据，可直接打开核验：

- [Dify 插件沙箱](cases/dify-plugin-sandbox.html) — 插件守护进程隔离、RPC 边界与执行守卫
- [Ollama 主机代理、调度与 Runner](cases/ollama-host-proxy-scheduler-runner.html) — 请求转发、模型调度与推理进程生命周期
- [Gemini CLI 策略、信任与沙箱](cases/gemini-cli-policy-trust-sandbox.html) — 工作区信任校验、策略评估与沙箱化工具执行
- [LangGraph Pregel 中断与检查点](cases/langgraph-pregel-interrupt-checkpoint.html) — 超步执行、状态落盘与人工介入恢复
- [MCP TypeScript SDK HTTP 鉴权会话](cases/mcp-ts-sdk-http-auth-session.html) — 传输初始化、OAuth 校验与会话生命周期
- [Codex 审批守护与沙箱](cases/codex-approval-guardian-sandbox.html) — 工具审批策略、沙箱隔离边界与执行流程

查看完整作品请前往 [案例库](cases.html) 或阅读 [MCO 运行时深度拆解](cases/mco-runtime.html)。

<span id="ci-drift" class="section-anchor" aria-hidden="true"></span>

## 用 `archify-pr` 与 `archify-action` 防止架构图过期漂移

代码库一旦迭代，手工画的架构图很快就会失真。Archify 将本地生成与 CI 防漂移打通：

- **`archify-pr`（同伴 Skill）：** 评估 diff 实质性影响，在图上高亮新增/修改/删除节点，并向 GitHub PR 附着浅/深色 SVG 预览或向 GitLab MR 附着动态 Story SVG（`--platform gitlab`）。
- **`archify-action`（官方 GitHub Action）：** 位于 `tt-a1i/archify` 仓库 `integrations/github-action/action.yml`（注意：官方没有名为 `archify-pr-action` 的 Action）。支持 `analysis-path: .`、`fail-on-drift`、黏性 PR 评论，当前内置 **`ts`、`py`、`java`、`kotlin`**。

完整可复制 YAML 请见 [PR Diff 与 CI 防漂移门禁](pr-diff-ci-drift.html)。

<span id="comparison" class="section-anchor" aria-hidden="true"></span>

## Archify、GitDiagram、Repowise、CodeViz 和 DeepWiki 怎么选？

| 工具 | 从哪里开始 | 适合的任务 | 需要确认什么 |
| --- | --- | --- | --- |
| Archify | 本地仓库 | 对照固定提交的 `file:line` 核实调用，分享离线 HTML | `code-analysis prepare` 零上传，助手制图时另行检查模型权限 |
| [GitDiagram](https://gitdiagram.com/about) | GitHub 网址 | 在浏览器里快速查看交互式架构概览 | 托管服务的仓库访问权限 |
| [Repowise](https://docs.repowise.dev/intelligence/architecture-diagrams) | 依赖图 | 无需模型即可生成 C4 视图 | 部署方式以及是否需要 Structurizr DSL |
| [CodeViz](https://marketplace.visualstudio.com/items?itemName=CodeViz.codeviz) | VS Code 工作区 | 从架构图逐层查看函数调用 | 启用了哪些分析和 AI 功能 |
| DeepWiki | 已索引的仓库 | 对照 Wiki 说明阅读图表 | 目标仓库是否已被索引 |

如果需要随特定版本交付评审材料，可以离线打开 Archify HTML，按 **Shift+E** 微调，再导出 `.excalidraw` 交给团队在白板上继续编辑。

需要共享工作区时，可以对比 [Eraser.io](eraser-alternative.html) 和 [Lucidchart](lucidchart-alternative.html)。分析单个服务时，可按问题[选择 UML 视图](ai-uml-diagram-generator.html)。

延伸阅读：[内网离线与私有仓隐私边界](local-offline-private-codebase.html)、[PR Diff 与 CI 防漂移门禁](pr-diff-ci-drift.html)、[Claude Code / Codex / Cursor 实战指南](claude-code-codex-diagrams.html)，以及 [draw.io 对比](drawio-alternative.html) 和 [Excalidraw 对比](excalidraw-alternative.html)。
