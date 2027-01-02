'''# R11-F01 Implementation Evidence (Round 3 — post Round-2 review-FAIL remediation)

## 1. Preserved review FAIL history and exact Round-3 coordinates

- **Round-1 independent review: FAIL** on source `4791d937dfec3cfe2f9965ade6209c39f9fe4ea3` / head `cd6733f5804a72a059e12a2da8717576b92f709f`. **Round-2 independent review: FAIL** on source `15b4e4af7a693266f8a5504a8cf3653a688fe534` / head `fe80711bf3b11002b615e9363ab185cdc031cb35`. Both original FAIL texts are preserved **verbatim** in `REVIEW_HISTORY.md` and never overwritten by this report.
- Historical remote CI (facts only, never overriding FAIL and never transferring to new HEAD):
  - Woodpecker #1175 (`https://ci.kaicreator.com/repos/12/pipeline/1175/1`) `SUCCESS` on Round-1 head `cd6733f5`.
  - Woodpecker #1187 (`https://ci.kaicreator.com/repos/12/pipeline/1187/1`) `SUCCESS` on Round-2 head `fe80711b` (read back from GitHub `ci/woodpecker/pr/ci` status context).
- Issue / Claim: #793 / comment `8297583055` (`dispatch_id: tally-v220-r11-f01-builder-20270102-k3`).
- Integration target / base: `version/v2.2.0` at `796109fbe8d65eca8878c380c81cccf7c06eba9b`, base tree `fa06378dcac8e41396494f5b4140bbe2fc0ef622` (contains merged A01 #801).
- **Round-3 source/test commit: `f2a76b5089b3250601feb682b8536e6013605331`**, tree `7f40d750de5919e75245076b2df194559e8a1835`.
- **Evidence commit: separate commit on `task/tally-i793-r11-f01-k3` touching only `docs/versions/v2.2.0/r11/evidence/F01/`** (HEAD SHA/tree reported in PR #805 body and #793 re-review comment).
- PR: https://github.com/kaicreator-mm/tally/pull/805 — **Draft, OPEN, not merged, no builder self-approval**.
- ADS 4.18.0 `2c395c55569fe2edf3f4135f12d3d069e526d0b7`; F1 bounded implementation; `validation_owner: independent-validator`, `review_policy: required`.
- Toolchain: Node `v24.21.0`, npm `11.19.0`, pnpm `10.34.5` (`--lockfile=false --node-linker=hoisted`, zero lock/manifest edits), TypeScript `5.7.2`, Python Playwright + Chromium locally, system `ffmpeg` (`libx264`); Windows `win32 10.0.26300 x64`.

## 2. Strict write set

Only the four contract `allowed_changes` directories changed relative to base `796109fb`:
- `apps/tally-web/src/features/v220/engineering/r11/chat/`
- `packages/tally-engineering-business/src/r11/`
- `tests/v220/nodes/R11/F01/`
- `docs/versions/v2.2.0/r11/evidence/F01/`

## 3. Round-3 review findings remediation and RED-first counterexamples

Original Round-3 counterexample RED logs are preserved in `RED_REVIEW_R2_NODE.txt` and `RED_REVIEW_R2_WEB.txt`:
- Node RED (before touching Round-3 implementation): `exit 1`, **tests 81 / pass 71 / fail 10 / skip 0**.
  - Dedicated P1 real Chromium test (`browser_runner.py --mode p1`, slow port 350 ms vs fast port 20 ms, two confirm clicks in one JS tick) failed at `expect 2 consumed cards` (only 1 remained `consumed`) — direct reproduction of stale `commit(res.state)` reverting the fast card to `pending` and losing its receipt on Round-2 code.
  - 8 new P2/P3 business counterexamples failed on Round-2 code (`OPEN_EXISTING` without visibility opened, `listProjectProposals`/UI divergent under revoked/grant, `u2` self-revoke blocked by `u1`'s same-`messageId` entry, `entryId` conflict silently returned OK, ASCII comma 1 card, expired `auth.expiresAt` withdrew summary).
- Web `view.test.ts` RED: `exit 1`, 6 tests: 5 pass / 1 fail (new unified `checkScopeAuth` projection assertion).

| 审查项 | 根因 | 整改实现 | 反例验证 | 结果 |
|---|---|---|---|---|
| **P1** `TaskChatPanel` await 后整棵旧快照覆盖导致兄弟卡回退/丢 receipt/重复 create | `confirmCard` 把 `confirmProposal` 基于启动时快照算出的 `res.state` 直接 `setState(res.state)` 覆盖整树；乱序完成时后完成的慢卡携带的旧快照里快卡还是 `pending` | `view.ts` 提供纯且幂等的 `mergeProposalOutcome`（只替换目标 `proposalId` 卡、按 `proposalId` 去重补回执、审计按内容去重）、`mergeAppendOutcome`、`mergeSummaryOutcome`；`TaskChatPanel` 统一 `commitMerged` 走函数式 `setState(prev => merge(prev))` 并同步 `stateRef.current`；`confirmCard` 用 `inflightRef` 共享同卡 in-flight Promise，等待期间 `authKey` 变化则丢弃过期结果；`onStateChange` 由 `useEffect` 在提交后 `state` 上触发 | 独立真实 Chromium P1 测试（`--mode p1`）+ 主套件 Scenario 1b + `view.test.ts` 乱序幂等合并单测：验证 `resolveOrder=[fast,slow]`、两卡 DOM 与 state 均 `consumed`、2 份回执齐全、再连点后每 proposal `create` 恒 1、`data-task-id` 与 port 返回 taskId 一致 | PASS（先 RED 后绿） |
| **P2** `OPEN_EXISTING` 无可见性信息默认拒绝 | 无可见性信息时 `hasTrackedVisibility` 为 false 放行了 | 必须存在 `visibleEntry` 且无 `dispatchBlock`，否则 `TARGET_NOT_VISIBLE` 不消费不调 port | `[r3-openvis]`（manual + 真实 R14）：无任何可见性信息拒绝且不消费，给 `visibleTasks` 后可开 | PASS |
| **P2** `listProjectProposals`/UI `expiresAt`/`grant` 统一 `checkScopeAuth` | 两处各自为政：`listProjectProposals` 漏查 revoked/auth.expiresAt/grant，UI 给自定义 `revoked` 状态且不过滤他 grant 卡 | 两者都先调 `checkScopeAuth(input.auth, projectId, state.versionId, input.now)`，失败均返回 `[]`；随后用完全相同的 `userId/projectId/versionId/grantId/grantEpoch` 过滤与 `expiresAt` 规则；UI 根组件仍由 `authBanner` 渲染撤权红横幅并禁用写按钮 | `[r3-scope]` 与 `view.test.ts` 逐项比对两种投影在 revoked / 版本不符 / `auth.expiresAt` 过期 / 无效 grant / 跨 grant 下一致为空，同 grant 时 proposalId 列表一致、过期边界一致；浏览器撤权 DOM 断言 0 卡 0 摘要 | PASS |
| **P2** `revokeSourceRef` `find` 加 `userId/grantId/epoch` | `.find` 先按 `messageId` 找到第一个人的记录再查三元，共享 `messageId` 时后一个用户撤销自己被前一条挡住 | 把 `m.userId === input.auth.userId`、`m.grantId === input.auth.grantId`、`m.grantEpoch === input.auth.epoch` 放进 `.find` 条件；找不到返回 `SOURCE_NOT_FOUND`（不泄露存在性也不写墓碑） | `[r3-revfind]`：`u1`、`u2` 共用 `messageId` 时，`u2` 先撤销自己成功且只失效 `u2` 卡，`u1` 随后撤销自己也成功；对方卡不受误伤 | PASS |
| **P3** 同 `entryId` 不同 `values` 冲突 | 同 `entryId` 改 `values` 哈希相同导致静默 `ALREADY_EXISTS` 返回旧值；改 `templateId` 甚至生成两张同 `entryId` 卡 | 同作用域三元内按 `entryId` 查已有手动卡，比较 canonical `sha256(values)`、`templateId`、`targetTaskId`，不同即 `ENTRY_ID_CONFLICT` 不改状态；相同则幂等返回 | `[r3-entry]` 覆盖改 values、改 template 均冲突且原卡不变、同值幂等成功 | PASS |
| **P3** ASCII 逗号拆分 | 分隔符漏 ASCII `,` | 正则字符类加入 `,`（`[;；。\n，,]+`），`span` 保持连续 | `[r3-ascii-comma]`（中英文 ASCII 逗号各拆 2 卡） | PASS |
| **P3** `withdrawSummary` `expiresAt` | `withdrawSummary` 手工检查 `revoked` 未走 `checkScopeAuth`，过期 `auth.expiresAt` 仍可撤回；摘要无 `expiresAt` | `withdrawSummary` 走 `checkScopeAuth`（含 `auth.expiresAt` 过期拒绝）+ 三元属主校验；摘要支持 `ttlMs` 生成 `summary.expiresAt` 并在 `activeSummariesFor` 与 `dailySummaryViews` 过滤 | `[r3-withdraw-exp]` 过期 `auth.expiresAt` 撤回被拒且摘要仍 active；摘要到期后 `listDailySummaries`/`continueCrossDay` 均排除 | PASS |
| **P3** 浏览器 `taskId` 属性断言与“浏览器内异步测试 TaskPort”措辞 | 旧 capture 曾在 `<article>` 取 `data-opened-task` 得到 `None`；旧证据文案容易把页面内测试端口误读成真实 Host 后端 | `<p data-opened-task data-task-id>` 与 `<article data-task-id>` 都写真实 taskId；浏览器断言直接比对 `data-task-id` 与 port 返回 `taskId` 非空相等，capture 记录 `taskIdAttribute`/`taskIdFromPort`；证据与截图文案统一写“**浏览器内异步测试 TaskPort（页面内 async test double，非真实 Host 持久化后端）**”，UI 文案用中性“配置的 TaskPort” | 浏览器 `test` 与 `capture` 均断言属性非空且等于 port `taskId`；`BROWSER_INTERACTION_LOG.json` 记录实际属性值 | PASS |

### Evidence boundary of browser tests

Browser evidence mounts the real React `TaskChatPanel` component in a real Chromium browser and exercises real DOM events and async timing. The `taskPort` passed in this harness is a **浏览器内异步测试 TaskPort（页面内 async test double，非真实 Host 持久化后端）**: it implements the `TaskPort` async contract, records physical calls (`window.__portCalls`) and returns deterministic `taskId`s after real timer delays. It proves UI/component state-machine wiring and async safety; it does **not** claim Host database transaction persistence (which belongs to G01 #794).

## 4. Executed local verification results (17 checks, all exit 0)

| ID | Command | Exit | Verified result (from raw logs) |
|---|---|---:|---|
| `f01_node_all` | `node --experimental-strip-types --test "tests/v220/nodes/R11/F01/*.test.mjs"` | 0 | `{"discovered": 81, "passed": 81, "failed": 0, "skipped": 0}` |
| `f01_node_no_r14` | `TALLY_F01_DISABLE_REAL_R14=1 node --experimental-strip-types --test "tests/v220/nodes/R11/F01/*.test.mjs"` | 0 | `{"discovered": 48, "passed": 48, "failed": 0, "skipped": 0}` |
| `web_test` | `npm --prefix apps/tally-web test` | 0 | `{"discovered": 191, "passed": 191, "failed": 0, "skipped": 0}` |
| `web_build` | `npm --prefix apps/tally-web run build` | 0 | `{"build": "vite production build completed"}` |
| `runtime_gate` | `npm run verify:runtime` | 0 | `{"ok": true, "findings": []}` |
| `runtime_gate_dist` | `node scripts/v220/runtime-gate.mjs --web-dist apps/tally-web/dist` | 0 | `{"ok": true, "findings": []}` |
| `verify_r11` | `node scripts/v220/verify.mjs --task R11` | 0 | `{"node": {"discovered": 105, "passed": 105, "failed": 0, "skipped": 0}, "packageChecks": [{"name": "node:test", "exit": 0}, {"name": "packages/tally-contracts typecheck", "exit"...` |
| `verify_r11_no_r14_source` | `TALLY_F01_DISABLE_REAL_R14=1 node scripts/v220/verify.mjs --task R11 --source` | 0 | `{"node": {"discovered": 72, "passed": 72, "failed": 0, "skipped": 0}, "packageChecks": [{"name": "node:test", "exit": 0}, {"name": "packages/tally-contracts typecheck", "status"...` |
| `verify_ci_no_r14` | `TALLY_F01_DISABLE_REAL_R14=1 node scripts/v220/verify.mjs --ci` | 0 | `{"reason": "CI_SOURCE_CHECKS_PASSED", "r11Group": {"id": "R11", "discovered": 72, "passed": 72, "failed": 0, "skipped": 0, "reason": "SOURCE_CHECKS_PASSED"}, "ranGroups": 15}` |
| `verify_ci_with_r14` | `node scripts/v220/verify.mjs --ci` | 0 | `{"reason": "CI_SOURCE_CHECKS_PASSED", "r11Group": {"id": "R11", "discovered": 105, "passed": 105, "failed": 0, "skipped": 0, "reason": "SOURCE_CHECKS_PASSED"}, "ranGroups": 15}` |
| `contracts_tsc` | `node packages/tally-contracts/node_modules/typescript/bin/tsc --noEmit -p packages/tally-contracts/tsconfig.json` | 0 | `{"tsc": "exit 0, zero diagnostics"}` |
| `web_tsc` | `node apps/tally-web/node_modules/typescript/bin/tsc --noEmit -p apps/tally-web/tsconfig.json` | 0 | `{"tsc": "exit 0, zero diagnostics"}` |
| `business_tsc` | `node packages/tally-engineering-business/node_modules/typescript/bin/tsc --noEmit -p packages/tally-engineering-business/tsconfig.json` | 0 | `{"tsc": "exit 0, zero diagnostics"}` |
| `strict_r11_tsc` | `tsc --noEmit (strict exactOptionalPropertyTypes flags) packages/tally-engineering-business/src/r11/index.ts` | 0 | `{"tsc": "exit 0, zero diagnostics"}` |
| `business_test` | `node --test "packages/tally-engineering-business/test/*.test.mjs"` | 0 | `{"discovered": 196, "passed": 196, "failed": 0, "skipped": 0}` |
| `a02_test` | `node --experimental-strip-types --test "tests/v220/nodes/A02/*.test.mjs"` | 0 | `{"discovered": 38, "passed": 38, "failed": 0, "skipped": 0}` |
| `r10_test` | `node --experimental-strip-types --test "tests/v220/nodes/R10/*.test.mjs"` | 0 | `{"discovered": 36, "passed": 36, "failed": 0, "skipped": 0}` |

Summary of key counts:
- F01 with real R14.1 and Chromium mount: **81 / 81 pass, 0 fail, 0 skip**.
- F01 without R14 (`TALLY_F01_DISABLE_REAL_R14=1`): **48 / 48 pass, 0 fail, 0 skip**.
- `node scripts/v220/verify.mjs --task R11`: node **105 / 105 / 0 / 0** (A01 24 + F01 81), contracts typecheck exit 0, Web **191/191**, Web build exit 0.
- Web tests `npm --prefix apps/tally-web test`: **191 / 191 pass** (184 baseline + 7 F01 view/merge tests).
- `verify.mjs --ci` both modes: `CI_SOURCE_CHECKS_PASSED` (`R11` **72/72** without R14, **105/105** with R14, 0 skip).
- Business **196/196**, A02 **38/38**, R10 **36/36**; all three package `tsc` and strict r11 `tsc` exit 0; runtime gate source & dist `ok=true`.

## 5. Real Chinese screenshots and MP4 video (7 screenshots now include P1 proof)

Reproduce: `node --experimental-strip-types tests/v220/nodes/R11/F01/capture-browser-evidence.mjs` (run on source commit `f2a76b5089b3250601feb682b8536e6013605331`).

| 文件 | 字节 | SHA-256 | 说明 |
|---|---:|---|---|
| `browser/browser/screenshots/01-zh-two-intent-comma-cards.png` | 66099 | `e3f49c987f9a859072a96e42c110dfe2d173d76395fbd220a17bcd3b863bd453` | 中文逗号双意图拆成两张独立待确认卡（真实组件挂载） |
| `browser/browser/screenshots/02-zh-missing-fields.png` | 68918 | `a601d0e0475586a30fc698ed8dad5542ac67844978d3778592daa6582cc3f78d` | 缺少关键字段时禁用确认，提示先补全必填字段 |
| `browser/browser/screenshots/03-zh-confirmed-real-port.png` | 66193 | `bb75dc7ecfc059f843f5d0b659430235544d39084d7ad9fda0c29f9fe8f98c8c` | 补全字段后经浏览器内异步测试 TaskPort（test double）确认卡片并核验 taskId 属性 |
| `browser/browser/screenshots/04-zh-cross-day-summaries.png` | 79474 | `b2a24b1b91f82d0f4f28a16d656504a258692a006703ea6ba67814ff4952065e` | 跨日续接：按日有来源的线索摘要（非任务状态/审批/训练指令） |
| `browser/browser/screenshots/05-zh-revoked-ui-projection.png` | 46457 | `76172092f58c315443bc3d86134f6a844aebeabeeaa129307708e14dfd070303` | 撤权后的界面投影：红色撤权警示、全部写操作禁用、摘要不可见 |
| `browser/browser/screenshots/06-zh-partial-no-r14-manual.png` | 56717 | `feaab4e0ece14c6e5544520ab038680118c1f4d03a34ef5d389d1c4c647f27b5` | 未连接 R14 时明确显示 PARTIAL_NO_R14 部分完成，手动入口仍可用 |
| `browser/browser/screenshots/07-zh-out-of-order-two-consumed.png` | 65368 | `a39fe33509b615b7260c92e9977fd637577e705c143002ad81cde428a75d9f75` | 双卡乱序 resolve 后局部合并：两卡均 consumed、两份回执齐全、每 proposal 仅创建一次 |

- **新截图 07**（`browser/screenshots/07-zh-out-of-order-two-consumed.png`）已人工查看核验：`慢卡任务` 与 `快卡任务` 两张卡均为 `consumed`，并各自显示不同的已打开 Task ID（`task_...`），直观证明乱序 resolve 后两张卡都保持已确认状态、未回退。
- 截图 05（`05-zh-revoked-ui-projection.png`）已重新查看：统一 `checkScopeAuth` 后显示撤权红横幅、无卡片、无摘要、全部写按钮禁用。
- **真实视频**：`browser/task-chat-interaction-zh.mp4` — ffprobe 实测 `h264` / `yuv420p`、`1360x1060`、时长 **12.560000s**、`817949` bytes，SHA-256 `ceb0a0c7affd4e83077158ec021edf259415ece7aadf94eca0f37907b24bfa47`（Playwright 原生录制后经系统 ffmpeg libx264 编码，包含乱序两卡确认场景）。
- `browser/BROWSER_INTERACTION_LOG.json` 与 `results.json` 记录全部媒体 SHA-256；`INTERACTION_TRACE.json`（10 个逐步断言逻辑步骤 + 7 张截图与视频交叉引用哈希）已核验一致。

## 6. Preserved artifacts and history

- Prior review FAILs: Round 1 (`4791d937`/`cd6733f5`) and Round 2 (`15b4e4af`/`fe80711b`) both verbatim in `REVIEW_HISTORY.md`; historical CI #1175/#1187 noted without letting CI override FAIL.
- RED logs retained: `RED_NODE.txt`, `RED_WEB.txt` (Round 0), `RED_REVIEW_R1_NODE.txt` (Round 2), `RED_REVIEW_R2_NODE.txt`, `RED_REVIEW_R2_WEB.txt` (Round 3, includes isolated P1 browser failure).
- Intermediate Round-3 test-script threshold adjustment (no-R14 assertion count 13 vs optional 14th) is recorded in `execution-pack/FAILURE_MATRIX.yaml` (`R3-HARNESS-THRESHOLD-NO-R14`); `results.json` is computed only from verified passing raw logs (`verified_summary_r3.json`).
- R14.1 adapter unchanged from Round 2 (`56fd42b0` / `0.1.0-alpha.12`, 9 closure digests and 6 two-sided probes in `CAPABILITY_MATRIX.md`/`.json`, stateless no-cache, `planMemory` fail-closed), re-verified green in Round-3 runs.

## 7. NOT_RUN / pending independent gates (never self-signed)

| Item | Status | Reason |
|---|---|---|
| Round-3 独立复审 | **NOT_RUN（已请求）** | 已在 Draft PR #805 与 Issue #793 请求非 Builder 的独立复审；Builder 从不自签。 |
| Independent `concern` validation / Hidden Validation | **NOT_RUN** | `validation_owner: independent-validator` / release gate. |
| Round-3 远程 Woodpecker（push 后新 pipeline） | **PENDING_UNTIL_READBACK** | push 后从 GitHub `ci/woodpecker/pr/ci` 读回；历史 #1175/#1187 不转移。 |
| 合并 / 发布 / Host 持久化接线（G01） / 工作区接入（H01） | **NOT_RUN / NOT_AUTHORIZED / NOT_APPLICABLE** | PR 保持 Draft 不合并；Host 写接归 G01。 |

## 8. Reusable lessons from Round-2 review FAIL (`TASK_LEARNING`)

1. **Async React state updates must rebase onto latest state via functional `setState` and scoped idempotent merges, never commit a pre-await snapshot branch**: for an operation scoped to entity `proposalId`, merge only that entity's new state and append missing receipts by `proposalId` (plus deduped audit), so applying outcome B then A or A then B converges to the same fixed point. Make merge functions idempotent so React StrictMode updater double-invocation is harmless. Applicability: `TaskChatPanel` and any G01/H01 async task action panels.
2. **Same-entity in-flight deduplication belongs above the pure async transition**: a `Map<proposalId, Promise>` of in-flight calls prevents concurrent duplicate port invocation even before card status flips, while per-entity functional merges prevent cross-card interference. Also discard in-flight results when the authorization/grant key changed during flight. Applicability: Host-backed task confirm buttons.
3. **Projected views and list helpers must share one authorization guard (`checkScopeAuth`)**: divergent ad-hoc guards between UI views and list helpers produce inconsistent behavior under `revoked`/`auth.expiresAt`/`grant` changes. Find-by-triple inside `.find` (not find-then-filter) avoids cross-tenant collisions on shared client-generated IDs like `messageId`. Applicability: all multi-user chat memory helpers.
4. **Be explicit about evidence doubles in receipts**: call page-local async port implementations “浏览器内异步测试 TaskPort（页面内 async test double）” rather than implying a real Host task backend; put verifiable IDs in explicit DOM attributes and assert them against port return values. Applicability: all F01/G01/H01 browser evidence reports.
