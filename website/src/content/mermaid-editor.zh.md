## 为什么这不是又一个“Dagre 换皮”

市面上大多数 Mermaid 在线编辑器底层仍调用 `mermaid.js` + Dagre，只是把方框配色换了样；一旦流程超过十来个节点或出现重试回边，依然会连线交叉、标签打架。

本工具走的是本质不同的路径：由零依赖纯 JavaScript 解析器将 Mermaid 子集直接转为 **Archify 类型化 JSON IR**，再在你的浏览器里调用 **Archify 原生确定性布局与布线引擎**计算泳道、正交拐弯、回边外圈通道与标签避让。**全程纯前端本地运算，不上传任何代码或图表数据到服务器。**

## 浏览器端支持的 Mermaid 语法

| Mermaid 图型 | Archify 原生引擎 | 已支持语法 |
| --- | --- | --- |
| `flowchart` / `graph`（`LR`、`RL`、`TD`、`TB`、`BT`） | `workflow`（`layout.mode: "auto"`） | `subgraph ... end`（泳道）、节点形状 `[]`、`()`、`([])`、`[[]]`、`[()]`、`{}`、`{{}}`、`(())`、`>]`、连线 `-->`、`-.->`、`==>`、`-- label -->`、`-->\|label\|`、链式写法、`A & B --> C`、`%%` 注释 |
| `sequenceDiagram` | `sequence` | `participant` / `actor`、`as` 别名、`->>`、`-->>`、`->`、`-->`、`-x`、`+`/`-` 激活条、`alt`/`else`/`opt`/`loop`/`par`/`critical`/`break` 分段、`title`、`%%` 注释 |
| `stateDiagram-v2` / `stateDiagram` | `lifecycle` | `[*]` 起止节点、`state "标签" as id`、`A --> B : label`、状态说明 `id : note`、自动主路径步骤编号、`%%` 注释 |
| `erDiagram` | `erd` | 实体属性块（`PK`、`FK`、`UK`、参数化类型）、鸦脚基数（`\|\|`、`\|o`、`o\|`、`}\|`、`\|{`、`}o`、`o{`）、标识关系 `--` 与非标识虚线关系 `..`、自动外键 `references` 推断、`%%` 注释 |
| `classDiagram` | `class` | 构造型（`<<interface>>`、`<<abstract>>`、`<<enum>>`、`<<record>>`）、可见性（`+`/`-`/`#`/`~`）、静态 `$` / 抽象 `*` 成员、继承 `<\|--`、实现 `<\|..`、组合 `*--`、聚合 `o--`、关联 `-->`、依赖 `..>`、`%%` 注释 |
| `timeline` | `timeline` | `title`、`section` 泳道、`YYYY-MM-DD` 纯日期里程碑与 ISO 时间戳、粗粒度周期（`YYYY`、`YYYY-MM`、`Q1 2026`、`Jan 2026`）、`: event` 续行与自动事件语义配色 |

暂不支持的 Mermaid 图型（如 `gantt`、`pie`、`mindmap`、`gitGraph`、`journey`、`C4`）会直接给出明确提示，说明浏览器端支持范围以及如何切换到完整 10 图型 Archify Agent Skill。样式指令（`classDef`、`style`、`linkStyle`）会被安全忽略并给出提示，改由 Archify 的确定性预设统一控制。

## 浏览器编辑器 vs 完整 Archify Agent Skill

| 能力维度 | 浏览器 `/zh/mermaid-editor` | 完整 Archify Agent Skill（Apache-2.0） |
| --- | --- | --- |
| 免安装、100% 本地浏览器运行 | 支持 | 通过 Claude Code、Codex、Cursor 或 OpenCode 在本地 Node.js 运行 |
| 支持图型 | 6 种（`workflow`、`sequence`、`lifecycle`、`erd`、`class`、`timeline`） | 全部 10 种原生图型（架构、工作流、时序、数据流、状态机、ER、类图、树图、时间线、瀑布图） |
| 视觉预设 | 全部 8 套（4 套工程风 + 4 套手绘风） | 全部 8 套预设 + 10 套内置 Viewer 语言包 |
| 导出格式 | 离线可编辑 `.html`（`Shift+E`）、独立 `.svg`、`.excalidraw`、Archify JSON IR | 离线交互 HTML、`.svg`、`.excalidraw`、仅 CLI 可编辑 `.pptx` Story 演示稿与 Story 视频 |
| 源码级架构诊断与 PR Diff | 不包含 | 8 语言零 Token 静态代码分析与 `archify-action` CI 防漂移门禁 |
| 离线 `Shift+E` Direct Edit | 浏览器内置（`workflow`/`lifecycle` 支持 `movable` 拖拽；`sequence` 为 `labels` 模式锁定列） | 内置于每份生成的独立 HTML 与作品集演示中：7 种图型支持 `movable` 磁吸拖拽；`sequence`/`timeline`/`waterfall` 保持 `labels` 锁定坐标；**Done** 保留当前修改且不覆写源文件，支持恢复本地草稿与导出 `.patch.json` |

## 下一步延伸阅读

可直接在上方浏览器编辑器（或打开任意独立[作品集演示](gallery.html)）按 `Shift+E` 体验离线 Direct Edit 微调；查看何时保留行内 Mermaid、何时切换至 Archify 的 [Mermaid 替代方案指南](mermaid-alternative.html)，核对可复现的 [`v3.3.5 → v3.4.0` 确定性回放基准测试](benchmark.html)，查阅 Archify 与 draw.io / Excalidraw / D2 的 [工具对比](compare.html)，或了解 [离线拖拽微调、`.excalidraw` 与 `.pptx` 导出指南](offline-edit-excalidraw-pptx.html)。
