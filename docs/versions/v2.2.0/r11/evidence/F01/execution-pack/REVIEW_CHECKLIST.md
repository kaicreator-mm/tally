# R11-F01 Review Checklist (Round-2 builder self-check — NOT independent review)

Reviewed source commit (Round 1, **independent review FAIL preserved in `../REVIEW_HISTORY.md`**): `4791d937dfec3cfe2f9965ade6209c39f9fe4ea3` / head `cd6733f5804a72a059e12a2da8717576b92f709f`.
Remediated source/test commit (Round 2): `15b4e4af7a693266f8a5504a8cf3653a688fe534` (tree `03555381ed5aae346d3797013e2a82e870e89323`).

**Authority boundary:** `[x]` below are builder self-checks backed by executed local evidence. This checklist is **not** independent review. Independent re-review is explicitly requested and remains `NOT_RUN` until signed by an independent reviewer (`validation_owner: independent-validator`).

## Round-1 FAIL items self-checks

- [x] **1. Chinese comma / English `and`**: `'用中缅语料训练 8 步，导入 MM-Dict 作为 FIT'` and `'Train 8 steps on zh-my data and import MM-Dict as FIT'` each yield 2 independent cards (`train`, `intake`) in manual and real-R14 modes; `'brand'` does not split; spans tile `[0, text.length]` (no R14 `SEGMENT` errors). Counterexamples in `review-regressions.test.mjs` failed RED on Round-1 code (27 failures) and pass now.
- [x] **2. Triple isolation (`userId+grantId+epoch`)**: cross-user revoke (`u2` on `u1` message), cross-grant revoke, nonexistent source tombstone pre-poisoning all rejected with state unchanged; cross-grant re-archive of same day rejected (`CROSS_GRANT_REARCHIVE`) without superseding or altering old summary; summaries aggregate only same-triple messages/cards/tasks; `continueCrossDay` filters summaries, pending cards AND task receipts by exact caller triple and triple-scoped source revocation.
- [x] **3. Six probes + 9 digests + no cache penetration + `planMemory` failure**:
  - All 6 capabilities have positive+negative behavioral probes; single-capability mutants for each of the 6 all return `connected:false` (`r14-adversarial.test.mjs`).
  - Exact 9-module closure (`R14_CLOSURE_FILES`) exported and all 9 digests mandatory (`missing map`, missing `core/graph.mjs` and tampered `core/graph.mjs`/`core/dag.mjs`/`core/fields.mjs` all rejected).
  - Zero cross-call cache: mutating frozen returned report throws TypeError (or has no effect on fresh calls); mutating `planMemory` or `core/graph.mjs` digest on a previously verified bindings object is caught immediately on next call.
  - `planMemory` throwing on trigger text or returning hallucinated candidate IDs yields `ok:false`, `code:'R14_PLAN_MEMORY_FAILED'`, `r14Connected:false`, `completion:'PARTIAL_NO_R14'` and zero leaked summaries in both `listDailySummaries` and `continueCrossDay`.
- [x] **4. Mode switch sync & truthful connection**: R14 -> manual `fillProposalFields` updates `card.values` AND `card.r14Doc.values` and sets card + result `r14Connected:false` / `PARTIAL_NO_R14`; switching back to R14 edit/confirm uses latest values (`maxSteps:48`, never stale 24) and `taskPort` receives those latest values; manual-created card attaches synced `r14Doc` when handled by R14; manual confirm reports `r14Connected:false` / `PARTIAL_NO_R14`.
- [x] **5. Async TaskPort & real port required**: `confirmProposal` returns a Promise; without `taskPort` returns `ok:false, code:'TASK_PORT_REQUIRED'` and card stays `pending` (no fabricated `TASK_CREATED`); `createOrGet` async rejection (`NETWORK_DROP`/`BACKEND_TIMEOUT`) returns `TASK_PORT_FAILED` and leaves card `pending` so retry can succeed; invalid/empty port return also fails without consuming; sync ports work via `await`; `OPEN_EXISTING` requires `openExisting` (never uses `createOrGet`); UI `taskPort` prop required and passed, rapid double-click guarded by `busyRef`, `onOpenTask` only after real success (verified in real Chromium DOM).
- [x] **6. Real component mount & Chinese screenshot/video**: `component-mount.test.mjs` mounts real `TaskChatPanel` via `createRoot` in Chromium and executes 13 DOM assertion groups (run under F01 Node command and `verify.mjs --task R11` — not just `view` pure functions). Six real Chinese PNG screenshots and a real 10.44 s H.264 MP4 (`1360x1060`) are committed under `../browser/` and were visually inspected (`Read` on PNGs and extracted MP4 frame: Chinese fonts crisp, zero tofu, states accurate).

## Additional review tail items

- [x] `OPEN_EXISTING` visibility & real phase/status: hidden at confirm returns `TARGET_NOT_VISIBLE` and card stays `pending` (no `openExisting` port call); active target with `phase:'active', status:'running'` records `receipt.phase === 'active'` and `receipt.status === 'running'` (not hardcoded `waitingUser`); `completed` target keeps `phase/status = 'completed'`; `openExisting` receives live target revision (`7`).
- [x] `NaN` time: `NaN`, `±Infinity`, `-1`, `1.5`, `'1000'`, `undefined` rejected on all functions returning `ok:false` with state unchanged and zero port calls; corrupted `expiresAt = NaN` fails closed; `localDateOf(NaN)` throws.
- [x] Revoked UI projection: view model `effectiveStatus === 'revoked'`, disabled buttons/fields, summary rows hidden, withdraw hidden/disabled (`canWithdraw === false` for revoked/other user/other grant), real DOM verified in Chromium and screenshot `05`.
- [x] `message/entryId` collision: same `messageId` for `u1` and `u2` creates independent cards; chat `messageId:'manual:entry-X'` revocation invalidates only the chat card and leaves manual `entryId:'entry-X'` card confirmable; `entryId:123` and `entryId:''` rejected; entry-id vs content hash namespaces disjoint.
- [x] Corrected `INTERACTION_TRACE.json`: generated with per-step `assert` calls; revoked step uses a real pending manual card present in `s` (`proposalExistedBeforeConfirm:true`, `code:'AUTH_REVOKED'`, `cardStatus:'invalidated'`); cross-references actual browser screenshot/video SHA-256 from `browser/BROWSER_INTERACTION_LOG.json`.
- [x] Write set & locks: only the 4 `allowed_changes` directories changed across commits; no `package.json` or lockfile edits; `Refs: #793` on all commits; no machine absolute paths or secrets in evidence.

## Items still NOT claimed PASS by builder

- Independent re-review after remediation: `NOT_RUN` (re-review explicitly requested on PR #805 and #793).
- Independent validator `concern` gate and Hidden Validation: `NOT_RUN`.
- Remote Woodpecker pipeline on Round-2 pushed HEAD: recorded separately once read back from GitHub status context (Round-1 #1175 `SUCCESS` on `cd6733f5` is historical and never transfers to a new HEAD, nor overrides Round-1 review FAIL).
