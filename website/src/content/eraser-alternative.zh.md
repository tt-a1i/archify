# 开发者的免费开源 Eraser.io 替代方案

评审时，如果同事指着一条箭头问“这次调用写在哪一行？”，可以用 **Archify**。先在本地扫描代码，再让编程助手画出调用路径，最后把带源码链接的独立 HTML 发给同事。Archify 按 **Apache-2.0** 许可免费使用，编程助手或模型服务可能另行收费。

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## 什么时候保留 Eraser.io

如果多名工程师需要在同一个 SaaS 工作区实时改图，**Eraser.io** 更方便。服务还没开始开发时，团队就能在 [DiagramGPT](https://www.eraser.io/diagramgpt) 中描述方案，把草图保存到 Eraser，在云端文档里共同完善设计。

如果希望由平台维护图表，可以用托管的 [Eraserbot](https://docs.eraser.io/eraserbot)。连接仓库并指定要监控的文件后，它能在相关拉取请求中提出图表更新建议。

<span id="comparison" class="section-anchor" aria-hidden="true"></span>

## 用 Eraser.io 和 Archify 做设计评审

| 决策点 | Eraser.io | Archify |
| --- | --- | --- |
| 从哪里开始？ | 给 DiagramGPT 写提示词，或打开共享画布 | 用 `code-analysis prepare` 扫描本地仓库，或向助手描述设计 |
| 评审什么？ | 同一份文档中的图、说明与讨论 | 纳入版本管理的 JSON 源文件和带 `file:line` 引用的交互 HTML |
| 谁来更新？ | 工作区协作者或托管的 Eraserbot | 仓库维护者重新生成图表，也可以在 CI 中用 `archify-action` 检查漂移 |
| 怎样协作？ | 多人实时编辑同一份文档 | 发送离线文件供评审，或导出 `.excalidraw` 交给团队在白板上继续画 |

<span id="workflow" class="section-anchor" aria-hidden="true"></span>

## 在私有仓库追踪一次请求

[安装 Archify](start.html) 后，在 TypeScript 仓库根目录运行以下 CLI 命令。本地静态分析**零上传、不消耗大模型 Token**。8 种语言适配器分别为 `ts`（JavaScript/TypeScript）、`py`、`java`、`kotlin`、`go`、`rust`、`c` 和 `cpp`。

```bash
archify code-analysis prepare . --language ts --out ./out/analysis
```

**让助手制图是单独一步。** 助手读取的分析结果和源码片段可能发往远程模型。处理私有代码时，请先检查助手权限，配置获准使用的内网或本地模型，再发送提示词。

> 读取 ./out/analysis，从 HTTP 处理函数追踪结账请求，直到支付客户端。用 Archify 画架构图，给每次调用标注文件和行号，标出推测的连线，保存 JSON 和独立 HTML。

对照[固定提交的源码](codebase-architecture-diagram.html)核实指向支付客户端的箭头。仅凭一条导入语句，无法断定实际发起过支付。

<span id="editing" class="section-anchor" aria-hidden="true"></span>

## 离线修改和交接

打开 HTML，按 **Shift+E** 进入离线微调（Direct Edit）。7 类图可移动节点（`movable`），另 3 类仅能修改标签（`labels`），分别为 sequence、timeline、waterfall。`localStorage` 可用时，查看器能恢复浏览器草稿。点击 **Done** 前按 **Save（`Ctrl`/`⌘` + `S`）** 并确认保存成功即可直接持久化编辑后的独立 HTML；注意 **Save** 不会改写类型化 JSON 源文件，需要长期保留的修改应在重新构建前同步回源 JSON。

可在查看器中或通过 `archify export-excalidraw` 导出可编辑的 `.excalidraw` 文件。可编辑的 Story 幻灯片（`.pptx`）只能通过 CLI 命令 `archify story pptx` 导出。详见[离线导出指南](offline-edit-excalidraw-pptx.html)。
