# Tally v2.2.0 R9.2.3 · Windows 本地定向验证

[R9.2.3 范围](WORKSPACE.md) · [脱敏回归回执](evidence/r923/regression-summary.json) · [Windows 回执](evidence/r923/windows-summary.json) · PR #785

本轮基线为 **`83da16ff30fde37ba927aeeea513c507871c7c18`**，树 **`79ada9e8895ddad3dba938b493dfd4b41311ebc6`**，与 GitHub PR #785 对齐。既有实测源码为 **`22f08edb6d69845e77a7f33a62659d18fbf4cdf0`**，树 **`1be1d06d30851d23a64b98bfb45ec0816ec79792`**。本轮测试修复及新增回归固定为 **`20a7fde06d0a253146656edcb75438ab3ac8dce5`**，树 **`89e13d382b468bd6390380a6ce33ce9a1cbb3127`**；没有修改生产组件、Host 权限、执行语义或 domain-elements 上游。

本文是 Windows 本地实现者定向验证，不是独立审核、远端 CI、版本封板或 Release PASS。domain-elements 继续固定 R10.6 `08ff01c8d2b8bba5e77e58dba1ff1e6b06c6e8ea`，目录 101 项，未引入重复组件库。PR #785 保持草稿，未合并；PR #782 未修改。

## 环境与来源复用

| 项目 | 实际值 |
|---|---|
| OS | Windows 11 Pro 26H2，10.0.26300 x64 |
| Node / npm / pnpm | 24.21.0 win32 x64 / 11.19.0 / 10.34.5 |
| Python / Playwright | 3.12.13（复用 R9.1 隔离 venv）/ 1.66.1 |
| Chrome | 159.0.8154.113，Windows 原生可执行文件；系统测试使用真实窗口 |
| Host SDK | 既有固定 0.11.11 依赖，staged 安装版执行真实 Host 与 SQLite |
| 显示设置 | 系统缩放经 Windows 设置选择 125% / 150%；系统文本缩放保持 140%；结束恢复 125% |

复用 [WORKSPACE.md](WORKSPACE.md) 中同源 Linux 结果：Web 183/183、类型检查、构建及运行时检查 PASS，避免重复无差别历史测试。该提交没有 GitHub check-runs 记录，因此本文不把这段复用写成新的远端 CI PASS。Windows 本地仍执行下述定向 Node、浏览器、安装版与原生检查。

## 自动化结果

最终命令使用 `pipefail`；Node glob 由 shell 展开为显式路径，确认没有静默 skip。

| 范围 | 结果 |
|---|---|
| 生产构建与 dist 门禁 | PASS；CSS 62.93 kB，目录独立 JS 37.35 kB，主包 682.47 kB / gzip 234.75 kB；体积警告保留，`findings=[]` |
| 定向 Node | PASS，**37/37，0 fail，0 skip**；含 WORKSPACE 的 33 项及真实 Host 账户隔离/冷重开等 4 项 |
| R9.2 `interaction.py` | PASS，390/1280 × 中文浅色/英文深色四组；新增项目、版本、绑定及真实下载断言均通过 |
| W02 项目与新建 | PASS；项目浏览器、空仓库、重名、非法仓库、合法创建全部通过 |
| W02 个人偏好 | PASS，原 4 项及多字段撤销、失败草稿重试、双 subject 隔离、共享/项目范围共 8 项 |
| W03 工作台 | PASS；显式搜索、日期/Esc、失败重试、重置与阶段上下文均通过 |
| W10 / R8 浏览器 | PASS；R8 修复后 1280 与 390 均通过 |
| R9.1 `installed.py` | PASS；R9.2.3 工作台/项目/版本/偏好段、FIT、负结果、后续项目、模型引用、软件 QA、重启读回均完成；[回执](evidence/r923/installed-receipt.json) |

## 定向功能覆盖

### 1. 工作台

- **中文 IME：PASS（真实原生）**。微软拼音经 Win32 键盘输入产生实际 `compositionstart/update/end`，未注入 DOM CompositionEvent。新建项目和工作台搜索均提交“你好”；工作台组合与候选提交期间 `submit=0`，随后单独 Enter 为 `submit=1`，焦点保持。[组合中](evidence/r923/ime-workbench-composition.png) · [提交后](evidence/r923/ime-workbench-after-commit.png) · [回执](evidence/r923/ime-summary.json)
- **搜索与防重复请求：PASS**。连续输入不发送搜索请求，Enter 只提交一次；无匹配、清空及重置通过。既有 450ms 延迟旧响应丢弃用例继续通过。这里验证的是当前“显式提交 + 过期响应隔离”模型，未虚构输入即筛选的定时防抖。
- **日期范围：PASS**。`from/until` 与 `Asia/Yangon` 进入请求，提示条显示范围；反向日期显示日期错误且不显示重试按钮。
- **Esc / 重置焦点：PASS**。Esc 收起日期并聚焦 summary；重置清空搜索、日期和筛选、收起日期并聚焦搜索框。
- **加载失败与阶段上下文：PASS**。离线后无旧表体，恢复点击“重新读取”成功；阶段页保持项目、版本和七列任务上下文，返回恢复行链接焦点。

### 2. 项目管理

- **分类、搜索排序、分页与重置：PASS**。全部/未绑定/暂无版本计数与行内容、关键词、名称逆序、12 条分页、上一页/下一页及边界、无匹配、分类和页码重置均通过；重置焦点回搜索框。
- **新建项目：PASS**。空仓库、NFKC/重名、非法及合法仓库、字段错误聚焦、保存失败保留草稿、延迟期间双击仅一次写入均通过。
- **仓库绑定：PASS**。复用生产 `VersionList`；失败提示后保留 `org/fail` 输入，成功绑定 `org/good` 并回写项目列表。
- **长名称与窄屏：PASS**。中英文混合、连续无空格长项目名在 390/1280 下无页面横向溢出；390 项目页操作可见。[390 项目页](evidence/r923/viewport390-projects.png)

### 3. 版本管理

- **目标分类与选中保持：PASS**。已有目标/缺少目标筛选、空态和重置通过；v1 被筛选隐藏时仍提示已选，回全部后保持选中。
- **切换版本与说明：PASS**。版本 A 的搜索在切到版本 B 后清空，B 显示自身完整快照；切回同理。版本说明分段，`<em>` 仅作为纯文本，不渲染供应标记。
- **快照检索：PASS**。按流程、状态、作者和摘要 digest 检索，无匹配计数与重置焦点通过。
- **完整导出：PASS**。在过滤状态下触发真实浏览器 download，文件名 `version-record-p0-v.json`；下载 JSON 与原始 record 相等，含完整 4 条快照而非当前 1 条过滤结果。

### 4. 配置管理

- **语言、主题、并发：PASS**。组件保存及真实安装版 Host 保存通过；系统原生窗口中四种中英文/明暗组合均检查。
- **未保存与撤销：PASS**。三个字段同时修改只出现统一未保存状态，一次撤销全部回 Host 快照，期间无偏好写入。
- **保存失败：PASS**。失败后语言、主题、并发草稿和未保存状态保留，busy 释放，重试成功。
- **刷新持久化与账户隔离：PASS**。安装版并发保存后 reload 读回；真实 Host 两个账户分别保存后互不影响，冷重开仍各自读回。双 subject 浏览器草稿也互不影响。
- **项目配置范围：PASS**。真实 Host 对错误项目范围返回 403；无项目/local-only 的禁用与修复提示、共享/项目标题及既有项目选择错范围拒绝保持。

## Windows 原生 UX

| 检查 | 实际执行与结果 |
|---|---|
| 125% / 150% | 经 Windows 设置 → 系统 → 屏幕 → 缩放逐档选择，启动新的真实 Chrome，`no_viewport=True`；DPR 为 1.75 / 约 2.10，和 140% 文本缩放比均为约 1.4。[125% 工作台](evidence/r923/scale125-workbench.png) · [150% 目录](evidence/r923/scale150-components.png) |
| 页面与布局 | 工作台、项目、新建、五阶段、资源、设置在真实窗口逐页检查；390/1366/1920 另做视口矩阵；未见横向溢出、按钮遮挡或关键操作溢出 |
| 键盘与焦点 | Tab、Shift+Tab、Enter、Escape、方向键、Home、End；移动菜单、弹窗焦点循环与恢复、表单错误聚焦通过 |
| 明暗与语言 | zh-CN/en × light/dark 四组检查，390 与 1366 均无横向溢出 |
| 高对比度 | Windows 设置 → 辅助功能 → 对比度主题 → 水生 → 应用；系统回读 Enabled=true，真实 Chrome 键盘路径和焦点可见性通过，结束关闭。[截图](evidence/r923/high-contrast-project-new.png) |
| 讲述人 | 实际启动 Narrator，进程及表单键盘路径 PASS，Ctrl+Win+Enter 正常退出；**语音内容、朗读顺序和人工听感 NOT_RUN** |

本机 Chrome 在系统高对比度主题下仍返回 `matchMedia('(forced-colors: active)').matches === false`。该值原样记录；系统主题与键盘路径通过不等于 forced-colors CSS 媒体查询通过，也不据此虚构产品缺陷。

## 失败、修复与复验

### R923-TEST-01 · P2 · 已关闭

- **首次失败**：`python tests/v220/nodes/R8/browser.py` 在 Windows 报 `WinError 193`，因为直接执行 `.bin/esbuild` 的 POSIX shell 文件。原日志 r8-windows-before.log 未入库，仅保留[原摘要](evidence/r923/SHA256SUMS)。
- **原因与影响**：测试进程启动兼容问题，不是业务行为失败。
- **修复**：复用现有 esbuild JS API，以 `node -e require('esbuild').buildSync(...)` 打包；不引入新依赖，不修改产品代码。
- **复验**：同一入口 1280/390 均 PASS，最终定向 Chromium 与 Node 37/37 全绿。原日志 r8-windows-after.log 未入库，见[回归回执](evidence/r923/regression-summary.json)。

### R923-HARNESS-01 · 本地验证脚本 · 已关闭

- **首次失败**：真实 Windows UX 脚本在设置页同时命中“保存”和 R9.2.3 新增的“撤销更改”，Playwright strict mode 停止；尚未形成该轮系统缩放结论。
- **修复**：仅将临时验证脚本定位改为 `button[type=submit]`，保留首次日志，不改产品。
- **复验**：125%/150%、页面矩阵、主题、高对比度和 Narrator 进程/键盘路径全绿；最终确认缩放恢复 125%、高对比度关闭、Narrator 无进程。

### R923-HARNESS-02 · 新增范围断言 · 已关闭

- **首次失败**：共享范围检查已显示“共享服务与账户”，项目侧的宽泛 `h2` 负向断言同时命中“项目设置”和“个人设置”，strict mode 停止。
- **修复**：改为对第一个标题正向断言“项目设置”；共享侧标题、Agent revision 和无“请先选择项目”提示的断言不变。
- **复验**：原偏好 7 项及 `SHARED_AND_PROJECT_CONFIGURATION_SCOPE_PASS` 全部通过。该失败属于新增测试定位，不是产品回归。

**分级汇总：P0=0，P1=0，P2=1（Windows 测试兼容，已关闭）；未关闭 P0/P1/P2=0。产品 UI 新缺陷=0。**

## 经验与证据位置

1. Windows 浏览器夹具统一走 esbuild JS API，避免把 POSIX shim 交给 `CreateProcess`；Node 测试显式展开文件并核对 `skipped=0`。
2. 系统缩放必须保留“Windows 设置选择 + 真实窗口 + DPR 回执”，普通 viewport 只用于布局矩阵。
3. IME 必须由真实 OS 输入驱动；事件监听器只记录结果，不合成 composition。R9.2.2 的 IME NOT_RUN 不沿用到本轮。
4. 原生设置回读可能带本机账户信息；提交前仅保留脱敏字段，完整原始输出不进入 Git。

随 PR 提交的脱敏证据在 [`evidence/r923/`](evidence/r923/)，完整性见 [SHA256SUMS](evidence/r923/SHA256SUMS)。完整临时日志和更多截图保留在 `D:\xDev\_tmp\tally-i785-r922-ux-k3\r923\`，其中 `logs\*-final.log`、`windows\ux-fixed1\`、`windows\ime-attempt2\`、`evidence\installed-baseline\` 对应最终路径；临时目录不是长期 GitHub 证据。

## 剩余 NOT_RUN 与风险

1. **Narrator 实际语音内容、朗读顺序及人工听感：NOT_RUN**；只证明真实进程与键盘路径。
2. **远端 Woodpecker、独立 UX 审核与 Release Qualification：NOT_RUN**；本记录不替代这些门禁。
3. 主包体积警告仍在；本轮未开展 R9.2.5 Host Record/Search SQLite 集成或后续重构。
