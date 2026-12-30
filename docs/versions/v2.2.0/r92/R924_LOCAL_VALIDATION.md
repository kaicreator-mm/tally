# Tally v2.2.0 R9.2.4 · Windows 本地定向验证

[R9.2.4 范围与云端复验](TASKS.md) · [R9.2.3 环境经验](R923_LOCAL_VALIDATION.md) · [脱敏证据](evidence/r924/) · PR #785

本轮基线为 **`c9db5a4cc439deac59353986c1a2422820e2b25d`**，树 **`12c93d2440824e276d2927aaf594fe14935fad05`**，与 GitHub PR #785 对齐。既有实测源码为 **`39215e65e2f1d7431841dff1151737144d2b8785`**，树 **`9823e58f61e3d3fc14f826acaa9cbd2e54e261b0`**。本轮修复源码为 **`eaa3101e6db42886fec524aa75acd1e67fde703c`**，树 **`e96d9feee781954da76707c6a7a3787a43852b3a`**；后续提交只增加本文、索引和脱敏证据，最终提交/树由交付回执输出，避免在文档内嵌入自引用哈希。

本文是 Windows 本地实现者定向验证，不是独立审核、远端 CI、版本封板或 Release PASS。domain-elements 固定 R10.7 `7901d1d765310d78b94c4691b84f06d847528616`，目录 104 项；重复导入无差异，未修改上游仓库。PR #785 保持草稿，未合并；PR #782 未修改。没有真实生产部署、付费模型调用或真实用户业务数据。

## 环境与来源复用

| 项目 | 实际值 |
|---|---|
| OS | Windows 11 Pro，10.0.26300 x64 |
| Node / pnpm | 24.21.0 win32 x64 / 10.34.5 |
| Python / Playwright | 3.12.13（复用 R9.1 隔离 venv）/ 1.66.1 |
| Chrome | 159.0.8154.113，Windows 原生可执行文件；系统缩放、IME、高对比度使用真实窗口 |
| Host SDK | 既有固定 0.11.11 依赖，staged 安装版执行真实 Host 与 SQLite |
| 显示设置 | Windows 设置选择 125% / 150%；系统文本缩放保持 140%；结束恢复 125% |

复用 [TASKS.md](TASKS.md) 的同源 Linux 云端结果和 R9.2.3 的 Windows 设置脚本、IME Win32 输入方法。复用不记作本轮新的远端 CI PASS；下述 Windows 与终验命令均在本机实际执行。

## 自动化与最终回归

基线已执行 W04、W07、R8 浏览器及安装版 `R91/installed.py`，全部退出 0；Node 定向 11/11、C08 23/23、Web 183/183，TypeScript、生产构建和 runtime-gate PASS。修复后最终回归结果见 [回归回执](evidence/r924/regression-summary.json)。

| 范围 | 结果 |
|---|---|
| R10.7 重复导入 | PASS；由 bare 镜像读取固定提交，工作树无差异 |
| W04 / W07 / R8 Node | 基线及终验 **11/11，0 fail，0 skip** |
| R81/C08 Node 与真实浏览器 | 基线及终验 **23/23，0 fail，0 skip**；含真实 Host + 生产包旅程 |
| Web 单元测试 | 基线及终验 **183/183，0 fail，0 skip** |
| W04 / W07 / R8 浏览器 | PASS；R8 为 1280/390 双视口 |
| R9.1 安装版 | PASS；工作台、软件 QA、模型引用、FIT 与重启接续；无真实模型调用 |
| TypeScript / 生产构建 / runtime-gate | PASS；保留 Vite 主包体积警告，`findings=[]` |
| `task-check.sh` | 全绿；根包未定义 lint/typecheck/test，三项均记录为跳过，实际 TypeScript 与测试见上列独立命令。[回执](evidence/r924/task-check.log) |

## 任务管理与 DAG 图形交互

[规模矩阵脚本](../../../../tests/v220/nodes/W04/dag_matrix.py) 在真实 Chrome 中渲染生产 `StageView` / `DagCanvas`，使用隔离项目 `isolated-p` 和受控端口。四种拓扑 × 1/10/50/100 共 **16 组全部 PASS**，[完整性能与检查回执](evidence/r924/dag-matrix-summary.json)。

- **任务检索：PASS**。任务 ID、目标、执行者、原始/本地化状态、直接前置、直接后继及缺口均可检索；组合输入见 Windows 原生节。
- **筛选：PASS**。可执行、进行中/暂停/启动及取消请求、阻断/失败、完成均有数据断言；筛选自动切列表。
- **视图与焦点：PASS**。列表/依赖图切换，清除筛选恢复先前视图并聚焦搜索框。Stage 与 Resume 共用 `DagCanvas`，定位、方向键、Tab、Shift+Tab、前后继跳转和边高亮一致。
- **方向与边：PASS**。横向/纵向布局、切换后当前节点可见、入边/出边高亮、相邻节点虚线和当前节点实线；键盘导航 `action/reload/open=0`，没有误触发执行。
- **长内容：PASS**。长中文、连续长英文及长任务 ID；首个长节点 `clientHeight=208`、`scrollHeight=464`，节点内部可滚动，画布横纵双轴可滚动。
- **作用域隔离：PASS**。Resume 按完整 TaskKey（项目、版本、阶段、任务 ID）匹配进度；阶段切换清空图内焦点和方向。真实路由切换项目/版本会重建接续页并回列表，重新打开 DAG 后无旧焦点/方向。
- **宽度：PASS**。390、1280、1920 均无页面横向溢出；这是 Windows Chrome 视口矩阵，不冒充对应物理显示器。[390](evidence/r924/dag-100-multilayer-390.png) · [1280](evidence/r924/dag-100-multilayer-1280.png) · [1920](evidence/r924/dag-100-multilayer-1920.png)

### 图形性能（终轮，ms）

`renderMs` 是 Stage 初始同步渲染到下一帧；串行初始为列表，首次切图单列 `graphClickWallMs`。切向和定位是 Playwright 动作墙钟耗时，包含协议开销；不设跨机器硬阈值。

| 100 节点拓扑 | 边数 | 初始渲染 | 首次切图 | 切向 | 定位末节点 |
|---|---:|---:|---:|---:|---:|
| 串行 | 99 | 17.3（列表） | 78.1 | 69.3 | 33.1 |
| 并行 | 0 | 33.0 | — | 39.1 | 24.5 |
| 分支汇合 | 196 | 28.8 | — | 59.8 | 36.7 |
| 多层 | 180 | 27.8 | — | 53.0 | 32.2 |

1/10/50/100 全量数据保留原始冷启动/GC 离群值；例如终轮 10 节点并行/多层初次渲染为 102.3/138.1ms，未删除或平均掩盖。首轮与终轮功能结果均 PASS。

## 执行与任务详情

### 受控实际 UI 运行

- 使用 `revision=7`、完整 TaskKey 和受控 `action/reload` 端口，真实点击 **核对状态 → 暂停 → 取消**；快照依次 `RUNNING → RUNNING → PAUSED → CANCELLED`。动作名、完整键、revision、三次状态读取及终态按钮全部核对通过。
- 等待 Host 确认时按钮禁用并显示进度；真实 `dblclick` 只产生一次 Run action。没有第二执行器或 Host 状态语义改动。
- 任务详情的执行日志、Git 提交、上下文、制品按当前尝试/标签隔离；历史尝试读取互不影响。资源 tab 的方向键、Home、End、roving tabindex 和 tabpanel 关联通过。
- 页内搜索、重置焦点、下一页失败保留旧页、按原游标重试并替换新页通过。过期 Preview 和 `allowed:false` Preview 均在 UI 显示拒绝，不渲染链接、文本或“重试分页”；既有 digest、attempt、非法链接单元断言继续通过。

### 故障注入

- **响应丢失**：受控 Run Promise reject 模拟请求结果未知。没有自动重发；只允许“重新读取状态”。没有新快照时操作继续锁定，`sent=1 / reads=1`。
- **恢复**：重新读取得到新的 RUNNING 快照后，“请求暂停”恢复可用，仍只有 `sent=1 / reads=1`。修复不是无条件解锁，而是把失败锁绑定到旧状态快照。
- 这些结果属于**受控故障注入 + 真实 React/Chrome UI**，不是线上执行器实测。安装版真实 Host/SQLite 旅程与受控执行器结果分开记录。

## Windows 原生 UX

最终回执：[Windows summary](evidence/r924/windows-summary.json)。原生夹具仅含隔离测试数据，截图不进入真实账户或项目。

| 检查 | 实际执行与结果 |
|---|---|
| 125% / 150% | Windows 设置逐档选择，新的真实 Chrome 使用 `no_viewport=True`；DPR 为 1.75 / 约 2.10，和 140% 文本缩放比均约 1.4。[125% 浅色](evidence/r924/scale125-dag-light.png) · [150% 暗色](evidence/r924/scale150-dag-dark.png) |
| 中文 IME | **PASS（真实微软拼音）**。Win32 键盘输入产生实际 `compositionstart/update/end`，提交“你好”后仅一个任务匹配，焦点保持，清除筛选恢复图和焦点，`action/reload/open=0`。[组合中](evidence/r924/ime-task-composition.png) · [提交后](evidence/r924/ime-task-after-commit.png) |
| 明暗主题 | 125% 中文浅色、150% 英文暗色真实窗口检查；最终方向按钮颜色分别为白/深蓝与深灰/浅蓝，文字清晰 |
| 高对比度 | Windows“水生”主题实际启用并回读 `Enabled=true`，DAG 连接线、节点内部滚动、焦点和键盘路径通过。[截图](evidence/r924/high-contrast-dag.png) |
| 讲述人 | 实际启动 Narrator，进程及搜索/筛选键盘路径 PASS；**语音内容、朗读顺序和人工听感 NOT_RUN** |
| 恢复 | 结束高对比度关闭、Narrator 无进程、前景 DPI 120（125%）；[恢复回执](evidence/r924/windows-restore-summary.json) |

本机 Chrome 在系统高对比度下仍返回 `matchMedia('(forced-colors: active)').matches === false`。因此这里只声明系统主题与键盘路径通过，不虚构 forced-colors 媒体查询通过。

## 尝试、失败、修复与复验

### 产品问题

1. **R924-FIX-01 · P1 · 已关闭**：新增“响应丢失后读取到 RUNNING”用例首次失败，暂停按钮仍 disabled；[红日志](evidence/r924/w04-refresh-recovery-red.log)。修复为失败锁绑定旧 `status` 快照，新 Host 快照到达自动释放；没有新快照仍锁定。W04 原断言和新断言均通过。
2. **R924-FIX-02 · P1 · 已关闭**：Resume 的 implementation/testing 同为 `T_OK` 时，testing 错显 implementation 的 `VERIFIED`；[红日志](evidence/r924/c08-phase-status-red.log)。修复为完整 TaskKey 匹配，复验显示 testing 自己的 `PARTIAL`。
3. **R924-FIX-03 · P2 · 已关闭**：切换 DAG 阶段后旧 `aria-current` 与纵向状态残留；[红日志](evidence/r924/c08-phase-focus-red.log)。按 `scopeKey + dagPhase` 重建 `DagCanvas`，阶段及嵌入作用域切换均隔离；真实项目/版本路由重建也验证通过。

**产品分级汇总：P0=0，P1=2，P2=1，全部关闭；未关闭 P0/P1/P2=0。**

### 验证脚本与环境尝试

- 固定快照导入第一次指向 `git archive` 解包目录，因该目录没有 `.git` 而失败；改指 bare 镜像后 PASS，快照无差异。这是调用方式问题，不是上游源码差异。
- W04 新用例首次把英文按钮写成 `Pause`，ARIA 快照显示实际为 `Request pause`；修正定位后得到真实 disabled 红结果，再进入产品修复。
- C08 扩充时先按节点序号定位，额外快照节点使序号假设失效；改为按 `phase/taskId` 定位。随后两次把“作用域变化后仍停留 DAG”当成预期，诊断确认真实路由重建并回列表；改为重新打开 DAG 并等待画布，最终 2/2 浏览器旅程通过。
- Windows 原生第一次 125% 通过，但 Caps Lock 与英文输入模式使 `nihao` 成为大写拉丁字母、没有 composition 事件，故该轮 IME **FAIL**，[回执](evidence/r924/windows-ime-attempt1-summary.json)。第二次复位 Caps Lock/输入模式并清空重试后全绿；第三次仅用稳定帧重采最终证据并再次全绿。
- 暗色方向按钮的中间帧曾被怀疑对比度不足；探针证明 150ms CSS 颜色过渡尚未结束，最终颜色对比清晰。最终截图完成过渡，无产品样式修复。

## 证据与经验

1. Windows 浏览器夹具继续统一走 esbuild JS API；Python 使用隔离 venv，Node glob 显式展开并核对 `skipped=0`。
2. 请求结果未知时，解锁依据应是新的 Host 快照，不是“刷新按钮返回成功”本身；否则可能重复派发。
3. DAG 展示状态必须按完整 TaskKey 对齐；图内焦点/方向属于图实例状态，不能跨阶段或嵌入作用域复用。
4. 真实 IME 必须记录 OS 输入与 composition 事件；Caps Lock、输入模式和中间 CSS 过渡都要纳入证据判读，不能用 DOM 合成事件或稳定帧猜测代替原生验证。
5. 性能数据保留冷启动和交互墙钟口径；宽度视口、真实系统缩放、系统高对比度和 forced-colors 媒体查询是不同证据层级。

完整临时日志位于 `D:\xDev\_tmp\tally-i785-r922-ux-k3\r924\logs\`，原生脚本/更多截图位于同一临时根的 `tools\`、`windows\`；临时目录不是长期 GitHub 证据。随 PR 提交的脱敏证据见 [`evidence/r924/`](evidence/r924/)，完整性见 [SHA256SUMS](evidence/r924/SHA256SUMS)。

## 剩余 NOT_RUN 与风险

1. **Narrator 实际语音内容、朗读顺序及人工听感：NOT_RUN**；只证明真实进程与键盘路径。
2. **真实线上执行器、生产部署、付费模型调用：NOT_RUN（本轮明确排除）**；受控执行与故障注入不能替代这些环境。
3. **远端 Woodpecker、独立 UX 审核与 Release Qualification：NOT_RUN**；本记录不替代这些门禁。
4. 主包体积警告保留；性能是单台 Windows/Chrome 定向数据，不构成所有设备性能保证。系统高对比度下 forced-colors 媒体查询仍为 false，按原值保留。
