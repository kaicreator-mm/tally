# R11-F01 Implementation Map (Round-4 remediated, source `1d83adcc`)

Base: `796109fbe8d65eca8878c380c81cccf7c06eba9b` (`version/v2.2.0` with A01 #801). Round-4 source/test commit: `1d83adccba078eb73dc164f37d2b2b9df2fc0036` (tree `c1c0bcadb6950ec74f1e21c22469d5df5ae49e55`). Prior review FAIL commits (`4791d937`, `15b4e4af`, `f2a76b50` and their evidence heads) remain in branch history with FAILs verbatim in `../REVIEW_HISTORY.md`.

## Business modules (`packages/tally-engineering-business/src/r11/`)

| File | Role and accumulated fixes |
|---|---|
| `types.ts` | DTOs: `AuthContext` (`expiresAt` etc.), `TaskPort` sync/async return types, `TaskReceipt` (`phase`, `grantId`, `grantEpoch`, real `status`), `DailySummary` (optional `expiresAt`), `SummaryPartition` (`grantId`, `grantEpoch`), structured `RevokedSourceRecord`, `KnownVisibleTask`, `ChatState` (`visibleTasks`, `revokedSources`). |
| `r14.ts` | R14.1 pin `56fd42b0` (`0.1.0-alpha.12`), exact 9-module transitive closure `R14_CLOSURE_FILES` and all 9 mandatory LF SHA-256 digests, six capabilities with positive+negative probes, zero cross-call cache (fresh frozen report + once-snapshotted function refs exposed as `fns`), `isForbiddenFieldKey`. Unchanged in Round 4 and re-verified. |
| `templates.ts` | Static `train`/`intake`/`general` templates with R14-compatible per-property `required` schemas and `missingAndInvalidFields`. |
| `chat.ts` | `isValidNow`/`isValidGrant`/`checkScopeAuth`; segmentation on `;；。\n`, `，`/`,` and `\s+and\s+` with contiguous spans; `submitChatInput` returns `ALREADY_RECORDED` on identical scoped retry and `MESSAGE_CONFLICT` on conflicting same-scope content, tracks `state.visibleTasks`; `fillProposalFields` syncs `values`/`r14Doc` and reports execution mode; `confirmProposal` (async) enforces `checkScopeAuth`, `isValidNow`, grant triple, expiry, `OPEN_EXISTING` explicit `visibleEntry` visibility, missing fields, R14 preview/confirm, mandatory `taskPort` method, and `await` port success before consuming (`TASK_PORT_REQUIRED`/`TASK_PORT_FAILED` never consume); `createManualProposal` `ENTRY_ID_CONFLICT` guard and disjoint hash namespaces; `listProjectProposals` unified `checkScopeAuth` + grant triple + expiry. |
| `memory.ts` | `localDateOf` time validation; `revokeSourceRef` `.find` includes `userId/grantId/epoch` and never writes tombstones for nonexistent sources; `archiveDailySummary` triple-only source aggregation and `CROSS_GRANT_REARCHIVE` guard, optional `ttlMs` -> `summary.expiresAt`; `withdrawSummary` uses `checkScopeAuth` (enforces `auth.expiresAt`) + triple ownership; `activeSummariesFor` filters triple, summary `expiresAt` and triple-scoped source revocation, and fails closed (`R14_PLAN_MEMORY_FAILED`, `r14Connected:false`) on `planMemory` errors/malformed/hallucinated selection; `continueCrossDay` scopes summaries/pendingCards/tasks by triple. |
| `index.ts` | Barrel exports. |

## Web modules (`apps/tally-web/src/features/v220/engineering/r11/chat/`)

| File | Role and Round-4 fixes |
|---|---|
| `view.ts` | `capabilityBanner`; `authBanner(auth, langOrNow?, nowArg?)` now calls `checkScopeAuth` (defaults `now` to current `Date.now()`, handles numeric 2nd arg or `(lang, now)`) and returns `{revoked, code, text}` mentioning `已过期` and `code`; `proposalCardViews` shares `checkScopeAuth` + grant triple + expiry filter with `listProjectProposals`; `dailySummaryViews` respects `summary.expiresAt` and triple `canWithdraw`; pure idempotent merges `mergeProposalOutcome`, `mergeAppendOutcome`, `mergeSummaryOutcome` (from Round 3). |
| `TaskChatPanel.tsx` | Round-4 clock: `propsNowRef` synced each render, `tickNow` interval state (50 ms `setInterval` calling `Date.now()` when `props.now` is undefined, also refreshed in `commitMerged`) supplies view `now = props.now ?? tickNow`; **no `fallbackNowRef`/`nowRef`**. Every handler (`sendChat`, `applyFields`, `confirmCard`, `submitManual`, `archiveToday`, `loadCrossDay`, `withdraw`) computes `const ts = propsNowRef.current ?? Date.now()` at execution instant and guards via `checkHandlerAuth(ts)` (`checkScopeAuth`). `sendChat` special-cases `ALREADY_RECORDED` with `data-code="ALREADY_RECORDED"` `幂等` notice (no `已生成` claim). `authBlocked = !checkScopeAuth(props.auth, state.projectId, state.versionId, now).ok` disables all write buttons/inputs and drives `data-revoked-banner` and `data-auth-blocked` (`data-auth-revoked` remains literal `props.auth.revoked`). Concurrency (`inflightRef`, `commitMerged` functional setState, `useEffect` `onStateChange`) and `data-task-id` attributes from Round 3 retained. |
| `index.ts` | Barrel re-exporting panel and view/merge helpers. |

## Tests & browser harness (`tests/v220/nodes/R11/F01/`)

- Existing business suites `proposals.test.mjs`, `memory-auth.test.mjs`, `r14-capability.test.mjs`, `review-regressions.test.mjs`, `r14-adversarial.test.mjs`, `review-round2-p2p3.test.mjs` all pass in Round 4.
- `browser-harness.tsx`: real `createRoot` harness importing `TaskChatPanel` and business `createChatState`/`submitChatInput` plus real R14.1 bindings; adds controllable `Date.now` (`__clockOffsetMs`, `__setClockTo`, `__freezeClockAt`, `__unfreezeClock`, `__resetClock`), `omitNow` (omits `now` key from props entirely), `seedTtlMs`/`seedText` short-TTL `initialState` seeding, `delaysByMatch`, `__portResolveOrder`, `__lastChatState` and in-page **浏览器内异步测试 TaskPort（async test double）**.
- `browser_runner.py`: modes `check`, `test`, `p1`, `clock`, `capture`. `run_clock_check` (6 groups) is called in `test` mode and standalone via `--mode clock`. `run_out_of_order_check` runs in `test` and `--mode p1`. Capture mode writes 7 Chinese PNGs, MP4 via `record_video_dir` + ffmpeg, and `BROWSER_INTERACTION_LOG.json` with strict `data-task-id` assertions and explicit test-double wording.
- `component-mount.test.mjs`: registers bundle test + full browser mount suite + dedicated P1 out-of-order test + dedicated Clock P1 test when local toolchain exists (0 `t.skip()`); unconditional tests keep `probe.mjs` non-empty in minimal CI.
- `review-round2-p2p3.test.mjs`: Round-2 P2/P3 counterexamples (still green).
- `capture-browser-evidence.mjs`: runs assertion-verified 10-step logic trace + real browser `capture` and cross-checks every referenced media path and SHA-256 against disk files.

## Consumer contract for G01 / H01

G01/H01 pass real Host-backed `taskPort` and current `AuthContext` (with real `expiresAt`/`revoked`/`grantId`/`epoch`) and optional `now` (omit in production so handlers use live `Date.now()`). F01 never mounts into legacy pages itself and writes no persistent store.
