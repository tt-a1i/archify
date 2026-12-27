# PR Diff 自动生成架构图与 CI 防漂移门禁（`archify-action`）

**先说结论——怎么在 CI 里把 GitHub PR 代码变更自动转成架构图并拦截架构漂移？** 直接使用 **`tt-a1i/archify`** 官方内置的 **`archify-action`**（[`integrations/github-action/action.yml`](https://github.com/tt-a1i/archify/blob/main/integrations/github-action/action.yml)，严格 **`Apache-2.0`**）。它仅依赖 Git、Bash 与 Node.js 20/22——无需 `npm install`、浏览器、GitHub CLI 或任何云端服务——可直接从源码提取依赖（`ts`、`py`、`java`、`kotlin`），并在仓库存在 `*.architecture.json` 时同步比对架构变更。针对 **GitLab MR**，配合安装同伴 Skill `archify-pr`（`pr build --platform gitlab` + `pr attach`）即可生成动态 Story SVG 演练图。

*官方归属澄清：* 官方**不存在**名为 `archify-pr-action` 的仓库（第三方 `arvindand/archify-pr-action` 与官方 `tt-a1i/archify` 无关）。官方 CI 防漂移能力内置在 `integrations/github-action/action.yml`，支持直接从源码运行 **`code-analysis`**——**无需**手工维护架构 JSON 就能做依赖漂移检测。

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## 官方 PR / MR 双通道协作方式

- **自动化 CI 门禁（GitHub Actions `archify-action`）：** 在每次 `pull_request` 上确定性运行（支持 `mode: code-analysis`、`compare` 或 `auto`）。纯源码 `code-analysis` 产出建议型 `comment.md` 与 `receipt.json`（没有受跟踪的 JSON 图时**不会**生成可视化图表）。当仓库中的受跟踪 `*.architecture.json` 在本次 PR 中发生变更（或显式传入 `diagram-path` / `base-diagram` / `head-diagram`）时，`compare` 与 `auto` 会额外产出独立 `delta.html`（`Before / Delta / After` 三态对比）与浅/深色 SVG，并支持可选 `fail-on-drift` 门禁。
- **交互式变更演练（`archify-pr` Skill，覆盖 GitHub 与 GitLab）：** 通过 `npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent <agent> --global --copy --yes` 随核心 `archify` 一并安装。在三点 diff 上标出 `added` / `modified` / `removed` 并保留一跳上下文，**绝不**输出 `SAFE`、`LOW RISK` 或 `MERGEABLE` 结论。

真实 PR 四方实测案例可阅读 [Git 架构评审对比（`tt-a1i/pr-lens-demo#5`）](cases/git-architecture-review.html)。

<span id="github-action" class="section-anchor" aria-hidden="true"></span>

## 三套如实区分的 `archify-action` 快速上手

请根据仓库是否已维护 `*.architecture.json` 选择对应配置（保存到 `.github/workflows/architecture-drift.yml`，生产环境建议将 `@main` 固定为已审阅的完整 commit SHA）。**纯源码运行在没有受跟踪 JSON 图表时不会生成 `delta.html` 或 SVG 图片。**

### 1. 纯源码漂移分析（最低摩擦，建议模式）

适用于尚未维护任何 `*.architecture.json` 的仓库：直接从源码提取依赖与复杂度变化，仅输出 `comment.md` + `receipt.json`（**无可视化图表**）：

```yaml
name: Source architecture drift (advisory)
on: pull_request

permissions:
  contents: read
  pull-requests: write

jobs:
  archify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: actions/setup-node@v6
        with:
          node-version: 22
          package-manager-cache: false
      - id: archify
        uses: tt-a1i/archify/integrations/github-action@main
        with:
          mode: code-analysis
          analysis-path: .
          language: ts            # 当前内置：ts、py、java 或 kotlin
          fail-on-drift: 'false'  # 建议先观测，稳定后再改为 'true'
          comment-pr: 'true'
          comment-id: architecture-source
          github-token: ${{ github.token }}
      - uses: actions/upload-artifact@v4
        if: always() && steps.archify.outputs.receipt-json != ''
        with:
          name: architecture-source-report
          path: .archify-action/
          include-hidden-files: true
```

### 2. 架构图对比（产出可视化 `delta.html` 与浅/深色 SVG）

适用于仓库已提交受跟踪架构图（如 `docs/architecture.architecture.json`）的场景。`mode: compare` 下**不要**设置 `analysis-path`：

```yaml
name: Architecture comparison (visual delta + SVGs)
on: pull_request

permissions:
  contents: read
  pull-requests: write

jobs:
  archify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: actions/setup-node@v6
        with:
          node-version: 22
          package-manager-cache: false
      - id: archify
        uses: tt-a1i/archify/integrations/github-action@main
        with:
          mode: compare
          diagram-path: docs/architecture.architecture.json
          preset: classic         # 支持全部 8 套 SVG 预设
          theme: both             # light、dark 或 both
          fail-on-drift: 'false'  # 可选严格门禁
          comment-pr: 'true'
          comment-id: architecture-diagram
          github-token: ${{ github.token }}
          # preview-base-url: https://your-hosted-previews.example/archify/
      - uses: actions/upload-artifact@v4
        if: always() && steps.archify.outputs.receipt-json != ''
        with:
          name: architecture-compare
          path: .archify-action/
          include-hidden-files: true
```

在 base 与 head 快照均存在时产出 `delta.html`（`Before / Delta / After`）、浅/深色 head SVG、`comment.md` 与 `receipt.json`。若 PR 为新增图表（无 base 快照），则产出 SVG 但无 `delta.html`；若 PR 删除图表（无 head 快照），则两者均不产出。

### 3. 联合校验（源码分析 + 受跟踪 JSON，可选严格门禁）

在 `mode: auto` 下同时启用两类检查：源码漂移产出 `comment.md` 与 `receipt.json`；受跟踪 `*.architecture.json` 变更时额外产出 `delta.html` 与浅/深色 SVG：

```yaml
name: Architecture diff & drift guard
on: pull_request

permissions:
  contents: read
  pull-requests: write    # 创建或更新黏性 PR 评论必需

concurrency:
  group: architecture-diff-${{ github.event.pull_request.number }}
  cancel-in-progress: true

jobs:
  archify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
        with:
          fetch-depth: 0          # 必需：确保 base 与 head 提交都在本地
          persist-credentials: false
      - uses: actions/setup-node@v6
        with:
          node-version: 22
          package-manager-cache: false
      - id: archify
        uses: tt-a1i/archify/integrations/github-action@main
        with:
          mode: auto              # auto、compare 或 code-analysis
          analysis-path: .        # auto 模式下启用源码检测必需（若改为 mode: compare 必须移除此行）
          diagram-path: docs/architecture.architecture.json # 留空则自动发现变更的 *.architecture.json
          language: ts            # 当前内置：ts、py、java 或 kotlin
          preset: classic         # 支持全部 8 套 SVG 预设
          theme: both             # light、dark 或 both
          fail-on-drift: 'true'   # 可选：出现回归、新增告警/错误或未声明依赖时失败
          comment-pr: 'true'      # 按 comment-id 维护黏性 PR 评论
          comment-id: architecture
          github-token: ${{ github.token }} # 留空则为 dry run（不发布评论）
          # preview-base-url: https://your-hosted-previews.example/archify/
      - uses: actions/upload-artifact@v4
        if: always() && steps.archify.outputs.receipt-json != ''
        with:
          name: architecture-diff
          path: .archify-action/
          include-hidden-files: true
```

### 避免踩坑的三个关键契约细节

1. **`mode: auto` 务必配置 `analysis-path: .`（或 `src`），`mode: compare` 必须移除：** 如果在 `mode: auto` 下省略 `analysis-path`，且 PR 只修改源码（没有受跟踪的 `*.architecture.json`），Action 会输出 **`drift-status=skipped`** 并以退出码 **`0`** 通过，即使开启了 `fail-on-drift: 'true'` 也不会阻断。相反，若切换为 `mode: compare`，必须删掉 `analysis-path`——否则 Action 会直接报错 `Use auto mode to combine compare with analysis-path.`。若无需维护 JSON 图表而只想拦截源码漂移，请在 `mode: auto` 下加上 `analysis-path: .`，或直接改用 `mode: code-analysis`（其 `analysis-path` 默认为 `.`）。
2. **黏性 PR 评论必须同时提供 `github-token` 与 `pull-requests: write`：** 只写 `comment-pr: 'true'` 而不传 `github-token: ${{ github.token }}` 会进入 **dry-run 模式**，不会发评论。请同时声明 `permissions: contents: read` 与 `pull-requests: write`，便于 `github-actions[bot]` 安全更新 `<!-- archify-action-report:<id> -->` 评论。
3. **评论内联 SVG 预览需要配置 `preview-base-url`：** GitHub 无法渲染工作流 ZIP 产物内的图片。如需在黏性评论中直接显示 SVG，请将 `artifact-dir`（默认 `.archify-action`）生成的 SVG 托管至公开 HTTPS 目录，并将该 URL 填入 `preview-base-url`（不含凭证、查询串与 fragment）。Action 本身绝不会向任何外部服务上传图片。

<span id="language-matrix" class="section-anchor" aria-hidden="true"></span>

## 语言支持边界：`archify-action` vs 本地 CLI

| 运行环境 | 支持语言 | 前置条件与说明 |
| --- | --- | --- |
| **`archify-action`（CI）** | `ts`（JS/TS）、`py`、`java`、`kotlin` | 随 Action 直接内置；无需额外编译器、JDK 或 `kotlinc`。 |
| **本地 CLI（`archify code-analysis prepare`）** | `ts`、`py`、`java`、`kotlin`、`go`、`rust`、`c`、`cpp` | `ts`/`py`/`java`/`kotlin` 仅需 Node.js；`go`、`rust`、`c`、`cpp` 需各自本地工具链。 |

### 什么情况触发 `drift-status=drift` vs `clean`

- **触发 `drift`：** 删除组件/连线/边界、改动连线端点、丢失提交溯源、校验不完整、新增或升级的静态分析告警/错误、以及新增未声明的组件依赖（在 JS/TS 下配合 `diagram-path`）。
- **保持 `clean`：** 纯布局移动或走线重排、仅格式化改动、以及未变化的既有告警（双提交使用完全一致的规则）。
- **本地离线预演：** 可先运行 `node integrations/github-action/run.mjs --dry-run --base-diagram ... --head-diagram ...` 验证输出。

<span id="gitlab-mr" class="section-anchor" aria-hidden="true"></span>

## GitLab MR 动态 Story SVG（`archify-pr`）

面向 GitLab 合并请求时，请显式指定 **`--platform gitlab`**，让 `archify-pr` 生成选定主题的单个动态 **Story SVG**，并先执行 `--dry-run` 预览后再附着：

```bash
# 为 GitLab MR 构建动态 Story SVG 包
node <archify-pr-root>/bin/archify-pr.mjs pr build <pr-pack.json> \
  --out-dir <out> --repo-root <repo> --platform gitlab --json

# 正式发布前先执行安全 dry-run 预览
node <archify-pr-root>/bin/archify-pr.mjs pr attach <gitlab-mr-url> \
  --manifest <out>/pr-pack.receipt.json --dry-run --json
```

核对目标 MR 区块或评论预览无误后，再移除 `--dry-run` 发布。面向 GitHub PR 使用 Agent Skill 时去掉 `--platform gitlab`，即可输出浅/深双色 SVG。

<span id="comparison" class="section-anchor" aria-hidden="true"></span>

## PR 架构变更与 CI 防漂移工具对比

| 工具 | 免手工 JSON 源码漂移检测 | GitHub PR 输出 | GitLab MR 支持 | 离线三态 HTML | 与官方 Archify 关系 |
| --- | --- | --- | --- | --- | --- |
| **`archify-action` + `archify-pr`（`tt-a1i/archify`）** | 支持——CI 内置 `ts`、`py`、`java`、`kotlin`（本地 8 语言） | 黏性评论 + `receipt.json`；受跟踪 JSON 变更或指定 `diagram-path` 时生成 `delta.html` 与 SVG（`preview-base-url`） | 支持——`pr build --platform gitlab` 动态 Story SVG | 支持——`delta.html`（base 与 head 快照均存在时产出） | **官方内置（`Apache-2.0`）** |
| **`arvindand/archify-pr-action`** | 独立第三方仓库 | 第三方 GitHub Action | 不适用 | 不适用 | **非官方 Archify** |
| **PR Lens / ArchiLens** | 自动化 PR 分析 | PR 摘要/图解 | 视工具而定 | 视工具而定 | 独立工具 |
| **Eraserbot（Eraser.io）** | 云端 SaaS PR 机器人 | 托管评论与链接 | 视托管集成 | 仅云端托管 | 闭源 SaaS |
| **Structurizr PR Action** | 需维护 DSL 模型 | 渲染 C4 图片 | 需自行编写脚本 | 静态图片 | DSL 优先 |

<span id="troubleshooting" class="section-anchor" aria-hidden="true"></span>

## CI 常见问题速查

| 现象 | 处理方式 |
| --- | --- |
| 仅改源码的 PR 返回 `drift-status=skipped` | 在 `mode: auto` 下补上 `analysis-path: .`（或 `src`），或切换 `mode: code-analysis`。 |
| 黏性评论没有自动发布 | 确认同时配置 `github-token: ${{ github.token }}` 与 `permissions: pull-requests: write`（且为同仓 `pull_request` 事件）。 |
| PR 评论里不显示内联 SVG 图片 | 将 `.archify-action/*.svg` 托管到公开 HTTPS 目录并设置 `preview-base-url`。 |
| Action 报不支持 `go` / `rust` / `c` / `cpp` | `archify-action` 当前仅内置 `ts`、`py`、`java`、`kotlin`；其余语言请用本地 CLI `code-analysis prepare`。 |
| 工作流引用 `archify-pr-action` | 改用 `tt-a1i/archify/integrations/github-action@main`（不存在官方 `archify-pr-action`）。 |

延伸阅读：[Git 架构评审四方实测（`pr-lens-demo#5`）](cases/git-architecture-review.html)、[Claude Code / Codex / Cursor 实战指南](claude-code-codex-diagrams.html)，以及 [内网离线与私有代码仓指南](local-offline-private-codebase.html)。
