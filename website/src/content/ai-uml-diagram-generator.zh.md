# 开发者的 AI UML 图生成器

用 **Archify** 配合编程助手，可以画类图、追踪消息时序或展示状态变化。先提出一个具体的代码问题，助手据此编写带类型的 JSON，再由 Archify 渲染为交互式 HTML。Archify 按 **Apache-2.0** 许可免费开源。

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## 什么时候选 PlantUML

已有 `.puml` 图库，或 UML 2.5 项目需要专门的[活动图、用例图或时间图](https://plantuml.com/)时，建议继续用 [PlantUML](plantuml-alternative.html)。Archify 覆盖部分建模场景。例如，组件视图能说明服务依赖，但无法保证覆盖 UML 的所有端口和接口符号。

<span id="types" class="section-anchor" aria-hidden="true"></span>

## 根据问题选择原生图型

| 想画的图 | Archify 图型 | 以订单服务为例 | 回到源码核对 |
| --- | --- | --- | --- |
| 类图 | `class` | 哪些类实现了支付接口？ | 成员和继承声明 |
| 时序图 | `sequence` | 队列接受订单之前，客户端就收到响应了吗？ | 消息顺序和等待调用 |
| 状态图 | `lifecycle` | 已取消的订单还能变成已支付吗？ | 转换条件和终态 |
| 组件图 | `architecture` | 哪个服务负责记账？ | 模块边界和跨服务调用 |
| 实体关系图（ERD） | `erd` | 一笔支付能否对应多个订单？ | 外键、唯一性和基数 |

ER 图表达数据模型，不属于 UML 标准图型。设计表结构时可参阅 [ER 图生成指南](ai-er-diagram-generator.html)。

<span id="benchmark" class="section-anchor" aria-hidden="true"></span>

## 五个工具的 12 项渲染实测

[Docker 报告](https://github.com/tt-a1i/archify/blob/main/benchmarks/cross-tool/results/report.json)生成于 `2026-12-23T13:28:22.468Z`，涵盖 **12 项任务、60 次真实运行**。实测 Archify 版本为 **3.4.1-dev.1**，本文功能说明以 **v3.5.0** 为准。各工具均通过全部 12 项任务。耗时与缺陷数为每张 SVG 的平均值，最后一列为桌面投影的最小字号。

| 工具 | 渲染耗时（ms） | 交叉数 | 文字重叠数 | 裁切数 | 最小字号（px） |
| --- | --- | --- | --- | --- | --- |
| Archify 3.4.1-dev.1 | 570.17 | 0.17 | 0 | 0 | 7.32 |
| PlantUML 1.2025.0 | 543.95 | 0.00 | 0.08 | 0.08 | 7.13 |
| Mermaid CLI 11.4.2 | 1936.75 | 0.33 | 0 | 0.5 | 5.98 |
| D2 v0.6.9 | 99.02 | 0.33 | 0.33 | 0 | 5.88 |
| Graphviz dot 2.43.0 | 13.42 | 0.58 | 1.25 | 0 | 8.09 |

**PlantUML** 的平均交叉数为 **0.00**。**Graphviz** 渲染最快，但时序任务使用有序连线，没有生命线。**Archify** 的文字重叠和裁切均为零。重叠检测无法衡量 Mermaid 在 `foreignObject` 中的 HTML 标签。

这组[混合渲染任务](benchmark.html)包括 `oauth2-pkce-sequence`、`rate-limiter-state` 和 `saas-tenancy-erd`。基准未包含类图，也未评估 AI 生成的准确性或 UML 合规性。

<span id="workflow" class="section-anchor" aria-hidden="true"></span>

## 用两张图解释一次支付超时

[安装 Archify](start.html) 后，向 Claude Code、Codex 或 Cursor 提出具体需求。处理私有代码时，`code-analysis prepare` 在本地运行，零上传。后续制图时，助手可能把源码片段发给配置的模型。

> 画一张支付超时的时序图，另画一张订单状态图。给每次状态转换标注处理函数。找不到重试策略就注明未知。分别保存 JSON 源文件和独立 HTML。

把超时消息和状态变化放在一起核对。如果代码会将请求重新入队，就要检查图中是否在最后一次尝试前过早标记了订单失败。

<span id="editing" class="section-anchor" aria-hidden="true"></span>

## 预览 Mermaid 并离线微调 HTML

[Mermaid 编辑器](mermaid-editor.html)支持 `flowchart`、`sequenceDiagram`（至少 2 个参与者和一条消息，省略 `Note`）和 `stateDiagram-v2`。生成原生类图和 ER 图请使用完整 Skill。

打开独立 HTML，按 **Shift+E** 进入离线微调（Direct Edit）。7 类图可移动节点（`movable`），包括 architecture、workflow、dataflow、lifecycle、erd、class 和 tree。另 3 类 sequence、timeline 和 waterfall 仅可改标签（`labels`）。`localStorage` 可用时，查看器能恢复浏览器草稿；点击 **Done** 前按 **Save（`Ctrl`/`⌘` + `S`）** 即可直接保存编辑后的独立 HTML。

可在查看器中或通过 `archify export-excalidraw` 导出 `.excalidraw`。可编辑的 Story 幻灯片（`.pptx`）只能通过 CLI 命令 `archify story pptx` 导出。
