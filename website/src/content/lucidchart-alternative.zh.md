# 开发者的免费开源 Lucidchart 替代方案

一位工程师用 **Archify** 从源码生成 HTML 架构图，就可以发给所有评审人。**Apache-2.0** 许可免席位费，读者无需 Archify 账号，在浏览器中离线打开即可。付费编程助手或模型服务的费用另计。

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## 这张图由谁维护？

人力资源部门维护企业组织架构图、业务同事从图形库拖拽模板绘制流程图，或多人需要同时修改一份文档时，**Lucidchart** 更合适。如果工程师每次发布都要对照代码核实服务边界，可以用 **Archify**。

两者也能配合使用。在 Lucidchart 里维护团队汇报关系，发布时附上 Archify 架构图，说明这次改动涉及哪些服务。

<span id="comparison" class="section-anchor" aria-hidden="true"></span>

## 实时嵌入还是保留发布快照？

| 读者的任务 | Lucidchart | Archify |
| --- | --- | --- |
| 查看最新设计 | 在 [Confluence Cloud 嵌入设置](https://help.lucid.co/hc/en-us/articles/16957562248596-Integrate-Lucid-with-Confluence-Cloud)中开启自动更新，或把文档嵌入 Jira | 设计变化后发布新版 HTML |
| 在 Microsoft 365（M365）中编辑 | 在 [Microsoft Teams 选项卡](https://lucid.co/marketplace/448b06cd/microsoft-teams)中嵌入文档并实时协作 | 分享文件，或通过 CLI 生成可编辑的 Story 幻灯片 |
| 绘制组织架构图 | 在共享画布上绘制员工卡片和汇报关系 | 只需展示某一时点的简单层级时，可用树形图 |
| 核查依赖 | 打开团队维护的图表 | 沿 `file:line` 链接核对本次评审的提交 |

实时更新取决于具体集成和工作区设置。导出文件保留发送时的版本。

<span id="workflow" class="section-anchor" aria-hidden="true"></span>

## 把手工维护的服务图改成从代码生成

1. [安装 Archify](start.html)，在 Python 仓库中运行 `archify code-analysis prepare . --language py --out ./out/analysis`。本地静态扫描零上传，支持 8 种语言适配器。
2. 确认助手可以把哪些证据发送给所配置的模型。若源码必须留在本机，请使用获准的本地模型。
3. 给助手一个具体任务，分享 HTML 前先[核对源码链接](codebase-architecture-diagram.html)。

> 读取 ./out/analysis，用 Archify 画订单服务架构图。分开绘制数据库和队列，引用当前提交中的写库和入队调用。只有在源码能证明的情况下才标注事务边界。

<span id="handoff" class="section-anchor" aria-hidden="true"></span>

## 评审人离线可以改什么？

在 HTML 查看器中按 **Shift+E** 进入离线微调（Direct Edit）。包括架构图在内的 7 类图可以移动节点（`movable`），其余 3 类 sequence、timeline、waterfall 仅可修改标签（`labels`），布局固定。`localStorage` 可用时，查看器可恢复浏览器草稿；点击 **Done** 前按 **Save（`Ctrl`/`⌘` + `S`）** 直接保存编辑后的独立 HTML，类型化源文件保持不变。

团队讨论时，可在查看器中导出 `.excalidraw` 或运行 `archify export-excalidraw`。可编辑的 `.pptx` 幻灯片只能通过 CLI 命令 `archify story pptx` 生成。两种导出文件都不会跟随 Lucidchart 在线文档更新。
