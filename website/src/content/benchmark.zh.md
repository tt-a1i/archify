**先说结论（Archify 内部回放 `v3.3.5 → v3.4.0`）：** 使用 `scripts/replay-corpus.mjs` 对照 Archify `v3.3.5`（`9045d283`）与 `v3.4.0`（`50e924bc`）两个固定标签，**41 份内置示例中有 34 份 SVG 几何升级、0 错误**，**3 条旧诊断清除**，`minProjectedNodeTextPx` 在 11 份变化图中 **10 升 1 降**（40 份有值原生图合计 `319.85 → 331.97 px`）。在单独回放的 12 节点重试流程图（[`mermaid-migration.workflow.json`](cases/mermaid-migration.workflow.json)）中，短端点碎线段从 **`4 → 1`（`-75%`）**、最短线段从 **`8 → 12 px`（`+50%`）**，且保持 **0 交叉、0 拐弯、拉伸率 `1.0`**。以下全部几何指标均可本地字节级复现；耗时受宿主 CPU 负载影响，页面同时公开安静环境基准与高负载独立复测数据。

**证据边界说明：** 下文严格区分 **实测的 Archify `v3.3.5 → v3.4.0` 确定性回放指标** 与 **Mermaid、draw.io、Excalidraw、D2 的文档能力对照**，并与上文的五引擎横向 SVG 实测相互独立。我们不编造任何数值、不设虚构胜率、不使用任何虚假评分字段。

<span id="summary" class="section-anchor" aria-hidden="true"></span>

## 核心回放结果总览（`v3.3.5 → v3.4.0`）

所有确定性布局与路由校验均在隔离临时 Git worktree 中执行 `render` 加 `check-render-output.mjs`（无需浏览器、零联网依赖）。两次独立回放锁定完全相同的提交：

- **基准标签：** `v3.3.5`（`9045d28304f325409b5170198633bb653fc203b9`）
- **候选标签：** `v3.4.0`（`50e924bcff4a9c89feb831b3ba94539e9cd84f72`）

| 指标 | 统计范围 | `v3.3.5` | `v3.4.0` | 变化 / 状态 |
| --- | --- | --- | --- | --- |
| 发现 / 实际比对内置示例 | `examples/` + `archify/examples/` | 48 / 41 | 48 / 41 | 7 份非图 JSON 跳过，0 错误 |
| SVG 几何发生更新 | 41 份内置示例 | — | 34 / 41 | 其余 7 份仅 HTML Viewer 运行时更新 |
| 旧诊断条目清除 | 3 份变更文件（共 41 份） | 5 条 | 2 条 | **清除 3 条**（全库 `9 → 6`，新增 0 条） |
| `properCrossings` / `arrowheadCollisions` | 41 份内置示例 | 0 / 0 | 0 / 0 | 保持为 0 |
| `microSegmentCount` | 41 份内置示例 | 0 | 0 | 保持为 0 |
| `minProjectedNodeTextPx` 合计（40 份有值原生图） | 40 份原生图 | 319.85 px | 331.97 px | **10 升 1 降**（合计 `+12.12 px`；11 份变化：`83.60 → 95.73 px`） |
| `shortEndpointSegmentCount` | 41 份内置示例 | 5 | 6 | `+1`（`agent-tool-call.workflow`：`2 → 3`） |
| `shortEndpointSegmentCount` | `mermaid-migration.workflow` | 4 | 1 | **`-75%`**（通过 `--corpus` 单独回放） |
| `minSegmentPx` | `mermaid-migration.workflow` | 8 px | 12 px | **`+50%`**（0 交叉、0 拐弯、拉伸率 `1.0`） |
| 渲染+校验耗时（安静主机参考） | 41 份内置示例 | 10,431.5 ms | 9,486.9 ms | **`-944.6 ms`（`-9.1%`，39/41 加速）** |
| 渲染+校验耗时（高负载独立复测） | 41 份内置示例 | 19,841.7 ms | 19,456.2 ms | `-385.5 ms`（`-1.9%`，28/41 加速） |
| 渲染+校验耗时（安静主机参考） | `mermaid-migration.workflow` | 405.2 ms | 338.6 ms | **`-66.6 ms`（`-16.4%`）** |
| 渲染+校验耗时（高负载独立复测） | `mermaid-migration.workflow` | 551.3 ms | 510.3 ms | `-41.0 ms`（`-7.4%`） |

> **为什么要并列两组耗时？** 所有确定性几何指标（SVG 哈希、诊断代码、线段长度、交叉数与节点字号投影）在两次运行中 **完全一致**。墙钟耗时天然受宿主机 CPU 负载影响：安静主机参考测得总耗时 `10,431.5 → 9,486.9 ms`（`-9.1%`），而在多 worktree 并发负载下的独立复测测得 `19,841.7 → 19,456.2 ms`（`-1.9%`）。回归判断应以确定性几何指标为准，耗时仅作趋势参考。

<span id="corpus-41" class="section-anchor" aria-hidden="true"></span>

## 41 份内置示例回放明细（`v3.3.5 → v3.4.0`）

`scripts/replay-corpus.mjs` 默认扫描 `examples/` 与 `archify/examples/`。基于固定 `v3.4.0` 语料 checkout（或使用 `--corpus` 指向 `v3.4.0` 语料目录）复现时，共发现 **48** 份 JSON，其中 **41** 份为图表源文件，**7** 份为非图配置/数据文件并被跳过（`checkout-ledger.pr-pack.json`、`checkout-platform-delta.receipt.json` 以及 5 份语言文件：`de.json`、`fr.json`、`fr.partial.json`、`it.json`、`pt.json`）。注：`v3.4.0` 之后纯测试夹具 `fr.partial.json` 已迁至 `test/fixtures/fr.partial.json`，精确复现历史 `48 / 41 / 7` 计数请使用固定 `v3.4.0` 语料。

### 按图型覆盖分布

其余 7 份 SVG 几何未变的示例分别是 `erd`（3）、`class`（2）、`explainer`（1）与 `waterfall`（1）——它们的 HTML 差异仅来自 `v3.4.0` Viewer 运行时升级。

| `diagram_type` | 比对数量 | SVG 几何更新 | SVG 未变 |
| --- | --- | --- | --- |
| `architecture` | 16 | 16 | 0 |
| `workflow` | 4 | 4 | 0 |
| `sequence` | 4 | 4 | 0 |
| `dataflow` | 3 | 3 | 0 |
| `erd` | 3 | 0 | 3 |
| `lifecycle` | 2 | 2 | 0 |
| `timeline` | 2 | 2 | 0 |
| `tree` | 2 | 2 | 0 |
| `waterfall` | 2 | 1 | 1 |
| `class` | 2 | 0 | 2 |
| `explainer` | 1 | 0 | 1 |
| **合计** | **41** | **34** | **7** |

### 旧诊断条目减少（清除 3 条，新增 0 条）

| 文件 | `v3.3.5` 诊断代码 | `v3.4.0` 诊断代码 | 结果 |
| --- | --- | --- | --- |
| `archify/examples/checkout-platform.head.architecture.json` | `composition/label-arrowhead-mask` | *（无）* | 已清零 |
| `archify/examples/incident-response.workflow.json` | `composition/viewport-height`, `workflow/group-caption-obscured` | `composition/viewport-height` | `group-caption-obscured` 已清零 |
| `archify/examples/release-delivery.workflow.json` | `composition/viewport-height`, `workflow/group-caption-obscured` | `composition/viewport-height` | `group-caption-obscured` 已清零 |

### `minProjectedNodeTextPx` 变化明细（10 升 1 降）

41 份内置示例中有 11 份的最小节点投影字号发生变化（其余 30 份不变），10 份提升、1 份回退（`examples/rag-pipeline.architecture.json`）：

| 文件 | `v3.3.5` | `v3.4.0` | 变化 |
| --- | --- | --- | --- |
| `archify/examples/deployment-release.lifecycle.json` | 6.52 px | 10.00 px | `+3.48 px` |
| `archify/examples/agent-run.lifecycle.json` | 7.27 px | 10.00 px | `+2.73 px` |
| `archify/examples/deployment-auto.architecture.json` | 7.74 px | 9.00 px | `+1.26 px` |
| `archify/examples/drilldown-integrations.architecture.json` | 9.00 px | 10.00 px | `+1.00 px` |
| `archify/examples/drilldown-overview.architecture.json` | 9.00 px | 10.00 px | `+1.00 px` |
| `archify/examples/drilldown-platform.architecture.json` | 9.00 px | 10.00 px | `+1.00 px` |
| `archify/examples/drilldown-api.dataflow.json` | 6.78 px | 7.75 px | `+0.97 px` |
| `archify/examples/event-stream.dataflow.json` | 6.03 px | 6.89 px | `+0.86 px` |
| `archify/examples/product-analytics.dataflow.json` | 6.03 px | 6.89 px | `+0.86 px` |
| `archify/examples/holiday-planning.workflow.json` | 7.70 px | 8.00 px | `+0.30 px` |
| `examples/rag-pipeline.architecture.json` | 8.54 px | 7.20 px | **`-1.34 px`（权衡回退）** |

<span id="mermaid-migration" class="section-anchor" aria-hidden="true"></span>

## 12 节点重试流程图单独回放（`mermaid-migration.workflow.json`）

许多公开测评只测到 4–8 个节点的简单线性图。Archify 公开了一个更密集的订单重试回退案例，通过 `--corpus docs/cases/mermaid-migration.workflow.json` 单独回放验证：

- **拓扑结构（直接读自 JSON）：** **12 个节点、3 条泳道、15 条有向边、10 条带标签边**（`Clear`、`Paid`、`Escalate`、`Approve`、`Reject`、`Incomplete`、`Resubmit`、`Retryable`、`Retry`、`Final` — 含 3 个判断点的 8 个分支标签，加 `Resubmit` 与 `Retry`）。
- **对应成品与源稿：** [离线交互 HTML 成品](cases/mermaid-migration.workflow.html) · [JSON 源稿](cases/mermaid-migration.workflow.json) · [原始 Mermaid 草稿与核对步骤](compare.html#workflows)。

| 指标 | `v3.3.5` | `v3.4.0` | 变化 |
| --- | --- | --- | --- |
| `properCrossings` | 0 | 0 | 无退化 |
| `resolvedCrossovers` | 0 | 0 | 无退化 |
| `maxBends` | 0 | 0 | 无退化 |
| `maxStretch` | 1.0 | 1.0 | 无退化 |
| `shortEndpointSegmentCount` | 4 | 1 | **`-75%`** |
| `minSegmentPx` | 8 px | 12 px | **`+50%`** |
| `microSegmentCount` | 0 | 0 | 无退化 |
| `diagnosticCodes` | `[]` | `[]` | 零告警 |
| `minLabelRouteClearance` | 14.3 px | 11.8 px | `-2.5 px`（无告警） |
| `minProjectedNodeTextPx` | 8.00 px | 7.37 px | `-0.63 px`（无告警） |
| 渲染+校验耗时（安静主机参考） | 405.2 ms | 338.6 ms | `-66.6 ms`（`-16.4%`） |
| 渲染+校验耗时（高负载独立复测） | 551.3 ms | 510.3 ms | `-41.0 ms`（`-7.4%`） |

<span id="tradeoffs" class="section-anchor" aria-hidden="true"></span>

## 诚实披露的权衡与未归零项

只晒变好的数字会掩盖真实的布局权衡。以下为 `replay-corpus.mjs` 实跑记录中的每一项回退与遗留告警：

### 单例回退与混合权衡

| 文件 | 指标变化（`v3.3.5 → v3.4.0`） | 说明 |
| --- | --- | --- |
| `examples/rag-pipeline.architecture.json` | `minProjectedNodeTextPx`：`8.54 → 7.20 px`（`-1.34 px`） | 41 份内置示例中唯一出现最小节点投影字号下降的案例。 |
| `archify/examples/agent-run.lifecycle.json` | `minProjectedNodeTextPx`：`7.27 → 10.00 px`；`minLabelRouteClearance`：`26.4 → 17.9 px`；`minSegmentPx`：`34 → 22 px` | 字号可读性提升，以标签净空与最短线段收窄为代价。 |
| `archify/examples/agent-tool-call.workflow.json` | `minSegmentPx`：`8 → 12 px`；`shortEndpointSegmentCount`：`2 → 3` | 最短线段拉长，但多出 1 段短端点碎线段。 |
| `archify/examples/web-app-auto.architecture.json` | `maxBends`：`1 → 2`；`minSegmentPx`：`40 → 20 px`；`minLabelRouteClearance`：`13.1 → 16.5 px` | 多 1 个拐弯换取更大标签净空；安静主机参考耗时 `+37.2 ms`（高负载复测 `-110.1 ms`）。 |
| `archify/examples/deployment-release.lifecycle.json` | `minProjectedNodeTextPx`：`6.52 → 10.00 px`；`minSegmentPx`：`30 → 22 px` | 字号提升，最短线段有所缩短。 |
| `docs/cases/mermaid-migration.workflow.json` | `minLabelRouteClearance`：`14.3 → 11.8 px`；`minProjectedNodeTextPx`：`8.00 → 7.37 px` | 均无告警；以略紧的标签净空与字号换取短端点线段 `4 → 1`、最短线段 `8 → 12 px`。 |

### 全库仍未归零的建议项 / 视口项（`v3.4.0`）

以下计数在 `v3.3.5` 与 `v3.4.0` 之间保持不变（零新增问题，`properCrossings`、`arrowheadCollisions`、`labelRouteClearanceIssues`、`desktopReadabilityIssues`、`labelCanvasOverflowIssues` 均为 0）：

| 指标 | 剩余计数 | 涉及文件 |
| --- | --- | --- |
| `viewportHeightIssues` | **3** | `archify/examples/async-job-roundtrip.sequence.json`（1）、`archify/examples/incident-response.workflow.json`（1）、`archify/examples/release-delivery.workflow.json`（1） |
| `routesOverSuggestedBends` | **1** | `archify/examples/incident-response.workflow.json`（1） |
| `routesOverSuggestedStretch` | **4** | `archify/examples/incident-response.workflow.json`（3）、`archify/examples/event-stream.dataflow.json`（1） |

<span id="capabilities" class="section-anchor" aria-hidden="true"></span>

## 文档能力与格式对照（Archify `v3.4.0` vs 常见工具）

**非运行性能实测：** 下表严格基于各工具公开文档对比 **工作流、输出格式与工程边界**。我们没有将 Mermaid、draw.io、Excalidraw 或 D2 接入 `replay-corpus.mjs`，因为输入模型与宿主渲染器不同。完整选型指南见 [Mermaid 替代与工具对比](compare.html)，以及基于同一真实 PR 的 [Git 架构评审四方实测](cases/git-architecture-review.html)。

| 能力 / 工作流 | Archify `v3.4.0` | Mermaid | draw.io（diagrams.net） | Excalidraw | D2（`v0.9.0+`） |
| --- | --- | --- | --- | --- | --- |
| 主要输入 | 自然语言、Mermaid 草稿、类型化 JSON 或固定提交代码仓 | Markdown / `.mmd` 文本 DSL | GUI 拖拽 / `.drawio` XML（或 `drawio-skill`） | 交互白板（+ MCP） | 声明式 `.d2` 文本 DSL |
| GitHub README 原生嵌入 | 导出图片 + 链接离线 HTML | 原生代码块渲染 | 需提交导出 SVG / PNG | 导出图片 / 分享链接 | 需 CLI / CI 导出 SVG / PNG |
| 离线交互 HTML 交付 | 单文件零依赖、路径追踪、10 套 Viewer 语言 | 通常为静态 SVG / PNG | 导出后静态；回 GUI 编辑 | 导出后静态 | 默认静态 SVG / PNG |
| 布局与渲染校验 | 确定性路由 + 原生图默认真实浏览器检查 | 依赖宿主（支持时可切 Dagre / ELK） | 手工定位 | 手工 / 白板 | 内置 dagre、ELK 与开源 TALA（MPL-2.0） |
| 生成后画布编辑 | 可选离线 Direct Edit（磁吸参考线、多选、改样式、撤销/重做；`v3.5.0` 起支持 **Save `Ctrl`/`⌘` + `S`** 保存独立 HTML） | 改文本重渲染 | 完整自由手绘 GUI 编辑器 | 完整多人自由手绘白板 | 改 `.d2` 重渲染 |
| 视觉预设与 `.excalidraw` / `.pptx` | 8 套 SVG 预设（含 4 套手绘：`sketch`、`pastel`、`playbook`、`notebook`），CLI/Viewer 导出 `.excalidraw`；可编辑 `.pptx` Story 幻灯片仅通过 CLI（`archify story pptx`）导出 | 主题配置 / `beautiful-mermaid` | 图形库与 XML 导出 | 原生 `.excalidraw` | 主题与 sketch 模式 |
| PR / MR 与 CI 防漂移门禁 | `archify-pr` + 随附 `archify-action`（`mode`：`auto`、`compare`、`code-analysis`；`language`：`ts`、`py`、`java`、`kotlin`；`fail-on-drift`；内联预览需托管文件并配置 `preview-base-url`）。GitLab MR 动态 Story SVG 需执行 `pr build --platform gitlab` + `pr attach`。 | 人工 PR 文本 / 外部脚本 | 人工提交导出图 | 外部 / 人工 | CI 渲染图片 |
| 本地静态架构诊断 | 8 个适配器（`ts`、`py`、`java`、`kotlin`、`go`、`rust`、`c`、`cpp`）；`archify-action` 内置 `ts`、`py`、`java`、`kotlin` | 无内置 | 无内置 | 无内置 | 无内置 |

<span id="reproduce" class="section-anchor" aria-hidden="true"></span>

## 本地一键复现命令

在任意 [`tt-a1i/archify`](https://github.com/tt-a1i/archify) 克隆仓库中运行即可（需 Node.js ≥ 18，默认无需浏览器）。两个 Git ref 会在隔离的临时 worktree 中执行。请用两个 `--corpus` 参数分别传入固定 `v3.4.0` 下的 `examples/` 与 `archify/examples/`（勿将整个仓库根目录传给单个 `--corpus`），以精确复现历史 `48 / 41 / 7` 计数：

```bash
# 1. 基于固定 v3.4.0 语料回放全部 41 份内置示例（发现 48 份，跳过 7 份非图文件）
git worktree add --detach /tmp/archify-v3.4.0 v3.4.0
node scripts/replay-corpus.mjs \
  --base v3.3.5 \
  --candidate v3.4.0 \
  --corpus /tmp/archify-v3.4.0/examples \
  --corpus /tmp/archify-v3.4.0/archify/examples \
  --allow-diffs \
  --json replay-41.json \
  --markdown replay-41.md
git worktree remove /tmp/archify-v3.4.0

# 2. 单独回放 12 节点重试流程图
node scripts/replay-corpus.mjs \
  --base v3.3.5 \
  --candidate v3.4.0 \
  --corpus docs/cases/mermaid-migration.workflow.json \
  --allow-diffs \
  --json replay-mermaid-migration.json
```

### 本基准不作哪些声称

- 本页实测的是 **Archify 版本间的确定性回放**（`v3.3.5` vs `v3.4.0`），不是与 Mermaid、draw.io、Excalidraw 或 D2 的横向耗时竞速。
- 默认 `replay-corpus.mjs` 执行 `render` 加 `check-render-output.mjs`，不启动浏览器；如需执行完整 `finalize` 浏览器校验链，请显式传入 `--browser-check`。
- 自动布局与路由校验只检查几何结构与可读性规则，不能证明业务规则或架构描述与线上运行时一致。
- 墙钟耗时 `durationMs` 受硬件、Node.js 版本与并发负载影响；比较耗时比例时请在空闲环境多次复测。

下一步：阅读专项 [Mermaid 替代方案指南](mermaid-alternative.html)、[Claude Code / Codex / Cursor 实战指南](claude-code-codex-diagrams.html)、[离线拖拽微调、`.excalidraw` 与 `.pptx` 导出指南](offline-edit-excalidraw-pptx.html)、[PR Diff 与 CI 漂移检测指南](pr-diff-ci-drift.html)、[内网离线与私有代码仓指南](local-offline-private-codebase.html)，查看完整 [Mermaid 替代与工具对比](compare.html)，阅读基于真实 PR 的 [Git 架构评审四方实测](cases/git-architecture-review.html)，到 [验证作品集](gallery.html) 检查已校验成品，或前往 [快速上手](start.html) 安装 Skill。
