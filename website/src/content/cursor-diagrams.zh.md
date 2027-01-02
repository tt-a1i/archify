# 用 Cursor 画可交互架构图与流程图（Skill 实战指南）

**一句话结论——如何在 Cursor 里直接生成可交互、可微调、带源码溯源的架构图，而不用手调 Mermaid 坐标？** 运行 **`--agent cursor`** 安装开源官方 **Archify** 双 Skill（`archify` 与同伴 `archify-pr`，严格 **`Apache-2.0`**）。Cursor 通过 **`.agents/skills`** 自动发现 Skill，在本地执行确定性布局与真实浏览器校验，输出自带离线 **`Shift+E` Direct Edit** 的单文件 HTML（7 类图型可拖拽、3 类锁定坐标 `labels` 模式）。如果只想先免安装体验效果，可直接打开 [`/mermaid-editor`](mermaid-editor.html) 粘贴 Mermaid 实时转换。

本文与 [Claude Code、Codex 与 Cursor 实战指南](claude-code-codex-diagrams.html) 互补，聚焦 Cursor 专属安装路径、`.agents/skills` 发现机制、3 组可直接复制的提示词、排障清单以及与 Mermaid / Excalidraw MCP 的客观对比。

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## 快速结论：为什么在 Cursor 中搭配 Archify

- **告别在 Composer/Agent 中反复改写 DSL 坐标：** 用自然语言描述请求链路、重试回路或 PR 改动，Archify 自动编写类型化 JSON、完成确定性防重叠布线并输出离线可交互 HTML。
- **清晰的本地隐私边界：** 静态依赖提取（`code-analysis prepare`）**100% 本地运行、零云端上传、零 LLM Token**，支持 8 种语言（含无需 JDK 的 Kotlin）。*（若进一步让 Cursor Agent 进行语义撰写或解读，提示词会发送至你在 Cursor 中配置的模型提供方；私有内网环境请在运行前切换为 Ollama 或自建 vLLM 等本地/内部模型。）*
- **生成后仍可离线微调与导出：** 评审者直接用浏览器打开 HTML，按 **`Shift+E`** 进入离线 Direct Edit（7 类 `movable` 可拖拽、3 类 `labels` 仅改文本样式），支持导出 `.excalidraw` 或通过 CLI 导出可编辑 `.pptx`（`archify story pptx`）。

<span id="install-setup" class="section-anchor" aria-hidden="true"></span>

## Cursor 安装命令与 `.agents/skills` 发现路径

先用 `--list` 检查规范源 `https://archify.si` 是否**恰好列出两个 Skill**（`archify` 与 `archify-pr`），再使用 `--agent cursor` 安装：

```bash
# 1) 检查规范源（预期恰好包含：archify、archify-pr）
npx -y skills@latest add https://archify.si --list --full-depth

# 2) 项目级安装（推荐按仓库隔离，写入 .agents/skills/）
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent cursor --copy --yes

# 3) 或用户级全局安装（跨仓库复用）
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent cursor --global --copy --yes

# 4) 在安装报告输出的 <installed-path> 下校验环境
node <installed-path>/bin/archify.mjs doctor
```

*（如果 `archify.si` 超时，可将两步命令的源替换为 `tt-a1i/archify`。若目标目录已存在未纳管的同名文件，请先检查并确认后再覆盖。）*

### 已核验的 Cursor 路径与 `.cursor` 协作说明

| 核验项 | 实际行为与边界 |
| --- | --- |
| **Skill 发现目录** | 项目级安装落在 `.agents/skills/archify` 与 `.agents/skills/archify-pr`，Cursor 官方会扫描该目录。**我们不承诺存在物理 `~/.cursor/skills` 路径**——请以安装器返回的 `<installed-path>` 为准。 |
| **CLI 启动器提示** | 请使用 `npx -y skills@latest add ... --agent cursor --copy --yes`（注意较早的 `skills@1.5.20` 不支持 `skills use ... --agent cursor`）。 |
| **`.cursor` 项目规则建议** | 若团队在 `.cursor/` 下维护项目规则，可自行添加一句短提示，提醒 Cursor Agent 在复杂架构图时调用 `archify`、重大 PR 时调用 `/archify-pr`（该规则为可选的团队自维护文件，不由安装器写入）。 |
| **双 Skill 职责分工** | `archify` 负责全部 10 种原生图型、4 套风格一页式解答、本地 `code-analysis`、Direct Edit HTML 与 `.excalidraw`/`.pptx` 导出；`archify-pr` 依赖核心 `archify`，负责 GitHub PR / GitLab MR 变更叠加图解。 |

可参考仓库中的带日期兼容性核验记录：[`docs/cursor-acceptance-2026-07.md`](https://github.com/tt-a1i/archify/blob/8e9e3c91efa0f5a25b418cbb01fdc9b697cb20a4/docs/cursor-acceptance-2026-07.md)。

<span id="prompts" class="section-anchor" aria-hidden="true"></span>

## 3 组可直接复制的 Cursor Agent 提示词

### 1. 系统与事件处理架构图（无需代码仓）

> Use Archify to create an interactive architecture diagram for Webhook Client → API Gateway → Event Router → Worker → PostgreSQL, with an explicit failure edge from Worker → Dead Letter Queue labeled `on failure`. Run `finalize` with checks, save both the typed JSON and standalone HTML, and include a brief walkthrough chapter framing the failure path.

### 2. 本地代码库架构图 + 零 Token 静态分析与 `file:line` 溯源

先在本地运行确定性静态分析（零上传、零 Token、绝不执行目标仓库代码）：

```bash
node <installed-path>/bin/archify.mjs code-analysis prepare . --out ./out/analysis --language ts
```

再把以下提示词交给 Cursor Agent（*隐私提示：这一步会把 `./out/analysis` 与相关源码片段发往 Cursor 当前配置的模型提供方；私有内网项目请先配置 Ollama 或自建 vLLM*）：

> Read `./out/analysis` and the cited source lines, then use Archify to map the core request path at the current commit SHA. Bind components and arrows to exact `file:line` paths, flag dependency cycles or boundary violations, and mark unresolved interface dispatch as static unknown instead of guessing.

### 3. PR 变更图解（`archify-pr`）

> Use `/archify-pr` to explain changes between the merge base and HEAD (`baseSha..headSha`). Mark added, modified, and removed components with one hop of context, run `pr validate`, build the pack (use `--platform gitlab` for GitLab MRs), and show `pr attach --dry-run` before publishing. Do not emit SAFE, LOW RISK, or MERGEABLE verdicts.

若要在 GitHub Actions 中自动化检测架构漂移，请使用官方内置 **`archify-action`**（`integrations/github-action/action.yml`；**不存在**官方 `archify-pr-action` 仓库）。完整 YAML 见 [PR Diff 与 CI 防漂移门禁](pr-diff-ci-drift.html)。

<span id="edit-and-bridge" class="section-anchor" aria-hidden="true"></span>

## 离线 `Shift+E` 直编与免安装 `/mermaid-editor` 桥接

Cursor 生成的每份 Archify 原生 HTML 图表均可完全离线使用：

- **Direct Edit（`Shift+E`）：** **7 类图型**（`architecture`、`workflow`、`dataflow`、`lifecycle`、`erd`、`class`、`tree`）支持 **`movable`** 磁吸拖拽、框选多选、行内改字与样式、撤销/重置；**3 类图型**（`sequence`、`timeline`、`waterfall`）保持 **`labels`** 模式，仅编辑文本样式以锁定等比时间轴与泳道列几何。
- **草稿与 `.patch.json` 边界：** 每次编辑提交都会在浏览器 **`localStorage`** 可写时尝试保存草稿（若被禁用或已满则静默跳过），点击 **Done** 仅关闭编辑器，不会静默覆写磁盘上的原始 JSON 或 HTML。关闭前如需留存调整请下载 **`.patch.json`**——注意 Viewer 导出的 `.patch.json` **仅用于浏览器侧恢复/留存**，**不会**被 `archify build --patch` 直接读取或回放。
- **多风格与格式导出：** 查看器内可切换 **8 套 SVG 预设**（4 套工程风 + 4 套手绘风：`sketch`、`pastel`、`playbook`、`notebook`），支持 Viewer 与 CLI 导出原生 **`.excalidraw`**；可编辑 **`.pptx` Story 演示稿**仅通过 **CLI** 导出（`archify story pptx`，不在浏览器查看器菜单中）。
- **免安装 `/mermaid-editor` 体验：** 在给 Cursor 装 Skill 前想先验证原生确定性布局引擎？打开 [`/mermaid-editor`](mermaid-editor.html#浏览器端支持的-mermaid-语法) 粘贴受支持的 Mermaid `flowchart`/`graph`、`sequenceDiagram`（需至少 2 个参与者；`Note` 会被省略并提示警告）、`stateDiagram-v2`、`erDiagram`、`classDiagram` 或 `timeline` 子集，100% 纯前端零上传渲染，一键导出可编辑 HTML、SVG 与 `.excalidraw`。

<span id="comparison" class="section-anchor" aria-hidden="true"></span>

## 客观对比：Cursor + Archify vs Mermaid vs Excalidraw MCP

| Cursor 绘图方案 | 最适合的场景 | 核心优势 | 诚实权衡 |
| --- | --- | --- | --- |
| **Cursor + Archify（`Apache-2.0`）** | 源码溯源架构图、复杂重试回路、PR 变更评审与离线 HTML 交付 | 确定性防重叠布线、10 种原生图型、8 语言本地分析（含 Kotlin）、`Shift+E` 直编、8 套预设（4 手绘）、`.excalidraw`、CLI `.pptx`、`archify-action` | 交付物为独立 HTML（非内联 Markdown）；`.pptx` 仅 CLI 提供；不支持多人实时协作白板 |
| **Cursor + 纯 Mermaid** | `README.md` 或 PR 正文里的 5–8 节点轻量小图 | GitHub、GitLab、Notion 原生直出，零构建零安装 | 复杂重试回路易连线重叠；静态不可交互；渲染效果受宿主 Dagre/ELK 版本影响 |
| **Cursor + Excalidraw MCP** | 人机实时共创的自由手绘白板头脑风暴 | 同一块共享画布实时拖拽互动，手绘亲和力强 | 大模型直出 `x,y` JSON 在复杂图上易重叠跑偏；无内置静态代码分析或 CI 防漂移门禁 |
| **Cursor + draw.io MCP** | 长期维护 `.drawio` XML 或 Visio 式自由画布 | 丰富的企业级图标库（AWS/GCP/BPMN）与完全自由拖拽 | XML diff 冗长难评审；无原生 8 语言静态分析或 `archify-action` 漂移检测 |

*实战建议：* 极简 Markdown 内联图继续用 **Mermaid**；多人实时手绘共创用 **Excalidraw**；需要让 Cursor 把复杂代码或需求变成防重叠、可离线交互、可溯源到源码行的架构图时，使用 **Archify**。

<span id="troubleshooting" class="section-anchor" aria-hidden="true"></span>

## Cursor 常见问题排障清单

| 现象 | 已核验原因与解决方法 |
| --- | --- |
| Cursor 没有发现已安装的 Archify | 检查项目级安装是否生成了 `.agents/skills/archify/SKILL.md`（不要找 `~/.cursor/skills`）。新建 Cursor Agent 会话后执行 `node <installed-path>/bin/archify.mjs doctor`。 |
| 缺少 `archify-pr` | 重新从规范源 `https://archify.si` 带齐双参数安装：`--skill archify --skill archify-pr --agent cursor --copy --yes`。 |
| 回执显示 `visual_review: skipped` | 部分 Cursor Agent CLI 会话无图像读取能力导致跳过视觉复核。自动几何校验仍已通过——请在桌面浏览器中打开 HTML 人工确认间距与导览章节。 |
| 浏览器查看器 Export 菜单里找不到 `.pptx` | 符合当前版本设计：`.pptx` Story 演示稿为 **CLI 专属**（`archify story pptx <story.json> deck.pptx`）。查看器 Export 支持 PNG、JPEG、WebP、SVG、WebM/MP4 Story 视频与 `.excalidraw`。 |
| CI 提示找不到 `archify-pr-action` | 官方不存在名为 `archify-pr-action` 的仓库。请改用 `tt-a1i/archify/integrations/github-action@main`（`archify-action`）并设置 `analysis-path: .`。 |
| `archify-action` 不支持 Go / Rust / C++ | `archify-action` 当前内置 `ts`、`py`、`java` 与 `kotlin`；Go/Rust/C/C++ 请在本地安装对应工具链后运行 `code-analysis prepare`。 |

延伸阅读：[21+ 真实开源架构图与 10 种图型示例库](architecture-diagram-examples.html)、[AI 时序图生成器对比与实测](ai-sequence-diagram.html)、[免安装 `/mermaid-editor`](mermaid-editor.html)、[Claude Code / Codex / Cursor 实战](claude-code-codex-diagrams.html)，以及 [内网离线与私有仓隐私边界](local-offline-private-codebase.html)。
