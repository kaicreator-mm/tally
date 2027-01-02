# R11-F01 Review Checklist (Round-3 builder self-check — NOT independent review)

History preserved:
- Round-1 independent review **FAIL** on `4791d937dfec3cfe2f9965ade6209c39f9fe4ea3` (head `cd6733f5804a72a059e12a2da8717576b92f709f`) — verbatim in `../REVIEW_HISTORY.md`.
- Round-2 independent review **FAIL** on `15b4e4af7a693266f8a5504a8cf3653a688fe534` (head `fe80711bf3b11002b615e9363ab185cdc031cb35`) — verbatim in `../REVIEW_HISTORY.md` (historical Woodpecker #1175/#1187 `SUCCESS` never override FAIL).

Current Round-3 source/test commit: `f2a76b5089b3250601feb682b8536e6013605331` (tree `7f40d750de5919e75245076b2df194559e8a1835`).

`[x]` items are builder self-checks only; independent re-review remains `NOT_RUN` until an independent reviewer signs.

- [x] **P1 local merge & out-of-order concurrency**: `TaskChatPanel` uses functional `setState` with pure idempotent merges; `mergeProposalOutcome` touches only target `proposalId` card + deduped receipt for that proposal; `inflightRef` dedupes concurrent same-proposal calls; `authKey` drift during flight discards stale results; `onStateChange` driven by committed React `state`.
- [x] **P1 real Chromium out-of-order test**: dedicated P1 test (`--mode p1`) and in-suite Scenario 1b force slow card 350 ms vs fast card 20 ms in one-tick click burst, assert `window.__portResolveOrder === [pid_fast, pid_slow]`, both cards `consumed` in DOM and `__lastChatState`, `tasks.length === 2` with matching `proposalId`s, and create count === 1 for both proposals even after extra double-click on slow card. RED on Round-2 code failed this exact 2-consumed check (`RED_REVIEW_R2_NODE.txt`).
- [x] **P2-1 `OPEN_EXISTING` default deny without visibility**: no visibility anywhere -> `ok:false, code:'TARGET_NOT_VISIBLE'`, card stays `pending`, `openExisting` not called; with target in `visibleTasks` -> opens.
- [x] **P2-2 unified `checkScopeAuth` on `listProjectProposals` & `proposalCardViews`**: revoked, version mismatch, `auth.expiresAt` expired and invalid grant return `[]` in both; grant triple filter and expiry rule identical; root UI still shows red revoked banner and disables write controls.
- [x] **P2-3 `revokeSourceRef` `find` triple**: `.find` predicate includes `userId`/`grantId`/`epoch`; two users sharing `messageId` can each revoke their own message without affecting the other's cards.
- [x] **P3-1 `entryId` conflict**: same `entryId` with different canonical `values` or `templateId` returns `ENTRY_ID_CONFLICT` (`ok:false`, original card and length unchanged); identical retry idempotent.
- [x] **P3-2 ASCII comma**: `,` included in delimiters; Chinese and English ASCII-comma inputs produce 2 cards with contiguous R14 spans.
- [x] **P3-3 `withdrawSummary` `expiresAt`**: `checkScopeAuth` enforces `auth.expiresAt` (`AUTH_REVOKED` when `now >= auth.expiresAt` without withdrawing); `summary.expiresAt` excludes expired summaries from `listDailySummaries`/`continueCrossDay`/`canWithdraw`.
- [x] **P3-4 browser `taskId` attribute & test-double wording**: `<p data-opened-task data-task-id>` and `<article data-task-id>`; browser assertions compare `data-task-id` to port-returned `taskId` (`startswith('task_')`, never `None`); capture log records `taskIdAttribute` and `taskIdFromPort`; wording states “浏览器内异步测试 TaskPort（页面内 async test double，非真实 Host 持久化后端）” and UI uses “配置的 TaskPort”.
- [x] **Prior rounds still green**: Round-1 and Round-2 tests all pass in F01 **81/81** (with real R14) and **48/48** (without R14), Web **191/191**.
- [x] **Scope & evidence integrity**: only 4 allowed directories changed; lockfiles/manifests untouched; `Refs: #793` trailers; `SHA256SUMS` matches `git archive` blobs; zero machine paths; 7 Chinese PNGs + MP4 (`12.560000s` H.264) captured on committed source and visually inspected.

## Still NOT_RUN (never self-signed by builder)

- Independent re-review of Round-3 HEAD: **NOT_RUN** (explicitly requested on PR #805 and Issue #793).
- Independent `concern` validation and Hidden Validation: **NOT_RUN**.
- Remote Woodpecker on Round-3 HEAD: read back separately from GitHub `ci/woodpecker/pr/ci` after push (prior #1175/#1187 results never transfer).
