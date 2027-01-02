# R11-F01 Implementation Evidence (Round 4 — post Round-3 review-FAIL remediation)

## 1. Preserved review FAIL history and exact Round-4 coordinates

- All three prior independent review **FAIL** verdicts are preserved verbatim in `REVIEW_HISTORY.md` and are never overwritten by this report:
  - Round 1 FAIL: source `4791d937dfec3cfe2f9965ade6209c39f9fe4ea3` / head `cd6733f5804a72a059e12a2da8717576b92f709f`.
  - Round 2 FAIL: source `15b4e4af7a693266f8a5504a8cf3653a688fe534` / head `fe80711bf3b11002b615e9363ab185cdc031cb35`.
  - Round 3 FAIL: source `f2a76b5089b3250601feb682b8536e6013605331` / head `320b5e84cd7c176248aca5ba3e57e656c96c1c39`.
- Historical Woodpecker results (facts only; none override a review FAIL and none transfer to new HEAD): pipelines #1175 (`cd6733f5`), #1187 (`fe80711b`) and #1190 (`320b5e84`) all reported GitHub status `SUCCESS` on their respective old heads. Every one of those heads still failed independent review.
- Issue / Claim: #793 / comment `8297583055` (`dispatch_id: tally-v220-r11-f01-builder-20270102-k3`).
- Integration target / base: `version/v2.2.0` at `796109fbe8d65eca8878c380c81cccf7c06eba9b`, base tree `fa06378dcac8e41396494f5b4140bbe2fc0ef622` (contains merged R11-A01 #801).
- **Round-4 source/test commit**: `1d83adccba078eb73dc164f37d2b2b9df2fc0036`, tree `c1c0bcadb6950ec74f1e21c22469d5df5ae49e55`.
- **Evidence commit**: a separate commit on `task/tally-i793-r11-f01-k3` touching only `docs/versions/v2.2.0/r11/evidence/F01/` (exact HEAD SHA/tree reported in Draft PR #805 body and #793 re-review request comment).
- PR: https://github.com/kaicreator-mm/tally/pull/805 — **Draft, OPEN, not merged, no builder self-approval**.
- ADS 4.18.0 `2c395c55569fe2edf3f4135f12d3d069e526d0b7` (`A1_MANUAL_PROTOCOL`); F1 bounded implementation; `validation_owner: independent-validator`, `review_policy: required`.
- Toolchain: Node `v24.21.0`, npm `11.19.0`, pnpm `10.34.5` (`--lockfile=false --node-linker=hoisted`), TypeScript `5.7.2`, Python Playwright + Chromium locally, system `ffmpeg` (`libx264`); Windows `win32 10.0.26300 x64`.

## 2. Strict write set

Only the four contract `allowed_changes` directories changed relative to base `796109fb`:
- `apps/tally-web/src/features/v220/engineering/r11/chat/`
- `packages/tally-engineering-business/src/r11/`
- `tests/v220/nodes/R11/F01/`
- `docs/versions/v2.2.0/r11/evidence/F01/`

No `package.json` or lockfile edits. Evidence files have LF line endings and zero machine absolute paths.

## 3. Round-3 review findings remediation and RED-first counterexamples

Original Round-4 RED logs (run on Round-3 source `f2a76b50` before touching Round-4 code) are preserved in `RED_REVIEW_R3_NODE.txt` and `RED_REVIEW_R3_WEB.txt`:
- Node RED: `exit 1`, **tests 82 / pass 80 / fail 2 / skip 0**. Dedicated Clock P1 real-Chromium test (`props.now` omitted) failed waiting for `p[data-code="PROPOSAL_EXPIRED"]` because mount-frozen `fallbackNowRef` let the expired card execute instead of rejecting with `port = 0`; the full browser suite also failed on the shared `run_clock_check` assertions.
- Web `view.test.ts` RED: `exit 1` (`authBanner` with `expiresAt`-only expired auth returned `revoked: false` instead of blocking).

| 审查项 | Round-3 根因（已核实） | Round-4 整改实现 | 反例验证 | 结果 |
|---|---|---|---|---|
| **新 P1**：`fallbackNowRef` 冻结挂载时钟导致不传 `props.now` 时过期卡仍 consumed、跨日失效 | `TaskChatPanel` 用 `useRef(Date.now())` 作 `props.now` 缺省值并放进 `nowRef`，所有 handler 与视图都读固定 `now` | 删除 `fallbackNowRef`/`nowRef`。维护 `propsNowRef` 每次渲染同步 `props.now`；**所有事件 handler 在执行瞬间计算 `const ts = propsNowRef.current ?? Date.now()`** 传给业务函数与 `checkScopeAuth` 守卫。`props.now === undefined` 时视图 `now` 使用每 50ms 刷新的 `tickNow`（`setInterval` 调 `Date.now()`，mutation 后也刷新），`proposalCardViews` / `listDailySummaries` 用当前时间投影过期状态 | 独立真实 Chromium `Clock P1` 测试（`--mode clock` 与主套件共用 `run_clock_check`）在**完全不传 `props.now`** 下覆盖 6 组场景，见下 | PASS（先 RED 后绿） |
| **P1**：同文本两次发送幂等提示与去重真实性 | 冻结时钟下相同文本总生成相同 `messageId` 得到 `ALREADY_RECORDED`，但 UI 忽略 `res.code` 仍提示“已生成 N 张独立待确认卡”；同长度不同文本又报 `MESSAGE_CONFLICT` | `sendChat` 显式判断 `res.code === 'ALREADY_RECORDED'`：不提交新卡合并，直接报告 `data-code="ALREADY_RECORDED"` 的中文幂等提示（“相同消息已提交，幂等去重（未新增待确认卡，也不重复执行）”，不含“已生成”）；正常新消息才报 `CARDS_PROPOSED_*` 已生成提示 | Clock P1 Case 4（冻结同一时刻两次发同文本 → 卡片数仍为 1，出现 `ALREADY_RECORDED` 提示且不含“已生成”）；Clock P1 Case 5（不同时刻发等长不同文本 → 生成 2 张卡且无 `MESSAGE_CONFLICT`） | PASS |
| **P3**：`expiresAt`-only 的 `authBanner` 与按钮统一 `checkScopeAuth` | `authBanner` 只看 `auth.revoked === true`，按钮只看 `props.auth.revoked`；`expiresAt` 已过期的 auth 显示有效横幅且按钮可点 | `authBanner` 调用 `checkScopeAuth`（支持第 2 参数字时间或 `(lang, now)`，未传 `now` 时用当前 `Date.now()`），返回 `{revoked, code, text}`，文案含“已过期”与 `code`。`TaskChatPanel` 计算 `authBlocked = !checkScopeAuth(props.auth, state.projectId, state.versionId, now).ok`，**所有写按钮和输入框统一用 `authBlocked` 禁用**，根节点保留 `data-auth-revoked` 并新增 `data-auth-blocked`；所有 handler 入口用 `checkHandlerAuth(ts)`（同样基于 `checkScopeAuth`）拦截并给出 `code` | `view.test.ts` `authBanner` 测试（显式 `now` 与两参实时 `Date.now()` 下 `expiresAt` 过期均 `revoked:true`）；真实浏览器 Clock Case 6：`auth.revoked=false` 仅 `expiresAt` 过期时横幅含“过期”与 `AUTH_REVOKED`、所有写按钮 disabled、卡片投影为空 | PASS（`view.test.ts` 先 RED 后绿） |
| **P3**：`REPORT.md` 首行 `'''` | Python 切片偏移把三单引号带进了首行 | `REPORT.md` 改用 `Write` 工具直接写入干净文本，首行精确为 `# R11-F01 Implementation Evidence (Round 4 — ...)` | 提交前脚本断言 `report.startswith('# R11-F01')` 且首行不含 `'` 或 `"` | PASS |
| **P3**：`双重 browser/ 前缀` 路径 | 对已含 `browser/` 前缀的截图路径又拼了一次 `browser/` | 统一约定：`INTERACTION_TRACE.json` 与 `results.json` 内媒体 `file` 路径均以 `evidence/F01/` 为基准（形如 `browser/screenshots/...`、`browser/task-chat-interaction-zh.mp4`）；`REPORT.md` 表格直接写该路径不再重复拼接 | 生成脚本对每个写入文件的路径断言 `(EV / rel).is_file()` 且全证据无 `双重 browser/ 前缀` 子串 | PASS |
| **P3**：`SHA256SUMS` | 旧 `SHA256SUMS` 写仓库根相对路径并混入源码路径，在 `evidence/F01/` 目录内执行标准 `sha256sum -c SHA256SUMS` 找不到文件 | `SHA256SUMS` 只列 `evidence/F01/` 目录内全部证据文件（不含 `SHA256SUMS` 自身），且路径**相对于 `SHA256SUMS` 所在目录**（如 `REPORT.md`、`browser/screenshots/...`）。源码/测试文件哈希单独以 `sourceFilesGitBlobSha256` 存于 `results.json` 保持溯源 | 双环境实测 `sha256sum -c SHA256SUMS`：工作树 `cd docs/versions/v2.2.0/r11/evidence/F01` 与 `git archive HEAD` 解包后在同目录执行均 exit 0 | PASS |

### Clock P1 real Chromium scenarios executed with `props.now` omitted (not passed in props)

All six run against the real mounted `TaskChatPanel` in Chromium without a `now` prop:

1. **Handler instant expiry rejection (`port = 0`)**: seed a `ttlMs: 120` proposal at `T`; in one synchronous JS turn jump `Date.now()` clock to `T + 250` and click confirm **before any interval tick can run**. Handler reads `propsNowRef.current ?? Date.now()` at execution instant, `confirmProposal` rejects `PROPOSAL_EXPIRED`, card state becomes `expired` (`__lastChatState`), and `taskPort.createOrGet` call count is **0**.
2. **Tick-driven view expiry (`port = 0`)**: seed `ttlMs: 120` proposal, advance clock to `T + 400` without clicking and without changing props — the 50 ms view interval ticks `Date.now()` and the card flips in DOM to `data-status="expired"` with confirm button disabled and port calls still **0**.
3. **Cross-day continuation (`props.now` omitted)**: archive a daily summary at `T` (Day 1), advance clock by `24h + 1h` via `Date.now()` offset only (`props.now` still omitted), click “读取跨日线索” (`loadCrossDay` reads `Date.now()` at click instant): cross-day notice reports `跨日线索 1 条` and summary list shows yesterday's `[src:...]` source-attributed clue.
4. **Same text + identical instant idempotency**: freeze `Date.now()` to a constant, send `'用中缅语料训练 8 步'` twice: 1 card remains, notice is `data-code="ALREADY_RECORDED"` containing `幂等` and never containing `已生成`.
5. **Advancing clock distinct sends**: send two different texts of equal character length at `T` and `T + 150` (`props.now` omitted): two distinct cards are created and zero `MESSAGE_CONFLICT` occurs.
6. **`expiresAt`-only auth**: mount with `auth.revoked: false` and `auth.expiresAt` in the past, `props.now` omitted: `[data-revoked-banner]` appears mentioning `过期` and `AUTH_REVOKED`, `data-auth-blocked="true"` while `data-auth-revoked="false"`, all write buttons disabled and card list empty per `checkScopeAuth`.

## 4. Executed local verification results (17 checks, all exit 0)

Executed via a Python battery runner invoking subprocesses with explicit argument arrays and recording real exit codes and start/end UTC timestamps. Raw `.out` logs are retained outside the repo in `_tmp/tally-i793-r11-f01/remediation/`, and `results.json` embeds the parsed, assertion-verified per-step records.

| Check | Command | Exit | Verified result |
|---|---|---:|---|
| F01 focused suite (real R14.1 + real Chromium mount tests incl. Clock P1) | `node --experimental-strip-types --test "tests/v220/nodes/R11/F01/*.test.mjs"` | 0 | **82 / 82 pass, 0 fail, 0 skip** |
| F01 without R14 (`TALLY_F01_DISABLE_REAL_R14=1`) | `TALLY_F01_DISABLE_REAL_R14=1 node --experimental-strip-types --test "tests/v220/nodes/R11/F01/*.test.mjs"` | 0 | **49 / 49 pass, 0 fail, 0 skip** |
| R11 full target (`verify.mjs --task R11`) | `node scripts/v220/verify.mjs --task R11` | 0 | node **106 / 106 / 0 / 0**（A01 24 + F01 82）；`packageChecks` 四项全部 exit 0（contracts typecheck、`apps/tally-web test` 192/192、`apps/tally-web build`） |
| R11 source-only without R14 | `TALLY_F01_DISABLE_REAL_R14=1 node scripts/v220/verify.mjs --task R11 --source` | 0 | node **73 / 73 / 0 / 0**（A01 24 + F01 49） |
| CI source gate both modes | `node scripts/v220/verify.mjs --ci`（无 R14 / 有 R14） | 0 | 均 `CI_SOURCE_CHECKS_PASSED`（`R11` 组 **73/73** 与 **106/106**，0 skip） |
| Web unit tests | `npm --prefix apps/tally-web test` | 0 | **192 / 192 pass, 0 fail, 0 skip**（184 基线 + 8 F01 视图/合并/authBanner 测试） |
| Web production build | `npm --prefix apps/tally-web run build` | 0 | PASS（Vite 生产包构建完成） |
| Runtime gate (source & built dist) | `npm run verify:runtime`；`node scripts/v220/runtime-gate.mjs --web-dist apps/tally-web/dist` | 0 | 均 `ok=true, findings=[]` |
| TypeScript | `tsc --noEmit -p`（contracts、business、web）+ strict r11 定向 tsc | 0 | 全部 exit 0（0 诊断） |
| Business / A02 / R10 regressions | 对应 `node --test` 命令 | 0 | **196/196**、**38/38**、**36/36**（均 0 skip） |

## 5. Real Chinese screenshots and MP4 video (7 screenshots, all paths relative to `evidence/F01/`)

Reproduce on source commit `1d83adccba078eb73dc164f37d2b2b9df2fc0036`:
`node --experimental-strip-types tests/v220/nodes/R11/F01/capture-browser-evidence.mjs`

### 5.1 Chinese PNG screenshots

| 文件路径（相对 `evidence/F01/`） | 字节数 | SHA-256 | 说明 |
|---|---:|---|---|
| `browser/screenshots/01-zh-two-intent-comma-cards.png` | 66098 | `9d815b0e97c64caea994fd37f6d537390d73352d95c2d19ee75942a97bb268d2` | 中文逗号双意图拆两张独立待确认卡（`CONNECTED_R14_1`） |
| `browser/screenshots/02-zh-missing-fields.png` | 68918 | `a601d0e0475586a30fc698ed8dad5542ac67844978d3778592daa6582cc3f78d` | 缺少必填字段时禁用确认并提示先补全 |
| `browser/screenshots/03-zh-confirmed-real-port.png` | 66193 | `bb75dc7ecfc059f843f5d0b659430235544d39084d7ad9fda0c29f9fe8f98c8c` | 经浏览器内异步测试 TaskPort（test double）确认并核验 taskId 属性 |
| `browser/screenshots/04-zh-cross-day-summaries.png` | 79474 | `b2a24b1b91f82d0f4f28a16d656504a258692a006703ea6ba67814ff4952065e` | 跨日续接：按日有来源的线索摘要（非任务状态/审批/训练指令） |
| `browser/screenshots/05-zh-revoked-ui-projection.png` | 48166 | `866589e150385d82540e2d674639d370f7eb92222fe359b5022e6520f283a04c` | 统一 checkScopeAuth 的撤权投影：新横幅文案、0 卡、0 摘要、全禁用 |
| `browser/screenshots/06-zh-partial-no-r14-manual.png` | 56717 | `feaab4e0ece14c6e5544520ab038680118c1f4d03a34ef5d389d1c4c647f27b5` | `PARTIAL_NO_R14` 部分完成横幅下手动入口仍可用 |
| `browser/screenshots/07-zh-out-of-order-two-consumed.png` | 65364 | `16d1093ab43ffc05cfcd523afe4b2e67e8ea9fd66d7ad26b7d45622cbc770b74` | 双卡乱序 resolve 后两卡均 consumed、taskId 各不相同 |

截图 05、07 已在采集完成后人工用图像查看器顺序读取核验（中文清晰无乱码，05 显示统一文案 `授权已撤销、已过期或已失效（AUTH_REVOKED）`，07 两卡均 `consumed`）。

### 5.2 Real video

- 文件路径（相对 `evidence/F01/`）：`browser/task-chat-interaction-zh.mp4`
- 编码参数（ffprobe 实测）：`h264` / `yuv420p`，分辨率 `1360x1060`，时长 **12.400000 秒（12.40s）**，字节数 **891406**。
- SHA-256：`2a7f414ef913cffea08e0e554fd86280b5058e78b075e4146b37810e34d7b295`
- 已抽取视频 11 秒处帧并顺序读取人工查看：画面为两张卡乱序确认后均 `consumed` 的真实界面。
- 录制与测试端口说明：视频来自 Playwright 原生 `record_video_dir` 录制真实浏览器会话，经系统 `ffmpeg` libx264 编码。其中的 TaskPort 为**浏览器内异步测试 TaskPort（页面内 async test double，非真实 Host 持久化后端）**，用于验证组件/状态机与端口异步协议，不代表 Host 数据库持久化已接线（G01 职责）。

## 6. Evidence integrity and `SHA256SUMS` convention

- `SHA256SUMS` 位置：`docs/versions/v2.2.0/r11/evidence/F01/SHA256SUMS`。
- 覆盖范围与路径基准：覆盖该目录下全部证据文件（含 `browser/`、`execution-pack/`、所有 RED 日志、`REVIEW_HISTORY.md`、`REPORT.md`、`results.json` 等，排除 `SHA256SUMS` 自身），每行路径**相对于 `SHA256SUMS` 所在目录**。标准校验命令：
  `cd docs/versions/v2.2.0/r11/evidence/F01 && sha256sum -c SHA256SUMS`
  （在工作树与 `git archive` 解包目录两种环境下均实测 exit 0。）
- 源码/测试文件的哈希绑定写入 `results.json` 的 `sourceFilesGitBlobSha256`（路径为仓库根相对路径，SHA-256 针对 `git show <sourceCommit>:<path>` 的精确提交字节计算）。

## 7. Prior rounds and R14.1 adapter status

- Round-1 六项、Round-2 P1/P2/P3 的全部测试在本轮继续通过（包含在 F01 82/82 与 Web 192/192 中）。
- Domain Elements R14.1 适配器 `r14.ts` 未在本轮改动：仍锁定 `56fd42b0203c93d3543e8453c462e7eb2dfd6a79`（`0.1.0-alpha.12`）、9 模块闭包 LF SHA-256 全必检、6 能力双向探针、零跨调用缓存、`planMemory` 失败关闭不虚报 connected（详见 `CAPABILITY_MATRIX.md`/`.json`）。
- 所有历史 RED 日志（`RED_NODE.txt`、`RED_WEB.txt`、`RED_REVIEW_R1_NODE.txt`、`RED_REVIEW_R2_NODE.txt`、`RED_REVIEW_R2_WEB.txt`、本轮 `RED_REVIEW_R3_NODE.txt` 与 `RED_REVIEW_R3_WEB.txt`）和三轮 FAIL 原文均保留。

## 8. Remaining NOT_RUN / independent gates (never self-signed by builder)

| Item | Status | Reason |
|---|---|---|
| Round-4 独立复审 | **NOT_RUN（已明确请求）** | 已在 Draft PR #805 和 Issue #793 请求非 Builder 独立复审；Builder 从不自签。 |
| Independent `concern` validation / Hidden Validation | **NOT_RUN** | `validation_owner: independent-validator` / release gate。 |
| Round-4 远程 Woodpecker（push 后新 pipeline） | **PENDING_UNTIL_READBACK** | push 后从 GitHub `ci/woodpecker/pr/ci` 读回；历史 #1175/#1187/#1190 不转移也不推翻 FAIL。 |
| 合并 / 发布 / Host 持久化接线（G01） / 工作区接入（H01） | **NOT_RUN / NOT_AUTHORIZED / NOT_APPLICABLE** | PR 保持 Draft 不合并；Host 写接归 G01。 |

## 9. Reusable lessons from Round-3 FAIL (`TASK_LEARNING`)

1. **Default clocks in React must never be `useRef(Date.now())` frozen at mount**: keep `propsNowRef` updated on render and compute `propsNowRef.current ?? Date.now()` inside every event handler at execution instant; when `props.now` is absent, drive view expiry projection from a short interval `Date.now()` tick (and refresh after commits). Applicability: all components that accept optional `now` for testability — production defaults must be real wall time at use time.
2. **Do not report generic success text without inspecting domain result codes**: idempotent outcomes (`ALREADY_RECORDED`) are `ok: true` but mean "already existed", not "created new cards". UI copy and `data-code` must branch on the specific code (`ALREADY_RECORDED` → `幂等` notice) so automation and users are not misled. Applicability: `sendChat`, `confirmProposal` (`ALREADY_OPENED`), `createManualProposal` (`ALREADY_EXISTS`).
3. **Authorization expiry belongs to one guard (`checkScopeAuth`) everywhere including banners and button `disabled` props**: checking only `auth.revoked` leaves `expiresAt`-expired sessions with active UI controls; pass current `now` into `checkScopeAuth` for both banners and all write controls. Applicability: all Tally panels receiving an `AuthContext`.
4. **Evidence format checks must be run against the final committed artifacts with standard tools and their natural cwd**: verify `REPORT.md` first line and regex path checks (`双重 browser/ 前缀`, stray quotes), run `sha256sum -c SHA256SUMS` from inside the directory containing `SHA256SUMS` (so its paths are relative to that file) on both working tree and `git archive` extraction, and read screenshots sequentially only after capture has completed. Applicability: all ADS evidence receipts.
