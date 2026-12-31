# R9.2.2 · Web 交互一致性

PR #785 基于 PR #782 的 d23f07964e7d1030edcdae13bdcdbb2b79789b36。R9.2.1 为 7a6917f87f9f6d33914578c17d91628253e89971。R9.2.2 实测源码为 [d24c48a](https://github.com/kaicreator-mm/tally/commit/d24c48a03a51308d7acc9fd1387645dd2d5fc43b)，树 5a6a0e1b066b71b13516b9b398baa3dd57ba1353。仅更新 Web、导入工具、测试和文档。

## 页面约定

| 场景 | 交互 | 复用 |
|---|---|---|
| 页面与列表 | 搜索、排序、结果数、翻页、操作可换行。重置回第一页，焦点返回搜索框或排序框。保留列表外的账号与项目范围 | ListPage、DataTable、useList、listPage |
| 按钮 | 项目新建为主操作，导入与接续为次操作。窄屏扩大点击区，键盘操作显示焦点 | Shell 主题变量 |
| 新建项目与版本 | 名称冲突和仓库格式错误关联到具体字段。提交期间锁定输入，失败后保留草稿。仓库绑定显示标签，版本表单随宽度换行 | 既有验证规则与 Feedback |
| 组件目录与成果 | 相同的筛选、计数、重置、无匹配提示。目录按描述符字段值检索 | FilterBar |
| 交接弹窗 | 明暗主题，方向键循环切换标签，Home / End 到首末项，Escape 关闭并恢复焦点。窄屏操作栏随内容滚动 | 现有交接状态与焦点恢复逻辑 |
| 异步反馈 | 项目、版本、仓库、工程与交接复用等待提示，真实请求返回后解除。错误用 alert，成功用 status，未授予取消能力时不呈现取消操作 | R10.5 Progress 与 Lifecycle |

固定 domain-elements 9dafa58。对比上游后确认现有列表投影模块与 R10.5 的 UI 入口逐字节相同。导入与回归均核对摘要，复用原文件，避免引入第二份运行时代码。旧检索锁不变。保留 Host 权限、项目写入、流程和执行语义。后续 R9.2.3–6 分别处理工作台与项目、任务与图、Host 组件集成及全局验收。

## 本轮证据

Linux、Node 24、Chromium 131。Web 180/180，TypeScript、生产构建和 dist 门禁通过。T06 10/10，包含生产 Web、真实 Host、rclone 本地隔离后端及浏览器。另以可控端口验证 390 与 1280 像素两种宽度下的中文浅色、英文深色，四组均通过。安装版 FIT 与重开、模型引用创建部署项目、软件 QA 创建运维项目均通过。软件五阶段 UI 复跑使用测试模型和校验器。测试结果有重叠，不累计。

沿用 README 的构建和安装版命令，另在根目录设置 CHROMIUM_PATH，使用 Python Playwright 与 rclone 后运行以下入口。

```sh
python tests/v220/journeys/r92/interaction.py
node --test tests/v220/nodes/R82/T06/*.test.mjs
```

首次 390 像素截图显示固定页脚占用输入区，已改为仅在足够宽高时固定并给滚动定位留出底部空间。首次 Linux T06 使用 Windows 证据目录，已支持 T06_EVIDENCE_DIR，非 Windows 默认使用隔离缓存目录。保留 Vite 主包 672.57 kB 提示。Windows 缩放、系统对比度和读屏实测仍待本地确认。未以自动化替代这些平台验证。

## R9.1 基线复核

#782 的 d23f079 相比 2adde8a 只更新 Windows 取消验证及经验记录。已核对源码树、[Windows 回执](../r91/CANCEL_DELTA_VALIDATION.md) 与 E01、E03、H10，Linux 复跑 50/50。接受真实 ZCode 正常取消与故障注入重试各自的证据，关闭本轮取消 P1。未将故障注入描述为实际丢信号。维持 R9.1 工程范围收官，Codex 模型访问、Windows 实机暂停和远端 CI 不转签。完整版本仍为 HOLD。
