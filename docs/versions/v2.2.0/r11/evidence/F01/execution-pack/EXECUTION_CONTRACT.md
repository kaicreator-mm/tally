# R11-F01 JIT Execution Contract (Round-4 remediated after Round-3 review FAIL)

- Task: `R11-F01` (#793), AC5 `Task Chat 与跨日记忆的只读接入`. PR #805 (**Draft**, base `version/v2.2.0`, never merged, never self-signed).
- Integration base: `796109fbe8d65eca8878c380c81cccf7c06eba9b`, tree `fa06378dcac8e41396494f5b4140bbe2fc0ef622` (merge of A01 #801, equals Claim `expected_base_sha`).
- Prior review FAIL commits (all preserved verbatim in `../REVIEW_HISTORY.md`):
  - Round 1 FAIL: source `4791d937dfec3cfe2f9965ade6209c39f9fe4ea3` / head `cd6733f5804a72a059e12a2da8717576b92f709f`.
  - Round 2 FAIL: source `15b4e4af7a693266f8a5504a8cf3653a688fe534` / head `fe80711bf3b11002b615e9363ab185cdc031cb35`.
  - Round 3 FAIL: source `f2a76b5089b3250601feb682b8536e6013605331` / head `320b5e84cd7c176248aca5ba3e57e656c96c1c39`.
- **Round-4 remediated source/test commit**: `1d83adccba078eb73dc164f37d2b2b9df2fc0036`, tree `c1c0bcadb6950ec74f1e21c22469d5df5ae49e55`.
- Claim: #793 comment `8297583055` (`dispatch_id: tally-v220-r11-f01-builder-20270102-k3`); ADS 4.18.0 `2c395c55569fe2edf3f4135f12d3d069e526d0b7`; `F1_BOUNDED_IMPLEMENTATION`.
- Strict `allowed_changes`:
  - `apps/tally-web/src/features/v220/engineering/r11/chat/`
  - `packages/tally-engineering-business/src/r11/`
  - `tests/v220/nodes/R11/F01/`
  - `docs/versions/v2.2.0/r11/evidence/F01/` (this JIT pack at `execution-pack/`, browser media at `browser/`).
- Forbidden: paths outside `allowed_changes`, lockfile or `package.json` edits, frozen contract/denominator changes, overwriting prior review FAILs or RED logs, production deployment, queue preemption, secrets/private corpora, sealed Test, merge or builder self-signed review/Release.

## Accumulated binding behavioral invariants (Rounds 1–4)

1. **Segmentation & proposals**: split on `;；。\n`, Chinese comma `，`, ASCII comma `,` and whitespace-delimited English `and` (plus `然后`/`另外`), never splitting words like `brand`; `span` tiles `[0, text.length]` contiguously. Two-intent input yields two independent pending cards; sibling edits never mutate siblings; chat `messageId` idempotency is scoped to `(messageId, userId, projectId, versionId)`. Manual `entryId` reuse with different canonical `values`/`templateId`/`targetTaskId` returns `ENTRY_ID_CONFLICT` (`ok:false`, original untouched); identical retry is idempotent.
2. **Field completion & expiry**: missing required fields block confirm (`MISSING_FIELDS`). Forbidden authority keys rejected atomically. `now` must satisfy `Number.isSafeInteger(now) && now >= 0` everywhere (`NaN`/`Infinity` rejected without mutation); `now >= expiresAt` (or invalid `expiresAt`) is `PROPOSAL_EXPIRED` and never dispatches even with clock skew or later field fills.
3. **Triple memory isolation & withdrawal**: `continueCrossDay`, `revokeSourceRef`, `archiveDailySummary` enforce exact `userId + grantId + epoch`. `revokeSourceRef` matches the triple inside `.find`, requires existing source, and only invalidates matching-triple `origin === 'chat'` cards and summaries. Cross-grant re-archive of a day with an active summary from another grant returns `CROSS_GRANT_REARCHIVE` without superseding old summaries. `withdrawSummary` runs `checkScopeAuth` (including `auth.expiresAt`) plus triple ownership; optional `summary.expiresAt` filters `listDailySummaries`/`continueCrossDay`/`canWithdraw`.
4. **R14.1 adapter**: pinned to `56fd42b0203c93d3543e8453c462e7eb2dfd6a79` (`0.1.0-alpha.12`), all **9** transitive-closure module LF git-blob SHA-256 digests mandatory, positive+negative probes on all **6** capabilities, **zero cross-call cache** (fresh frozen report + once-snapshotted function refs for probes and execution), `planMemory` runtime/malformed failure fails closed with `R14_PLAN_MEMORY_FAILED` and `r14Connected:false`. Without verified R14, results/cards/UI explicitly report `PARTIAL_NO_R14` and manual entry stays always available.
5. **R14/manual mode sync**: `card.values` and `card.r14Doc.values` stay deep-equal across mode switches (manual edits update draft `r14Doc` and clear review; manual-created cards attach synced `r14Doc` under R14). Results and cards report the mode actually executed.
6. **Async TaskPort & concurrency**:
   - `confirmProposal` is async and awaits real caller `TaskPort` (`createOrGet` or `openExisting`); without required method returns `TASK_PORT_REQUIRED` without consuming; port rejection/invalid return returns `TASK_PORT_FAILED` without consuming (`status:'pending'`). Consumption and `TaskReceipt` commit only after port success. Replay of consumed proposal returns `ALREADY_OPENED` without calling port.
   - `OPEN_EXISTING` requires an explicit visibility entry (`visibleEntry` in `input.visibleTasks` else `state.visibleTasks`, and no `dispatchBlock`) — no visibility anywhere defaults to `TARGET_NOT_VISIBLE`. `openExisting` receives live revision and `TaskReceipt.phase/status` record the real target lifecycle phase/status (terminal stays `completed`/`cancelled`).
   - UI `TaskChatPanel` passes real `taskPort`, shares in-flight Promise per `proposalId`, and commits every mutation through functional `setState(prev => merge(prev))` using pure idempotent merges (`mergeProposalOutcome` per `proposalId`, `mergeAppendOutcome`, `mergeSummaryOutcome`) so out-of-order resolves never revert sibling cards or lose receipts. `onStateChange` fires via `useEffect` on committed `state`.
7. **Unified `checkScopeAuth` projections and UI clock (Round-4)**:
   - `listProjectProposals` and UI `proposalCardViews` both gate via `checkScopeAuth(input.auth, projectId, state.versionId, input.now)` and apply identical grant-triple and expiry rules.
   - `authBanner` delegates to `checkScopeAuth` (handles `auth.expiresAt` as well as `revoked`), and `TaskChatPanel` computes `authBlocked = !checkScopeAuth(props.auth, state.projectId, state.versionId, now).ok` to disable **all** write buttons and inputs; every handler also runs `checkScopeAuth` via `checkHandlerAuth(ts)`.
   - **No mount-frozen clock**: when `props.now` is omitted, every event handler reads `const ts = propsNowRef.current ?? Date.now()` at execution instant (never a `useRef(Date.now())` mount value), and views derive `now` from a 50 ms interval-ticked `Date.now()` state (plus refresh on mutation) so expiry status updates to `expired` over time.
   - **Truthful idempotency feedback**: when `submitChatInput` returns `ALREADY_RECORDED`, `sendChat` emits `data-code="ALREADY_RECORDED"` with an explicit `幂等` message and never claims `已生成` new cards; distinct instants (`Date.now()` advancing) produce distinct `messageId`s so distinct sends never collide on `MESSAGE_CONFLICT`.
8. **Evidence quality (Round-4 P3)**:
   - `REPORT.md` first line starts with `# R11-F01` (no stray quotes).
   - All media paths in `REPORT.md`, `INTERACTION_TRACE.json` and `results.json` are single-prefixed relative to `evidence/F01/` (e.g. `browser/screenshots/...`) and verified to exist on disk (`双重 browser/ 前缀` never appears).
   - `SHA256SUMS` lists all evidence files in `evidence/F01/` (excluding itself) with paths **relative to the `SHA256SUMS` directory** so `cd docs/versions/v2.2.0/r11/evidence/F01 && sha256sum -c SHA256SUMS` exits 0 on both working tree and `git archive` extraction. Source/test git-blob SHA-256s are recorded separately in `results.json` (`sourceFilesGitBlobSha256`).
   - Browser evidence uses precise terminology **“浏览器内异步测试 TaskPort（页面内 async test double，非真实 Host 持久化后端）”** and DOM `data-task-id` attributes asserted equal to port-returned `taskId`s.

## Completion boundary

All local verification is builder-local evidence only (including real Chromium component mount with an in-page async test double `TaskPort`). Independent re-review, independent `concern` validation, Hidden Validation and Owner merge approval are **not** self-signed. PR #805 remains Draft and unmerged.
