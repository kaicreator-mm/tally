# R11-F01 Implementation Evidence (Round 2 — post independent-review-FAIL remediation)

## 1. Review status and preserved Round-1 FAIL

- **Round-1 independent review verdict on candidate `4791d937` (head `cd6733f5`): FAIL.** Full original FAIL wording, root-cause analysis and Round-1 context are preserved verbatim in `REVIEW_HISTORY.md` and are **not** overwritten by this Round-2 remediation report.
- Round-1 commits retained in branch history: source `4791d937dfec3cfe2f9965ade6209c39f9fe4ea3` (tree `4d7c42b0f5ad92b117473b65f38ce6d24f019016`), evidence `cd6733f5804a72a059e12a2da8717576b92f709f`.
- Historical CI on Round-1 head: Woodpecker #1175 (`https://ci.kaicreator.com/repos/12/pipeline/1175/1`) reported `SUCCESS` — recorded as historical fact only; CI green never overrides independent review FAIL and never transfers to a new HEAD.
- Issue / Claim: #793 / comment `8297583055` (`dispatch_id: tally-v220-r11-f01-builder-20270102-k3`, `session_ref: tally-r11-f01-20270102-k3`).
- Integration target / base: `version/v2.2.0` at `796109fbe8d65eca8878c380c81cccf7c06eba9b`, base tree `fa06378dcac8e41396494f5b4140bbe2fc0ef622` (contains merged R11-A01 #801; merge-base unchanged).
- **Round-2 remediated source/test commit: `15b4e4af7a693266f8a5504a8cf3653a688fe534`**, tree `03555381ed5aae346d3797013e2a82e870e89323`.
- **Evidence commit: separate commit on `task/tally-i793-r11-f01-k3` containing only `docs/versions/v2.2.0/r11/evidence/F01/`** (exact HEAD SHA recorded in updated Draft PR #805 body and #793 re-review request comment; `SHA256SUMS` covers every evidence file and all committed source/test blobs).
- PR: https://github.com/kaicreator-mm/tally/pull/805 — **Draft**, base `version/v2.2.0`, **not merged, not self-approved**.
- ADS 4.18.0 `2c395c55569fe2edf3f4135f12d3d069e526d0b7` (`A1_MANUAL_PROTOCOL`); F1 bounded implementation; `validation_owner: independent-validator`, `review_policy: required`.
- Toolchain: Node `v24.21.0`, npm `11.19.0`, pnpm `10.34.5` (`--lockfile=false --node-linker=hoisted`, zero lock/manifest edits), TypeScript `5.7.2`, Python Playwright + Chromium/Chrome locally, system `ffmpeg` (`libx264`); Windows `win32 10.0.26300 x64`.

## 2. Strict write set (unchanged)

Across all commits relative to base `796109fb`, only the four contract `allowed_changes` directories are touched:
- `apps/tally-web/src/features/v220/engineering/r11/chat/`
- `packages/tally-engineering-business/src/r11/`
- `tests/v220/nodes/R11/F01/` (business counterexamples, R14 adversarial tests, real Chromium mount harness + Playwright scripts)
- `docs/versions/v2.2.0/r11/evidence/F01/` (this evidence, JIT pack in `execution-pack/`, `browser/` screenshots + MP4 + log)

No `package.json`, `package-lock.json`, `pnpm-lock.yaml`, `scripts/v220/targets.json` or `apps/tally-host/src` files modified. Browser test temporary bundles/videos are written to OS temp dirs and cleaned up.

## 3. Round-1 FAIL findings -> root cause -> remediation -> counterexample mapping

| # | 审查 FAIL 项 | Round-1 根因 | 整改实现 | 反例测试 / 证据 | 本地结果 |
|---|---|---|---|---|---|
| 1 | 中文逗号/英文 `and` 双意图拆卡 | `segmentText` 正则只切 `;；。\n` 和 `然后\|另外`，漏掉 `，` 与英文 `and` | `chat.ts` 分隔正则加入 `，` 与 `\s+and\s+`（词内 `brand` 不切），`span` 连续覆盖 `[0,text.length]` | `review-regressions.test.mjs` `review1`（manual + 真实 R14 各中英文）；真实浏览器 Playwright 输入中英文双意图断言 2 卡；RED 中原先 1 卡失败 | PASS（先 RED 后转绿） |
| 2 | `continueCrossDay`/`revokeSourceRef`/`archiveDailySummary` 强制 user+grant+epoch 隔离、禁越权撤销与跨 grant 重归档 | 撤销只看项目版本不看属主与 grant，且不存在的 ID 也进撤销表；归档跨 grant 汇总消息并按不含 grant 的 key 取代旧摘要；`tasks` 未按 user/grant 过滤 | `revokeSourceRef` 要求存在源消息且 `userId/grantId/epoch` 三元完全相等，只影响同三元 `origin==='chat'` 卡片与同三元摘要并记 `revokedSources` 结构记录；`archiveDailySummary` 只聚合同三元来源且同日已有他 grant active 摘要时报 `CROSS_GRANT_REARCHIVE` 不动旧摘要；`continueCrossDay` 对摘要、待确认卡、`tasks` 全部按三元过滤，来源撤权按三元匹配 | `review-regressions` `review2` 6 个测试（越权撤销、预投毒、跨 grant 重归档、跨 grant 来源混入、`u2` 读取不到 `u1` tasks）RED 全失败后转绿 | PASS |
| 3 | 六能力探针 + 9 模块闭包摘要必检 + 缓存不穿透 + `planMemory` 失败不虚报 connected | 只探针 3 项函数，另 3 项仅查类型；只列 6 个入口文件摘要且可选；WeakMap 缓存可变 report 且只按对象引用命中；`planMemory` catch 返回候选却仍报 `r14Connected:true` | `r14.ts` 零跨调用缓存、每次全新冻结 report、一次性快照函数引用供探针与 `fns` 使用；六能力全部正负探针；9 模块闭包摘要全必检；`memory.ts` `planMemory` 抛错/非数组/幻觉 ID 一律 `R14_PLAN_MEMORY_FAILED` 失败关闭且 `r14Connected:false` | `r14-adversarial.test.mjs` 5 大对抗测试（含 6 个单能力变异、双向 planMemory/assessData 变异、缓存投毒/穿透尝试、planMemory 运行期失败与伪造 ID）RED 全失败后转绿 | PASS |
| 4 | R14/手动切换保持 values/r14Doc 同步，手动可用且连接真实 | 手动 edit 只改 `card.values` 不改 `r14Doc.values`，`fill` 不返回 `r14Connected`，`confirm` 返回建卡时的旧连接状态 | `fillProposalFields` 手动分支同步 `toDraftR14Doc`（清旧 review、回 draft）并返回实际模式 `r14Connected/completion`；R14 分支以 `reduceProposal` 输出回写 `values` 与 `r14Doc`；`confirmProposal` 以本次实际使用模式输出与写卡状态，手动建卡在 R14 编辑时自动补齐同步 `r14Doc` | `review-regressions` `review4`（R14->手动->R14 `maxSteps` 24->48 确认拿到 48 而非旧 24；手动建卡切 R14 再手动确认）及浏览器横幅 `CONNECTED_R14_1` -> `PARTIAL_NO_R14` 切换 | PASS |
| 5 | TaskPort 支持 async、UI 必传真实 port、无 port 不伪造 TASK_CREATED、异步失败不消费 | `confirmProposal` 同步未 await Promise；无 port 仍 `TASK_CREATED` 消费；UI 不传 `taskPort` | `confirmProposal` 改 `async`，统一 `await Promise.resolve(port...)`；无对应方法返回 `TASK_PORT_REQUIRED` 不消费；port 抛错/拒绝/创建返回空 ID 返回 `TASK_PORT_FAILED` 保持 `pending`；port 成功才写 `consumed` 与 `TaskReceipt`；已消费重放走幂等回执不再调 port；UI `taskPort` 必传并透传，`busyRef` 同步防连点，仅成功后回调 `onOpenTask` | `review-regressions` `review5` 6 项；`TaskChatPanel` 真实浏览器 async port 双击（同一 JS tick 连点 2 次 → port 只调 1 次）、注入 `NETWORK_DROP_INJECTED` 失败后 DOM 仍 `pending` 且无 `data-opened-task`、无 port 显示 `TASK_PORT_REQUIRED` | PASS |
| 6 | 真实组件挂载交互 + 中文截图/录像，不能只靠 view 纯函数 | Round 1 截图/录像为 NOT_RUN，仅 `view.test.ts` 测纯函数 | esbuild 打包真实 `TaskChatPanel.tsx` 与真实 R14 模块（`node:crypto` 纯 JS SHA-256 shim），`createRoot` 挂入 Chromium DOM；Python Playwright 做真实输入、选择、点击、连点、异步失败注入、props 重渲染撤权/换 grant/切 R14；`record_video_dir` 录真实浏览器视频并用 ffmpeg 编码 H.264 MP4 | `component-mount.test.mjs`（纳入 `*.test.mjs` 与 `verify.mjs --task R11`，本地真实跑 0 skip）；`browser/screenshots/` 6 张中文 PNG（已逐张人工视觉核验无乱码）+ `browser/task-chat-interaction-zh.mp4` + `browser/BROWSER_INTERACTION_LOG.json` | **PASS（真实文件，非 NOT_RUN）** |
| 7 | 另修 `OPEN_EXISTING` 可见性和真实 `phase`/`status` | 确认时若未传 `visibleTasks` 跳过重查；`phase` 用模板 phase，`status` 硬编码 `waitingUser`；`expectedRevision` 优先旧快照 | 确认按 `input.visibleTasks`（传入时同步进 state）否则 `state.visibleTasks` 重查可见性；回执 `phase/status` 取目标真实生命周期值（终态保持 `completed`）；`expectedRevision` 取当前可见任务 revision；`openExisting` 带 `readOnly:true` | `review-regressions` `open-existing`（active/running、确认时变不可见拒绝且不消费、completed 保持 completed） | PASS |
| 8 | 另修 `NaN` 时间 | 多处未校验 `now`，`NaN >= expiresAt` 为 false 绕过过期检查 | 全部入口统一 `isValidNow`（`Number.isSafeInteger && >=0`），`NaN`/`±Infinity`/负数/小数/字符串均拒绝且状态不变；`expiresAt` 非安全整数按过期失败关闭；`localDateOf` 对非法时间抛 `INVALID_TIME` | `review-regressions` `[NaN-time]`（7 种非法 `now` × 9 个函数逐一断言） | PASS |
| 9 | 另修撤权 UI 投影 | `proposalCardViews` 在 `auth.revoked` 时仍给 `pending`，`canWithdraw` 恒 true，按钮不禁用、旧摘要与提示残留 | `view.ts` 撤权时 `effectiveStatus:'revoked'`、`confirmDisabled`、`fieldsEditable:false`、明确撤权原因，`canWithdraw` 校验非撤权且 user/grant 三元匹配；UI 根节点 `data-auth-revoked`、红色撤权警示、全部写按钮禁用、`authKey` 变化清空跨日缓存/草稿/旧提示 | `view.test.ts` 撤权投影测试 + 浏览器 Scenario 4 + 截图 `05`（已视觉核验） | PASS |
| 10 | 另修 `message/entryId` 碰撞 | 消息幂等只按全局 `messageId`；手动卡拼 `manual:<entryId>` 作 messageId 与聊天消息串扰；`entryId` 类型未校验 | 消息幂等按 `(messageId,userId,projectId,versionId)` 作用域；手动卡 `messageId` 用卡唯一 `'manual-card:'+proposalId` 且撤销只匹配 `origin==='chat'`；`proposalId` 哈希分 `'entry-id'` 与 `'content-addressed'` 命名空间并拒绝非字符串/空 `entryId` | `review-regressions` `[collision]`（跨用户同 `messageId` 独立、前缀碰撞互不干扰、`entryId:123`/`''` 拒绝） | PASS |
| 11 | 另修错误 `INTERACTION_TRACE` | 旧脚本在临时 state 建了手动卡却用原 state `s` 确认不存在的卡，得到 `PROPOSAL_NOT_FOUND` 且 `cardStatus` undefined | `capture-browser-evidence.mjs` 用硬 `assert` 生成 trace（卡片先真实入 `s` 并断言存在再撤权确认），写入已断言的 `code:'AUTH_REVOKED'`、`cardStatus:'invalidated'`，并与真实浏览器截图/视频 SHA-256 交叉引用 | `INTERACTION_TRACE.json`（10 个已断言步骤 + `browserEvidence` 哈希经脚本逐一比对） | PASS |

## 4. Executed verification results (Node 24, remediated source tree)

All commands below were actually executed locally on the remediated source tree (`git diff 15b4e4af -- apps packages tests` is empty; `f01_source_commit_exact` also ran after committing source). Structured timestamps and exit codes are in `results.json`.

| Check | Exact command | Exit | Discovered / counts | Status |
|---|---|---:|---|---|
| F01 focused suite (incl. real Chromium mount, real R14.1) | `node --experimental-strip-types --test "tests/v220/nodes/R11/F01/*.test.mjs"` | 0 | **72 / pass 72 / fail 0 / skip 0** | PASS |
| F01 without R14 (`TALLY_F01_DISABLE_REAL_R14=1`) | `TALLY_F01_DISABLE_REAL_R14=1 node --experimental-strip-types --test "tests/v220/nodes/R11/F01/*.test.mjs"` | 0 | **41 / pass 41 / fail 0 / skip 0** | PASS |
| R11 target via official runner | `node scripts/v220/verify.mjs --task R11` | 0 | node **96/96/0/0** (A01 24 + F01 72，含浏览器挂载测试；`probe.mjs` 0 skip)；contracts typecheck exit 0；Web 190/190；Web build exit 0 | PASS |
| R11 source-only without R14 | `TALLY_F01_DISABLE_REAL_R14=1 node scripts/v220/verify.mjs --task R11 --source` | 0 | node **65/65/0/0**（A01 24 + F01 41） | PASS |
| CI source gate (no R14 and with R14) | `TALLY_F01_DISABLE_REAL_R14=1 node scripts/v220/verify.mjs --ci` 与 `node scripts/v220/verify.mjs --ci` | 0 | `CI_SOURCE_CHECKS_PASSED`；`R11` 组分别为 **65/65/0/0** 与 **96/96/0/0** | PASS |
| Web unit tests | `npm --prefix apps/tally-web test` | 0 | **190 / pass 190 / fail 0 / skip 0**（184 基线 + 6 F01 视图/撤权投影测试） | PASS |
| Web production build | `npm --prefix apps/tally-web run build` | 0 | Vite 生产包构建完成（exit 0） | PASS |
| Runtime gate (source & built bundle) | `npm run verify:runtime`；`node scripts/v220/runtime-gate.mjs --web-dist apps/tally-web/dist` | 0 | 均 `{"ok":true,"findings":[]}` | PASS |
| TypeScript (3 packages + strict r11) | `tsc --noEmit -p` on `packages/tally-contracts`、`packages/tally-engineering-business`、`apps/tally-web`；strict flags on `src/r11/index.ts` | 0 | 全部 exit 0（0 errors） | PASS |
| Business / A02 / R10 regressions | `node --test packages/tally-engineering-business/test/*.test.mjs`；A02 `*.test.mjs`；R10 `*.test.mjs` | 0 | **196/196**；**38/38**；**36/36**（均 0 skip） | PASS |
| Real Chromium component mount isolated check | `node --experimental-strip-types --test "tests/v220/nodes/R11/F01/component-mount.test.mjs"` | 0 | 2/2 PASS（含 13 组 DOM 断言），0 skip（亦包含在上述 F01 72 项中） | PASS |

### Preserved RED and failure history

- Round 0 original RED: `RED_NODE.txt` / `RED_WEB.txt` (preserved unchanged).
- Round 2 remediation counterexample RED (before touching implementation): `RED_REVIEW_R1_NODE.txt` — `exit_code=1`, **tests 70 / pass 43 / fail 27 / skip 0**. All 27 failing tests are the new review counterexamples (Chinese comma/and, triple isolation, 6 probes/9 digests/cache/planMemory, mode sync, async port/no-port, OPEN_EXISTING, NaN, collision). Note: first RED attempt before decoupling test helper from new export name failed at link time; test loader was then decoupled so each of the 27 counterexamples fails at its exact assertion, which is the preserved log.
- Intermediate browser harness bring-up and whitespace fixes are recorded in `execution-pack/FAILURE_MATRIX.yaml` (`HARNESS-01`..`HARNESS-03`, `EVIDENCE-04`, `TS-EOF-WHITESPACE`) and `FAILURE_MATRIX.yaml` does not erase them.

## 5. Real Chinese screenshots and interaction video evidence (executed, not NOT_RUN)

All artifacts below were produced by mounting the **actual** `TaskChatPanel` component in a real Chromium browser (`createRoot`) and driving real DOM interactions via Python Playwright. Reproduce with:
`node --experimental-strip-types tests/v220/nodes/R11/F01/capture-browser-evidence.mjs`

### 5.1 Chinese PNG screenshots (all 6 visually inspected by builder via image viewer — crisp Chinese glyphs, no tofu, expected state visible)

| 相对路径 (`browser/` 下) | 字节数 | SHA-256 | 中文画面说明 |
|---|---:|---|---|
| `screenshots/01-zh-two-intent-comma-cards.png` | 66099 | `e3f49c987f9a859072a96e42c110dfe2d173d76395fbd220a17bcd3b863bd453` | 中文逗号双意图拆成两张独立待确认卡（真实组件挂载） |
| `screenshots/02-zh-missing-fields.png` | 68918 | `a601d0e0475586a30fc698ed8dad5542ac67844978d3778592daa6582cc3f78d` | 缺少关键字段时禁用确认，提示先补全必填字段 |
| `screenshots/03-zh-confirmed-real-port.png` | 66193 | `bb75dc7ecfc059f843f5d0b659430235544d39084d7ad9fda0c29f9fe8f98c8c` | 补全字段后经真实异步 TaskPort 打开 Task（幂等，不重复创建） |
| `screenshots/04-zh-cross-day-summaries.png` | 79479 | `a764ca388b2b6c0fc699383e32acf0fd2de7aa39d1cb7efc3e4712890b4db675` | 跨日续接：按日有来源的线索摘要（非任务状态/审批/训练指令） |
| `screenshots/05-zh-revoked-ui-projection.png` | 65021 | `949adfe4e330c7f3576baf09ea5f40f52d51d133d9eba0720c1c4ca77f24e9d0` | 撤权后的界面投影：红色撤权警示、全部写操作禁用、摘要不可见 |
| `screenshots/06-zh-partial-no-r14-manual.png` | 56717 | `feaab4e0ece14c6e5544520ab038680118c1f4d03a34ef5d389d1c4c647f27b5` | 未连接 R14 时明确显示 PARTIAL_NO_R14 部分完成，手动入口仍可用 |

### 5.2 Real interaction video

- File: `browser/task-chat-interaction-zh.mp4`
- Bytes: `662106`；SHA-256: `a7f6f853dacd2fbab2f380f2045518e56e844194a1d2bd24bb7645d05deb5af6`
- Verified container/codec (ffprobe): H.264 (`h264`), `yuv420p`, resolution `1360x1060`, duration **10.44 seconds** (`10.440000`), non-empty decoded frames verified by extracting frame at 9s and viewing it (frame shows real Chinese `PARTIAL_NO_R14` manual-entry state — consistent with the last phase of the recording).
- Recorder: Playwright native `record_video_dir` recording of the browser session (steps: Chinese comma two cards -> missing-fields gate -> field fill & real TaskPort confirm & duplicate click -> cross-day source summaries -> revoked UI projection -> `PARTIAL_NO_R14` manual card creation), encoded to MP4 via `system ffmpeg (from PATH) libx264 yuv420p mp4`.
- Machine interaction log: `browser/BROWSER_INTERACTION_LOG.json` records each real step with timestamp, observed DOM counts, physical `TaskPort` create counts (proving duplicate click caused 0 extra creates), screenshot SHA-256 and final video SHA-256. Cross-check script asserts every `INTERACTION_TRACE.json` browserEvidence hash equals these files.

## 6. R14.1 component versions & capability differences

See `CAPABILITY_MATRIX.md` and `CAPABILITY_MATRIX.json`:
- Exact commit `56fd42b0203c93d3543e8453c462e7eb2dfd6a79`, package version `0.1.0-alpha.12`; all **9** transitive-closure modules listed with exact LF git-blob SHA-256s (mandatory).
- All **6** capabilities have positive & negative behavioral probes (table of exact probe inputs/expectations in `CAPABILITY_MATRIX.md`), stateless zero-cache verification and snapshotted executable `fns`.
- Real R14.1 modules were executed both in Node consumer tests and inside Chromium browser bundle (`CONNECTED_R14_1` green banner in screenshots 01–05); `r14: null` manual mode also executed in browser (`PARTIAL_NO_R14` yellow banner in screenshot 06).
- Lockfiles and DomainHarness SDK version (`0.11.11`) unchanged. Upstream `docs/r14/adoption.md` still lists external adoption `PENDING_EXTERNAL`; F01 supplies consumer verification evidence, not independent qualification.

## 7. NOT_RUN / pending independent gates (never self-signed)

| Item | Status | Reason |
|---|---|---|
| Independent re-review (`独立复审`) of Round-2 HEAD | **NOT_RUN (requested)** | Requested explicitly on Draft PR #805 and Issue #793 via re-review request comments; only non-builder independent reviewer can sign PASS. |
| Independent `concern` validation / Hidden Validation | **NOT_RUN** | Owned by `independent-validator` / release gate. |
| Remote Woodpecker on Round-2 pushed HEAD | **Pending read-back after push** | New HEAD triggers new Woodpecker run; read from GitHub `ci/woodpecker/pr/ci` status context. Round-1 pipeline #1175 `SUCCESS` on `cd6733f5` is historical only and never overrides review FAIL or transfers to new HEAD. |
| Merge / release / production deploy | **NOT_RUN / NOT_AUTHORIZED** | PR #805 remains Draft and unmerged; merge requires independent gates and Owner approval. |
| Host route/DB wiring (G01 #794), workspace integration (H01 #795), GPU/training/sealed Test | **NOT_APPLICABLE to F01 write set / NOT_RUN** | F01 deliberately stays inside its 4 directories and exports pure state machine + real-port UI for G01/H01 to wire. |

## 8. Reusable feedback / TASK_LEARNING (with applicability conditions)

`TASK_LEARNING`:
1. **Bilingual chat segmentation must treat Chinese full-width comma `，` and standalone English conjunction `and` as intent boundaries** while keeping R14 `span` contiguous over raw `[0, text.length]` and avoiding splitting inside words (`\s+and\s+`). Applicability: Tally project chat intent routers and any R14 `planRoutes` consumer in Chinese/English mixed projects.
2. **Revocation and memory archival must be triple-scoped (`userId`, `grantId`, `epoch`) and tombstones may only be created for verified existing source records**: global `messageId` string blacklists permit cross-user revocation (same `messageId` reused by another user) and ID pre-poisoning. Applicability: any ACL-bound chat/memory reducer, and G01 when mapping Host ACL projections to `revokeSourceRef`.
3. **Capability verification of pure libraries needs two-sided probes on EVERY named capability, all transitive module digests, and stateless/snapshot binding**:
   - a stub returning `{selectedRefs:[]}` or `valid:false` passes single canned checks; pair positive with negative probes (revoked `sourceRefs`, `CLOSED` guard, `FORBIDDEN_FIELD` vs `INTENT`, `SHAPE` throw);
   - hashing only entry files misses dependency tampering (`fields.mjs`/`graph.mjs`/`dag.mjs`); pin the full transitive import closure;
   - WeakMap caches of mutable reports allow mutation of cached results or bindings; stateless verification (~10–30 ms per batch of calls, negligible compared to any Task work) + frozen reports + calling the exact snapshotted refs removes cache penetration and TOCTOU completely. Applicability: F01 consumers G01/H01 loading R14 in Host or browser.
4. **When bypassing a pure state reducer (`reduceProposal`) in a manual fallback, never leave a parallel document stale**: keep fallback document `values`/`fieldSources` synced (reset to `draft` and drop stale preview `review`), or rebuild draft from `values` before re-entering the reducer, and tag each result with the mode that ACTUALLY executed rather than the card's creation mode. Applicability: any dual-mode reducer adapter.
5. **Async side-effect ports must be awaited before state consumption and UI must pass real ports**: consuming optimistically before `await` causes unrecoverable consumed cards on network rejection; synchronous re-entrancy locks (`busyRef`) are needed in addition to React state `disabled` because two synchronous `.click()` events fire before React re-renders. Applicability: G01 Host TaskPort and H01 workspace buttons.
6. **Evidence generators should assert their own narrative**: build `INTERACTION_TRACE.json` by asserting every recorded return code/status on real objects in the same state (never assembling hand-written steps against a discarded temporary state), cross-reference media by recomputed SHA-256, inspect screenshots/video frames visually, and scrub binary/browser absolute paths from tool metadata. Applicability: all R11 evidence receipts.

These lessons apply to F01 remediation and R14.1 consumers in Tally; they do not certify other nodes' behavior.
