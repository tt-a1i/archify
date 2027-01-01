# C4 架构图替代方案：Archify 对比 Structurizr、LikeC4 与 IcePanel

**一句话结论——该选 Archify（`tt-a1i/archify`，`Apache-2.0`）还是专用 C4 工具（`Structurizr DSL`、`LikeC4`、`C4-PlantUML`、`IcePanel`）？** 如果团队长期维护严格的**四级 C4 模型**（Context → Container → Component → Code）与单一类型化工作区，**Structurizr**、**LikeC4** 或 **IcePanel** 更合适——Archify **没有**原生 C4 元模型或自动四级缩放编译器。如果你希望 AI Coding Agent **直接从代码库按需生成带源码溯源的架构图**、**零 DSL 维护成本**、用 **`drilldowns` 链接多层离线 HTML**、支持 **`Shift+E` 离线微调**、**8 语言本地静态分析**与 **`archify-action` PR 防漂移门禁**，选 **Archify**。

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## 快速结论：长期 C4 模型 vs 按需 Agent 架构图

- **继续选 Structurizr DSL / LikeC4 / C4-PlantUML**：企业架构组由同一份 `.dsl` 或 `.c4` 源文件编译多张同步视图（上下文、容器、组件、部署）并在 Git CI 中强约束模型一致性。
- **继续选 IcePanel**：架构师与产品团队需要**云端托管协作工作区**、RBAC 权限、版本化对象与多人实时批注。
- **选 Archify（`Apache-2.0`）**：没人愿意长期手工维护 C4 DSL；希望在 Claude Code、Codex 或 Cursor 中直接从代码库或设计文档生成**可离线交互 HTML**，带固定提交 **`file:line` 证据**、多层 **`href`/`drilldowns`** 跳转、**`.excalidraw` 与 CLI `.pptx` 导出**以及 **PR 防漂移 CI**。

<span id="comparison" class="section-anchor" aria-hidden="true"></span>

## 能力对照：Archify 对比主流 C4 工具

| 对比维度 | Archify `v3.5.0`（`Apache-2.0`） | Structurizr DSL | LikeC4 | C4-PlantUML | IcePanel |
| --- | --- | --- | --- | --- | --- |
| **原生四级 C4 元模型** | 否（`architecture` + `drilldowns`） | **是** | **是** | 宏模板（无工作区模型） | **是** |
| **主要编写方式** | AI Coding Agent + 类型化 JSON | 手写 `.dsl` | 手写 `.c4` DSL | PlantUML 文本宏 | 云端拖拽 GUI |
| **本地零上传静态分析** | **是**（8 语言含 Kotlin） | 无内置 | 无内置 | 无内置 | 云端工作区 |
| **运行时依赖** | **Node.js（免 JVM）** | Java / JVM 或 CLI | Node.js | Java / JVM + Graphviz | SaaS 浏览器 |
| **生成后人工微调** | 离线 **`Shift+E` Direct Edit**（**Save `Ctrl`/`⌘` + `S`** 保存 HTML） | 改 DSL 重渲染 | 改 `.c4` 实时预览 | 改 `.puml` 重渲染 | 托管实时画布 |
| **离线交互 HTML** | **是**（搜索、聚焦、上下游追踪、路径） | 静态导出 / Lite UI | 交互式 Web 构建 | 静态 SVG / PNG | 托管 Web 应用 |
| **PR diff 与 CI 门禁** | **`archify-action`**（`ts`/`py`/`java`/`kotlin`）+ GitLab MR | 自定义 CI / Action | 自定义 CI 构建 | 静态图 diff | SaaS 同步 |
| **`.excalidraw` / `.pptx` 导出** | **`.excalidraw`** + **CLI `.pptx`** | 否 | 否 | 否 | PNG / SVG / PDF |

*（隐私边界：Archify 无云端后端，静态代码分析完全在本地离线执行；调用 AI Coding Agent 时，提示词发往你自行配置的模型提供方并遵循其隐私策略。）*

<span id="benchmark" class="section-anchor" aria-hidden="true"></span>

## 架构图型基准实测（2026-12-23 Docker）

需要坦诚说明：我们的 5 引擎 Docker 实测（`benchmarks/cross-tool/results/report.json`，`origin/dev@f014257c4`）**未直接纳入** Structurizr、LikeC4 或 IcePanel；下表展示**实测的 `architecture` 任务**中 **Archify** 与 **Mermaid CLI**、**D2**、**Graphviz** 及 **PlantUML**（C4-PlantUML 底层引擎）的真实数据：

| 任务（`architecture`） | 引擎 | 耗时 (ms) | SVG (KB) | `viewBox` | 交叉 / 重叠 / 裁切 / `foreignObject` | 最小字号 @ `1440×900` | 画布利用率 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `k8s-ingress-path`（`7n/7e`） | **Archify（`3.4.1-dev.1`）** | `737.79` | `201.5` | `789×408` | **0 / 0 / 0 / 0** | **`16.22 px`** | `0.764` |
| `k8s-ingress-path`（`7n/7e`） | Mermaid CLI（`11.4.2`） | `1903.75` | `20` | `1629.59×178` | 0 / 0 / 0 / **7** | `11 px` | `0.932` |
| `k8s-ingress-path`（`7n/7e`） | D2（`v0.6.9`） | `84.61` | `24.7` | `2011×397` | 0 / 0 / 0 / 0 | `10.18 px` | `0.444` |
| `k8s-ingress-path`（`7n/7e`） | Graphviz（`2.43.0`） | `12.6` | `6.2` | `1118×98` | 0 / 0 / 0 / 0 | `11.45 px` | `0.912` |
| `k8s-ingress-path`（`7n/7e`） | PlantUML（`1.2025.0`） | `495.11` | `6.7` | `1314×180` | 0 / 0 / 0 / 0 | `12.66 px` | `0.873` |
| `microservice-incident-escalation`（`8n/10e`） | **Archify（`3.4.1-dev.1`）** | `1871.04` | `207.5` | `474×984` | **0 / 0 / 0 / 0** | `7.32 px` | `0.813` |
| `microservice-incident-escalation`（`8n/10e`） | Mermaid CLI（`11.4.2`） | `1936.18` | `25.2` | `2297.51×212.5` | **1** / 0 / **1** / **8** | `7.8 px` | `0.956` |
| `microservice-incident-escalation`（`8n/10e`） | D2（`v0.6.9`） | `110.35` | `26.4` | `2970×423` | **1** / 0 / 0 / 0 | `6.9 px` | `0.486` |
| `microservice-incident-escalation`（`8n/10e`） | Graphviz（`2.43.0`） | `12.44` | `8.4` | `1583×114` | 0 / 0 / 0 / 0 | `8.09 px` | `0.929` |
| `microservice-incident-escalation`（`8n/10e`） | PlantUML（`1.2025.0`） | `539.35` | `9.1` | `1863×216` | 0 / 0 / 0 / 0 | `8.93 px` | `0.91` |

*诚实标注：* 在 `microservice-incident-escalation` 上，Archify 实现了 **0/0/0/0** 缺陷，但耗时 **`1871.04 ms`** 且输出为偏窄竖图（`474×984`），最小投影字号为 `7.32 px`——纯速度与紧凑度仍落后于 PlantUML（`539.35 ms`、`9.1 KB`、`8.93 px`）和 Graphviz（`12.44 ms`、`8.4 KB`、`8.09 px`）。

<span id="drilldowns" class="section-anchor" aria-hidden="true"></span>

## 如何用 Archify `drilldowns` 表达多层系统视图

Archify 不强求单一臃肿的 C4 工作区，而是用**相互链接的独立离线 HTML 成品**表达 Context → Container → Component 分层视角：

1. **总览图（`system-context.architecture.html`）**：绘制核心角色、外部系统与信任边界，为子系统节点设置 `href` 或 `drilldowns` 指向同目录详情 HTML。
2. **下钻详情图（`checkout-container.architecture.html`、`payments-component.architecture.html`）**：通过 `meta.parentHref`（或 `?from=`）提供一键返回父图导航，纯离线可用、无需任何后端服务。
3. **证据与防漂移门禁**：本地运行 `archify code-analysis prepare <repo> --out <dir>` 附加静态依赖诊断（8 语言含 Kotlin）；在 CI 中配置 **`archify-action`**（`analysis-path: .`、`fail-on-drift`），当前支持 `ts`、`py`、`java` 与 `kotlin`。

<span id="when-c4-wins" class="section-anchor" aria-hidden="true"></span>

## 什么时候仍应选 Structurizr、LikeC4 或 IcePanel

- **严格 C4 治理与单一事实源**：需要用一份类型化模型在几十张 Context/Container/Component/Deployment 视图间强制保持 ID 一致时，选 **Structurizr DSL** 或 **LikeC4**。
- **企业级云端多人协作**：需要托管式多人编辑、RBAC 权限和评论串时，选 **IcePanel**。
- **已有 PlantUML / JVM 文档链**：团队已在 Confluence、AsciiDoc 或 IntelliJ 中维护 `.puml` 时，继续用 **C4-PlantUML**。

<span id="workflow" class="section-anchor" aria-hidden="true"></span>

## 用 Archify 按需生成多层架构图

从官方规范源 `https://archify.si` 安装 `archify` 与同伴 `archify-pr`（`Apache-2.0`）：

```bash
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent <agent> --global --copy --yes
```

> 扫描当前仓库并用 Archify 生成两层离线交互架构图：顶层总览通过 `drilldowns` 跳转到核心服务详情图，详情图设置 `meta.parentHref` 支持返回。附固定提交 `file:line` 源码引用并执行真实浏览器检查。

延伸阅读：[本地代码库架构图](codebase-architecture-diagram.html)、[五引擎基准实测](benchmark.html)、[PlantUML 替代方案](plantuml-alternative.html)、[D2 替代方案](d2-alternative.html)、[diagram-design 替代方案](diagram-design-alternative.html)、[PR Diff 与 CI 门禁](pr-diff-ci-drift.html) 或 [21+ 架构图示例库](architecture-diagram-examples.html)。
