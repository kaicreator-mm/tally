# R11-C01 Windows Process-Tree Performance Optimization (remediated after independent FAIL)

- Issue / Claim / PR: #790 / claim comment `8297580167` / PR #809.
- Branch: `task/tally-i790-r11-c01-perf-k3`.
- Integration base: `6537c1b7ad691792d62c624ec69b632a80be06c9` / tree `21756bbb0a527bfe1937cd85d8b5036ac5a593d4` (`origin/version/v2.2.0`, includes B01 tsc hotfix).
- Baseline source (pre-rebase): `aa7f520c732c053df4729938b01bc323e0d81b29` / tree `7b28773c523bdb5fbe8444f7f40d6319a5e3129e`.
- Prior optimized source (independent review FAIL): `2e992d73cd83df350cc24db5f747faf5cfdb937b` / tree `1aea96e122a79e1cf1b1a63582425b41e54a1593`; reviewed head `1bffba28c305c95565bf4b1bf4d326033d89f571` / tree `d21c270ff6e0ef71dcca02bdf5c78bcd76cb8e03`.
- Independent performance review (retained): **FAIL**, `P0=0 P1=1 P2=1 P3=3`; report `review-C01-perf-independent.md`; PR comment https://github.com/kaicreator-mm/tally/pull/809#issuecomment-8304878799 (2027-01-02T10:35:32Z).
- Independent re-review (round 5): reviewed exact HEAD `2e668a539866e87e4535f19620660959619f7fe5` / tree `833f0d4307df486df8e43fab082c243f66d7d1c9`; **PASS**, `P0=0 P1=0 P2=0 P3=2` non-blocking retained in `REVIEW_RECEIPT_R2.md`; report `review-C01-perf-r2-independent.md`; previous FAIL retained.
- Remediated source/test commit: `fa7cb0a4bd0685df40f1241fddf5bbfdfc29d9ed` / tree `9a05936a2c913f49dd9bdb7d72e890f619ab43fa` (parent `1bffba28c305c95565bf4b1bf4d326033d89f571`).
- Evidence commit: this commit; its exact HEAD/tree are reported in the PR #809 delivery (a commit cannot embed its own hash).
- Environment: Node.js v24.21.0, Windows 10.0.26300 x64, Windows PowerShell 5.1 CIM. All timestamps below are UTC; raw logs carry command, start/finish and exit code headers.

## Correction of the prior candidate's claims

The previous version of this document claimed `processSnapshot()` coalesced "concurrent callers in the same tick" and that safety paths were broadly fail-closed. Both claims were inaccurate and are withdrawn:

- `pendingSnapshot` was shared for the entire in-flight scan, so any call arriving while a scan was in flight received a snapshot that started earlier (not same-tick). `treeOf` default, `confirmExit`, `rowExitState`, `exitConfirmed` and `cancel` used it.
- The added guard only ran when a snapshot was passed explicitly and only checked the candidate root PID; it did not cover orphans/descendants, default `treeOf`/`exitStateOf` calls, or a PID present with mismatched/unverifiable birth. A stale snapshot missing both a dead root and live orphan could confirm exit, mark failed/complete and release the lease.

The implementation, tests and statements below describe the remediated behavior.

## Remediation of the independent review FAIL

1. **P1 — fresh snapshots and fail-closed tree/birth validation**
   - `processSnapshot()` now always performs a new real OS scan; `fresh:false` is rejected (`PROC_SNAPSHOT_MUST_BE_FRESH`) and there is no in-flight/TTL snapshot sharing. Snapshots carry a monotonic `generation`; a snapshot is passed explicitly only within one logical round.
   - `assessTree()` validates the root PID state (`matched` / `missing` / `reused` / `unverified`) using PID+OS birth and builds the controlled tree (descendants + orphans). A root PID present with mismatched or unverifiable birth, or missing while still alive, fails closed (`unknown` / `false` / 409 conflict).
   - `confirmExit`, `exitConfirmed`/`waitExitConfirmed`, failed-row `rowExitState`, `observe`'s `EXITED_WITHOUT_RESULT` path, `cancel` verification, and `submit`/`observe`/`confirmExit` `exitStateOf` calls without a snapshot all obtain fresh scans. A live orphan blocks exit/terminal transitions and keeps the lease and same-device exclusivity.
2. **P2 — cancel kill rounds never reuse the verification snapshot**
   - The `initial` kill snapshot parameter was removed. `killControlledTree()` starts every round, including round 0 after the cancel DB transaction, from a fresh scan within the remaining 5 s budget, and performs a second fresh confirmation scan immediately before SIGKILL to re-check the root and each target's PID+OS birth.
   - Root reuse/reappearance, target birth change, timeout or an unconfirmed non-empty tree throws; `cancel` converts that to 409 `CONFLICT`. Tests prove an unrelated live PID with a changed birth is not killed.
3. **P3 — bounded helper/fallback and empty-table rejection**
   - Helper queries are bounded by `min(15 s default helper timeout, remaining scan budget)`. A timeout immediately closes the helper state, rejects and clears all queued pending queries and does not cascade into a PowerShell one-shot fallback. Fast helper failures/empty replies fall back to one-shot within the remaining budget.
   - One-shot stdout/list parsing rejects empty/`[]`/`null`/invalid tables (`PROC_SCAN_EMPTY`/`PROC_SCAN_PARSE`); `scanProcesses` rejects any empty process table. `killControlledTree` passes its remaining budget to scans and fails closed (`PROC_SCAN_TIMEOUT`/`PROC_KILL_UNCONFIRMED`).
   - The persistent helper remains a fixed encoded script with no caller interpolation; each response is a fresh `Win32_Process` table with real PID/ParentPID/CreationDate.
4. **Regression tests and evidence**
   - Added `tests/v220/nodes/R11/C01/performance-regression.test.mjs` with C01-17..C01-22 covering stale in-flight scans with a live orphan (running row, failed row, and complete-result row), PID birth mismatch/unverifiable birth, cancel stale/round-0/pre-kill PID reuse, and helper empty/timeout/pending/kill-budget fail-closed behavior. All six fail on the prior `1bffba28` behavior (see `red-regression.txt`) and pass after remediation.
   - Existing 16 C01 tests and assertions are unchanged; no test was deleted, skipped or relaxed.
   - Raw intermediate D01 Windows `PermissionError` failure (`train/fixed.py:177`, file not touched by this PR) is retained in `failure-r11-source-d01-windows.txt`; the exact-SHA rerun passed 234/234.

## Results (UTC timestamps; exit codes from raw logs)

| Measurement | Baseline | Prior optimized (2e992d73) | Remediated (fa7cb0a4) |
|---|---:|---:|---:|
| C01 (`node --experimental-strip-types --test tests/v220/nodes/R11/C01/*.test.mjs`) | 83,985 ms (16/16) | 41,454 ms (16/16) | **46,093 ms (22/22, exit 0)** 2027-01-02T10:56:38Z–10:57:24Z |
| R11 source (`node scripts/v220/verify.mjs --task R11 --source`) | 162,109 ms (224/224) | 111,295 ms (228/228) | **138,899 ms (234/234, exit 0)** 2027-01-02T10:57:31Z–10:59:50Z |
| Full `--ci` (`node scripts/v220/verify.mjs --ci`) | — | 139,804 ms (R11 228/228) | **164,618 ms (exit 0, R11 234/234, failed=[])** 2027-01-02T11:01:18Z–11:04:03Z |
| R10 (`node scripts/v220/verify.mjs --task R10`) | 36/36 | 36/36 + typechecks | **36/36 + host/contracts typechecks, 70,969 ms, exit 0** 2027-01-02T11:00:00Z–11:01:11Z |
| Host / contracts typecheck | PASS | PASS | **exit 0 / exit 0, 15,439 ms** 2027-01-02T11:04:23Z–11:04:39Z |
| `tools/task-check.sh` | — | — | **exit 0, 1,650 ms** 2027-01-02T11:04:43Z–11:04:45Z |
| Linux container without Host SDK | — | 16/16 (historical) | not rerun in this remediation round |

The 180 s performance target is met on this host: C01 46.1 s; R11 source 138.9 s (41.1 s margin); full `--ci` 164.6 s (15.4 s margin). Warm persistent-helper snapshots measured 420–456 ms on this host (first helper scan 1,171 ms; prior evidence one-shot 1,389 ms). The remediated code adds fresh scans for safety decisions and a pre-kill confirmation scan per killing round, plus 6 tests; these account for the increase over the prior candidate while staying below 180 s and retaining the helper speedup. Per-test timings and all runs are in `results.json`. The independent round-5 reviewer measured C01 47.4 s (`duration_ms=47420.3275`), R11 source 140.86 s, full `--ci` 158.29 s, R10 71.6 s, and helper first 1168 ms / warm 437 ms, consistent with the recorded results.

## What changed in the remediated source (fa7cb0a4)

- `apps/tally-host/src/specialization/r11/worker/process-tree.ts`
  - `ProcessSnapshot` adds `generation`; `processSnapshot()` always scans fresh (rejects `fresh:false`), accepts `timeoutMs`/`helperTimeoutMs` with bounded deadlines.
  - `assessTree()` + `killControlledTree()` fresh-per-round and pre-kill PID+birth confirmation; removed `initial` snapshot reuse.
  - Windows helper lifecycle: per-query timeout closes helper state and all pending queries; no one-shot cascade after timeout; one-shot bounded by remaining deadline; empty output/list rejected; exported `parseWindowsProcessOutput`; test-only `setProcessScanProviderForTest` injection seam.
- `apps/tally-host/src/specialization/r11/worker/index.ts`
  - Fresh `exitStateOf` default; `treeExitConfirmed()` for stored `confirmExit` and `exitConfirmed`; fresh `rowExitState` round; fresh `observe` exit path with root-state fail-closed; `cancel` fresh verification only, never passed to kill; per-round kill verification and fail-closed conflict.
- `tests/v220/nodes/R11/C01/performance-regression.test.mjs`
  - Six new regression tests (C01-17..C01-22), real OS process trees plus deterministic snapshot-provider injection for stale/in-flight and PID-reuse timing; no existing test modified.

## Reproduce

```bash
node --experimental-strip-types --test tests/v220/nodes/R11/C01/*.test.mjs
node scripts/v220/verify.mjs --task R11 --source
node scripts/v220/verify.mjs --task R10
node scripts/v220/verify.mjs --ci
node apps/tally-host/node_modules/typescript/bin/tsc --noEmit -p apps/tally-host/tsconfig.json
node apps/tally-host/node_modules/typescript/bin/tsc --noEmit -p packages/tally-contracts/tsconfig.json
bash <xDev>/tools/task-check.sh <worktree>
```

Evidence files: `REVIEW_RECEIPT_R2.md` (round-5 PASS receipt + retained P3s), `results.json`, `red-regression.txt`, `failure-r11-source-d01-windows.txt`, `remediated-c01.txt`, `remediated-r11-source.txt`, `remediated-r10.txt`, `remediated-ci.txt`, `remediated-typecheck.txt`, `remediated-task-check.txt`, prior `baseline-*.txt`/`optimized-*.txt` retained.

## Retained non-blocking P3s from round-5 PASS (evidence-only; no source change)

- **P3-1**: test-only `setProcessScanProviderForTest` seam is exported from the production `process-tree.ts` without a runtime guard. Production has no callers and tests reset it in `finally`/`t.after`; suggested follow-up is a test-only build entry/environment guard or removal.
- **P3-2**: `snapshotCaptureGraceMs=250` means a stuck non-Windows real-path scan can exceed the kill 5 s budget by up to ~250 ms before `PROC_SCAN_TIMEOUT` (`killControlledTree` passes `timeoutMs:left`; Windows helper enforces its own deadline). This remains fail-closed and bounded, so the earlier "within 5 s budget" wording is approximate by the grace; C01-20's kill-budget test covers the provider (no-grace) path. Suggested follow-up: `graceMs=0` for kill-scoped scans or include grace in `timeoutMs`, plus a real-path timeout test. Full details in `REVIEW_RECEIPT_R2.md`; source/tests are unchanged in this receipt commit.

## CI history and status

- Prior candidate pipeline #1206 at head `1bffba28` was marked SUCCESS (https://ci.kaicreator.com/repos/12/pipeline/1206/1) but does not close the independent P1 FAIL.
- Reviewed remediation head `2e668a53` pipeline #1208 was **SUCCESS** (https://ci.kaicreator.com/repos/12/pipeline/1208/1, 2027-01-02T11:16:49Z), verified via GitHub commit status; round-5 independent review passed that exact head.
- Historical #1174 FAIL and #1188 CANCELED remain retained in `../REPORT.md`, `../REVIEW_REMEDIATION.md` and `../ci-1174-failure.txt`.
- The exact-SHA pipeline for the round-5 receipt evidence commit is triggered by the push to PR #809; its status/URL is reported in the PR #809 delivery. This document does not self-sign independent acceptance or merge.
