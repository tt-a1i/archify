# 21+ 真实开源架构图与 10 种原生图型示例库

**一句话结论——去哪里找真正可核验、而非“方框加箭头”演示稿的软件架构图示例？** 本索引汇总了 `archify.si` 上线运行的 **21 篇真实案例文章**（**16 篇固定提交开源源码架构图**、**2 篇深度架构评审专题**、**3 篇已校验工程任务答案**）以及覆盖全部 **10 种原生图型的 16 份 Gallery 成品**——每份均为离线可交互单文件 HTML，并附结构化 JSON 源稿。严格 **`Apache-2.0`** 开源、免登录，可直接联动 [`/mermaid-editor`](mermaid-editor.html) 在线转换。

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## 这些架构图示例为何“可核验”

- **绑定 40 位固定提交 SHA，拒绝泛化臆造：** 16 篇开源架构图均为独立静态源码分析，逐边附固定提交 GitHub 永久链接证据，严格区分直接调用、部署连线与静态未知边界。*（不代表上游维护者背书，也不是线上运行时 trace。）*
- **离线打开且生成后仍可微调：** 任意 HTML 成品均无需后端服务即可打开。按 **`Shift+E`** 进入离线 Direct Edit（**7 类 `movable` 图型**支持磁吸拖拽与多选；**3 类 `labels` 图型**锁定等比坐标仅改文本样式），支持导出 **`.excalidraw`**（查看器与 CLI）以及仅 CLI 提供的可编辑 **`.pptx` Story 演示稿**（`archify story pptx`）。
- **成品与源稿一一对应：** 每一张交互图都并排公开对应的类型化 JSON IR（`cases/*.json`、`gallery/sources/*.json`），便于直接对照学习。

<span id="oss-cases" class="section-anchor" aria-hidden="true"></span>

## 16 篇固定提交开源项目架构图示例

以下全部 16 个案例同时提供源码证据文章、离线交互 HTML 与结构化 JSON：

| 开源仓库与固定提交 | 剖析焦点 | 在线专题与交互图 | 源 JSON |
| --- | --- | --- | --- |
| `langgenius/dify` @ `8394eb1` | Plugin Daemon、`trust_env=False` 代理差异、代码沙箱与双 Squid SSRF 隔离 | [阅读 Dify 案例](cases/dify-plugin-sandbox.html) · [交互架构图](cases/dify-plugin-sandbox.architecture.html) | [JSON](cases/dify-plugin-sandbox.architecture.json) |
| `ollama/ollama` @ `41f5fe1` | Host 校验、`:cloud` 透传代理、Ed25519 realm 验签、VRAM 调度与 `llama-server` | [阅读 Ollama 案例](cases/ollama-host-proxy-scheduler-runner.html) · [交互架构图](cases/ollama-host-proxy-scheduler-runner.architecture.html) | [JSON](cases/ollama-host-proxy-scheduler-runner.architecture.json) |
| `google-gemini/gemini-cli` @ `35ffa2f` | 工作区信任、`.env` 代理/TLS 隔离、TOML 策略完整性与 OS 沙箱 | [阅读 Gemini CLI 案例](cases/gemini-cli-policy-trust-sandbox.html) · [交互架构图](cases/gemini-cli-policy-trust-sandbox.architecture.html) | [JSON](cases/gemini-cli-policy-trust-sandbox.architecture.json) |
| `langchain-ai/langgraph` @ `07eb85e` | Pregel 持久化模式、顺序索引 `interrupt()` 重放与选择性 `commit()` | [阅读 LangGraph 案例](cases/langgraph-pregel-interrupt-checkpoint.html) · [交互架构图](cases/langgraph-pregel-interrupt-checkpoint.architecture.html) | [JSON](cases/langgraph-pregel-interrupt-checkpoint.architecture.json) |
| `anomalyco/opencode` @ `7d1900c` | 可选服务端鉴权、不透明 Shell 扫描器、`ManagedPolicy` 与权限格 | [阅读 OpenCode 案例](cases/opencode-permission-policy-auth.html) · [交互架构图](cases/opencode-permission-policy-auth.architecture.html) | [JSON](cases/opencode-permission-policy-auth.architecture.json) |
| `modelcontextprotocol/typescript-sdk` @ `afbf9de` | Streamable HTTP 传输、Host 头保护、OAuth `expiresAt` 与 `EventStore` 重放 | [阅读 MCP TS SDK 案例](cases/mcp-ts-sdk-http-auth-session.html) · [交互架构图](cases/mcp-ts-sdk-http-auth-session.architecture.html) | [JSON](cases/mcp-ts-sdk-http-auth-session.architecture.json) |
| `openai/codex` @ `d482f28` | 审批钩子、human-once 锁、Guardian 审核范围与 OS 沙箱后端选择 | [阅读 Codex 案例](cases/codex-approval-guardian-sandbox.html) · [交互架构图](cases/codex-approval-guardian-sandbox.architecture.html) | [JSON](cases/codex-approval-guardian-sandbox.architecture.json) |
| `n8n-io/n8n` @ `b43661d` | Task Runner Broker 一次性令牌、WS 存活检测、排空上限与 JS VM `Proxy` 隔离 | [阅读 n8n 案例](cases/n8n-task-runner-broker-sandbox.html) · [交互架构图](cases/n8n-task-runner-broker-sandbox.architecture.html) | [JSON](cases/n8n-task-runner-broker-sandbox.architecture.json) |
| `open-webui/open-webui` @ `f8e9e6c` | 工具审批 SHA-256 哈希、Decisions 复核、Monty 沙箱与防 SSRF HTTP 桥 | [阅读 Open WebUI 案例](cases/open-webui-tool-approval-monty-sandbox.html) · [交互架构图](cases/open-webui-tool-approval-monty-sandbox.architecture.html) | [JSON](cases/open-webui-tool-approval-monty-sandbox.architecture.json) |
| `cline/cline` @ `fa6a345` | `PluginRegistry` Worker 传输、`WorkerSandbox` 边界与 CLI 工具策略 | [阅读 Cline 案例](cases/cline-plugin-hook-sandbox.html) · [交互架构图](cases/cline-plugin-hook-sandbox.architecture.html) | [JSON](cases/cline-plugin-hook-sandbox.architecture.json) |
| `browser-use/browser-use` @ `30dffbb` | Python REPL 子进程组、共享 500 事件缓冲与 CDP 域名守卫 | [阅读 Browser-Use 案例](cases/browser-use-repl-guard.html) · [交互架构图](cases/browser-use-repl-guard.architecture.html) | [JSON](cases/browser-use-repl-guard.architecture.json) |
| `iflytek/astron-agent` @ `a77c92a` | Console、Agent、Workflow、Knowledge、公开 nginx 绕过路径与可选 Kafka | [阅读 Astron Agent 案例](cases/astron-agent-runtime.html) · [交互架构图](cases/astron-agent-runtime.architecture.html) | [JSON](cases/astron-agent-runtime.architecture.json) |
| `spf13/cobra` @ `e392f32` | `doc.GenMan` 直接调用方、`fillHeader` 职责与静态未知 `io.Writer` 边界 | [阅读 Cobra 案例](cases/cobra-genman.html) · [交互架构图](cases/cobra-genman.architecture.html) | [JSON](cases/cobra-genman.architecture.json) |
| `fastapi/fastapi` @ `48f3584` | 依赖注入与清理作用域 | [阅读 FastAPI 案例](cases/fastapi-dependency-injection.html) · [交互架构图](cases/fastapi-dependency-injection.architecture.html) | [JSON](cases/fastapi-dependency-injection.architecture.json) |
| `vllm-project/vllm` @ `cde8b75` | 分页注意力与调度 | [阅读 vLLM 案例](cases/vllm-paged-attention-scheduler.html) · [交互架构图](cases/vllm-paged-attention-scheduler.architecture.html) | [JSON](cases/vllm-paged-attention-scheduler.architecture.json) |
| `infiniflow/ragflow` @ `99b7142` | 文档分块流水线 | [阅读 RAGFlow 案例](cases/ragflow-document-chunking-pipeline.html) · [交互架构图](cases/ragflow-document-chunking-pipeline.architecture.html) | [JSON](cases/ragflow-document-chunking-pipeline.architecture.json) |

<span id="ten-types" class="section-anchor" aria-hidden="true"></span>

## `/gallery` 上的全部 10 种原生图型示例

除了微服务系统架构图，Archify 原生支持 **10 种可交互图型**，均附机器校验回执，详见 [验证作品集（`/gallery`）](gallery.html)：

| 原生图型 | Direct Edit 模式 | 在线 Gallery 示例 | 典型工程用途 |
| --- | --- | --- | --- |
| `architecture` | `movable` | [生产部署归属](gallery/artifacts/production-deployment.architecture.html) · [三层 Web 应用](gallery/artifacts/web-app.architecture.html) | 服务、VPC、信任边界、归属与跨区复制 |
| `workflow` | `movable` | [智能体工具调用](gallery/artifacts/agent-tool-call.workflow.html) · [研发交付流程](gallery/artifacts/release-delivery.workflow.html) · [事故处置 Runbook](gallery/artifacts/incident-response.workflow.html) | 多泳道审批、重试、CI/CD 门禁与回滚 |
| `sequence` | `labels` | [缓存未命中请求](gallery/artifacts/cache-miss.sequence.html) · [异步任务往返](gallery/artifacts/async-job-roundtrip.sequence.html) | 按时间展开 API 调用、鉴权握手与 Webhook 重试 |
| `dataflow` | `movable` | [产品分析数据流](gallery/artifacts/product-analytics.dataflow.html) · [订单事件流](gallery/artifacts/event-stream.dataflow.html) | 流式管道、Topic 分区、PII 隔离、死信与下游消费 |
| `lifecycle` | `movable` | [智能体运行状态](gallery/artifacts/agent-run.lifecycle.html) · [部署发布状态](gallery/artifacts/deployment-release.lifecycle.html) | 状态机、等待态、人工审批、重试与终态 |
| `erd` | `movable` | [订单管理表结构](gallery/artifacts/orders.erd.html) | 数据表、PK/FK/UK 主外键与鸦爪基数关系 |
| `class` | `movable` | [支付模块类型](gallery/artifacts/payments.class.html) | 接口、契约、字段方法与实现关系 |
| `tree` | `movable` | [支付平台层级](gallery/artifacts/payment-platform.tree.html) | 单亲能力树、组织结构与模块分类 |
| `timeline` | `labels` | [支付事故时间线](gallery/artifacts/payment-incident.timeline.html) | 带时间戳的部署、告警、回滚与恢复里程碑 |
| `waterfall` | `labels` | [结账请求执行](gallery/artifacts/checkout-request.waterfall.html) | 嵌套父 Span、串行阶段与并发扇出耗时 |

*（`sequence`、`timeline`、`waterfall` 三类保持 `labels` 模式，离线 `Shift+E` 直编仅支持改文本与样式，以锁定等比时间轴与泳道列几何。）*

<span id="deep-and-task" class="section-anchor" aria-hidden="true"></span>

## 2 篇深度架构评审与 3 篇已校验任务答案

补齐 [`/cases`](cases.html) 中的全部 **21 篇案例文章**：

- **四方 Git PR 实测（`tt-a1i/pr-lens-demo#5` @ `8bcb443e`）：** [Mermaid、draw.io、D2 与 Archify 怎么选？](cases/git-architecture-review.html)——围绕 202 响应语义、幂等锁占位与队列持久化三道代码评审题横向对照。
- **深度源码专题（`MCO` @ `9f1a1cf`）：** [MCO 运行时源码案例](cases/mco-runtime.html) · [交互架构图](cases/mco-runtime.architecture.html)——输出解码、流式写入与临时目录清理。
- **3 篇绑定 Gallery 回执的任务答案：** [缓存未命中链路](cases/cache-miss-flow.html)（`architecture`）、[事件流投递拓扑](cases/event-stream-delivery.html)（`dataflow`）与 [结账请求耗时瀑布图](cases/checkout-request-waterfall.html)（`waterfall`）。
- **另附 12 节点 Mermaid 迁移回放：** [订单审查与支付重试（`mermaid-migration.workflow.html`）](cases/mermaid-migration.workflow.html)——详细指标见 [Mermaid 替代方案](mermaid-alternative.html)。

<span id="try-live" class="section-anchor" aria-hidden="true"></span>

## 在线体验引擎或为自己的仓库生成架构图

- **免安装浏览器沙盒：** 打开 [`/mermaid-editor`](mermaid-editor.html#浏览器端支持的-mermaid-语法)，粘贴受支持的 Mermaid `flowchart`/`graph`、`sequenceDiagram`（需至少 2 个参与者；`Note` 会被省略并提示警告）、`stateDiagram-v2`、`erDiagram`、`classDiagram` 或 `timeline` 子集，直接在浏览器内运行 Archify 原生确定性引擎，支持 8 套预设（4 手绘）、下载可编辑 HTML、SVG 与导出 `.excalidraw`。
- **本地代码库流程（明确隐私边界）：** 运行 `node <installed-path>/bin/archify.mjs code-analysis prepare . --out ./out/analysis --language ts` 完成 **8 语言零上传、零 Token 静态分析**（含无需 JDK 的 Kotlin）。将 `./out/analysis` 交给 Coding Agent 撰写交互图时，提示词仅发往你配置的模型提供方（私有内网请使用本地 Ollama 或自建 vLLM）。
- **离线微调与导出：** 在任意独立 HTML 中按 **`Shift+E`**（`localStorage` 可写时按编辑提交保存草稿；点击 **Done** 前按 **Save `Ctrl`/`⌘` + `S`** 直接保存编辑后的独立 HTML；仅点 `Done` 只关闭编辑器而不覆写磁盘文件）；查看器或 CLI 导出 `.excalidraw`，可编辑 `.pptx` 演示稿仅通过 CLI `archify story pptx` 导出。

延伸阅读：[在 Cursor 中使用 Archify](cursor-diagrams.html)、[Claude Code / Codex 实战指南](claude-code-codex-diagrams.html)、[五引擎 Docker 基准实测](benchmark.html)、[AI 时序图生成器对比](ai-sequence-diagram.html)、[全部 21 个案例库](cases.html)，以及 [验证作品集（`/gallery`）](gallery.html)。
