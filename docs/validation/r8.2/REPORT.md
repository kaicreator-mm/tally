# R8.2 Tally Drive exchange 与 Gemini Web 交接分离验证证据（实施方自测证据，非独立最终验收）

- 工作 Issue：[#781](https://github.com/kaicreator-mm/tally/issues/781)；实施分支：`task/tally-v220-r82-exchange`；任务计划节点：T01–T08。
- 最终源码提交（SOURCE_SHA）：`d4278ec8c45455114a357127b659aaf4b0bfdabd`
- 源码树（SOURCE_TREE）：`2fc8e840346d6424e737407b740b8f0290cfed63`
- 远端分支核对：已用 `git ls-remote` 核对远端分支 `refs/heads/task/tally-v220-r82-exchange` 当前 HEAD 即 `d4278ec8c45455114a357127b659aaf4b0bfdabd`（T08 旅程源码提交与 H04 白名单测试提交均已包含）。
- 阶段与提交关系（如实区分，不混签）：
  - T08 旅程源码提交 `e9cba9601bbd248b2ac8bf052d0383ccdc62827f`（tree `54e24e41221c9a4ba7421336acd1a7490970a0e1`）。
  - 三个生产 hotfix 提交：`86b9b971b66b8806df007ce5a6cd7d8320bd6537`（GitHub 422）、`7abe726a20f49b12de10c21d05061f00333c2b52`（对话框 Escape）、`8b83acd660d9d4da3ca1c82b18f4221bc7c51e9e`（writer.lock PID 陈旧锁恢复）。
  - T08 最后一次完整 5/5 通过运行记录于 `8b83acd6`（tree `34749371111f0df6491bf9a0107064d016948dce`）；之后的 `e9cba960`（T08 测试源码）与 `d4278ec8`（H04 测试白名单适配）均只改测试文件、不改安装包运行文件。两次运行及最终 R8.1 run-all 的 stage integrity pin 完全相同，证明安装包运行字节未变。
- 本证据提交自身的 EVIDENCE_SHA/TREE 不写入自身文件（不内嵌未知值），由主会话提交并推送本证据后从 GitHub 回读给出。
- 环境：Windows 原生（win32 x64）、Node `v24.21.0`、真实 Chrome（Python Playwright 驱动）、真实 rclone `v1.75.1`（仅隔离本地 `alias` 后端，绝不使用真实 Drive）、锁定 SDK `@kaicreator/domain-harness@0.11.11`（原包 SHA-256 `5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3`，经未改动校验脚本核对一致）。

## 1. 结论与状态分层汇总

- **R8.2 节点测试 T01–T08**：合计 **130/130 PASS，0 fail，0 skipped**（见下表逐卡数字与命令）。
- **R8.2 旅程 J01–J12**：**10 PASS + 2 NOT_RUN + 0 FAIL + 0 ENV_BLOCKED**；`engineeringGate.allExpectedMet = true`、`layerSigningConsistent = true`、`uniqueGapsOk = true`。
  - 工程必测 J01–J06、J09–J12 **全部真实 PASS**（合计 **261 项旅程层内检查断言通过**，另 J12 内复跑 R8.1 六组既有测试合计 **123 项子测试通过、0 fail、0 skip**）。
  - J07（真实 Drive）与 J08（真实 Gemini Web）仅因明确外因 **NOT_RUN**，各自记录唯一外部缺口；**绝不以纯函数、假 runner 或本地 rclone 结果代签真实 Drive 或真人 Gemini PASS**。
- **R8.1 保护矩阵（最终 SOURCE_SHA `d4278ec8`）**：
  - `local-matrix`：**44/44 行 PASS**（首次失败的 H04 66/68 与 stage EEXIST 记录完整保留于第 5 节）；四个包 `tsc --noEmit` 全部 exit 0；Web 单测 **171/171 PASS**；生产 `npm run build` exit 0。
  - `run-all`：**allPass = true**（A **21/21**、B **13/13**、JMain **15/15**、extra **4/4**），`sourceTree` 与 `SOURCE_TREE` 完全一致。
- **R4 锁定与 Domain Elements 链接**：
  - R4 元素消费锁 commit `c0b03c7362f665f5b3ec2837173e9ea341631660` / tree `4d540012d87e3aa8bc4f06650a5b8ff5c3dd1fcc`（包 `@kaicreator/de-exchange@0.1.0-alpha.4`，`source-lock.json` SHA-256 `765392777d50ea9d3313f705d60fd3d5de810a37e4d5692b564eb1c975eef227`）。
  - DE 验证证据提交 commit `de32a60b05a3168ea8bf459d733b3fed3ae67672` / tree `b6bd98e6f0aa62ee4fb3f6ca3f78c63577eff954`（远端分支 `task/domain-elements-r4-exchange` HEAD 经 `ls-remote` 核对一致）。
- **本证据完整性**：本目录含自排除 `SHA256SUMS`（覆盖目录内除自身外全部 **50** 个文件，含 `.gitattributes` 以 `* -text` 保持逐字节哈希稳定），已实际执行哈希逐项校验全部通过；敏感扫描 **0 命中**。`OUTPUT_LEDGER.md` 仅追加 1 行 R8.2 记录，未改动历史行。

## 2. 规范层级分开统计（不可由一个层级代签另一个）

ACCEPTANCE 六个规范层级与单列补充子层统计如下（数据来自 `results.json.byLayer`）：

| 层级 | 层级条目数 | PASS 层数 | FAIL 层数 | NOT_RUN 层数 | 检查断言 pass / fail |
|---|---|---|---|---|---|
| `pure` | 1 | 1 | 0 | 0 | 8 / 0 |
| `fake-runner` | 2 | 2 | 0 | 0 | 13 / 0 |
| `real-rclone-local` | 5 | 5 | 0 | 0 | 90 / 0 |
| `real-drive` | 1 | 0 | 0 | 1 | 0 / 0 |
| `human-gemini-web` | 1 | 0 | 0 | 1 | 0 / 0 |
| `installed-browser` | 2 | 2 | 0 | 0 | 47 / 0 |
| 补充：`installed-host`（安装版非浏览器 Host/CLI/子进程层） | 5 | 5 | 0 | 0 | 79 / 0 |
| 补充：`real-github-get`（真实 GitHub 只读 GET 层） | 1 | 1 | 0 | 0 | 20 / 0 |
| 补充：`typecheck`（类型检查层） | 1 | 1 | 0 | 0 | 4 / 0 |

## 3. R8.2 节点测试 T01–T08（命令、退出码与统计）

| 节点 | 可重放命令 | tests / pass / fail / skipped | 状态 | 覆盖层级 |
|---|---|---|---|---|
| T01 | `node --test "tests/v220/nodes/R82/T01/*.test.mjs"` | 17/17/0/0 | PASS | pure、fake-runner、real-rclone-local、installed-host |
| T02 | `node --test "tests/v220/nodes/R82/T02/*.test.mjs"` | 19/19/0/0 | PASS | pure、fake-runner、real-rclone-local |
| T03 | `node --test "tests/v220/nodes/R82/T03/*.test.mjs"` | 22/22/0/0 | PASS | pure、fake-runner、real-rclone-local |
| T04 | `node --test "tests/v220/nodes/R82/T04/*.test.mjs"` | 25/25/0/0 | PASS | pure、fake-runner、real-github-get |
| T05 | `node --test "tests/v220/nodes/R82/T05/*.test.mjs"` | 19/19/0/0 | PASS | pure、fake-runner、real-rclone-local |
| T06 | `node --test "tests/v220/nodes/R82/T06/*.test.mjs"` | 10/10/0/0 | PASS | pure、fake-runner、installed-browser |
| T07 | `node --test "tests/v220/nodes/R82/T07/*.test.mjs"` | 13/13/0/0 | PASS | pure、fake-runner、real-rclone-local、installed-host |
| T08 | `node --test "tests/v220/nodes/R82/T08/*.test.mjs"` | 5/5/0/0 | PASS | pure、installed-browser、real-rclone-local、real-drive、human-gemini-web |

- 脱敏测试摘要日志：[evidence/logs/node-tests-final-summary.txt](evidence/logs/node-tests-final-summary.txt)；逐节点 RED/审查 RED/GREEN 汇总：[evidence/logs/t01-t07-red-review-green-summary.json](evidence/logs/t01-t07-red-review-green-summary.json)。
- 可重放旅程入口：模块 `tests/v220/journeys/r82/run.mjs` 导出 `runR82Acceptance(opts)`；CLI 命令 `node tests/v220/journeys/r82/run.mjs --evidence <输出目录>`（可选 `--only J01,...`、`--work <目录>`）。节点验收命令为 `node --test "tests/v220/nodes/R82/T08/*.test.mjs"`。

## 4. J01–J12 主矩阵（逐项状态、分层与证据相对路径）

| 编号 | 状态 | 分层明细（层状态，pass/fail） | 汇总 pass/fail/skip | 备注与脱敏证据（相对路径） |
|---|---|---|---|---|
| J01 | PASS | installed-host(PASS, 18/0)、installed-browser(PASS, 8/0) | 26/0/0 | 通过检查数 26；[j01-installed-recovery.json](evidence/matrices/j01-installed-recovery.json) |
| J02 | PASS | real-rclone-local(PASS, 20/0) | 20/0/0 | 通过检查数 20；[j02-real-rclone-local.json](evidence/matrices/j02-real-rclone-local.json) |
| J03 | PASS | real-rclone-local(PASS, 14/0) | 14/0/0 | 通过检查数 14；[j03-failure-priority.json](evidence/matrices/j03-failure-priority.json) |
| J04 | PASS | pure(PASS, 8/0)、real-rclone-local(PASS, 12/0) | 20/0/0 | 通过检查数 20；[j04-code-zip-pure.json](evidence/matrices/j04-code-zip-pure.json)、[j04-http-worktree-invariants.json](evidence/matrices/j04-http-worktree-invariants.json) |
| J05 | PASS | real-rclone-local(PASS, 8/0) | 8/0/0 | 通过检查数 8；[j05-data-preview.json](evidence/matrices/j05-data-preview.json) |
| J06 | PASS | real-github-get(PASS, 20/0)、fake-runner(PASS, 7/0) | 27/0/0 | 通过检查数 27；[j06-real-github-get.json](evidence/matrices/j06-real-github-get.json)、[j06-branch-drift-fake.json](evidence/matrices/j06-branch-drift-fake.json) |
| J07 | NOT_RUN | real-drive(NOT_RUN, 0/0) | 0/0/0 | REAL_DRIVE_EXPLICIT_APPROVAL_MISSING；见分层记录 |
| J08 | NOT_RUN | human-gemini-web(NOT_RUN, 0/0) | 0/0/0 | GEMINI_HUMAN_SESSION_NOT_STARTED；[J08-manual-todo.json](evidence/j08/J08-manual-todo.json)、[manual-steps.txt](evidence/j08/manual-steps.txt) |
| J09 | PASS | real-rclone-local(PASS, 36/0)、installed-host(PASS, 20/0) | 56/0/0 | 通过检查数 56；[j09-part-a-real-rclone.json](evidence/matrices/j09-part-a-real-rclone.json)、[j09-process-kill-restart.json](evidence/matrices/j09-process-kill-restart.json) |
| J10 | PASS | installed-browser(PASS, 39/0) | 39/0/0 | 通过检查数 39；[j10-browser-summary.json](evidence/matrices/j10-browser-summary.json)、[j10-01-settings-probe-error.png](evidence/screenshots/j10-01-settings-probe-error.png) |
| J11 | PASS | installed-host(PASS, 15/0)、installed-host(PASS, 6/0) | 21/0/0 | 通过检查数 21；[j11-disabled-fallback.json](evidence/matrices/j11-disabled-fallback.json) |
| J12 | PASS | fake-runner(PASS, 6/0)、installed-host(PASS, 20/0)、typecheck(PASS, 4/0) | 30/0/0 | 通过检查数 30；[j12-r81-subtests-summary.json](evidence/matrices/j12-r81-subtests-summary.json)、[j12-staged-package-and-sdk.json](evidence/matrices/j12-staged-package-and-sdk.json) |

完整 J01–J12 分层字段、期望与实际高亮见 [results.json](results.json) 与 [evidence/matrices/](evidence/matrices/)。每个条目的“命令、预期、实际摘要、退出码、统计、脱敏证据相对路径、PASS/FAIL/NOT_RUN”均可在 `results.json.journeys[*].layers[*]` 逐项核对；节点环境的实施提交与 tree 见 `results.json.pins`。

### J07 真实 Drive：NOT_RUN（外因，唯一缺口）

- 层级：`real-drive`，状态 `NOT_RUN`；`reasonCode` 与唯一 `uniqueGaps` 均为 **`REAL_DRIVE_EXPLICIT_APPROVAL_MISSING`**。
- 实际执行：真实 Drive 调用 **0 次**、上传字节 **0**、未读取用户本机 rclone 配置、绝不推断 `gdrive` 许可（门控源码经单测断言不含 `gdrive` 引用；门控本身 4 组纯单测已 PASS）。
- 后续启动条件（未执行）：操作者显式设置 `TALLY_R82_ALLOW_REAL_DRIVE=1`、获准隔离配置 `TALLY_R82_DRIVE_APPROVED_CONFIG`、逻辑键 `TALLY_R82_DRIVE_APPROVED_REMOTE`、非裸根子目录 `TALLY_R82_DRIVE_APPROVED_ROOT` 与配置别名后，由获准环境重跑；届时才会在获准子目录上传合成包、远端回读、列举、Store 重启再拉取并逐字节核对且不覆盖旧件。本报告不记录任何真实远端地址。

### J08 真实 Gemini Web：NOT_RUN（外因，唯一缺口；材料已备）

- 层级：`human-gemini-web`，状态 `NOT_RUN`；`reasonCode` 与唯一 `uniqueGaps` 均为 **`GEMINI_HUMAN_SESSION_NOT_STARTED`**。
- 边界证明：`humanSimulationPerformed = false`、`geminiBrowserAutomationUsed = false`、`modelApiCalled = false`；未生成任何仿冒回复。
- 已用真实安装版 staged Host 只读 `context-preview`（基于推送提交）与 `prepare`/`package-download` 生成最小交接包并核验内部清单/启动词一致性，**准备阶段远端上传文件数 = 0**：
  - 短启动词：[evidence/j08/launch-text.txt](evidence/j08/launch-text.txt)（SHA-256 `4efea8ed8430bc5ae3027a01399fe412c421bc6b907bc49cda35c6d658fbba49`）
  - 最小包压缩包：[evidence/j08/minimal-package.zip](evidence/j08/minimal-package.zip)（SHA-256 `8bf33dcacd9ddf4bf06ee84f32de4cc6326f70572cf563b8d70650b7192f9400`，CRC 完整性校验通过，含 `START-HERE.md`、`prompt.md`、`task.json`、`manifest.json` 等 7 个文本成员）
  - 最小包展开目录：[evidence/j08/minimal-package/](evidence/j08/minimal-package/)（可直接审阅，无需解压）
  - 人工步骤说明：[evidence/j08/manual-steps.txt](evidence/j08/manual-steps.txt) 与结构化待办 [evidence/j08/J08-manual-todo.json](evidence/j08/J08-manual-todo.json)
- 手工步骤摘要：操作者本人登录已授权 Gemini Web → 手动附加最小包/材料或放入本人获准 Drive 目录 → 粘贴启动词并发送 → 真人取得回复文档/文件并导出 → 由本人经 Tally 收件扫描/下载或既有回交入口导入私有暂存 → 人工核对差异/缺项/冲突 → 显式确认后才提交一次 Snapshot 并关联 `handoffId`。纯人工模拟不属于本批次任何 PASS。

### J05 MT-Pruning 独立缺口（单列，不阻塞 J05 必测）

- J05 合成 CSV/JSONL 必测本身 **PASS**（坏行物理行号 `[3,5]`/`[4,6]`、行数与重复数精确、登记为不可训练 `candidate-dataset`）。
- 独立缺口：`results.json.independentGaps` 单独列出 **`MT_PRUNING_APPROVED_SAMPLE_DIR_NOT_SPECIFIED`**（状态 `NOT_RUN`、`independent = true`、`doesNotBlockMandatoryJ05 = true`）。因未指定 `TALLY_R82_MT_PRUNING_APPROVED_DIR` 获准目录，未做跨项目真实抽样；不会触碰保留集、训练或回写。只读抽样器逻辑（拒保留集/训练子目录、拒软链、前后 SHA 不变）仅在自造临时夹具上经纯单测验证，绝不冒充真实跨项目样本。

## 5. 安装包 pin、R8.1 回归与本地矩阵失败修复链（全部如实保留）

### 5.1 安装包（stage.mjs）pin 与真实性

- 最终 stage integrity pin：**`46b7ac4bbf6dc546a4b9ad5bfc62422b15a3167643b2fc119aeb720bc0a4e222`**，文件数 **909**，`stage.mjs` 退出码 **0**，`integrity.verify` 通过。
- 五个生产依赖（`@kaicreator/domain-harness`、`@photostructure/sqlite`、`node-addon-api`、`node-gyp-build`、`yaml`）全部为真实目录（非符号链接）。
- T08 旅程安装版验证使用真实 `stage.mjs` 全新 OUT 与 `startInstalled`/`start.mjs`；J09 在三个 hotfix 后的真实子进程 SIGKILL→重开测试通过；篡改安装副本 `web/index.html` 时未改动 `start.mjs` 拒绝启动并报 `UNVERIFIED_PACKAGE`。

### 5.2 首次 R8.1 local-matrix 失败与 H04 / stage EEXIST 修复

1. **首次失败（完整保留，未删除分母）**：在 `e9cba960`（tree `54e24e4…`）上运行 R8.1 `local-matrix.mjs`，总 44 行中 **42 PASS / 2 FAIL**（`status=FAIL`）：
   - `reg-H04`：`tests 68, pass 66, fail 2`（exit 1，即 **66/68**）。原因是 T01 新增 rclone adapter 与 T04 新增 GitHub `createGithubCommitContextReader` 公开导出及相应 `node:`/continuity 导入后，H04 `package.test.mjs` 的模块公开面与允许导入依赖白名单未同步——属公共依赖白名单测试适配问题。
   - `stage-mjs-final`：`exit = 1`，**EEXIST**。原因是 `local-matrix.mjs` 固定输出到 `<workDir>/stage-out-final` 而 `stage.mjs` 严格要求全新不存在的 `<OUT>`（非递归 `mkdirSync(out)` 在目录已存在时抛 EEXIST）；复用上次 `workDir` 时旧 `stage-out-final` 残留导致在 Vite 构建完成后（约 3.5s）立即失败。
2. **修复**：
   - H04 公共依赖白名单适配：提交 `d4278ec8c45455114a357127b659aaf4b0bfdabd`（`test(host): cover exchange adapter public dependencies`），**仅改测试文件 `tests/v220/nodes/H04/package.test.mjs` 4 行断言**（纳入 `rclone` 目录与 `published` 的 `continuity` 目录、公开导出 `createGithubCommitContextReader`、`node:` 内建模块前缀），**生产源码零改动**，原测试意图保留。
   - stage EEXIST：以全新/清理后的 workDir 重跑未修改的 `local-matrix.mjs` 与 `stage.mjs`，不改 `stage.mjs` 的“必须全新 OUT”安全规则。
3. **修复后最终通过（SOURCE_SHA `d4278ec8`、SOURCE_TREE `2fc8e840`）**：`local-matrix` **44/44 PASS，0 失败行**（`reg-H04` **68/68 PASS**、`stage-mjs-final` **PASS exit 0**、`reg-M01` **15/15 PASS**、四个 tsc 全 0、Web 171/171）；随后 `run-all` **allPass = true**（A 21/21、B 13/13、JMain 15/15、extra 4/4，stage pin `46b7ac4b…`）。
- 脱敏摘要证据：[evidence/logs/local-matrix-first-and-final-summary.json](evidence/logs/local-matrix-first-and-final-summary.json)、[evidence/logs/run-all-final-summary.json](evidence/logs/run-all-final-summary.json)。

### 5.3 T08 初期 J06 observed 汇总修复与 coordinator 日志脱敏失败修复

- **初次 RED**：旅程实现前 `node --test "tests/v220/nodes/R82/T08/*.test.mjs"` 为 2 个测试文件失败（`0 pass / 2 fail`，exit 1，缺模块）。脱敏 `red` 摘要数字已记录在 [evidence/logs/t08-iterations-summary.json](evidence/logs/t08-iterations-summary.json) 与 `experience.jsonl`。
- **迭代 1（J06 observed 汇总漏传）**：完整旅程内部已达成 10 PASS + 2 NOT_RUN（`engineeringGate.allExpectedMet = true`），但 `journeys-replay` 断言 `J06.observed.realGithubNonGetRequests` 为 `undefined` 失败（4 pass / 1 fail）。原因为测试侧 `runJ06` 汇总 `buildJourneyRow` 时漏传顶层 `observed`。补上 `observed: layers[0] 的观测字段合并`（纳入旅程源码提交 `e9cba960`）后，`J06` 行顶层汇总含 `realGithubGets=10`、`realGithubNonGetRequests=0`、`unpushedPreviewStatus=422` 等真实观测。
- **迭代 2（coordinator 原始日志泄漏扫描拦截）**：修复后再跑得到 4 pass / 1 fail，失败断言正是测试自带的敏感扫描：`coordinator-focused-final.log contains forbidden ...`——原因是外部主会话把一份**未脱敏的原始 coordinator 日志**直接放进了 `_tmp` 交付证据目录（含盘符用户目录路径），测试忠实拦截了它。
- **修复与终态**：把原始 coordinator 日志移出交付证据目录（保留在交付目录之外的同级本地 scratch 中，其 SHA-256 记录于 `evidence/logs/t08-iterations-summary.json` 供外部比对，本报告不嵌入原文件也不写入本机路径），目录内仅保留脱敏 `red` 摘要；全部交付证据经统一脱敏与独立复扫。终态 `coordinator-focused-final-3` 日志对应 **5/5 PASS、0 fail、0 skipped（exit 0）**。

### 5.4 三个生产 hotfix 的 RED/GREEN

| Hotfix | 生产模块 | RED → GREEN（原始计数与关键反例） | 提交链接 |
|---|---|---|---|
| github-422 | `apps/tally-host/src/adapters/github/commit-context.ts` | RED 3 项 0 pass / 3 fail（exit 1：fake 422 判为 UNAVAILABLE、HTTP 返回 503 而非 422、真实 GitHub 422 判为 UNAVAILABLE）→ GREEN 定向 3/3、T04 全套 25/25 PASS；最终 J06 真实 GitHub 未推送 SHA 实测 HTTP 422 / code NOT_FOUND / reason REMOTE_COMMIT_MISSING，commit 请求恰 1 次 | [commit](https://github.com/kaicreator-mm/tally/commit/86b9b971b66b8806df007ce5a6cd7d8320bd6537) |
| dialog-escape | `apps/tally-web/src/features/v220/continuity/ExchangeWorkspace.tsx` | RED 2 项 0 pass / 2 fail（exit 1：无 document 级监听；真实 Chrome 恢复按钮卸载后焦点在 body 按 Escape 对话框计数为 1 未关闭）→ GREEN 定向 2/2（body 与面板内 Escape 各只调用 onClose 一次、关闭后额外 Escape 不触发、Tab trap 保持）、T06 全套 10/10 PASS | [commit](https://github.com/kaicreator-mm/tally/commit/7abe726a20f49b12de10c21d05061f00333c2b52) |
| writer-lock-pid | `scripts/v220/package/start.mjs` | RED 文件记录 3 个失败用例标题（原始文件未带 TAP 汇总行，不补造分母；含真实 init→SIGKILL→open 恢复用例失败）→ GREEN 定向 3/3 全部 ✔（含真实子进程 SIGKILL 后同 dataDir open 成功、活跃外来 PID 与 EPERM 拒绝且不删锁、旧空锁/非法锁拒绝且字节不动）；最终 local-C12 31/31、local-matrix 44/44，M01 原 `{code:EEXIST}` 防多写断言 15/15 未削弱 | [commit](https://github.com/kaicreator-mm/tally/commit/8b83acd660d9d4da3ca1c82b18f4221bc7c51e9e) |

- 脱敏结构化 RED/GREEN 汇总：[evidence/logs/hotfix-red-green-summary.json](evidence/logs/hotfix-red-green-summary.json)（含原始 RED 日志 SHA-256 哈希，原始 RED 文件保存在交付目录之外，不携带本机路径进入本目录）。

### 5.5 T01–T07 关键失败与审查反例修复索引

- **T01**：初始 RED `6/0/6`（6 文件实现前失败）；实现迭代 `iter1/iter2` 为 `15 项 8 pass / 7 fail`、`15 项 9 pass / 6 fail`；安装阶段曾出现 staged 业务包解析 SDK 入口 `ERR_MODULE_NOT_FOUND` 与 J11 检查失败（`2 项 1 pass / 1 fail`）。修复 `stage.mjs` 安装内业务包入口映射 `v220.ts`、真实生产依赖目录复制与四 ID/启动 Host 行为后，`17/17 PASS` 且两次干净 stage pin 一致（提交 `9334bb89`）。
- **T02**：初始 RED `8 文件全失败`；最小跨节点修复 T01 `package-check.ts`（调用方未传 `f.kind` 时不再硬默认 `text` 以免与 manifest kind 误判，改后 T01 17/17 回归通过）；审查反例 RED `19 项 16 pass / 3 fail`（列目录后嵌套变更水位一致性、成员字节总和超限预拉取零 copyto、申报大小瞒报触发实拉 LIMIT 与 Store/文件回滚）→ 修复后 `19/19 PASS`（提交 `81bd8b48`）。
- **T03**：初始 RED `5/5` 失败、初版 GREEN `18/18`；审查取消时机反例 RED `22 项 19 pass / 3 fail`（已提交 receipt/putPreview 后返回 CANCELLED 掩盖已落库写、`manualClassify` 预览失败覆盖旧 override）→ 修复为先完成取消检查、提交后返回 committed 结果并写注册记录，`22/22 PASS`（提交 `2e768bdb`）。
- **T04**：初始 RED `5` 文件失败、`22/22` 初绿；tree 端口审查反例 RED `22 项 19 pass / 3 fail`（无 tree 端口伪造 `entryCount:0` 未拒绝、坏元数据返回 503 而非 4xx、未发真实 tree GET）→ 真实 `GET /git/trees/{treeSha}`、缺端口 fail closed `TREE_PORT_UNAVAILABLE`、坏元数据 `422 INTEGRITY`，`22/22 PASS`（提交 `dc7b4bd9`）；后叠加 422 hotfix 形成最终 `25/25 PASS`。
- **T05**：初始 RED `4` 文件失败；分支范围审查反例 RED `19 项 16 pass / 3 fail`（显式他分支 mappingId 未拒绝）→ 共享 `validateOutboxMapping` `MAPPING_REF_MISMATCH` 校验覆盖 prepare/send/recover，`19/19 PASS`（提交 `4c1beae4`）。
- **T06**：初始 RED `3` 项失败；首轮 Chrome 纯 GUI 在切项目 B 后 `exchange-notes-input` 读取超时（`TimeoutError`，1 项 0 pass / 1 fail）→ 修复 shell/registry DAG stageProps 接线与对话框交互后 `browser-second` 1/1 通过、`8/8 PASS`（提交 `ac1ff6a2`）。同时如实记录 5 项真实 GUI 卡点与缓解（见 `experience.jsonl`）；后叠加 Escape hotfix 形成最终 `10/10 PASS`。
- **T07**：初始 RED `3` 文件失败；首次实现跑 `green-run1` `13 项 10 pass / 3 fail`（崩溃残留租约阻塞 restart-resume 至超时 + HTTP 测试未 await `freePort` 的 origin 错误 + 轮询懒建表 SQL 顺序问题）→ 生产租约改为短 TTL + 每次远端 I/O 与 CAS 事务续期 + 过期感知接管，测试侧修正后 `13/13 PASS`（提交 `e166f86a`）。

以上每条均同时记录在 `experience.jsonl`（含 RED/GREEN 数字、根因、修复方式与对应 GitHub commit 链接）。

## 6. DE overwrite RED/GREEN 链接（上游 Domain Elements 依赖根因修复）

本仓 Tally 的不可覆盖语义直接依赖锁定的上游 Domain Elements R4 `storage.rclone` 实现；该缺陷在 E04 阶段经真实本地 rclone 复现并线性修复（不 amend 历史）：

- **RED（修复前 `752486f`，`--immutable` 被覆盖）**：真实本地 rclone `v1.75.1` 下第二次不同字节 `put B` 覆盖了远端已存在的 A（`overwrittenByB = true`、远端 SHA 从 `shaA` 变为 `shaB`），断言 `non-overwrite violated` 失败，**exit 1**。
  - 上游脱敏归档 RED 证据链接：[overwrite-red.txt](https://github.com/kaicreator-mm/domain-elements/blob/de32a60b05a3168ea8bf459d733b3fed3ae67672/docs/r4/validation/evidence/overwrite-red.txt)
- **修复与 GREEN（修复提交 `c0b03c7`）**：`pull/put` 的 `copyto` 由 `--immutable` 改为 `--ignore-existing`（保留 `--max-transfer` 与 `shell:false`）。
  - 上游修复 commit：[c0b03c7362f665f5b3ec2837173e9ea341631660](https://github.com/kaicreator-mm/domain-elements/commit/c0b03c7362f665f5b3ec2837173e9ea341631660)（tree `4d540012d87e3aa8bc4f06650a5b8ff5c3dd1fcc`）。
  - 真实本地 GREEN 实测：第二笔不同字节 B 因跳过而远端返回 exit 0，**远端 SHA 仍等于 `shaA`、逐字节未被覆盖**；但 `exit 0` 只代表跳过、不代表内容一致——**必须由 Host 做 SHA-256 回读比对，检出不同字节 B 为冲突（`hostReadbackDetectsConflictForB = true`）**，同字节重复 put 幂等去重保留 A，二次拉取本地已有不同内容预检 `CONFLICT` 且不改变本地文件。上游 E01–E04 聚焦测试 **104/104 PASS**、全量检查 **226/226 PASS**。
  - 上游 GREEN 结构化结果链接：[overwrite-green.json](https://github.com/kaicreator-mm/domain-elements/blob/de32a60b05a3168ea8bf459d733b3fed3ae67672/docs/r4/validation/evidence/overwrite-green.json)
  - 上游完整报告与结果：[REPORT.md](https://github.com/kaicreator-mm/domain-elements/blob/de32a60b05a3168ea8bf459d733b3fed3ae67672/docs/r4/validation/REPORT.md) · [results.json](https://github.com/kaicreator-mm/domain-elements/blob/de32a60b05a3168ea8bf459d733b3fed3ae67672/docs/r4/validation/results.json) · [experience.jsonl](https://github.com/kaicreator-mm/domain-elements/blob/de32a60b05a3168ea8bf459d733b3fed3ae67672/docs/r4/validation/experience.jsonl)
  - 上游验证证据提交：[de32a60b05a3168ea8bf459d733b3fed3ae67672](https://github.com/kaicreator-mm/domain-elements/commit/de32a60b05a3168ea8bf459d733b3fed3ae67672)（远端分支 `task/domain-elements-r4-exchange` HEAD 经 `ls-remote` 核对一致）。
- 本仓侧摘要副本：[evidence/de-overwrite-summary.json](evidence/de-overwrite-summary.json)。本仓 T01 真实本地 rclone `CONFLICT` 防覆盖测试（含在 T01 17/17 与最终 local-matrix 内）验证了 Host 侧闭环。

## 7. R8.1 基线与历史证据保护、脱敏与完整性声明

- R8.1 基线 `d1b8a9f7dd387fc7bfbaf1645c52f70ab8e5b00b`；`docs/validation/r8.1`、`docs/validation/r8.1-delta` 及其子目录（含 zero-failure）历史证据与 `SHA256SUMS` **未修改**（本次新增仅限 `docs/validation/r8.2/` 目录与 `OUTPUT_LEDGER.md` 追加 1 行）。
- 本证据只放实施方自测事实：**独立最终验收不由本报告代签**（留给 ChatGPT/独立验收者从 GitHub 重读远端 HEAD/树、锁、证据与反例）。本报告提交时也不伪造或内嵌本证据提交自身的提交号/树哈希。
- 严格脱敏：所有文本（Markdown/JSON/JSONL/TXT/SHA256SUMS）、`minimal-package.zip` 内全部解压条目以及 PNG 文件元数据均经敏感扫描；无本机绝对路径、系统用户名、真实账号/邮箱、token、cookie、口令、私有目录内容、数据库文件、压缩运行时包、第三方依赖目录；截图仅含合成项目与合成测试数据。脱敏扫描命中数：**0**。

## 8. 复验与后续动作

1. 主会话复核本目录与 `OUTPUT_LEDGER.md` 追加行，提交并推送证据提交（本代理未执行任何 `git add`/`commit`/`push`）。
2. 推送后由主会话给出 EVIDENCE_SHA/TREE 与远端分支 HEAD，并在 GitHub 回读核对。
3. 独立核对命令（在仓库根目录执行）：
   - 校验证据哈希：`cd docs/validation/r8.2 && sha256sum -c SHA256SUMS`（预期 `50` 个文件全部 OK）。
   - 重放节点测试：`node --test "tests/v220/nodes/R82/T01/*.test.mjs"` … 至 `T08`（或 `node --test "tests/v220/nodes/R82/*/*.test.mjs"`）。
   - 重放分层旅程：`node tests/v220/journeys/r82/run.mjs --evidence <全新输出目录>`（离线环境不授予 Drive/Gemini 条件时，预期仍为 J01–J06、J09–J12 PASS 加 J07/J08 外因 NOT_RUN，退出码 0）。
4. 若未来要解锁 J07（真实 Drive）或 J08（真人 Gemini Web）PASS，必须由操作者提供显式许可根/启动人工会话，不可由任何自动脚本推断或模拟。
