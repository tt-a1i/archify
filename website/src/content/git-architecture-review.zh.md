# Mermaid、draw.io、D2 与 Archify 怎么选？用同一个 Git PR 实测

**先说结论：** 在 Git 仓库里做软件架构评审，选型并不靠“谁功能勾选多”，而取决于团队的评审流。**Mermaid** 最适合嵌在 README、ADR 和 PR 描述里的轻量小图；**D2**（v0.9.0+ 已开源内置 MPL-2.0 的 TALA 引擎）最适合把架构图当纯文本代码纳入 CI 渲染与行级 diff；**draw.io** 最适合画完后仍需人工拖拽精修的图形画布；**Archify**（`archify` + `archify-pr`）最适合让 Coding Agent **直接从真实 Git diff（`baseSha..headSha`）出发，无需预先维护图文件**，交付防穿模、可离线点击追踪上下游并核对固定提交源码的评审产物。

<span id="review-pr" class="section-anchor" aria-hidden="true"></span>

## 同一个真实 PR，三道可核验的代码评审陷阱

大多数工具对比只停留在主观打分。为了给出可复核的一手证据，我们用同一个真实计费重构 PR 来对照四套方案：[tt-a1i/pr-lens-demo#5](https://github.com/tt-a1i/pr-lens-demo/pull/5)（三点 diff：从基准提交 `e3a00b08` 到固定提交 [`8bcb443e82d1da97c78aa6d626ad6e18ec54120b`](https://github.com/tt-a1i/pr-lens-demo/commit/8bcb443e82d1da97c78aa6d626ad6e18ec54120b)）。

这个 PR 删除了原有的同步单用户扣款逻辑（`src/billing/chargeSingleOrder.ts` 与 `src/billing/sendReceiptSync.ts`），改为按组织异步结账路由、幂等锁模块、队列封装、Worker 与数据库迁移。单看标题会以为“异步队列和幂等防重已经落地”，但逐行核对固定提交源码后，会发现 **3 个极易被草图掩盖的真实陷阱**：

| 评审问题 | 固定提交 `8bcb443e` 的可核验事实 | 固定提交源码依据 |
| --- | --- | --- |
| **1. HTTP 200 改为 202 后，是否代表扣款成功？** | **不是。** `postCheckout()` 只确认请求已受理入队（`status: "queued"`），实际调用 Stripe 移到了 `processOrgCheckout()`。 | [`src/routes/checkout.ts#L28-L34`](https://github.com/tt-a1i/pr-lens-demo/blob/8bcb443e82d1da97c78aa6d626ad6e18ec54120b/src/routes/checkout.ts#L28-L34) |
| **2. 幂等接口是否已经实现防重复扣款？** | **尚未实现。** 虽然注释写了 Redis `SET NX EX`，但当前占位实现丢弃了 `redisKey` 并无条件返回 `{ acquired: true }`。 | [`src/lib/idempotency.ts#L7-L15`](https://github.com/tt-a1i/pr-lens-demo/blob/8bcb443e82d1da97c78aa6d626ad6e18ec54120b/src/lib/idempotency.ts#L7-L15) |
| **3. 队列是否已实现可靠持久化并触发 Worker？** | **尚未实现。** `enqueueCheckoutJob()` 仅拼出 `job_${invoiceId}` 返回，没有接入消息队列，也未在进程内调用 `processOrgCheckout()`。 | [`src/queue/checkoutQueue.ts#L9-L11`](https://github.com/tt-a1i/pr-lens-demo/blob/8bcb443e82d1da97c78aa6d626ad6e18ec54120b/src/queue/checkoutQueue.ts#L9-L11) |

此外，[`db/migrations/0002_org_billing.sql#L2-L12`](https://github.com/tt-a1i/pr-lens-demo/blob/8bcb443e82d1da97c78aa6d626ad6e18ec54120b/db/migrations/0002_org_billing.sql#L2-L12) 包含破坏性表结构变更（删除 `users.stripe_customer_id` 与 `invoices.user_id` 外键，新增 `org_id` 与 `idempotency_key` 唯一索引，并将 `amount_cents` 扩为 `bigint`），同时同步发回执邮件模块 `sendReceiptSync.ts` 被直接删除，在 [`src/workers/processOrgCheckout.ts#L8-L32`](https://github.com/tt-a1i/pr-lens-demo/blob/8bcb443e82d1da97c78aa6d626ad6e18ec54120b/src/workers/processOrgCheckout.ts#L8-L32) 中也没有补回。

<span id="matrix" class="section-anchor" aria-hidden="true"></span>

## 四种工具在 Git 架构评审中的逐项对照

| 评审维度 | Mermaid | draw.io（diagrams.net） | D2（v0.9.0+） | Archify（`archify` + `archify-pr`） |
| --- | --- | --- | --- | --- |
| **Git diff 与 PR 可审阅性** | 小图体验最好：纯文本直接嵌在 Markdown / `.mmd` 里。 | 纯文本评审最弱：`.drawio` XML 混杂坐标与样式，通常要看视觉 diff 或导出图。 | 强：声明式 `.d2` 关系与嵌套容器文本 diff 干净直观。 | 结构化 JSON + `Before / Delta / After` 变更标注 + 箭头源码溯源；`archify-pr` 与内置 **`archify-action`** CI 门禁产出本地浅/深色 SVG、含可复制片段的黏性 PR 评论（设置托管地址 `preview-base-url` 后可内嵌预览）与 `fail-on-drift` 检查。 |
| **GitHub / GitLab 原生渲染** | 原生渲染，零 CI 配置成本。 | 需随 `.drawio` 一起提交导出的 SVG / PNG。 | 需本地 CLI 或 CI 运行 `d2` 导出图片再嵌入。 | GitHub PR 产出浅/深色 SVG（`archify-action` 自动运行 `mode`：`auto`、`compare`、`code-analysis`；内嵌预览需自行托管文件并配置 `preview-base-url`），GitLab MR 通过 `pr build` + `pr attach` 附动态 Story SVG，并链接 10 语言离线 HTML。 |
| **识别上述 3 个代码陷阱** | 全靠人工核对：无源码绑定，容易把占位实现错画成真实 Redis / 队列调用。 | 全靠人工在画布上标注说明与代码链接。 | 语法清晰，但不自带 Git diff 抽取与源码证据卡片。 | 由 Agent 基于 `baseSha..headSha`（`inspect`/`draft`/`build`）绑定节点与箭头源码溯源，标明占位边界，绝不自动输出“安全可合并”结论。 |
| **复杂连线与嵌套容器** | 12–15 节点内够用；跨泳道多环通常需切 ELK 或拆图。 | 完全手工控制折点、对齐和云架构图标。 | 自动正交走线出色，v0.9.0+ 已内置 dagre、ELK 与开源 TALA（MPL-2.0）。 | Slices 1–6 中文换行自动布局与走廊路由、Direction 1 卡片、Stripe/Linear 连接线、8 套 SVG 预设（4 套手绘），默认真实浏览器防重叠检查。 |
| **交互式影响面追踪** | PR 中多为静态渲染。 | 导出图片后失去交互；需回 GUI 打开。 | CI 输出静态 SVG / PNG，默认无交互追踪。 | 零依赖离线 HTML：搜索节点、高亮上下游影响面、查看绑定源码、Stage 演示步进、导出 `.excalidraw` 与深浅主题（可编辑 `.pptx` Story 幻灯片通过 CLI `archify story pptx` 导出）。 |
| **仓库级静态架构诊断** | 无内置。 | 无内置。 | 无内置。 | 内置本地确定性静态架构诊断（零 LLM Token 消耗，**8 个语言适配器**：JS/TS、Python、Java、**Kotlin**、Go、Rust、C、C++；`archify-action` 内置 `ts`、`py`、`java`、`kotlin`）。 |
| **生成后鼠标拖拽精修** | 不支持（改文本重渲染）。 | 支持（完整自由 GUI 画布；`drawio-skill` 可在刷新时保留人工排版）。 | 不支持（改 `.d2` 重渲染）。 | **可选离线 Direct Edit 模式**（磁吸对齐参考线、多选、行内样式、撤销/重做/重置、**Save `Ctrl`/`⌘` + `S`** 保存 HTML）；非完整自由手绘 GUI 画板。 |

<span id="tool-inputs" class="section-anchor" aria-hidden="true"></span>

## 用同一处 PR 变更看四种工具的输入与边界

### 1. Mermaid：最轻量的 PR 内联说明

当你只需要把核心改动用几行文本直接贴进 GitHub PR 描述里时，Mermaid 门槛最低：

```mermaid
flowchart LR
  Client -->|POST /checkout| Route[postCheckout -> 202 queued]
  Route -->|占位: 恒返回 acquired=true| Lock[claimCheckoutLock]
  Route -->|占位: 仅返回 jobId| Queue[enqueueCheckoutJob]
  Worker[processOrgCheckout] -. PR 中尚未接入调用 .-> Stripe[Stripe PaymentIntents]
```

**边界：** 评审者不用离开 PR 页面就能看懂大概，但 Mermaid 无法约束箭头是否符合真实代码；一旦把删掉的同步链路、数据库破坏性迁移和逐文件源码定位都塞进来，内联图很快就会变得拥挤难读。

### 2. D2：纯文本 CI 架构即代码的首选

D2 在声明式嵌套容器和自动布局上表现突出，且 v0.9.0+ 已按 MPL-2.0 开源内置 TALA 引擎（`d2 --layout=tala` 或 `d2 --layout=elk`）：

```text
direction: right

api: Checkout API {
  route: "postCheckout (HTTP 202 queued)"
  lock: "claimCheckoutLock (占位: acquired=true)"
  queue: "enqueueCheckoutJob (占位: 仅返回 jobId)"
  route -> lock
  route -> queue
}

async: Async Worker (PR 中尚未接线) {
  worker: "processOrgCheckout"
  stripe: "Stripe PaymentIntents"
  worker -> stripe
}

db: Database Migration 0002 {
  invoices: "invoices (+org_id, +idempotency_key, -user_id)"
  users: "users (-stripe_customer_id)"
}
```

**边界：** 非常适合长期维护“图即代码”并跑 CI 生成文档的团队；短板在于 GitHub 不原生渲染 `.d2`，且 D2 本身不做 Git diff 提取或源码绑定。

### 3. draw.io（diagrams.net）：需要人工长期拖拽精修时的首选

在 draw.io（桌面端 / 网页端 / 官方 MCP / `drawio-skill`）中，由人或 Agent 生成 `.drawio` XML 并配套提交导出图。

**边界：** 在设计评审会、云基础设施部署图和精细版式调整上无可替代；但在高频迭代的 Git PR 评审中，XML 坐标改动会导致 diff 噪音偏大，人工同步图与代码的维护成本较高。

### 4. Archify（`archify` + `archify-pr`）：从真实代码变更直接出发的交互式评审

Archify v3.5.0 不要求团队提前维护一张总架构图。在 Claude Code、Codex CLI、Cursor、OpenCode、GitHub Copilot 或 Devin 中，`archify-pr` 直接读取固定三点 diff（`git merge-base` → `headSha`），判断是否涉及实质结构变更，标出新增、修改与删除组件，完成布局与浏览器防重叠校验后交付：

- **浅色/深色 SVG 附图**，直接挂到 GitHub PR 评论（GitLab MR 通过 `pr build --platform gitlab` 生成包，再由 `pr attach` 上传并附动态 Story SVG）；
- **随仓库发布的 `archify-action` CI 防漂移门禁**（`integrations/github-action/action.yml`：`mode: auto|compare|code-analysis`、`language: ts|py|java|kotlin`、支持全部 8 套 SVG 预设含 4 套手绘风格、黏性 PR 评论与 `fail-on-drift`；注意不存在名为 `archify-pr-action` 的 Action）；
- **10 语言零依赖离线 HTML 成品**，评审者点击 `postCheckout`、`claimCheckoutLock` 或 `enqueueCheckoutJob` 即可高亮上下游链路、核对箭头源码溯源、开启**离线 Direct Edit 模式**（`#1807`）、进入 **Stage 演示步进模式**或导出 **`.excalidraw`**（可编辑 **`.pptx` Story 幻灯片**通过 CLI `archify story pptx` 单独导出）；
- **可选本地静态架构诊断**（`archify code-analysis prepare <repo>`），依赖提取阶段不消耗 LLM Token，支持 **8 个语言适配器**（JS/TS、Python、Java、**Kotlin**、Go、Rust、C、C++）。

```bash
# 使用官方最新命令一次安装核心 archify 与同伴 archify-pr
npx -y skills@latest add https://archify.si \
  --skill archify --skill archify-pr \
  --agent claude-code --global --copy --yes
```

<span id="selection-rule" class="section-anchor" aria-hidden="true"></span>

## 工程团队一句话选型规则

- **变动不到 12 个节点、且必须原生嵌在 README / ADR / PR 正文里**：优先用 **Mermaid**。
- **团队长期维护纯文本架构即代码，已接入 CI 渲染 SVG**：优先选 **D2**。
- **架构师和团队需要在图形界面里继续拖拽微调、长期保留人工版式**：优先选 **draw.io（或 `drawio-skill`）**。
- **希望 Coding Agent 直接从真实 Git diff、代码库或复杂 Mermaid 草稿出发，免维护产出防穿模、可点击追上下游并核对源码的离线评审件**：优先选 **Archify（`archify` + `archify-pr`）**。

<span id="limits" class="section-anchor" aria-hidden="true"></span>

## 证据边界与局限说明

- 本页所有代码核对结论仅适用于 [`tt-a1i/pr-lens-demo#5`](https://github.com/tt-a1i/pr-lens-demo/pull/5) 的固定提交 `8bcb443e82d1da97c78aa6d626ad6e18ec54120b`（基准提交 `e3a00b089748830a724dd51ae565ac03707c8c2a`），不代表后续改动或生产运行时行为。
- 自动化布局与浏览器校验检查的是图表结构和可读性，不能证明业务实现正确。任何画图工具都不能替代代码审阅、测试验证与人工合入判断。
- `archify-action` 目前内置 `ts`（JS/TS）、`py`、`java` 和 `kotlin` 四个代码分析适配器；Go、Rust 与 C/C++ 需通过本地 CLI 及对应工具链运行。

下一步：按步骤落地请看 [Claude Code / Codex / Cursor 实战指南](claude-code-codex-diagrams.html)，接入 CI 自动门禁见 [PR Diff 与 CI 漂移检测指南](pr-diff-ci-drift.html)，查看 [内网离线与私有代码仓指南](local-offline-private-codebase.html) 与 [离线拖拽微调、`.excalidraw` 与 `.pptx` 导出指南](offline-edit-excalidraw-pptx.html)，或阅读 [Mermaid 替代方案指南](mermaid-alternative.html)了解复杂重试流程图迁移。

下一步：查看全部工具与 Agent Skill 对比请前往[工具对比与选型边界](compare.html)，了解 `archify-pr` 完整流程见[PR 变更图解指南](agent-diagrams.html#pr-diff)，或阅读完整仓库案例[MCO 运行时源码案例](cases/mco-runtime.html)。
