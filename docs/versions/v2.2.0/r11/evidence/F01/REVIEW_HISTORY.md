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

## Remediation rounds (appended below — builder evidence only, not independent verdicts)

Round 2 builder remediation evidence is recorded in `REPORT.md`, `execution-pack/FAILURE_MATRIX.yaml`, `execution-pack/TEST_MATRIX.yaml`, `results.json` and the browser artifacts under `browser/` after implementation and local verification complete. Status remains subject to independent re-review (`独立复审`).
