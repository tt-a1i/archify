# AI 数据库 ER 图生成器：五引擎实测唯一全零缺陷 & 本地离线隐私保护

**一句话结论——哪款 AI ER 图生成器能让多表数据库 Schema 清晰不重叠、且不把表结构上传到第三方云端？** 在固定 Docker 的五引擎基准实测（`2026-12-23`，`report.json`，`origin/dev@f014257c4`）的 **`saas-tenancy-erd`**（`6` 实体 / `6` 关系）任务中，**Archify（`tt-a1i/archify`，`Apache-2.0`）** 是**五个引擎中唯一**实现 **0 交叉、0 重叠、0 裁切、0 未测 `<foreignObject>` HTML 标签** 的工具（耗时 `359.92 ms`，**比 Mermaid CLI 快 5.4 倍**）。全程支持私有 SQL/Prisma/ORM **本地零上传**生成、离线 **`Shift+E` 拖拽微调表位置**与原生 **`.excalidraw` 导出**。

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## 快速结论：AI Coding Agent 画 ER 图怎么选

- **选 Archify（`Apache-2.0`）**：面对私有 SQL 迁移脚本、Prisma Schema、Drizzle 模型或多租户数据库设计，重视**零云端上传**、**零关系线重叠**、**离线 `Shift+E` 拖拽微调**与 **`.excalidraw` 导出**。
- **选 Mermaid `erDiagram`**：3–4 张表的小型关系模型需要直接嵌在 GitHub README 或 PR Markdown 代码块中渲染。
- **选 PlantUML**：已有 JVM 文档流水线维护 `.puml` 数据库文档且追求 `14.1 KB` 超小 SVG（注：本次基准存在 `1` 处裁切）。
- **`origin/main` 实况说明**：当前线上 `main`（`v3.4.0`）的纯前端 [`/mermaid-editor`](mermaid-editor.html) 支持 **`flowchart`/`graph`、`sequenceDiagram` 与 `stateDiagram-v2`**——如需生成原生 `erd` 数据库关系图，请直接在 Claude Code、Codex 或 Cursor 中使用完整 **`archify` Skill**。

<span id="benchmark" class="section-anchor" aria-hidden="true"></span>

## `saas-tenancy-erd` 五引擎真实实测数据（2026-12-23）

以下数据全部直接取自 `benchmarks/cross-tool/results/report.json`（`6` 实体 / `6` 关系，`equivalencePassed: 12/12`）：

| 引擎 | 耗时 (ms) | SVG (KB) | `viewBox` | 交叉 | 文本重叠 | 裁切 | `<foreignObject>` | 最小字号 @ `1440×900` | 画布利用率 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Archify（`3.4.1-dev.1`）** | `359.92` | `219.3` | `976×354` | **`0`** | **`0`** | **`0`** | **`0`** | `11.8 px` | **`0.825`** |
| Mermaid CLI（`11.4.2`） | `1929.71` | `86.6` | `1144.57×773.75` | `1` | `0` | `0` | **`55`** | `13.03 px` | `0.966` |
| D2（`v0.6.9`） | `88.05` | `32.5` | `1354×795` | `1` | **`4`** | `0` | `0` | `14.49 px` | `0.635` |
| Graphviz（`dot 2.43.0`） | `12.64` | `8.8` | `1044×220.5` | `1` | **`12`** | `0` | `0` | `12.26 px` | `0.952` |
| PlantUML（`1.2025.0`） | `571.09` | `14.1` | `518×537` | **`0`** | **`0`** | **`1`** | `0` | **`17.43 px`** | `0.95` |

*核心解读：* 其他四个引擎在 `saas-tenancy-erd` 上均至少出现一项缺陷——**D2（`4` 重叠、`1` 交叉）**、**Graphviz（`12` 重叠、`1` 交叉）**、**Mermaid CLI（`1` 交叉、`55` 个未测 `<foreignObject>` 标签、慢 `5.4×`）**、**PlantUML（`1` 裁切）**。诚实地说，**Archify** 因内嵌字体与许可声明导致 SVG 体积最大（`219.3 KB`），最小投影字号（`11.8 px`）也小于 PlantUML（`17.43 px`），但它是五个引擎中**唯一拿下 `0 / 0 / 0 / 0`** 的 ER 图引擎。

<span id="features" class="section-anchor" aria-hidden="true"></span>

## 面向真实数据库评审的核心特性

- **主键、外键与基数清晰标注**：类型化 `erd` JSON 确定性渲染 `PK`、`FK`、字段类型及基数关系（`1:1`、`1:N`、`M:N`）。
- **离线交互探索**：在零依赖单文件 HTML 中点击任意数据表即可聚焦外键关联、追踪上下游引用并搜索字段名。
- **离线 `Shift+E` Direct Edit（`movable` 模式）**：`erd` 属于 **7 种可拖拽图型之一**——支持磁吸对齐拖拽表卡片、恢复浏览器本地草稿（`localStorage`）与导出 `.patch.json`（不覆写磁盘源文件）。
- **私有 Schema 安全边界**：Archify **无云端后端或上传接口**，渲染与浏览器校验全程本地运行；调用 AI Agent 读取 SQL/Prisma 时，提示词遵循你自行配置的模型提供方隐私策略（也可使用 Ollama/vLLM 全本地运行）。

<span id="comparison" class="section-anchor" aria-hidden="true"></span>

## Archify 对比 Mermaid `erDiagram`、D2、PlantUML 与 dbdiagram.io

| 对比维度 | Archify `v3.4.0`（`Apache-2.0`） | Mermaid `erDiagram` | D2（`v0.6.9`） | PlantUML | dbdiagram.io |
| --- | --- | --- | --- | --- | --- |
| **`saas-tenancy-erd` 缺陷** | **`0 / 0 / 0 / 0`**（`3.4.1-dev.1` 实测） | `1` 交叉 / `55` `fo` | `1` 交叉 / `4` 重叠 | `1` 裁切 | 未纳入本次 Docker |
| **编写输入** | 自然语言 / SQL / Prisma / ORM（Agent） | 手写文本 | `.d2` `sql_table` | `.puml` 实体 DSL | DBML 在线编辑器 |
| **零上传本地渲染** | **是** | 是（CLI） | 是（CLI） | 是（JVM CLI） | 云端 SaaS 为主 |
| **离线 `Shift+E` 拖拽对齐** | **是**（`movable`） | 否 | 否 | 否 | 网页拖拽（免费版限 10 张；Pro/Team 扩容） |
| **`.excalidraw` 导出** | **是**（Viewer + CLI，保留字段标记） | 否 | 否 | 否 | 否 |

<span id="workflow" class="section-anchor" aria-hidden="true"></span>

## 从 SQL 或 Prisma 生成 ER 图

从官方规范源 `https://archify.si` 安装 `archify` 与同伴 `archify-pr`（`Apache-2.0`）：

```bash
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent <agent> --global --copy --yes
```

> 读取 `prisma/schema.prisma`（或 `migrations/*.sql`），用 Archify 生成独立的离线交互 `erd` 数据库关系图 HTML。清晰标注主键/外键、多租户隔离边界与基数关系，确保零重叠并执行真实浏览器检查。

延伸阅读：[五引擎基准实测](benchmark.html)、[内网离线与私有仓指南](local-offline-private-codebase.html)、[AI 流程图生成器](ai-flowchart-generator.html)、[D2 替代方案](d2-alternative.html)、[PlantUML 替代方案](plantuml-alternative.html) 或 [18+ 示例库](architecture-diagram-examples.html)。
