# R11-F01 Review Checklist (Round-4 builder self-check — NOT independent review)

Prior independent review FAILs preserved verbatim in `../REVIEW_HISTORY.md`:
- Round 1: source `4791d937dfec3cfe2f9965ade6209c39f9fe4ea3` / head `cd6733f5804a72a059e12a2da8717576b92f709f`.
- Round 2: source `15b4e4af7a693266f8a5504a8cf3653a688fe534` / head `fe80711bf3b11002b615e9363ab185cdc031cb35`.
- Round 3: source `f2a76b5089b3250601feb682b8536e6013605331` / head `320b5e84cd7c176248aca5ba3e57e656c96c1c39`.

Historical Woodpecker #1175, #1187 and #1190 were all `SUCCESS` on their respective heads — none override the corresponding review FAIL and none transfer to Round-4 HEAD.

Current Round-4 source/test commit: `1d83adccba078eb73dc164f37d2b2b9df2fc0036` (tree `c1c0bcadb6950ec74f1e21c22469d5df5ae49e55`).

`[x]` items are builder self-checks backed by local executed evidence only. Independent re-review remains `NOT_RUN` until a non-builder reviewer signs.

## Round-4 specific items

- [x] **No mount-frozen default clock**: `fallbackNowRef` and `nowRef` removed from `TaskChatPanel.tsx`. `propsNowRef` updated every render. All seven handlers (`sendChat`, `applyFields`, `confirmCard`, `submitManual`, `archiveToday`, `loadCrossDay`, `withdraw`) compute `const ts = propsNowRef.current ?? Date.now()` at execution instant and pass `ts` to business calls.
- [x] **View expiry via current time/tick without `props.now`**: when `props.now` is undefined, a 50 ms `setInterval` updates `tickNow` from `Date.now()` (plus refresh on `commitMerged`); `now = props.now ?? tickNow` feeds `proposalCardViews` and `listDailySummaries`. Verified in Chromium (`run_clock_check` Case 2: card flips to `data-status="expired"` and disabled confirm without click or prop change, `port=0`).
- [x] **Short TTL expiry rejection at handler instant (`port=0`)**: verified in Chromium without `props.now` (Case 1: jump `Date.now()` and `.click()` in the same JS turn before any tick -> notice `data-code="PROPOSAL_EXPIRED"`, `__lastChatState.proposals[0].status === 'expired'`, physical create calls === **0**). Also RED on Round-3 code failed waiting for `PROPOSAL_EXPIRED` (`RED_REVIEW_R3_NODE.txt`).
- [x] **Cross-day continuation without `props.now`**: verified in Chromium (Case 3: archive at `DAY0`, advance clock offset by `DAY_MS + 1h`, `loadCrossDay` finds `跨日线索 1 条` with `[src:` and `线索`, while `props.now` remained omitted throughout).
- [x] **Same-text idempotency truthful notice**: verified in Chromium (Case 4 with frozen `Date.now()`: second identical send yields `p[data-code="ALREADY_RECORDED"]` containing `幂等` and **not** `已生成`, card count stays 1) and distinct advancing-time sends (Case 5: two equal-length different texts 150 ms apart yield 2 cards and no `MESSAGE_CONFLICT`).
- [x] **`expiresAt`-only `authBanner` & buttons unified `checkScopeAuth`**: `view.test.ts` asserts `authBanner` returns `revoked:true` and mentions `过期` with explicit `now` and with 2-arg live `Date.now()` (RED failed on Round-3 `view.ts` — `RED_REVIEW_R3_WEB.txt`). Chromium Case 6 verifies `auth.revoked=false` with past `expiresAt` renders `[data-revoked-banner]`, `data-auth-blocked="true"` (`data-auth-revoked="false"`), disables all write buttons, and empties card views. All write controls in JSX use `authBlocked` (from `checkScopeAuth`).
- [x] **`REPORT.md` first line**: starts directly with `# R11-F01 Implementation Evidence` — zero leading `'`, `"` or backticks.
- [x] **Single `browser/` paths**: screenshot paths in `REPORT.md` table, `INTERACTION_TRACE.json` and `results.json` are `browser/screenshots/...` (video `browser/task-chat-interaction-zh.mp4`); zero occurrences of `双重 browser/ 前缀`; existence on disk asserted per entry.
- [x] **`SHA256SUMS` directory-relative convention**: lists every evidence file inside `evidence/F01/` (except `SHA256SUMS`) with paths relative to `evidence/F01/` (e.g. `REPORT.md`, `browser/screenshots/...`). Verified `cd docs/versions/v2.2.0/r11/evidence/F01 && sha256sum -c SHA256SUMS` on working tree and on `git archive HEAD` extraction. Source/test git-blob hashes stored in `results.json` `sourceFilesGitBlobSha256`.

## Preserved earlier-round checks (all still green)

- [x] Round-1 six items & additional six items and Round-2 P1 (out-of-order `mergeProposalOutcome` idempotent local merge, both cards consumed, both receipts, create=1 per proposal) all pass inside F01 82/82 and Web 192/192.
- [x] R14.1 pin (`56fd42b0`, `0.1.0-alpha.12`), 9 mandatory closure digests, six two-sided probes, stateless no-cache adapter and `planMemory` fail-closed all re-verified green.
- [x] Strict write set (only 4 allowed dirs), no lock/manifest edits, `Refs: #793` on every commit, zero machine absolute paths in evidence, precise browser test-double wording (“浏览器内异步测试 TaskPort”).

## Items deliberately NOT claimed PASS by builder

- Round-4 independent re-review: **NOT_RUN** (explicitly requested on Draft PR #805 and Issue #793).
- Independent `concern` validation and Hidden Validation: **NOT_RUN**.
- Round-4 remote Woodpecker: read back after push from GitHub `ci/woodpecker/pr/ci`; prior #1175/#1187/#1190 results never transfer.
- Merge / Release / production deployment: **NOT_RUN / NOT_AUTHORIZED**.
