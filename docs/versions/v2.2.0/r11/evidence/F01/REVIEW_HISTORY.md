# R11-F01 Review History (original FAIL preserved)

This file preserves independent review outcomes verbatim (user/coordinator-delivered review decision for the candidate below). Original FAIL is **never** overwritten or reinterpreted as PASS. Builder remediation evidence and re-review requests are appended in separate sections; only an independent reviewer can issue a subsequent PASS.

## Round 1 — Independent Review FAIL on source `4791d937` / head `cd6733f5`

- Reviewed source commit: `4791d937dfec3cfe2f9965ade6209c39f9fe4ea3` (tree `4d7c42b0f5ad92b117473b65f38ce6d24f019016`).
- Reviewed evidence / branch head at Round 1 handoff: `cd6733f5804a72a059e12a2da8717576b92f709f` (tree `9e7b6da29c5590012a1d528aae2b6574511f9a95`).
- Draft PR: https://github.com/kaicreator-mm/tally/pull/805 (base `version/v2.2.0`).
- Builder local result at Round 1 handoff: PASS (43/43 F01 local with real R14, 189/189 Web, `verify.mjs --task R11` exit 0, etc.); Round 1 `IMPLEMENTATION_READY` comment: https://github.com/kaicreator-mm/tally/issues/793#issuecomment-8298301429.
- Historical remote CI fact (does NOT override review FAIL): Woodpecker `ci/woodpecker/pr/ci` pipeline #1175 (`https://ci.kaicreator.com/repos/12/pipeline/1175/1`) reported GitHub status `SUCCESS` on head `cd6733f5` (startedAt `2027-01-02T03:58:32Z` per status context; CI success never implies review PASS).
- **Independent Review verdict: FAIL.** Delivered out-of-band to builder session. Original FAIL requirements recorded below without omission:

> F01 独立审查 FAIL，请完整整改：
> 1) 中文逗号/英文 and 双意图拆卡；
> 2) continueCrossDay/revokeSourceRef/archiveDailySummary 强制 userId+grantId+epoch 隔离，禁越权撤销和跨 grant 重归档；
> 3) R14 六项能力探针与9模块闭包摘要必检、缓存不得穿透、planMemory 失败不得虚报 connected；
> 4) R14/手动切换保持 values/r14Doc 同步，手动始终可用且连接状态真实；
> 5) TaskPort 必须支持 async，UI 必传真实 port，无 port 不得伪造 TASK_CREATED/打开 Task，异步失败不消费；
> 6) 补真实组件挂载交互及中文截图/录像证据，不能只用 view 纯函数。
> 另修 OPEN_EXISTING 可见性和真实 phase/status、NaN 时间、撤权 UI 投影、message/entryId 碰撞、错误 INTERACTION_TRACE。
> 保留原 FAIL，更新反例/证据，跑 F01/Web/R11/typecheck/build，提交推送新 HEAD，不合并，并请求独立复审。

### Builder root-cause analysis for Round 1 FAIL (confirmed in code before editing)

1. Segmentation regex `/[;；。\n]+|然后|另外/g` omitted `，` (Chinese comma), `,` and `and` — two intents joined by Chinese comma or English `and` merged into one card.
2. `revokeSourceRef` only checked project/version scope and did not verify source ownership (`userId`) or `grantId`/`epoch`, and inserted nonexistent `messageId`s into `revokedSourceIds` (allowing cross-user revocation and ID pre-poisoning). `archiveDailySummary` aggregated messages/cards/tasks across grants of the same user and superseded summaries by `partition.key` regardless of `grantId`/`epoch` (cross-grant overwrite/re-archive). `continueCrossDay` `tasks` filter omitted `userId`/`grantId`/`grantEpoch`. Source-revocation filtering used a global string array unscoped to user/grant.
3. `runProbes` probed only `planRoutes`, `guardTransition`, `reduceProposal` behaviorally; `planMemory`, `validateTemplate`, `assessData` were only checked by `typeof === 'function'`. Digests were optional and only checked supplied keys against 6 entry modules (ignoring transitive closure deps `core/dag.mjs`, `core/fields.mjs`, `core/graph.mjs`). `WeakMap` cache stored mutable report objects keyed by object identity only: mutating returned `report.connected = true` poisoned cache; mutating `bindings` methods after cache hit bypassed re-verification. In `memory.ts`, when `planMemory` threw, catch returned unselected candidates while top-level returned `completion: 'CONNECTED_R14_1'` and `r14Connected: true` (falsely reporting connected and leaking unselected candidates on malformed `selectedRefs`).
4. `fillProposalFields` in manual mode mutated `card.values` without syncing `card.r14Doc.values` (and `r14Doc.status`/`review` stayed `previewed`); `fillProposalFields` result omitted `r14Connected`/`completion`; `confirmProposal` returned `initialCard.completion`/`card.r14Connected` from creation time even when executed in manual mode, so switching modes desynced `values`/`r14Doc` and misreported connection status.
5. `TaskPort` types were sync-only and `confirmProposal` was synchronous (`await` absent): Promise-returning ports were treated as returning no `taskId` (fallback local id), card was consumed before async resolution and stayed consumed on async rejection. Without `taskPort`, `confirmProposal` fabricated `TASK_CREATED`/`TASK_OPENED` and consumed the card. `TaskChatPanel` never passed `taskPort` and called `onOpenTask` from fabricated success.
6. Round 1 evidence explicitly had `NOT_RUN` screenshots/video and `view.test.ts` tested pure view functions only — no real component mount interaction was executed.

Additional confirmed defects from review tail:
- `OPEN_EXISTING` hardcoded `phase: template.phase` in `TaskKey` and `status: 'waitingUser'` in `TaskReceipt` instead of the real target task phase/status; confirm visibility check skipped when `visibleTasks` omitted at confirm; `expectedRevision` preferred stale card value over live visible revision.
- `now` was not validated in `fillProposalFields`, `confirmProposal`, `archiveDailySummary`, `withdrawSummary`, `revokeSourceRef`, `listDailySummaries`, `continueCrossDay`, `localDateOf` — `NaN` bypassed `now >= expiresAt` and produced `openedAt: NaN`.
- Revoked UI projection: `proposalCardViews` still reported `effectiveStatus: 'pending'` for cards under `auth.revoked: true`, and view model `dailySummaryViews` always set `canWithdraw: true` for active rows regardless of revoked/foreign auth; UI write buttons not globally disabled by `auth.revoked`.
- `messageId` idempotency lookup in `submitChatInput` was global by `messageId` only (cross-user/project collision DoS); manual cards synthesized `messageId = 'manual:' + entryId` colliding with chat messageIds in `revokeSourceRef` and summary joins; `entryId` type not validated (`entryId: ''`, numbers or JSON-shape collisions with content mode).
- `INTERACTION_TRACE.json` step `confirmWithRevokedAuth` created a manual proposal on a discarded throwaway state and then confirmed that nonexistent proposalId on `s`, producing `PROPOSAL_NOT_FOUND` and `cardStatus: undefined` instead of testing revoked authorization on a real pending card.

## Round 2 — Independent Re-review FAIL on source `15b4e4af` / head `fe80711b`

- Reviewed Round-2 source commit: `15b4e4af7a693266f8a5504a8cf3653a688fe534` (tree `03555381ed5aae346d3797013e2a82e870e89323`).
- Reviewed Round-2 evidence / branch head: `fe80711bf3b11002b615e9363ab185cdc031cb35` (tree `a20bad6c33d39c3328c79934b05c031dd0fdf4a7`), Draft PR #805.
- Historical CI fact (does NOT override review FAIL): Woodpecker `ci/woodpecker/pr/ci` pipeline #1187 (`https://ci.kaicreator.com/repos/12/pipeline/1187/1`) reported GitHub status `SUCCESS` on head `fe80711b` (status context startedAt `2027-01-02T04:52:24Z` read back from GitHub). CI green never implies review PASS.
- **Independent re-review verdict: FAIL** (1 P1 + P2 items + P3 items). Original FAIL wording preserved verbatim below (delivered out-of-band to builder session):

> F01 Round-2 复审仍有 P1：TaskChatPanel 在 await 后 commit(res.state) 用旧快照整棵覆盖，乱序 resolve 会让兄弟卡 consumed→pending、丢 receipt 并重复 create。请改 confirmCard 在最新 stateRef.current/函数式 setState 上按 proposalId 局部合并，所有在途 mutation 串行/rebase，新增双卡乱序真实 Chromium 测试，确保两卡都 consumed、两 receipt 都在、每 proposal create 恒1次。同步修 P2：OPEN_EXISTING 无可见性信息默认拒绝；listProjectProposals/UI expiresAt/grant 投影统一 checkScopeAuth；revokeSourceRef find 加 userId/grantId/epoch。修 P3：同 entryId 不同 values 冲突、ASCII 逗号拆分、withdrawSummary expiresAt、浏览器 taskId 属性断言和“浏览器内异步测试 TaskPort”措辞。保留 FAIL，提交推送新 HEAD，不合并，并请求复审。

### Builder root-cause confirmation for Round-2 FAIL (checked before editing)

- **P1 confirmed**: `TaskChatPanel.tsx` `confirmCard` awaited `confirmProposal(stateRef.current, ...)` and then called `commit(res.state)` where `commit` did `setState(next)` directly from the pre-await snapshot. Two concurrent confirms A (slow) and B (fast) both computed from the same pending-both state S0; B resolves first (B consumed + receipt B), then A resolves with `resA.state` built from S0 (A consumed, B still `pending`, only receipt A) and `commit(resA.state)` overwrites the whole tree, reverting B to `pending` and dropping receipt B; subsequent click on B calls `taskPort.createOrGet` a second time. Also `applyFields`/`sendChat`/`submitManual`/`archiveToday`/`withdraw` used full-state replacement via `commit`, and duplicate in-flight clicks on different cards had no rebase/merge against latest `stateRef.current`.
- **P2 confirmed**:
  1. `confirmProposal` `OPEN_EXISTING` only denied when `hasTrackedVisibility && !visibleEntry`, so a proposal with NO visibility info anywhere (`state.visibleTasks` empty and `input.visibleTasks` omitted, e.g. manual `targetTaskId`) was allowed to open.
  2. `listProjectProposals` used ad-hoc checks (ignored `auth.revoked`, `auth.expiresAt` via `checkScopeAuth`, `grantId`/`grantEpoch` and compared `versionId` against `auth.versionId` instead of state scope); `proposalCardViews` did its own divergent filtering (showed revoked cards with a custom status instead of applying `checkScopeAuth`, and did not filter out old-grant cards).
  3. `revokeSourceRef` looked up `state.messages.find(m => m.messageId === ... && m.projectId === ... && m.versionId === ...)` WITHOUT `userId`/`grantId`/`epoch` in `find`, then checked triple on that first match — so when two users (or grants) share the same `messageId` string, the later owner's legitimate revocation hits the earlier owner's record and is wrongly denied (`AUTH_DENIED`).
- **P3 confirmed**:
  1. `createManualProposal` with an existing `entryId` but different `values`/`templateId` either silently returned `{ok:true, code:'ALREADY_EXISTS'}` with the old values or (for different `templateId` where `proposalId` hash differed) created a second card with the same `entryId`, never reporting a conflict.
  2. `segmentText` did not split on ASCII comma `,` (only `，`).
  3. `withdrawSummary` checked `auth.revoked` manually instead of `checkScopeAuth` — so `auth.expiresAt <= now` (expired authorization) could still withdraw summaries; summaries also had no optional `expiresAt` filter.
  4. Browser assertions read `data-opened-task` off `<article>` in one place (fixed in R2) and lacked a strict assertion comparing DOM `data-task-id` attribute directly to the port-returned `taskId` on both cards; browser capture/report copy called the page-local mock port `真实异步 TaskPort` / `真实 TaskPort` instead of explicitly naming it “浏览器内异步测试 TaskPort（页面内 test double，非真实 Host 持久化后端）”.

## Round 3 — Independent Review FAIL on source `f2a76b50` / head `320b5e84`

- Reviewed Round-3 source commit: `f2a76b5089b3250601feb682b8536e6013605331` (tree `7f40d750de5919e75245076b2df194559e8a1835`).
- Reviewed Round-3 evidence / branch head: `320b5e84cd7c176248aca5ba3e57e656c96c1c39` (tree `ee8ee7c8b4262515214e5c40f73ff22025062dc8`), Draft PR #805.
- Historical CI note (never overrides review FAIL, never transfers to new HEAD): Round-3 Woodpecker pipeline #1190 (`https://ci.kaicreator.com/repos/12/pipeline/1190/1`) reported GitHub status `SUCCESS` on head `320b5e84` (status context startedAt `2027-01-02T05:22:38Z`). CI green never overrides independent review FAIL and never transfers to Round-4 HEAD.
- **Independent review verdict: FAIL** (1 new P1 + P3 items). Original FAIL wording preserved verbatim below:

> F01 Round-3 复审仍有新 P1：fallbackNowRef 把默认时钟冻结在挂载时刻，不传 props.now 时过期卡仍 consumed，跨日和消息去重失效。请改所有事件 handler 在执行瞬间取 propsNowRef.current ?? Date.now()，视图过期状态需当前时间/tick；同文本两次发送按真实幂等提示，不再虚报新卡。补不传 props.now 的短 TTL 过期拒绝（port=0）与隔日跨日/同文本测试。修 P3：expiresAt-only 的 authBanner/按钮也统一 checkScopeAuth；REPORT 首行 ''' 和 双重 browser/ 前缀 路径及 SHA256SUMS。保留 FAIL，重跑 F01/Web/R11/typecheck/build，提交推送新 HEAD，不合并，并请求复审。

### Builder root-cause confirmation for Round-3 FAIL (verified in repo before editing)

- **P1 confirmed**: `TaskChatPanel.tsx` had `const fallbackNowRef = useRef(Date.now()); const now = props.now ?? fallbackNowRef.current; const nowRef = useRef(now); nowRef.current = now`. When `props.now` is omitted (`undefined`), `now` and `nowRef.current` stay equal to mount time forever. Handlers (`sendChat`, `applyFields`, `confirmCard`, `submitManual`, `archiveToday`, `loadCrossDay`, `withdraw`) all read `nowRef.current`, and views (`proposalCardViews`, `listDailySummaries`) read frozen `now` — so expired cards never expire in view or confirm (expired confirm consumes and calls port instead of rejecting with port=0), cross-day `today` never advances, and `sendChat` derives identical `messageId` from frozen `ts` so sending different text of the same length hits `MESSAGE_CONFLICT` while sending the same text returns `ALREADY_RECORDED` — which `sendChat` misreported as `已生成 N 张独立待确认卡` (false new-card claim instead of truthful idempotent `ALREADY_RECORDED` notice).
- **P3-1 confirmed**: `authBanner` in `view.ts` computed `revoked = !auth || auth.revoked === true`, ignoring `auth.expiresAt`, and `TaskChatPanel` disabled buttons via `props.auth.revoked` only. Thus `auth` with `expiresAt` in the past (`revoked` false/undefined) had an enabled UI banner and enabled write buttons even though `checkScopeAuth` rejects it.
- **P3-2/3/4 confirmed**:
  - `REPORT.md` line 1 literally started with `'''# R11-F01 ...` (leftover triple single quotes from a Python slice offset).
  - `REPORT.md` screenshot table rows were prefixed `browser/` onto `trace.browserEvidence.screenshots[].file` which already started with `browser/`, producing `双重 browser/ 前缀/screenshots/...` nonexistent paths.
  - `SHA256SUMS` used paths relative to repository root (`docs/versions/...`) rather than relative to the directory containing `SHA256SUMS`, so running standard `cd docs/versions/v2.2.0/r11/evidence/F01 && sha256sum -c SHA256SUMS` failed with `No such file or directory` on all lines.

## Remediation rounds (appended below — builder evidence only, not independent verdicts)

Round 3 (post Round-2 review FAIL) and Round 2 builder evidence are recorded in `REPORT.md`, `execution-pack/FAILURE_MATRIX.yaml`, `execution-pack/TEST_MATRIX.yaml`, `results.json` and the browser artifacts under `browser/` after implementation and local verification complete. Status remains subject to independent re-review (`独立复审`).
