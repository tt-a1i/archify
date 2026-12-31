# Archify MCP Server：Claude Code、Codex 与 Cursor 的本地 stdio 架构图工具

**先说结论——Archify 提供 MCP Server 吗？** 提供。官方 **Archify（`tt-a1i/archify`，`Apache-2.0`）** 内置**零运行时依赖、纯 Node.js（`>=18`）的 stdio JSON-RPC 2.0 MCP Server**（`archify/mcp/server.mjs`），基于 Model Context Protocol（`2025-03-26` 与 `2024-11-05`）暴露 **8 个确定性工具**。今天即可通过 `node <skill-dir>/bin/archify.mjs mcp`（仓库源码目录为 `node archify/mcp/server.mjs`）在本地离线启动——**无需云端后端、API Key 或数据库**。

> **包发布状态（诚实说明）：** 本地 stdio 运行在 `v3.5.0` 已可用。仓库根目录 `server.json`（`io.github.tt-a1i/archify-mcp`）对应规划中的 npm 包 **`@tt-a1i/archify-mcp`**，**目前尚未发布到 npm**；`@tt-a1i/archify` 与 Homebrew 公式同样尚未发布。npm 上同名的 **`archify@0.0.4`** 与本项目**无关**。

<span id="overview" class="section-anchor" aria-hidden="true"></span>

## MCP Server 与 Agent Skill 分工（协同使用）

MCP Server **不会替代** Archify Agent Skill——两者共享同一份本地安装目录，均可完全离线运行：

- **Agent Skill（`archify` + `archify-pr`）：** 负责语义级图表规划、图型选型、编写规则与多步代码仓调查。
- **MCP Server（`archify-mcp`）：** 面向 MCP 客户端提供结构化协议互通，确定性调用 `get_template`、`validate`、`render`、`finalize`、`export-excalidraw`、`code-analysis`、`story pptx` 与 `compare`，严格校验参数且不启动任何 shell。

| 属性 | 说明（核对自 `docs/mcp.md`） |
| --- | --- |
| 服务名称 | `archify-mcp` |
| 传输协议 | `stdio`（按行分隔的 JSON-RPC 2.0；协议消息走 `stdout`，诊断信息走 `stderr`） |
| MCP 协议版本 | `2025-03-26` 与 `2024-11-05` |
| 运行环境 | Node.js `>=18`，零额外 npm 运行时依赖 |
| 开源协议 | `Apache-2.0`（内置 MIT 许可组件见 `THIRD_PARTY_NOTICES.md`） |
| Registry 命名空间（`server.json`） | `io.github.tt-a1i/archify-mcp`（规划中 npm 包 `@tt-a1i/archify-mcp`，尚未发布） |

<span id="setup" class="section-anchor" aria-hidden="true"></span>

## 可直接复制的本地 stdio 配置（Claude Code、Codex CLI、Cursor）

在仓库源码目录下可直接运行 `node archify/bin/archify.mjs mcp`（或 `node archify/mcp/server.mjs`）；若通过 Skill 安装，指向 `<skill-dir>/bin/archify.mjs`。请将下方 `/path/to/archify` 替换为你的本地实际路径。

### Claude Code

CLI 一行添加：

```bash
claude mcp add archify -- node /path/to/archify/archify/bin/archify.mjs mcp
```

或写入项目 `.mcp.json`：

```json
{
  "mcpServers": {
    "archify": {
      "command": "node",
      "args": ["/path/to/archify/archify/bin/archify.mjs", "mcp"]
    }
  }
}
```

### Codex CLI

写入 `~/.codex/config.toml`：

```toml
[mcp_servers.archify]
command = "node"
args = ["/path/to/archify/archify/bin/archify.mjs", "mcp"]
```

若宿主支持导入 MCP JSON 配置：

```json
{
  "mcpServers": {
    "archify": {
      "command": "node",
      "args": ["/path/to/archify/archify/bin/archify.mjs", "mcp"]
    }
  }
}
```

### Cursor

写入 `.cursor/mcp.json`（项目级）或 `~/.cursor/mcp.json`（全局）：

```json
{
  "mcpServers": {
    "archify": {
      "command": "node",
      "args": ["/path/to/archify/archify/bin/archify.mjs", "mcp"]
    }
  }
}
```

内网隔离或严格零外联环境中，可在客户端 `env` 中设置 `ARCHIFY_UPDATE_CHECK_DISABLED=1`，禁用交付时的可选版本检查。

<span id="tools" class="section-anchor" aria-hidden="true"></span>

## 暴露的全部 8 个确定性工具

所有工具均严格校验输入、**绝不调用 shell**，并返回结构化 JSON 文本内容（校验或 CLI 失败时返回 `isError: true`）。

| 工具名 | 功能说明 | 关键参数 |
| --- | --- | --- |
| `archify_get_template` | 返回指定原生图型的合法起始 JSON 示例、字数预算、编写提示与下一步调用指引 | `type`、`detail?`（`"minimal"` \| `"full"`） |
| `archify_validate` | 按官方 Schema 与布局/渲染规则校验图表 JSON | `type`、`inputPath` \| `diagram`、`withLayout?`、`quality?`、`repoRoot?` |
| `archify_render` | 将通过校验的图表 JSON 渲染为独立可交互 HTML（原生图可选同时导出 SVG） | `type`、`inputPath` \| `diagram`、`outputPath`、`svgOutputPath?`、`theme?`、`preset?`、`animateFlow?`、`quality?`、`repoRoot?` |
| `archify_finalize` | 运行完整交付校验流水线（校验、交付、产物核查与浏览器检查）并返回 JSON 回执 | `type`、`inputPath` \| `diagram` \| `markdown`、`outputPath`、`quality?`、`repoRoot?`、`outDir?`、`receiptPath?`、`candidateSha256?`、`browserCheck?`、`writing?`、`updateNotice?` |
| `archify_export_excalidraw` | 将图表 JSON 或已渲染 Archify HTML 导出为原生可编辑 `.excalidraw` | `type?`、`inputPath` \| `diagram`、`outputPath`、`theme?`、`preset?`、`style?`、`quality?`、`repoRoot?` |
| `archify_code_analysis` | 执行确定性本地静态代码分析（`ts`/`py`/`go`/`java`/`kotlin`/`rust`/`c`/`cpp`；`ts` 覆盖 JS） | `repoPath`、`language?`、`irPath?`、`mapPath?`、`configPath?`、`outDir?`、`failOn?`（默认 `"never"`） |
| `archify_story_pptx` | 将 Archify Story/编排 JSON（或原生 HTML + brief/plan JSON）导出为可编辑 `.pptx` | `inputPath` \| `story`、`nativeHtmlPath?`、`outputPath`、`theme?`、`preset?`、`repoRoot?` |
| `archify_compare` | 对比两个架构图快照（`base` 与 `head`），可选生成可交互差异 HTML | `basePath` \| `base`、`headPath` \| `head`、`outputPath?`、`receiptPath?`、`quality?`、`repoRoot?` |

**支持图型：** 全部 10 种原生图型（`architecture`、`workflow`、`sequence`、`dataflow`、`lifecycle`、`erd`、`tree`、`class`、`timeline`、`waterfall`）及 `explainer`（`archify_validate`、`archify_render` 与 `archify_finalize` HTML 模式）。

*关于 `.pptx` 与 Direct Edit 持久化的边界说明：* 可编辑 `.pptx` 演示稿仅通过 CLI（`story draft` → 填写 `intro`/`text` → `story pptx`）以及 **`archify_story_pptx`** MCP 工具提供——浏览器查看器 Export 菜单中没有 `.pptx` 按钮。在 `v3.5.0` 中，Viewer Direct Edit（`Shift+E`）已改用 **Save（`Ctrl`/`⌘` + `S`）** 直接保存独立 HTML（替代了早期版本的 `.patch.json` / **Apply patch** 按钮）。CLI 的 `build --patch` 会将 `candidate.json`（及 facts/evidence）写入新的构建目录，不会修改既有源 JSON。

<span id="comparison" class="section-anchor" aria-hidden="true"></span>

## 诚实对比：Archify MCP vs Draw.io、Excalidraw 与 Diagrams.so MCP

不同 MCP Server 专注不同产物与协作方式，按团队真实的修改与评审习惯选择即可：

| MCP Server | 输出产物 | 确定性布局与校验 | 生成后离线 `Shift+E` 微调 | 原生 `.excalidraw` 与 `.pptx` | 最适合的场景 |
| --- | --- | --- | --- | --- | --- |
| **Archify MCP（`archify-mcp`）** | 独立交互 HTML（+ SVG、JSON IR、`.excalidraw`、`.pptx`、差异 HTML） | **支持**——Schema + 布局/路由校验（`archify_validate`） | **支持**——7 类 `movable`；3 类 `labels` | **支持**——`archify_export_excalidraw` 与 `archify_story_pptx` | 基于源码的工程架构图、Git PR 变更评审、零上传本地团队（`Apache-2.0`） |
| **Draw.io MCP** | `.drawio` XML / diagrams.net 编辑器链接 | 部分——依赖 XML 布局或人工调整 | 完整 draw.io 桌面/网页 GUI 编辑 | 无原生 `.excalidraw` 或 Story `.pptx` 生成器 | 长期维护 `.drawio` XML 与厂商云图标库的团队 |
| **Excalidraw MCP** | Excalidraw 画布 JSON / 共享白板元素 | 对大模型直出复杂坐标无原生确定性求解器 | 支持——多人实时自由手绘白板 | 原生 `.excalidraw`；无 Story `.pptx` | 多人实时头脑风暴与自由手绘草图 |
| **Diagrams.so MCP** | 托管服务生成结果 | 取决于服务实现 | 取决于网页编辑器与服务 | 取决于服务导出能力 | 偏好云端托管工作流而非本地离线 stdio HTML 的团队 |

**何时不选 Archify MCP：** 需要多人实时白板脑暴选 **Excalidraw MCP**；需要维护厂商图标 `.drawio` 文件选 **Draw.io MCP**；只需在 Markdown README 里放极简小图直接写 **Mermaid**。

<span id="registry" class="section-anchor" aria-hidden="true"></span>

## MCP Registry 清单（`server.json`）与权威文档

仓库根目录 [`server.json`](https://github.com/tt-a1i/archify/blob/main/server.json) 遵循 `https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json`：

- **命名空间：** `io.github.tt-a1i/archify-mcp`
- **规划中的 npm 包：** `@tt-a1i/archify-mcp` *（尚未发布；当前请使用本地 `node <skill-dir>/bin/archify.mjs mcp`）*
- **源码文档：** [`docs/mcp.md`](https://github.com/tt-a1i/archify/blob/main/docs/mcp.md)
- **重名消歧：** npm 包 `archify@0.0.4` 与 `tt-a1i/archify` 无关；Homebrew 公式尚未发布。

**免安装浏览器体验：** 想立刻把 Mermaid 流程图转成可交互可编辑 HTML 或 `.excalidraw`？直接打开 **[免费在线 Mermaid 转交互 HTML 与 Excalidraw 转换器](mermaid-editor.html)**——免登录、零上传、纯前端支持 `Shift+E` 拖拽微调。

下一步：在 [快速上手](start.html) 安装配套 Skill，阅读 [Claude Code / Codex / Cursor 实战指南](claude-code-codex-diagrams.html)，了解 [离线编辑与 `.excalidraw` / `.pptx` 导出](offline-edit-excalidraw-pptx.html)，查看 [内网离线与私有代码仓指南](local-offline-private-codebase.html)，或在 [工具对比](compare.html) 查看完整选型矩阵。
