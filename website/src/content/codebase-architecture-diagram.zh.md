# 从任意代码库本地生成交互式架构图（Claude Code / Codex / Cursor）

**简短结论——如何在不上传私有代码的前提下，从任意代码库本地生成可验证的交互式架构图？** 在 **Claude Code、Codex 或 Cursor** 中安装官方 **Archify（`tt-a1i/archify`，严格 `Apache-2.0`）**。其确定性 **`code-analysis prepare`** 流程在本地 **零上传、零 LLM Token 完成 8 语言静态分析**，绝不执行目标仓库代码，为节点与连线绑定固定提交的 **`file:line` 可点击源码溯源**，并通过 **`archify-pr`** 与 **`archify-action`** 在 CI 中防止架构漂移。如果只是在浏览器里零安装速览公开 GitHub 仓库，**GitDiagram** 与 **DeepWiki** 等云端 SaaS 工具依然非常省事。

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## 100% 本地代码生成架构图能拿到什么

- **零上传、无 Archify 云端后端：** 静态分析、布局布线、真实浏览器校验、查看以及 `Shift+E` 离线微调全部在本机完成。*（当你主动让 Agent 总结架构时，提示词仅发往你自己配置的 LLM 服务商，支持本地 Ollama/vLLM。）*
- **8 语言零 Token 静态分析：** 在消耗任何大模型 Token 之前，确定性提取依赖图、循环依赖、耦合热点与分层违规。
- **可点击 `file:line` 源码溯源：** 每个组件和箭头都能绑定到精确的相对文件路径、行号范围与提交 SHA，拒绝“幻觉架构图”。
- **离线可编辑与多格式导出：** 审阅人可按 `Shift+E` 离线微调（7 类可移、3 类锁几何；每次编辑提交时尝试写入 `localStorage` 草稿，建议关闭前下载 `.patch.json` 作为浏览器侧微调记录留存）、导出 `.excalidraw`（查看器 + CLI），或用 CLI 导出可编辑 `.pptx`（`archify story pptx`）。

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

**生成前的隐私边界：** 上面的 `code-analysis prepare` 100% 在本机运行，零上传、零 Token。下一步会把 `./out/analysis` 与所引用的源码发往你当前 Coding Agent 配置的 LLM 服务商——如需将源码完全留在私有内网，请先将 Agent 指向本地或内部模型服务（如 Ollama 或自建 vLLM 网关）。

接着再让你的 Agent 执行：

> 读取 `./out/analysis` 与其中引用的 `file:line` 源码位置，使用 Archify 生成一份经过浏览器校验的交互式核心请求链路架构图。保留精确文件路径、行号与提交 SHA，并标注循环依赖和分层边界突破点。

<span id="languages-provenance" class="section-anchor" aria-hidden="true"></span>

## 8 语言本地静态分析与 `file:line` 源码溯源矩阵

Archify 在静态分析阶段**绝不执行**目标仓库的代码、Git hook 或构建脚本。具体适配器与环境要求如下：

| 语言适配器 | 本地运行依赖 | CI `archify-action` 支持 | 静态分析提取内容 |
| --- | --- | --- | --- |
| `ts`（JS/TS）、`py`（Python 3.8–3.15）、`java`、`kotlin` | 仅需 Node.js（`kotlin` 无需 JDK 或 `kotlinc`） | **支持（`ts`、`py`、`java`、`kotlin`）** | 导入依赖、模块边界、调用关系、循环依赖、耦合热点、`file:line` 溯源 |
| `go`、`rust`、`c`、`cpp` | 需本地工具链（`go`、`cargo`/`rustc`，或 `compile_commands.json` + 带匹配 `clang` 绑定的 Python + `libclang`） | 本地 CLI（暂未内置到 `archify-action`） | 静态依赖图、分层边界与源码证据，不执行仓库二进制 |

每个节点与连线均可溯源到对应源码行：公开仓库支持绑定固定提交的 GitHub 永久链接，私有仓库则完全保留在本地路径中。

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

## 本地优先 Archify vs 云端 GitDiagram / DeepWiki

| 对比维度 | Archify（`tt-a1i/archify`，`Apache-2.0`） | GitDiagram | DeepWiki |
| --- | --- | --- | --- |
| **私有仓 / 隔离内网** | **100% 本地零上传**静态分析 + 离线 HTML | 依赖云端访问仓库（或自行部署） | 云端索引仓库（公开或授权仓库） |
| **零 Token 静态分析** | **8 语言**（`ts`、`py`、`java`、`kotlin`、`go`、`rust`、`c`、`cpp`） | 大模型驱动生成 | 大模型生成 Wiki 与图表 |
| **证据与可核验性** | 绑定固定提交的可点击 `file:line` 源码溯源 | Mermaid 节点文件链接 | Wiki 页面文字引用 |
| **编辑与导出能力** | `Shift+E` 离线编辑、`localStorage` 草稿、`.patch.json`、`.excalidraw`、CLI `.pptx` | Mermaid 纯文本 | 网页端 Wiki / 图表 |
| **CI 架构防漂移** | `archify-pr` + `archify-action`（`ts`、`py`、`java`、`kotlin`） | 原生无 PR 漂移门禁 | 原生无 PR 漂移门禁 |
| **公开仓零安装速览** | 需本地安装 Skill/Node | **最快：粘贴 GitHub URL 即看** | **最快：浏览器直接浏览已索引仓库** |

*诚实取舍：* 如果你只是刚点开一个陌生的**公开** GitHub 仓库，想在 10 秒内免安装看个大概结构，**GitDiagram** 或 **DeepWiki** 更省事；一旦涉及**私有代码**、需要**可点击 `file:line` 证据**、复杂连线重叠或 **PR 自动化防漂移门禁**，请选择 **Archify**。

延伸阅读：[内网离线与私有仓隐私边界](local-offline-private-codebase.html)、[PR Diff 与 CI 防漂移门禁](pr-diff-ci-drift.html)、[Claude Code / Codex / Cursor 实战指南](claude-code-codex-diagrams.html)，以及 [draw.io 对比](drawio-alternative.html) 和 [Excalidraw 对比](excalidraw-alternative.html)。
