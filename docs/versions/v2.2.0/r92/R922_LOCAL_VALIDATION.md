# Tally v2.2.0 R9.2.2 · Windows 本地定向 UX 验证

[交互约定](INTERACTION.md) · [脱敏 Windows 回执](evidence/windows-summary.json) · PR #785

本轮以 PR #785 的 `3e58de5655cb8506829ed6ec8c73346a4b4db23a` 为基线，树为 `ab307157f8582445a43fef5e4db2ad879c8fee90`，创建独立 worktree 时与远端精确一致。实际修复及全部复验源码为 **`c30056efed971fee3cad458747d59364107f78fd`**，树 **`5735d899d7e4c40c9ceee9c4bbff96142b946858`**。后续提交只增加本文、脱敏证据、输出台账和 README 链接。

本文是 Windows 本地实现者定向验证，不是独立审核、远端 CI、版本封板或 Release PASS。未修改 Host 权限、执行语义、旧组件锁和生产检查规则，未开展 R9.2.3–R9.2.6 重构。

## 环境与固定来源

| 项目 | 实际值 |
|---|---|
| OS | Windows 11 Pro 26H2，10.0.26300.10253 x64 |
| Node / npm / pnpm | 24.21.0 / 11.19.0 / 10.34.5 |
| Python / Playwright | 3.12.13（复用 R9.1 隔离 venv）/ 1.66.1 |
| Chrome | 159.0.8154.113，实际可执行文件及真实窗口 |
| rclone | 1.75.1，本地隔离 alias 后端 |
| Git / gh | 2.52.0.windows.1 / 2.100.0 |
| Host SDK | 复用固定 0.11.11 包，SHA-256 `5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3`；SQLite 3.53.4 实测可打开 |
| 初始显示设置 | 显示缩放 125%，系统文本缩放 140%；结束后恢复该显示缩放 |

## 最终自动化结果

以下结果均在验证源码 `c30056ef` 上重新执行；日志使用 `pipefail`，没有以重跑覆盖首次失败记录。

| 范围 | 命令/方式 | 最终结果 |
|---|---|---|
| Web | `npm --prefix apps/tally-web test` | PASS，180/180，0 fail，0 skip |
| Web 类型 | `tsc --noEmit -p apps/tally-web/tsconfig.json` | PASS |
| 生产构建 | `npm --prefix apps/tally-web run build -- --manifest` | PASS；CSS 60.70 kB，目录独立 JS 36.28 kB，主包 672.57 kB 警告保留 |
| dist 门禁 | `node scripts/v220/runtime-gate.mjs --web-dist apps/tally-web/dist` | PASS，`{"ok":true,"findings":[]}` |
| R9.2 交互 | `python tests/v220/journeys/r92/interaction.py` | PASS，390/1280 × 中文浅色/英文深色四组；新增 390px 五阶段单行断言通过 |
| R8.2 T06 | `node --test tests/v220/nodes/R82/T06/*.test.mjs` | PASS，10/10；真实生产 Web、Host HTTP、Chrome 与本地 rclone |
| 安装版 | `python tests/v220/nodes/R91/installed.py` | PASS；FIT、下载、研究负结果、后续项目、模型引用、软件 QA、重开读回均完成；[回执](evidence/installed-receipt.json) |
| 旧组件锁 | `node --test tests/v220/nodes/W10/catalog.test.mjs` | PASS，3/3；过期响应、锁摘要不匹配和历史引用保持 |
| 旧锁浏览器 | `python tests/v220/nodes/W10/browser.py` | PASS，取消不写、过期冲突拒绝、确认锁和读取历史锁均通过 |

## Windows 系统级与页面覆盖

系统缩放通过 **Windows 设置 → 系统 → 屏幕 → 缩放** 逐档选择，浏览器使用 `no_viewport=True` 的真实窗口。没有以 `deviceScaleFactor` 或普通 Playwright viewport 结果替代系统缩放。系统文本缩放 140% 保持不变，因此 Chrome DPR 为显示缩放与文本缩放的组合；三档 DPR/显示缩放比均约为 1.4。

| 检查项 | 实际执行 | 结果与证据 |
|---|---|---|
| 100% / 125% / 150% | 三档均启动新的真实 Chrome，逐页检查溢出；最终回读并恢复 125% | PASS；DPR 分别约 1.40 / 1.75 / 2.10。[100%](evidence/scale100-requirements.png) · [125%](evidence/scale125-requirements.png) · [150%](evidence/scale150-requirements.png) |
| 1366×768 / 1920×1080 / 390×844 | 独立视口检查；每页断言 `scrollWidth <= innerWidth` | PASS；[1920](evidence/viewport-1920-requirements.png) · [390 输入页](evidence/viewport-390-project-new.png) |
| 中文 / 英文、浅色 / 深色 | 通过设置 → 个人设置实际保存偏好，四组组合均检查 390 与 1366 | PASS；英文窄屏缺陷修复后见[前后对比](evidence/stage-390-en-dark-after.png) |
| 页面 | 工作台、项目、项目内版本、需求、方案、执行、验证、成果、资源、设置 | PASS；五阶段使用 `view=engineering`，资源目录与旧锁分别检查 |
| 键盘 | Tab、Shift+Tab、Enter、Escape、方向键、Home、End；交接弹窗标签循环与焦点恢复 | PASS；R9.2 interaction、T06 及高对比度真实窗口分工覆盖 |
| 表单 | 名称冲突、仓库格式错误、失败后草稿、延迟期间双击 | PASS；错误聚焦具体字段，草稿保留，真实 Host 只收到 1 次创建请求 |
| 弹窗与遮挡 | 390/1280 弹窗滚动、底部操作、Escape、焦点恢复；移动菜单及项目输入 | PASS；未见固定底部操作栏遮挡输入 |
| 列表 | 搜索、正逆序、12 条分页、上一页/下一页、无匹配、重置焦点、项目/版本返回恢复 | PASS；搜索/排序/页码仍按现有组件约定不作为跨刷新持久状态 |
| 98 项目录 | 展开后计数、描述符搜索、分类筛选、重置、窄屏溢出 | PASS，98/98；[150% 目录截图](evidence/scale150-components.png)，完整本地目录截图保留在 `_tmp` |
| 高对比度 | Windows 设置 → 辅助功能 → 对比度主题 → 水生 → 应用；真实 Chrome 键盘路径 | PASS（系统主题和键盘路径）；系统回读 Enabled=true，结束后关闭。[截图](evidence/high-contrast-project-new.png) |
| Narrator | 实际启动系统 Narrator 后执行表单键盘路径，并以 Ctrl+Win+Enter 退出 | 进程与键盘路径 PASS；**语音内容/朗读顺序 NOT_RUN**，未伪造音频回执 |
| 中文 IME | 七次尝试在隔离 Tally 窗口执行真实微软拼音组合输入 | **NOT_RUN**；Windows 前台焦点不稳定，未观察到 Tally 输入的 composition 事件。未用模拟事件或 data:URL 探针代替，详见[回执](evidence/ime-not-run.json) |

本机 Chrome 在真实 Windows 对比度主题下返回 `matchMedia('(forced-colors: active)').matches === false`。该值原样记录，未把系统主题验证宣称为 forced-colors CSS 媒体查询通过，也未据此推断为 Tally 产品缺陷。

## 缺陷与最小修复

### R922-UX-01 · P2 · 已修复

- **复现**：390px、英文（深色或浅色）→ 需求/方案/执行/验证/成果任一五阶段页面。`Requirements`、`Execution`、`Validation` 被从单词中间断成两行，中文不出现该问题。
- **影响**：阶段名称可读性差，五阶段位置与扫读顺序不一致；不涉及权限或数据。
- **证据**：[修复前](evidence/stage-390-en-dark-before.png) / [修复后](evidence/stage-390-en-dark-after.png)。
- **修复**：仅在 `max-width:600px` 下将五阶段改为两列，最后一项占整行，取消单词中间断行；桌面五列不变。
- **回归**：真实浏览器先 RED（`Requirements -> 2 lines`），修复后四组全绿；390px 下五个阶段文本 Range 均只有一行。

### R922-TEST-01 · P2 · 已修复

- **复现**：Windows 直接运行 `python tests/v220/nodes/W10/browser.py`，Python 将 `.bin/esbuild` 的 POSIX shell 文件交给 `CreateProcess`，报 `WinError 193`。
- **影响**：旧组件锁浏览器兼容测试在 Windows 无法启动；不是锁行为失败。
- **修复**：改为 `node node_modules/esbuild/bin/esbuild` 的跨平台入口。锁预览、取消、过期冲突、确认和历史锁规则未变。
- **回归**：原命令由 WinError 193 变为 `W10_BROWSER_PASS`，Node 锁测试 3/3 同步通过。

**分级汇总：P0=0，P1=0，P2=2（产品 UI 1、测试兼容 1，均已关闭）；未关闭 P2=0。**

## 失败、修正与可复用经验

| 首次失败/限制 | 定位与处理 | 最终状态 |
|---|---|---|
| 默认 Python 3.14 无 Playwright | 复用已有 R9.1 Python 3.12.13 / Playwright 1.66.1 隔离环境，不污染系统 Python | 环境修正后 PASS |
| 根目录 pnpm 拒绝 npm 项目；Web 初次仅 136/180，44 项跳过 | 在子包按锁安装，使用 hoisted 布局并显式 rebuild esbuild；生成的额外 pnpm lock 未提交 | Web 180/180，0 skip |
| T06 初次 9/10：Host 缺少固定 SDK；第二次 Engineering 同样缺依赖 | 复用 SHA 已核对的固定 SDK，分别安装 Host 与 Engineering 锁定依赖 | 环境补齐后 10/10 |
| T06 上下文预览等待 120 秒仍为空 | 固定远端分支存在，Node 直连 GitHub 为 ECONNRESET；使用 Node 24 `--use-env-proxy` 和本机代理，回环地址直连 | 环境修正后 10/10；未改业务代码 |
| W10 Windows `WinError 193` | 见 R922-TEST-01 | 已修复并复验 |
| 初版 UX 脚本找不到“个人设置”及 Settings 重启偶发 0x80040905 | 使用实际按钮文案，增加 UI Automation 重试；属于本地脚本问题 | 修正后页面矩阵通过 |
| 普通 Playwright 上下文三档 DPR 都约为 1 | 该轮只保留为视口证据，**不记系统缩放通过**；改用真实窗口 `no_viewport=True` | 三档真实系统缩放通过 |
| 直接 DPI/高对比度 API 不能形成可靠验收 | 改用 Windows 设置 UI 实际选择缩放和对比度主题，并回读恢复状态 | 系统路径通过；未以 API 标志单独判定 |
| Narrator `Stop-Process` Access denied | 使用系统 Ctrl+Win+Enter 正常退出；最终无 Narrator 进程 | 已恢复 |
| Tally 中文 IME 多次无输入或焦点落到其他 Chrome | 保留失败，不注入 CompositionEvent，不把 data:URL 探针算作 Tally 结果 | **NOT_RUN**，需稳定交互桌面人工复验 |

可复用经验：Windows 系统缩放必须同时保存“系统设置选择记录 + 无模拟真实窗口 + DPR/尺寸回执”；普通 viewport 只适合布局矩阵。测试依赖、网络代理和系统辅助功能问题必须与产品缺陷分开记账，最终命令需在修正后的完整环境重新执行。

## 证据位置与剩余阻塞

随 PR 提交的脱敏证据位于 [`evidence/`](evidence/)：关键截图、安装回执、Windows 摘要和 IME NOT_RUN 回执；完整性见 [SHA256SUMS](evidence/SHA256SUMS)（12/12 已本地校验）。完整临时日志及更多页面截图保留在 `D:\xDev\_tmp\tally-i785-r922-ux-k3\`，其中 `logs\final-*.log`、`windows-ux-fixed\`、`t06-final\`、`r91-installed-final\` 对应最终复验；临时目录不是长期 GitHub 证据。

剩余阻塞仅以下明确项，不影响已列自动化与定向 UI 修复候选成立：

1. Tally 页面真实微软拼音组合输入与焦点保持：**NOT_RUN**。
2. Narrator 实际语音内容、朗读顺序及人工听感：**NOT_RUN**；本轮仅证实真实进程和键盘路径。
3. 远端 Woodpecker、独立 UX 审核与版本级 Release Qualification：**NOT_RUN**，本记录不替代这些门禁。
