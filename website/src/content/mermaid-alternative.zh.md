# AI Agent 画图的 Mermaid 替代方案：可编辑架构图、离线微调与源码溯源

**先说结论——AI 编程 Agent 什么时候该从 Mermaid 换到 Archify？** 如果只需要一张 5 个节点以内、直接嵌在 GitHub README 或 Markdown 里的轻量示意图，**继续用 Mermaid** 最省事。但当流程图增长到 **12 个以上节点且带跨泳道重试回路**、评审者需要**点击追踪上下游链路与源码文件/行号溯源**，或者团队成员希望**生成后支持手动微调（离线按 `Shift+E` 直接拖拽调整）**——再也不用为了挪一个方框反复重发 5 次提示词——以及导出手绘风 `.excalidraw` 白板或 CLI `.pptx` 演示稿时，切换到开源的 **Archify**（`v3.5.0`，Apache-2.0）。想免安装立即转换？直接打开 **[Mermaid 转交互 HTML 与 `.excalidraw` 转换器](mermaid-editor.html)**（免登录、零上传）。

在真实构造的 12 节点结账重试流程案例（[`mermaid-migration.workflow.json`](cases/mermaid-migration.workflow.json)：**12 节点、3 泳道、15 条有向边、10 条带标签边**）中，Archify `v3.3.5 → v3.4.0` 确定性回放把短端点碎线段 `shortEndpointSegmentCount` 从 **`4 → 1`（`-75%`）**，最短线段 `minSegmentPx` 从 **`8 → 12 px`（`+50%`）**，保持 **0 交叉、0 拐弯、拉伸率 `1.0`**——同时诚实披露最小投影字号 **`8.00 → 7.37 px`** 的轻微权衡（无告警）。

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## 诚实选型表：什么时候继续用 Mermaid，什么时候换到 Archify

并非所有图都值得单独生成交互式 HTML。给一个四步 README 示意图套上渲染与浏览器校验流程，反而徒增维护成本。按下面这张表选择最贴合读者需求的轻量工具：

| 使用场景 | 推荐工具 | 原因 |
| --- | --- | --- |
| README / PR 描述里的 5 节点轻量线性流程 | **继续用 Mermaid**（或 `beautiful-mermaid`） | GitHub/GitLab Markdown 代码块原生渲染，零构建产物，文本 diff 极简。 |
| 团队实时在白板上自由拖框脑暴 | **Excalidraw**（或接入 MCP） | 多人实时共享手绘白板，无需先定义结构化 Schema。 |
| 长期用完整 GUI 编辑器精修 `.drawio` XML | **draw.io**（或 `drawio-skill`） | 完整自由画布编辑器，源数据刷新时也能保留人工排版。 |
| 在传统 CI 中维护纯文本架构模型 diff | **PlantUML、D2（`v0.9.0+`）或 LikeC4** | 成熟声明式文本格式；D2 内置 dagre、ELK 与开源 TALA（MPL-2.0）。 |
| 12 节点以上、带标签分支与双向重试回路的流程 | **换到 Archify** | 确定性分层通道路由 + 原生图默认真实浏览器检查，避免箭线重叠与标签裁切。 |
| 代码架构评审需要点击追踪与源码溯源 | **换到 Archify** | 点击任意节点高亮上下游影响范围，跳转固定提交源码行号，配合 8 语言本地静态诊断。 |
| 不懂 AI 提示词的同事想离线微调布局 | **换到 Archify** | 内置可选离线 `Shift+E` Direct Edit 模式（磁吸参考线、多选、改样式、撤销/重做、**Save `Ctrl`/`⌘` + `S`** 直接保存 HTML）。 |
| 手绘质感与汇报材料交付 | **换到 Archify** | 4 套手绘 SVG 预设（`sketch`、`pastel`、`playbook`、`notebook`），支持离线 `.excalidraw` 与 CLI `.pptx`（`archify story pptx`）导出。 |

决定迁移前，建议先在现有 Mermaid 中做两次低成本尝试：缩短分支标签、对比 `flowchart LR` 与 `flowchart TD`，并在宿主支持时启用 [Dagre 或 ELK 布局](https://mermaid.js.org/config/layouts)。如果读者在真实 README 预览中已经能清晰区分各条回边与终止出口，那就继续留用 Mermaid。

<span id="why-overlap" class="section-anchor" aria-hidden="true"></span>

## 为什么 Mermaid 流程图在复杂重试回路上容易连线重叠

内嵌 Mermaid 非常适合短小树状图或单一主流程。但一旦以下三个条件同时出现，连线重叠与标签挤压几乎必然发生：

1. **跨泳道双向回边：** 例如结账流程一边把高风险订单升级到人工审核（`Incomplete → Collect proof → Resubmit`），一边对瞬时银行错误执行退避重试（`Retryable → Back off → Request payment`），多条反向边同时争夺通道。
2. **高密度分支标签：** 15 条边中有 10 条带业务条件标签（`Clear`、`Paid`、`Escalate`、`Approve`、`Reject`、`Incomplete`、`Resubmit`、`Retryable`、`Retry`、`Final`），标签包围盒远超简单中点排布的预设留白。
3. **布局引擎高度依赖宿主：** 在本地 VS Code 里勉强能看的图，提交到 GitHub 后可能因为宿主 Mermaid 版本较旧或未启用 ELK 而出现标签截断和交叉打架。

Archify 的解法不同：不再把原始 Mermaid 文本交给未知宿主盲排，而是让 Agent 编写**类型化 JSON IR**，执行确定性通道布线（`render` + `check-render-output.mjs`），并对原生图**默认运行真实浏览器检查**，最后交付零依赖单文件离线 HTML。

<span id="migration-replay" class="section-anchor" aria-hidden="true"></span>

## 实战迁移拆解：12 节点结账重试流程（`v3.4.0` 确定性回放）

下面是原始 Mermaid 草稿，描述了一个订单风控审核与支付重试流程（**12 节点、3 泳道、15 条有向边、10 条带标签边**——8 条决策分支标签加上 `Resubmit` 与 `Retry`）：

```mermaid
flowchart LR
  subgraph Review
    proof[Collect proof]
    review{Manual review}
    deny[Record denial]
    cancel[Cancel order]
  end
  subgraph Checkout
    submit[Submit order]
    risk{Risk screen}
    pay[Request payment]
    ship[Release order]
  end
  subgraph Payments
    wait[Back off]
    result{Bank response}
    fail[Log failure]
    receipt[Issue receipt]
  end
  submit --> risk
  risk -->|Clear| pay
  pay --> result
  result -->|Paid| receipt
  receipt --> ship
  risk -->|Escalate| review
  review -->|Approve| pay
  review -->|Reject| deny
  deny --> cancel
  review -->|Incomplete| proof
  proof -->|Resubmit| review
  result -->|Retryable| wait
  wait -->|Retry| pay
  result -->|Final| fail
  fail --> cancel
```

交给安装好 Archify 的 Agent 后，Agent 执行**语义重绘**生成 [`docs/cases/mermaid-migration.workflow.json`](cases/mermaid-migration.workflow.json)，并输出可离线交互的 [已校验工作流 HTML](cases/mermaid-migration.workflow.html)。点击任意节点即可隔离上下游链路，直接验证 `Final` 最终会走向 `Cancel order`，不会再次触发 `Request payment`。

### 已核验的确定性回放指标（`v3.3.5 → v3.4.0`）

通过 `node scripts/replay-corpus.mjs --base v3.3.5 --candidate v3.4.0 --corpus docs/cases/mermaid-migration.workflow.json --allow-diffs` 本地可复现（41 份内置示例的完整报告见 [基准测试](benchmark.html)）：

| 指标 | `v3.3.5` | `v3.4.0` | 变化 / 状态 |
| --- | --- | --- | --- |
| `properCrossings` | 0 | 0 | 保持为零 |
| `resolvedCrossovers` | 0 | 0 | 保持为零 |
| `maxBends` | 0 | 0 | 保持为零 |
| `maxStretch` | 1.0 | 1.0 | 保持不变 |
| `shortEndpointSegmentCount` | 4 | 1 | **`-75%`** |
| `minSegmentPx` | 8 px | 12 px | **`+50%`** |
| `microSegmentCount` | 0 | 0 | 保持为零 |
| `diagnosticCodes` | `[]` | `[]` | 清零（无告警） |
| `minLabelRouteClearance` | 14.3 px | 11.8 px | `-2.5 px`（诚实权衡，无告警） |
| `minProjectedNodeTextPx` | 8.00 px | 7.37 px | `-0.63 px`（诚实权衡，无告警） |
| 渲染 + 校验耗时（空闲主机参考） | 405.2 ms | 338.6 ms | `-66.6 ms`（`-16.4%`） |
| 渲染 + 校验耗时（高负载复跑） | 551.3 ms | 510.3 ms | `-41.0 ms`（`-7.4%`） |

> **边界说明——语义重绘，不是无损转换器：** Archify 并非直接兼容全部 Mermaid 语法的无损解析器。`classDef` 自定义样式、`click` 回调以及宿主布局指令不会自动迁移。交付前请务必人工核对分支标签、判定条件与回边目标是否忠实于原稿与真实业务策略。

<span id="post-gen-edit" class="section-anchor" aria-hidden="true"></span>

## 离线 `Shift+E` 微调、手绘预设与 `.excalidraw` / `.pptx` 导出

AI 生成 Mermaid 图的一大痛点在于：想挪动一个标签或对齐两个方框，只能重发提示词碰运气，往往改好一处又乱一片。Archify 把“初始生成”和“最终精修”解耦：

- **离线 Direct Edit（`Shift+E`）：** 每份生成的独立 HTML 查看器都内置可选的 **Direct Edit** 开关（点击工具栏 `Direct Edit` 或按快捷键 `Shift+E`；嵌入 iframe 时默认关闭），支持磁吸对齐参考线、多选、行内样式调整、撤销/重做/重置，以及 **Save（`Ctrl`/`⌘` + `S`）** 直接保存编辑后的独立 HTML（`archify preview` 中覆写、支持浏览器直接写回文件，或回退下载 `.html`）。**精确边界：** 7 种图型（`architecture`、`workflow`、`dataflow`、`lifecycle`、`erd`、`class`、`tree`）支持 `movable` 节点拖拽；`sequence`、`timeline`、`waterfall` 保持 `labels` 模式以锁定时间轴与列坐标。点击 **Done** 前请先按 **Save**；仅点击 **Done** 只在当前会话保留修改且不覆写磁盘文件，浏览器本地草稿（支持 `localStorage` 时）可再次恢复。它的定位是生成后微调，并不替代 draw.io 的完整自由手绘 GUI 画布。
- **8 套 SVG 视觉预设（4 套工程风 + 4 套手绘风）：** 可在 `classic`、`signal-flow`、`blueprint`、`editorial` 与手绘风 `sketch`、`pastel`、`playbook`、`notebook` 间切换，无需改写拓扑数据。
- **10 套内置查看器语言：** 原生覆盖 `en`、`zh-CN`、`zh-TW`、`es`、`ko`、`ar`、`ru`、`th`、`ja` 与 `pt-BR`。
- **离线 `.excalidraw` 白板交接：** 可在查看器导出菜单或通过 CLI 导出：

```bash
archify export-excalidraw mermaid-migration.workflow.html mermaid-migration.excalidraw --theme light
```

- **可编辑 PowerPoint（`.pptx`）演示稿（仅 CLI）：** 注意 `.pptx` 导出目前仅通过 CLI 提供，不在浏览器查看器 Export 菜单中：

```bash
archify story pptx <story.json|choreography.json> deck.pptx --theme light
# 或直接从原生 HTML 产物 + brief/plan JSON 导出：
archify story pptx mermaid-migration.workflow.html brief.json deck.pptx --theme light
```

- **1080p 60 fps Story 视频与 Stage 演练模式：** 含 Story 的图支持时间轴拖动、Stage 演示者逐步演练，以及浏览器 **Export → Story video**（WebM 或 MP4）。

<span id="try-migration" class="section-anchor" aria-hidden="true"></span>

## 用 Claude Code、Codex 或 Cursor 把 Mermaid 迁到 Archify

先从官方源 `https://archify.si` 安装两个配套 Skill（核心 `archify` 与同伴 `archify-pr`）：

```bash
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent claude-code --global --copy --yes
```

*（将 `claude-code` 替换为 `codex`、`cursor`、`opencode`、`github-copilot` 或 `devin`；仅安装到当前项目或原生 Windows 安装 Devin 时去掉 `--global`。）*

随后粘贴你的 Mermaid 代码并附上以下有边界提示词：

> 请使用 Archify 将这段 Mermaid 语义重绘为可离线交互的工作流 HTML。原样保留所有节点、泳道、分支标签与回流边，不要凭空新增步骤、负责人或超时时间。执行带浏览器检查的 finalize，如实报告所有几何告警或权衡，并在 HTML 旁保留类型化 JSON 源文件和原始 Mermaid 以便评审。

### 替换原 Mermaid 前的核查清单

1. **语义对齐：** 逐一确认原图节点、分支条件标签和回边终点没有遗漏或被改写。
2. **失败路径隔离：** 在 HTML 查看器里点击最终失败节点，向上游追踪确认重试边不会在终态拒付后再次回流。
3. **可读性与权衡：** 缩放检查桌面与窄屏文字大小并查看 `diagnosticCodes`；自动检查只保证几何排版，不验证业务逻辑真伪。
4. **交付方式：** 若 README 内嵌预览仍是刚需，可保留简化版 Mermaid 并附交互 HTML 链接供深度评审。

想看面向 Claude Code、Codex 与 Cursor 的完整安装差异、源码溯源与 PR diff 实战流程，请继续阅读 [三大 Agent 绘图实战指南](claude-code-codex-diagrams.html)；单工具离线微调与导出见 [离线拖拽微调、`.excalidraw` 与 `.pptx` 导出指南](offline-edit-excalidraw-pptx.html)，CI 防漂移门禁见 [PR Diff 与 CI 漂移检测指南](pr-diff-ci-drift.html)，私有内网隐私边界见 [内网离线与私有代码仓指南](local-offline-private-codebase.html)；核对 41 份内置示例的全部回放数据与回归项，请查看 [v3.4.0 可复现基准测试](benchmark.html)。
