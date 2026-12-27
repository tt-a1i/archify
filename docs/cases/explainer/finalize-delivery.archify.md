# Archify finalize 失败时，旧 HTML 还在吗？ {#finalize-modules}

先看失败发生在哪一步。渲染失败时，旧 HTML 仍在。严格复查或浏览器检查失败时，新 HTML 已写入，但本次交付未通过。

- `deliver` 在临时目录里渲染和校验。通过后，它才把新 HTML 和交付记录写到目标位置。[](source:publish)
- `check` 复查刚写入的文件。通过后，原生图还要运行 `browser-check`。[](source:finalize-mjs)
- 一页式解答默认只运行到 `check`。加上 `--browser-check` 才会启动浏览器检查。[](source:browser-mode)

@answer scope="Archify · 8e9e3c91e · 本地 HTML 交付"
@meta locale=zh-CN style=product repo_url=https://github.com/tt-a1i/archify repo_revision=8e9e3c91efa0f5a25b418cbb01fdc9b697cb20a4
@source publish title="提交 HTML 和交付记录" path=archify/bin/cli/delivery-command.mjs lines=883:894
@source finalize-mjs title="runFinalize 的执行顺序" path=archify/bin/finalize.mjs lines=1310:1325
@source browser-mode title="浏览器检查的启用条件" path=archify/bin/finalize.mjs lines=1160:1163
@source embedded title="复用 deliver 的校验结果" path=archify/bin/finalize.mjs lines=1429:1447
@source binding title="检查最新交付状态、哈希和字节数" path=archify/bin/cli/delivery-provenance.mjs lines=594:630
@source files title="逐个写入目标文件" path=archify/bin/cli/delivery-transaction.mjs lines=587:608
@source rollback title="确认文件归属后尝试回滚" path=archify/bin/cli/delivery-transaction.mjs lines=672:694
@source recovery title="无法恢复时保留的文件和诊断" path=archify/bin/cli/delivery-transaction.mjs lines=97:116

## 原生图的四项结果是怎么来的？ {#why-gates}

@workflow id=finalize-gates title="原生图从暂存到浏览器检查的顺序"
| role frontend | 交付前校验 |
| role backend | 写入文件 |
| role security | 交付后检查 |
| lane delivery | deliver |
| lane verify | check |
| lane browser | browser-check |
| stage | 暂存并校验 | frontend | delivery |
| commit | 写入新文件 | backend | delivery |
| check | 严格复查 | security | verify |
| chrome | 浏览器检查 | security | browser |
| stage > commit | 通过 |
| commit > check | 已交付 | emphasis |
| check > chrome | 通过 |

@steps id=gate-steps
| prepare | 暂存并校验 | `validate` 记录 `deliver` 内部的校验结果，无需单独再跑一次。 | finalize-gates | stage |
| write | 写入新文件 | `commitDeliveryPair` 提交 HTML 和对应的 `.delivery.json`。后续检查读取这个版本。 | finalize-gates | commit |
| verify | 严格复查 | `check --require-provenance` 读取交付记录，核对 HTML 的哈希和字节数。 | finalize-gates | check |
| inspect | 浏览器检查 | `browser-check` 也要求交付记录匹配，再用 Chrome 检查页面布局。 | finalize-gates | chrome |

## 失败后，磁盘上会留下什么？ {#failure-and-recovery}

| 失败时机 | 如何判断文件状态 |
| --- | --- |
| 渲染或校验失败 | 旧 HTML 未被替换。若最新交付记录标明失败，严格复查会拒绝旧文件。 |
| 写入过程中报错 | 程序在仍持有交付锁时尝试回滚。失去锁或无法确认文件归属时，旧文件可能无法恢复。 |
| 交付后复查失败 | 新 HTML 已写入。复查失败会阻止交付通过，不会自动换回旧版。 |

HTML 和交付记录分开写入，不能保证同时生效。断电或进程中断可能留下锁、日志或备份。重启后仍需核对文件状态。

## 用哪些回执核对这次交付？ {#sidecars}

以输出 `job.html` 为例，先看摘要里的 `failedStage` 和 `diagnostics`。

| 查看内容 | 默认文件和用途 |
| --- | --- |
| 结果摘要 | `job.finalize-summary.json` 标出失败阶段和修复建议。 |
| 交付记录 | `job.delivery.json` 记录最近一次交付的状态。成功时可核对文件哈希。 |
| 完整过程 | `job.finalize.json` 列出各阶段的结果和耗时。 |
| 浏览器检查 | `job.browser-check.json` 记录视口和主题。未请求浏览器检查时没有本次回执。 |

## 中断后，重新运行前要确认什么？ {#next-steps}

- [ ] 先确认是否还有交付进程在写同一目录。保留现有的锁、日志和备份。
- [ ] 看到 `recoveryRequired` 时，按诊断核对备份和目标文件的归属，再决定如何恢复。
- [ ] 处理完冲突后，单独重跑 `finalize`。确认本次回执显示通过，再交付 HTML。
