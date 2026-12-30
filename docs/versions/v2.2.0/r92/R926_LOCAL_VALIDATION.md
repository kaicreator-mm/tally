# Tally v2.2.0 R9.2.6 · Windows 最终增量复验

[R9.2.6 全局验收](CLOSEOUT.md) · [R9.2.5 Windows 验证](R925_LOCAL_VALIDATION.md) · [脱敏证据](evidence/r926/) · PR #785

本轮基线为 **`07d3064a31704609971e765bdb05880268374725`**，树 **`ec0121096e2a4da186dc7dc5898c8da7d5f036be`**。实际验证的指针修复源码为 **`6e89039a072ccd23104363293f8de930d4b0d3cf`**，树 **`2516346ae740ed1ced29cc45cdedd0442c366cd8`**；基线相对该源码只增加后续文档/证据，`apps`、`packages`、`scripts` 无差异，`apps` 树为 `dfb848133e8557456ea92d83a2d82dfc40684628`，`DagCanvas.tsx` Git blob 均为 `a54f4b2c3bd843e185b875cf1397912745ef2e7b`。

本文是 Windows 本地实现者最终增量复验，不是独立审核、远端 CI、版本封板或 Release PASS。复用 R9.2.1–R9.2.5 已通过的同源证据，不重复无关历史测试。本轮没有生产源码修复；最终提交和树由交付回执输出，避免在本文嵌入自引用哈希。PR #785 在核验时为 OPEN/DRAFT；未合并、未转 Ready，未对 PR #782 调用任何写操作，未执行生产部署。

## 环境与隔离

| 项目 | 实际值 |
|---|---|
| OS | Windows 11，10.0.26300 x64，win32 原生进程 |
| Node / npm | 24.21.0 win32 x64 / 11.19.0 |
| Python / Playwright | 3.14.7 / 1.63.0 |
| Chrome | Google Chrome 159.0.8154.113，Windows 原生可执行文件与真实窗口 |
| 系统缩放 | 通过 Windows“设置 → 系统 → 屏幕 → 缩放”实际选择 100% / 125% / 150%；每档启动新的 Chrome，`no_viewport=True`；结束恢复初始 175% |
| 模型与数据 | 受控 `FIXTURE_MODEL` / `FIXTURE_VERIFIER`；临时 SQLite、项目 `p1`、独立 owner/reviewer 会话；不访问生产账户、真实业务仓库或付费模型 |
| 原生 DAG 夹具 | 合成项目 `isolated-r926`，Q1/Q2/Q3/QA 与长中文/连续长英文名称；记录 `open/action/reload` 计数和完整 TaskKey |

系统 DPR 回执分别为 **1 / 1.25 / 1.5**。没有把 Playwright viewport 或 `deviceScaleFactor` 模拟结果冒充 Windows 系统缩放。390/1280/1920 宽度矩阵另行由 `dag_matrix.py` 覆盖，证据层级分开记录。

## 最终自动化结果

所有命令均在完整 Git 工位根目录执行并保留真实退出码；当前生产包在软件旅程前重新构建。完整机器回执见 [regression-summary.json](evidence/r926/regression-summary.json)。

| 范围 | 结果 |
|---|---|
| `npm --prefix apps/tally-web run build -- --manifest` | **PASS**，exit 0；主包 689.21 kB / gzip 237.38 kB，保留既有体积提示 |
| `python tests/v220/nodes/W04/browser.py` | **PASS**，exit 0；含窄屏 Q1 首次按住、等待两帧、松开，以及执行/恢复计数断言 |
| `python tests/v220/nodes/W04/dag_matrix.py` | **PASS**，4 拓扑 × 1/10/50/100 共 **16/16**；横纵布局、定位、前后继、边高亮、长名称、滚动、筛选、Tab/Shift+Tab/方向键和 390/1280/1920 宽度通过；`DAG_KEYBOARD_NO_EXECUTION_PASS` |
| `node tests/v220/nodes/R91/chat.mjs --software` | **PASS**，八次真实 UI dispatch envelope 均断言完整 TaskKey；受控模型、校验器、临时项目及双账户，候选→验证→交付→运维项目通过 |
| `node --test tests/v220/nodes/R81/C08/browser.test.mjs` | **PASS，2/2，0 fail，0 skip**；脚本化 Chrome 矩阵及真实 Host + 生产包 + Chrome 旅程均通过 |
| `node tests/v220/journeys/r92/verify-evidence.mjs` | **PASS**，历史 Git 原始字节 **46/46** 可核验，两个已知缺项仍为 NOT_AVAILABLE |
| Windows 原生三档 DAG | **PASS，3/3**；详细回执见 [native-summary.json](evidence/r926/native-summary.json) |

### 八次派发的完整 TaskKey

`software-ui.py` 对每次 `/dispatch` 请求体和响应逐次断言，不依赖搜索结果位置。实际通过的项目/版本均为 `p1/v1`：

| 阶段 | taskId |
|---|---|
| requirements | PRD |
| architecture | ARCH |
| implementation | D1、IT |
| testing | Q1、Q2、Q3、QA |

即八个键分别为 `{projectId:p1,versionId:v1,phase:<表内阶段>,taskId:<表内任务>}`。没有重复派发；测试结束后没有真实执行器或外部模型调用。

## Windows 原生 DAG 指针与键盘覆盖

三档缩放都执行同一组断言，而非只截图：

1. **首次点击与按住/松开：PASS**。依次对 Q1、Q2、Q3、QA 的任务按钮 hover、`mouse.down`、等待两个 animation frame、再 `mouse.up`。按住期间依赖栏保持前一个节点，按钮位置无超过 1 CSS px 的布局移动，`open` 计数不增加；松开后依赖栏才切到当前节点，并只追加一次包含项目、版本、阶段、任务 ID 的完整键。
2. **焦点与依赖高亮：PASS**。鼠标焦点落在子按钮时不提前展开追踪；卡片自身获得焦点、`:focus-visible` 键盘焦点及卡片 `click` 仍即时更新当前节点、相关卡片和入边/出边高亮。
3. **长名称：PASS**。长中文 Q1 与连续长英文 Q2 均超过固定节点高度并使用节点内部滚动；三档回执分别为 Q1 `244>208/208/209`、Q2 `313>208/208/209`。
4. **横向与纵向布局：PASS**。两个方向均完成定位、依赖追踪和方向键移动，画布可滚动，页面无横向溢出。
5. **Tab / Shift+Tab / 方向键：PASS**。卡片到子按钮及反向返回、横纵方向前后继移动均符合焦点顺序；键盘焦点及时更新依赖栏和边高亮，没有触发 `action/reload/open`。
6. **阶段切换：PASS**。从 testing 切到 implementation 后旧当前节点、`aria-current` 和纵向状态均清空；重新打开图后首次点击 IT 使用 implementation 的完整键，不残留 Q 图状态。
7. **防误执行/重复派发：PASS**。每档四个 Q 节点加切换后的 IT 共 5 次 `open`，`dispatch action=0`、`reload=0`；软件工程旅程的八次 dispatch 另由请求 envelope 精确核对。

截图均为隔离合成数据：[100% 横向](evidence/r926/scale100-horizontal.png) · [100% 纵向](evidence/r926/scale100-vertical.png) · [125% 横向](evidence/r926/scale125-horizontal.png) · [125% 纵向](evidence/r926/scale125-vertical.png) · [150% 横向](evidence/r926/scale150-horizontal.png) · [150% 纵向](evidence/r926/scale150-vertical.png)。

## 历史证据补齐

R9.2.3 文档指向的原始目录 `D:\xDev\_tmp\tally-i785-r922-ux-k3\r923\` 已不存在；其中 `r8-windows-before.log`、`r8-windows-after.log` 均为 **NOT_AVAILABLE**。没有重新生成、伪造或从其他日志改名补存，也没有修改原 `SHA256SUMS`。

既有核验脚本继续从指定历史提交的 Git blob 计算 SHA-256：46 项一致，缺失项恰好为上述两份日志。R9.2.5 的同期回执仍可核验，但不能被表述成已读取这两份原始日志。

## 失败尝试、修复与经验

材料性尝试保留在 [attempts.json](evidence/r926/attempts.json)：

1. **GitHub 运输**：直连 fetch 连接重置；通过本机代理刷新 bare 镜像后，从本地镜像快进到指定 HEAD/TREE。首次代理 push 仍被重置；CC-LAN200 的 gh 预检也发生 TLS 握手超时，因此没有传输 bundle 或凭证。随后本机以 HTTP/1.1 重试 push 成功。没有制造空提交或改写分支历史。
2. **原生夹具参数**：100% 第一次把 `no_viewport` 误传给 `chromium.launch`，页面尚未启动；改到 `browser.new_page` 后运行。这是测试脚本错误，不是产品缺陷。
3. **原生坐标取整**：100% 第二次 Q1 按住前后的 y 坐标相差约 0.314 CSS px，追踪栏和打开计数均未变化。保留该失败，将原生 DPI 取整容差设为 1 CSS px；核心“追踪不提前变化、只打开一次、零执行”断言未放宽。
4. **阶段默认视图**：100% 第三次在 implementation 的两节点串行图仍处产品默认列表视图，脚本直接找 `article` 失败；先实际点击“依赖图”再检查新图状态。未把默认列表行为误报为旧图残留。

**产品发现分级：P0=0，P1=0，P2=0，未关闭项=0。修复清单：无；本轮没有修改 `DagCanvas.tsx` 或其他生产源码。** 新增内容仅为本报告、索引和脱敏证据。

经验：指针缺陷必须同时观察“按下期间追踪栏是否不变”和“松开后的完整键/次数”，只检查最终页面会漏掉目标移动；原生缩放需要接受亚像素取整，但不能因此放宽依赖栏、打开次数或执行计数；串行两节点阶段可能默认列表，阶段隔离断言应先进入实际 DAG 视图。

## 证据摘要与剩余风险

提交的证据位于 [`evidence/r926/`](evidence/r926/)：`regression-summary.json` 记录命令、退出码、八个完整 TaskKey 与环境；`native-summary.json` 记录三档真实缩放逐项结果；`attempts.json` 保留失败尝试；六张截图只含合成数据；`SHA256SUMS` 提供完整性索引。原始日志和原生临时驱动保留在 `_tmp/tally-i785-zcode/r926/`，其中可能含本机路径，不直接发布。

1. **远端 Woodpecker、独立 exact-source 审核与 Release Qualification：NOT_RUN**；本地 PASS 不授予合并、发布或部署资格。
2. **Narrator 实际语音内容、朗读顺序和人工听感：NOT_RUN**；本轮未重新声明这些 UX 结论。
3. **真实模型训练、付费模型、线上执行器与生产部署：NOT_RUN（明确排除）**。
4. 三档结果来自单台 Windows/Chrome 和隔离合成夹具；不推断所有物理显示器、远程桌面或多显示器 DPI 组合均已覆盖。
5. Vite 主包体积提示保留；本轮性能数字是定向墙钟样本，不构成跨设备性能保证。
