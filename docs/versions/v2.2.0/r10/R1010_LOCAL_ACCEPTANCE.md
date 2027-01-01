# TALLY_V220_R1010_LOCAL_ACCEPTANCE_AND_R9_R10_CLOSEOUT

关联 #783、#670、#782、#785、#784；ADS 4.18.0。本文是 Windows 本地独立验收与工程范围裁决，不是 Release Qualification、生产切换、合并或发布授权。

## 1. 固定身份与验收边界

| 项目 | 实际值 |
|---|---|
| 候选分支 | `version/v2.2.0-r10.10` |
| CANDIDATE_HEAD | `32ac2dede61cd99478839929a5e384cc0545ece3` |
| CANDIDATE_TREE | `0c3931b5fa9760733c187e0fdcc88264c4c9abf4` |
| 双父 | `dbb394b657009e29d714e0f9835e8d099d4af5a5`、`52b4aceae5c47dcf98e618c239320c99969d6492` |
| R9.1 源 | `d23f07964e7d1030edcdae13bdcdbb2b79789b36` |
| CI 修复分支 | `version/v2.2.0-r10.10-ci1153`，基于原候选 HEAD 的独立修复分支，未合入原候选或 main |
| CI_FIX_FINAL | `03484a4b7c4fb0466b0bd2fdb5b3f8f430166330` / tree `40f56ed1060a3464dda8ec62a468138150b0f417` |
| 本地环境 | Windows 11 `10.0.26300 x64`；Node `24.21.0`；npm `11.19.0`；Python `3.12.13`（Playwright）及 `3.14.6`；Chrome `159.0.8154.113` |
| 数据与效果 | 一次性中文/空格目录、合成账号和数据、临时 SQLite/安装目录；无 GPU 训练、真实部署或生产项目回退 |

`FETCH_HEAD`、远端分支和精确 HEAD 均为上述候选 SHA；`git show` 的 HEAD/tree/双父一致，三个源提交均为祖先，`PARENT_2_R109..HEAD` 无树差异。验收工位为 detached HEAD，受控源码保持干净。Node/npm/ADS revision `2c395c55569fe2edf3f4135f12d3d069e526d0b7` 均符合锁定。

## 2. 分项裁决

| 范围 | 裁决 | 实际依据与保留边界 |
|---|---|---|
| R9 | **ACCEPT_SCOPED_ENGINEERING_CLOSEOUT** | R9 路由、安装版、R9.1/R9.2 联合回归、真实 Chrome、迁移、取消与恢复通过；不签发完整版本/Release |
| R9.1 | **ACCEPT_SCOPED_ENGINEERING_CLOSEOUT** | R91 verify 11/11、取消/Adapter 50/50、真实 ZCode 安装版链路通过；真实 Codex 模型仍 BLOCKED |
| R9.2 | **ACCEPT_SCOPED_ENGINEERING_CLOSEOUT** | 交互、横纵 DAG、16 组矩阵、八次完整 TaskKey、历史证据复核通过；两个历史日志仍 NOT_AVAILABLE |
| J01 | **PASS_SCOPED** | 55 项安装版检查、390/1280、中英文、六包/五阶段、重启恢复通过；当前显示组合精确 DPR 为 ENV_BLOCKED |
| J02 | **PASS** | 真实 Data→Model→Evaluate→Research+Translation，R9.2 迁移 8/8、R10.4 迁移 19/19；无 GPU/生产部署 |
| J03 | **ACCEPT_SCOPED_ENGINEERING_CLOSEOUT** | 六包、无模型、CPU、历史兼容、恢复、证据与候选身份均独立回读；保留下述 P2 和未验项 |
| R10 总体 | **ACCEPT_SCOPED_ENGINEERING_CLOSEOUT** | 仅工程范围；不自动关闭 #670，不授权 main、tag、release、deploy 或 R11 |

本地工程范围的产品问题 **P0/P1/P2 = 0/0/1**（CI 配置失败、ENV_BLOCKED 和 NOT_RUN 不计入产品 P 级，分别保留在 CI 与未验项中）。唯一保留 P2：单份模型成果只有胜出 adapter 与报告摘要，脱离原始授权 FIT/DEV/RETENTION、CPU/Python/worker、recipe/seed 和输入锁后，不能独立重算非胜出臂及 RETENTION。受控 `FULL_CPU_REPLAY` 通过不消除该边界。本轮没有修改原候选产品源码，没有新增产品缺陷修复。

## 3. 基础回归与工具证据

所有主要命令均由 Windows PowerShell 逐条执行并记录退出码和墙钟耗时；完整字段见 `evidence/r1010-local/*results.json` 和对应日志。

| 命令/范围 | 实际结果 | 退出码 | 耗时 |
|---|---:|---:|---:|
| `node scripts/v220/verify.mjs --task R10` | **36/36**，fail/skip 0；Host/Contracts typecheck 通过 | 0 | 75.739 s |
| R10/R91/H10/K03/E01 + R81/C06 migrations | **98/98**，fail/skip 0 | 0 | 37.208 s |
| `npm --prefix apps/tally-web test` | **184/184**，fail/skip 0 | 0 | 2.999 s |
| Host / Contracts / Engineering / Web TypeScript | 均无错误 | 0 | 12.060 / 2.265 / 7.611 / 15.864 s |
| Web 生产构建 `--manifest` | 176 modules；主包 705.93 kB，gzip 243.81 kB；体积提示保留 | 0 | 5.655 s |
| runtime gate | `ok=true`，零发现 | 0 | 0.498 s |
| `node tests/v220/cutover/smoke.mjs` | **956 文件**；恢复、篡改拒绝；pin `d94ec09b979b6b591e5d83d9854f63f15d6c14b60e63fe76e3038bd227e763ac` | 0 | 36.305 s |
| `node scripts/v220/verify.mjs --task R91` | **11/11**；Host/Engineering typecheck、Web 184/184、构建通过 | 0 | 47.108 s |
| E01 isolation + E03 adapter + H10 dispatch | **50/50** | 0 | 9.504 s |
| Contracts test | **38/38** | 0 | 1.741 s |

React 既有测试警告和 Vite 大分块提示保留，未作为通过条件隐藏。根包 `task-check` 的 lint/typecheck/test 均未定义而跳过，不把该入口的“全绿”额外计作测试。

## 4. J01 · Windows 原生、真实 Chrome 与五阶段六包

| 驱动 | 实际结果 | 退出码 |
|---|---|---:|
| R10 `browser.py` | 390/1280 × 中英文；mount、延迟响应、确认、缺 provider、fallback、卸载/重挂载 | 0 |
| R9.2 `interaction.py` | 390/1280 × zh-CN/light、en/dark 四组 | 0 |
| R9.2 `pointer.py` | DPR 1/1.25/1.5 × 390/1280，每档横纵共 8 次打开；按住不变、松开一次、零派发/重读 | 0 |
| R9 `production.py` | `R9_ROUTES_PASS` | 0 |
| R8/W04 browser | 1280/390 与 DAG 首次点击旅程通过 | 0 |
| W04 `dag_matrix.py` | 4 拓扑 × 1/10/50/100 = **16/16**；横纵、键盘、长名称、滚动、筛选、阶段状态 | 0 |
| R81/C08 | **23/23** | 0 |
| R91 `chat.mjs --software` | PRD/ARCH/D1/IT/Q1/Q2/Q3/QA 八次主动派发，完整 TaskKey；`R91_SOFTWARE_UI_PASS` | 0 |
| R10 `windows.py` | **55/55 checks**；真实 staged 安装包、Host、SQLite、Chrome、Python worker | 0，128.591 s |

安装版实际创建并使用通用、软件、数据、微调、评测和研究项目，Translation 可附加；六类预览、锁定、解锁恢复、版本锁、升级差异、双窗口 CAS、专业表单、五阶段导航、快速切换旧响应隔离和重启恢复均通过。既有软件项目可继续读取和操作。

模拟像素比只证明布局/指针矩阵，不记作系统缩放。真实 Windows Settings 驱动先完成 100→125→150→原值演练，再进入安装版：

- 初始设置为 **125%**；设置档位可真实切换，结束后恢复 **125%**。
- 100% 档的新 Chrome 实测 DPR **1.399999976**，原断言要求 1.0，安装版以 exit 1 保留失败。
- 环境探针进一步记录 100/125/150 档实际 DPR **1.4/1.75/2.1**，恒为档位的 1.4 倍；不是 viewport 或 `deviceScaleFactor` 模拟。
- 结论为 **ENV_BLOCKED(CURRENT_DISPLAY_RATIO_1_4)**，不是布局或业务 PASS，也没有修改原候选断言。带缩放驱动的整次运行在首个 DPR 反例处停止，机器回执为 **53/55 checks / FAIL**，未在该次运行执行后两项撤权/恢复检查；这两项由先前无缩放驱动的完整 55/55 运行覆盖，不伪称“带缩放驱动 55/55”。[R9.2 原锁定回执](../r92/evidence/r926/native-summary.json)中的三档精确 DPR 证据另行复核，不伪造成本轮精确复现。

## 5. J02 · 安装版跨项目旅程与配对迁移

55 项真实安装版主旅程覆盖：

1. Data 生成并验收合成中缅 FIT，Translation coverage 写入证据；未验收、错误用途返回 409。
2. 从数据集成果创建 Model，`recipe` 自动绑定来源项目/版本/成果 SHA；真实 CPU 半程暂停、Host 重启、D2 恢复、连续对照、单次 checkpoint 消费通过。
3. 从模型成果创建 Score，原 DEV 重载一致；从回放报告创建 Research，`compare` 自动绑定；三次后续项目绑定均核对。
4. `FULL_CPU_REPLAY` 双臂及 RETENTION 数值一致，实际决策 `ROLLBACK_TO_BASELINE`；受保护原文不归档。
5. QUALIFIED、NEGATIVE、INCOMPLETE、STOPPED，双向退化不可被平均值掩盖；预注册 proof 篡改、正文改写重挂 review SHA 均由 R10 专项返回 409。
6. 重复 produce/消费拒绝，经验作者不能自审，未审核经验不参与后续预览；部署只建立引用，`deploymentAuthorized=false`，无自动部署/晋升。
7. 最上游撤权时 Data/Model/Score/Research 及 manifest 均 403，独立 Research 仍 200；恢复后链接、成果 SHA 与报告来源准确。

配对副本迁移使用原锁定源码和固定 SDK：

- R9.2 `dbb394b6` → 当前：`migration.py` **8/8**，`extensions/1`、`extensions/2` 按序追加，冷开不重复，原成果/TaskKey 保留，旧包拒绝新库，配对备份回退且原始字节不变。
- R10.4 `3256db6b` → 当前：`migration-r104.py` **19/19**、20 条命令；未切换直开 FENCED 且零写入，受控切换、旧锁、重开、回退通过。

首次调用两个迁移脚本缺少必需 source/evidence 参数，exit 2；`general-ui.py` 被误作独立入口，exit 1。这些是驱动调用错误，已保留原日志。准备真实旧源工位和参数后两套迁移均 exit 0；通用工程由 R10 36/36 中实际 Host 驱动的 `general.test.mjs` 覆盖，未把错误入口算作产品 FAIL。

## 6. J03 · 独立身份、SDK、历史与真实进程

- R10.9 `research-local/SHA256SUMS`：**37/37 OK**，含 10 张 PNG。
- R9.2 历史脚本在原锁定提交复核：旧档 **46 项可验、2 项缺失**；R9.2.6 增量 **9/9**、三档回执、八个完整 TaskKey、零意外动作。两个缺失仍为 `r923/r8-windows-before.log`、`r8-windows-after.log`，没有补造。
- 六包目录实读：Engineering/Software/Data/Model/Research `0.2.0`，Translation `0.1.0`；通用工程 12 节点无缺失能力，Model CPU provider 可用。
- 完整私有归档 `dh-sdk-0.11.11-r4-exact.tar.gz`：SHA-256 `c3607b166123ffd32afa25377b418a3af0c77978e98b5f936760ec72a6bf0e81`（[实际摘要计算](evidence/r1010-local/sdk-archive-and-core-digests.log)），实际解包 **13 包**。
- 两个全新目录离线安装/位移重装均通过，lock `aec24a4120dc8bb1ffc41b9f7cef0948a9a323ab363b17795ab6543fe0529461`；`SDK_CONSUMER_CHECKED 0.11.11` 公开导入通过。core 为 1,412,226 字节，SHA-256 `5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3`。没有用 core 冒充完整发行包。
- 真实安装版 ZCode：CLI 发现、真实 HTTP 派发、文件/diff、取消进程树、重启不重复启动、外部进程保护、Attempt/资源账本全 PASS，受管启动总数 2。
- Codex/ZCode E03 独立复跑 **24/24**；这些是受控传输与故障注入。[真实 Codex 既有回执](evidence/r1010-local/codex/agent-receipt-native.json)仍为 `BLOCKED_MODEL_NOT_ACCESSIBLE/CATALOG_UNAVAILABLE`，没有从 ZCode 或模拟 broker 转签。
- 原候选最终 R10 再复跑仍为 **36/36、exit 0，75.908 s**。此前一次内联 PowerShell 被 Bash 提前展开 `$sw`/`$code`，Node 未执行；已作为驱动错误单独留档，改用 `.ps1` 后取得上述真实结果。

## 7. CI 失败、整改与远端回执

### 原候选 #1153 · FAIL（保留）

Drive 原日志 SHA-256 `18a34cc361754fcaf494bc2efa07872b42bafd8caeba6b7b1418f377fb4dc245` 已核对。318 项中 306 pass、9 fail、3 skip；9 个入口均在 `engineering.ts` 导入时找不到 `@kaicreator/domain-harness`，不是 9 个业务断言失败。

本地仅 ajv 复现为 318 中 305 pass、10 fail、3 skip，额外一项为 Windows 上的 Linux 路径断言。提供固定 SDK 后同组为 479 中 473 pass、3 fail、3 skip，三项均为 Linux/固定盘符平台断言；九个原模块失败入口另跑为 170 中 168 pass、2 fail，两个也是平台/固定盘符断言。以上 Windows 数字不冒充 Linux CI PASS。

### 修复分支 #1154 · FAIL（保留）

首个修复提交 `552a45884d535c5b1458baa9c8b141f72553b081` / tree `6746f7976e2524d330316dc4d101954a823890e5`。本地从固定公开源码重建 core，大小/SHA 均匹配，W02 3/3、`verify.mjs --ci` 源码级检查通过（另有 **41 个 NEEDS_PRIVATE_SDK 任务 NOT_RUN**，不是全量任务通过）、runtime gate 通过，完整 SDK 缺失控制仍 exit 2。

Woodpecker #1154 在 `v2-core-business-and-host-tests` 中以 **exit 127** 失败：镜像无 `curl`，尚未执行测试。Drive 日志 SHA-256 `cdf4b8d1dc726c6607f3dd518e82b175bd5ca8d139531d2c8df62239b8ffa481`。随后改为 Node 24 内置 fetch；本地第一次 64 MiB 安全上限被约 103 MiB 固定源码归档触发，三次 `SOURCE_SIZE`，未写入或接受归档，再调整为有界下载并重走完整复验。每次失败均未删除测试或放宽 SDK 摘要。

### 修复分支 #1155 · FAIL（保留）

第二版提交 `283c68c8fc1caad3a4951d11ca34ceafd0fae4e1` / tree `483e02ff0e1c76445553b28e930569b9a1579d68` 的 Node fetch、103 MiB 下载、上游构建及 core 大小/SHA 校验均成功，日志含 `V220_SDK_CORE_SOURCE` 和预期 `V220_SDK_CORE_SHA256`。但旧步骤随后仍只复制 ajv，未把 tarball 安装到 `node_modules`，因此同一 9 个入口再次 `ERR_MODULE_NOT_FOUND`。Drive 日志 SHA-256 `0f904481a69a760eb04325b64caa27394464ff84b44f9ce0ded2c9450f80c312`。这证明“文件存在且摘要正确”不等于“运行时依赖已安装”。

第三版提交 `964f2152b495fa246583ac0123cbd5505334131a` / tree `08e09788d726b84adde4ff5bf1da680e15373a87` 将三个相关步骤统一改为按原 lock 执行 `npm ci`，同时安装固定 SDK 与 ajv；本地相关业务/引导/发布测试 **103/103**。

### 修复分支 #1156 · FAIL（保留）

核心旧测试步骤已通过，但 `v220-task-source-verify` 的 A01 为 **37/39**：两条旧 CI 合同断言仍要求“不得读取 business manifest 安装”及“三个步骤各自只复制 ajv”。Drive 日志 SHA-256 `3e8a06fbc65064278451df866feec0a97581b8124be003c3061fb4dad0a1b0da`。这是 CI 供应链合同已改变而测试未同步，不是业务断言失败。

第四版提交 `03484a4b7c4fb0466b0bd2fdb5b3f8f430166330` / tree `40f56ed1060a3464dda8ec62a468138150b0f417` 将两条断言替换为更严格的新合同：三个消费步骤必须先物化/校验 core 再执行 lock `npm ci`；两个直接 business 测试步骤必须保证安装在测试之前；lock 同时固定 SDK 与 ajv 8.17.1。测试总数保持 39，本地 A01 2/2 和完整源码级 `--ci` 均通过（41 个私有任务仍 NOT_RUN）。Woodpecker #1157 已触发，最终状态见下。

### 修复分支 #1157 · PASS

精确修复提交 `03484a4b7c4fb0466b0bd2fdb5b3f8f430166330` / tree `40f56ed1060a3464dda8ec62a468138150b0f417` 的 [Woodpecker #1157](https://ci.kaicreator.com/repos/12/pipeline/1157/1) 已由 GitHub commit status 回读为 **success / Pipeline was successful**，状态时间 `2027-01-01T16:46:56Z`。这是 CI 修复分支的远端通过回执；原候选 #1153 和中间修复 #1154/#1155/#1156 的 FAIL 均保留，未改写。

成功状态回执与成功日志可用性分开记录：首次查询时 Drive `Logs/woodpecker/tally/1157` 尚未同步，故不把未读取的成功日志或推断测试数写成已核验。本地 A01 2/2、相关业务 103/103、源码级 `--ci` 与原候选完整回归均已实际执行；远端结论只引用上述精确 SHA 的 success 状态。

原候选的远端 FAIL 历史不被本地成功覆盖。只有独立修复分支的新精确 SHA 回执可用于判断 CI 修复；该分支不合入原候选或 main，也不构成发布资格。

## 8. 未验项与 R11 交接

| 项目 | 状态/后续 |
|---|---|
| 当前显示组合精确 100/125/150 DPR | **ENV_BLOCKED**；在可识别并消除 1.4 倍显示/远程桌面系数的设备上重跑原断言，结束恢复原设置 |
| 真实 Codex 模型与安装版 Codex 派发 | **BLOCKED_MODEL_NOT_ACCESSIBLE**；需要可访问模型目录后单独复验，不从 ZCode 转签 |
| 单份模型成果独立重算 | **P2 保留**；提供原始授权输入和固定环境，或以受控非胜出臂/RETENTION 证据另审 |
| GPU、真实模型权重和翻译质量、付费 API | **NOT_RUN，交 R11**；需要设备身份、显存、输入锁、实际步数、质量与成本回执 |
| 持久 worker 异常终止自动恢复、生产部署/切换 | **NOT_RUN，交 R11**；本轮只有受控暂停/重启恢复和引用，未启动真实部署 |
| Narrator 实际语音与多显示器/物理显示器组合 | **NOT_RUN**；不由视口、截图或单台显示环境推断 |
| Linux/macOS 安装版产品行为及非 Chrome 浏览器 | **NOT_RUN**；本轮真实安装版仅 Windows + Chrome，Linux CI 只作源码/合同检查 |
| R9.2.3 两份历史日志 | **NOT_AVAILABLE**；保留原始缺项，不补造 |
| main 合并、release、生产部署、#670 整体关闭、R11 启动 | **未执行** |

## 9. 证据索引

`evidence/r1010-local/` 保存原始远端失败日志、脱敏后的本地失败/整改/复验日志、机器回执、结果计数、真实安装版截图和 `SHA256SUMS`（**111/111 OK**；首次 CRLF 校验失败日志保留，LF 复验通过）。原始 #1153/#1154/#1155/#1156 日志字节未改；#1157 保存 GitHub success 状态 JSON，成功日志两次查询均为 NOT_AVAILABLE。其他本地日志统一 UTF-8 并脱敏。未归档 SDK、凭证、真实用户数据库、保护集原文、模型权重或 adapter 正文。`EXPERIENCE.md` 已追加本轮经验，`docs/research/v2/OUTPUT_LEDGER.md` 已登记本报告。
