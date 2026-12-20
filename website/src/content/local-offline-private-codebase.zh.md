# 内网离线与私有代码仓画架构图指南（代码不上传云端）

**先说结论——内网隔离或私有代码仓怎么安全地画架构图且不上传云端？** 官方 **Archify（`tt-a1i/archify`，`v3.4.0`，严格 `Apache-2.0`）** **没有 Archify 云端后端、无需注册登录、也不上传任何代码**。图表渲染、校验、浏览器查看、**`Shift+E` Direct Edit**、**`.excalidraw` / `.pptx` 导出**，以及 **8 语言本地静态架构诊断（含 Kotlin）** 全部 **100% 在本机离线运行**。当你需要可选的 AI 语义生成时，大模型提示词只会发往你自己配置的模型/Agent（例如本地 Ollama、内网 vLLM 或企业自建端点），绝不会经过 Archify 服务器。

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## 为什么隐私敏感团队偏爱本地优先产物

- **零 Archify 云端依赖：** `archify.si` 背后没有 SaaS 工作区、登录墙或云端渲染 API，所有产物直接落盘到你的本地目录。
- **严格 `Apache-2.0` 开源可审计：** Skill、CLI、渲染器与查看器模板全部公开在 [`github.com/tt-a1i/archify`](https://github.com/tt-a1i/archify)（单一 `Apache-2.0` 协议，并非 MIT 或双协议）。
- **零 Token 确定性静态分析：** `archify code-analysis prepare` 在本地直接解析工作树，提取依赖星图、循环依赖、耦合热点与分层违规——不执行目标仓库代码、钩子或构建脚本，且依赖提取阶段**不消耗任何 LLM Token**。
- **单文件离线 HTML 交付：** 把一个 `.html` 文件直接发到内网文档库或工单里即可打开——无外部 CDN 字体、无联网脚本、内置 10 套查看器语言（`en`、`zh-CN`、`zh-TW`、`es`、`ko`、`ar`、`ru`、`th`、`ja`、`pt-BR`）与离线 `Shift+E` Direct Edit。

<span id="privacy-boundary" class="section-anchor" aria-hidden="true"></span>

## 透明隐私边界（哪些绝对本地，哪些由你配置）

安全评审不接受含糊的“绝对隐私”口号。以下是 **`v3.4.0`** 的精确边界：

| 环节 | 是否 100% 本地离线 | 网络与数据边界 |
| --- | --- | --- |
| **静态代码分析（`code-analysis prepare`）** | **是——100% 本地** | 零 LLM Token、零 Archify 云端上传；不执行目标代码、Git hooks 或包脚本。*（注：首次编译 Rust 辅助解析器需预置缓存依赖以配合 `rust.offline`。）* |
| **渲染与 `finalize` 浏览器校验** | **是——100% 本地** | 仅调用本地 Node.js 与本地 Chrome/Chromium，HTML 与 JSON 输出到本地目录。 |
| **可选交付版本更新检查** | **可关闭实现零外联** | 交付时可能向固定稳定清单发起可选 GET 提醒（不含版本、项目数据、提示词或设备 ID）。设置 `ARCHIFY_UPDATE_CHECK_DISABLED=1` 即可彻底禁用联网检查与提醒状态写入。 |
| **查看、`Shift+E` 微调与浏览器导出 `.excalidraw`** | **是——100% 本地** | 直接以 `file://` 打开，零外部请求、零账号。 |
| **CLI 导出 `.excalidraw` 与 `.pptx`（`archify export-excalidraw`、`archify story pptx`）** | **是——100% 本地** | 通过本地 Node.js CLI 离线运行；`.pptx` Story 演示稿仅限 CLI（不在浏览器 Viewer 菜单内）。 |
| **可选 AI 语义生成（自然语言/需求 → JSON）** | **取决于你配置的 Agent** | 使用你选择的模型提供方（本地 Ollama / vLLM / 内网端点，或企业版 Claude Code / Codex / Cursor）。Archify 不代理、不接收任何提示词。 |
| **可选源码外链点击** | **仅用户主动点击时触发** | 若图内绑定了 GitHub Permalink，只有读者在联网浏览器里主动点击该链接才会发起请求。 |
| **HTML 报告内的源码摘录** | **本地产物共享提醒** | 代码诊断生成的 HTML 包含捕获的源码片段与修复任务，请仅分享给有权查阅该仓库的同事。 |

<span id="local-analysis" class="section-anchor" aria-hidden="true"></span>

## 8 语言零 Token 本地静态诊断（含 Kotlin）

无需连接 GitHub，也无需提前编写架构 JSON，即可对任意本地私有仓库运行确定性静态分析：

```bash
node <installed-path>/bin/archify.mjs code-analysis prepare /path/to/private-repo \
  --out ./out/private-analysis \
  --language ts
```

还可直接离线对比两个本地提交（`--base` 与 `--head` 直接读取本地 Git 对象，零网络请求）：

```bash
node <installed-path>/bin/archify.mjs code-analysis prepare /path/to/private-repo \
  --base <40-char-base-sha> --head <40-char-head-sha> --language kotlin \
  --out ./out/local-review
```

| 语言适配器 | 本地环境要求 | 需要联网吗？ |
| --- | --- | --- |
| `ts`（JS/TS）、`py`（Python 3.8–3.15）、`java`、`kotlin` | 仅需 Node.js（`kotlin` 无需 JDK / `kotlinc`） | **不需要** |
| `go`、`rust`、`c`、`cpp` | 对应本地语言工具链（`go`、`cargo`/`rustc`、`compile_commands.json` + `libclang`） | 工具链/缓存就绪后 **不需要** |

<span id="offline-html" class="section-anchor" aria-hidden="true"></span>

## 带源码溯源与离线编辑的单文件 HTML 交付

不像云端工具那样一旦断网或停订就打不开图，Archify 生成的单文件 HTML 可长期离线保留与审阅：

- **节点与箭头源码溯源：** 记录仓库相对文件路径、精确行号与固定 commit SHA，方便内网评审逐行核对。
- **零外部运行时依赖：** 可直接通过本地磁盘、邮件附件、内网 Wiki 或制品库分发打开。
- **免服务端交互：** 支持搜索节点、高亮上下游影响面、切换 **8 套 SVG 预设**（`classic`、`signal-flow`、`blueprint`、`editorial` 及手绘风 `sketch`、`pastel`、`playbook`、`notebook`）、**10 套查看器语言**、**`Shift+E` Direct Edit** 以及本地导出 `.excalidraw` / PNG / SVG / WebM。
- **CLI 可编辑 `.pptx`：** 需要向管理层汇报时，在本地运行 `archify story pptx` 生成可编辑 PowerPoint 演示稿，全程无需把架构图上传到任何在线转换器。

<span id="comparison" class="section-anchor" aria-hidden="true"></span>

## Archify 对比云端 SaaS 架构图工具（Eraser.io、Lucidchart、IcePanel）

| 对比维度 | Archify `v3.4.0`（`Apache-2.0`） | Eraser.io | Lucidchart | IcePanel |
| --- | --- | --- | --- | --- |
| **需要云端后端 / 账号登录** | **不需要**——零 Archify 云端服务 | 需要——托管 SaaS | 需要——托管 SaaS | 需要——托管 SaaS |
| **本地确定性代码分析** | **支持**——8 语言（含 Kotlin），零 Token | 云端 AI / 仓库集成 | 无原生 8 语言静态分析 | 手动/建模 C4 工作区 |
| **内网隔离离线 HTML 查看** | **支持**——单文件 + `Shift+E` 微调 | 不支持（在线文档/静态导出） | 不支持（在线文档/静态导出） | 不支持（托管工作区） |
| **可编辑 `.excalidraw` / `.pptx`** | **支持**——`.excalidraw`（查看器+CLI）与 `.pptx`（CLI） | 静态/云端导出 | 专有/云端导出 | 静态/云端导出 |
| **多人实时在线协同与 RBAC** | 不支持——基于 Git/文件分享 | 支持 | 支持 | 支持 |
| **开源协议与可审计性** | **`Apache-2.0`** 开源 | 闭源商业 | 闭源商业 | 闭源商业 |

*其他离线工具更适合的场景：* 如果需要从零手画任意图形并维护 XML，可选 **draw.io Desktop**；如果已有纯文本 DSL 流水线，可选 **D2 CLI**、**PlantUML** 或 **Structurizr Local**；如果组织首要诉求是云端多人实时编辑与企业级权限管理，则更适合 **Eraser.io**、**Lucidchart** 或 **IcePanel**。

<span id="airgapped-setup" class="section-anchor" aria-hidden="true"></span>

## 受限网络与完全隔离内网的安装方式

常规可联网环境安装命令（官方规范源，**`Apache-2.0`**）：

```bash
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent <agent> --global --copy --yes
node <installed-path>/bin/archify.mjs doctor
```

**完全隔离 / 内网环境**（无法访问 npm registry）：请从 [`tt-a1i/archify` Releases](https://github.com/tt-a1i/archify/releases) 下载随正式标签附带的确定性 **`archify.zip`** 压缩包，经内部安全扫描后复制到 Agent 的 Skill 目录（如 `~/.claude/skills/` 或 `~/.agents/skills/`），再运行 `node <installed-path>/bin/archify.mjs doctor`。

在**严格零外联 / 气隙环境**中，请显式关闭可选的交付更新检查与提醒状态写入（参考 [`README_EN.md`](https://github.com/tt-a1i/archify/blob/main/README_EN.md) 与 `archify/bin/finalize.mjs`）：

```bash
export ARCHIFY_UPDATE_CHECK_DISABLED=1
# 可选：同时隐藏已交付 HTML 中的离线更新提示条
export ARCHIFY_UPDATE_NOTICE_DISABLED=1
```

在 Coding Agent 中搭配本地模型（如 Ollama 或内网 vLLM 网关），即可让提示词、源码与生成 HTML 全程留在内网边界之内。

延伸阅读：[离线拖拽微调、`.excalidraw` 与 `.pptx` 导出指南](offline-edit-excalidraw-pptx.html)、[PR Diff 与 CI 漂移检测指南](pr-diff-ci-drift.html)，以及 [全部工具对比](compare.html)。
