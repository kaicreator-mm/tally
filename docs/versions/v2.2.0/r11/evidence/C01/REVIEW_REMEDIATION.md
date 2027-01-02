# R11-C01 Review and CI Remediation

Historical source/evidence commits (retained in Git history):
- `f934cf59b46602a96b743f012feb32a508dbda01` / `727682c31e98e512a4cbb2d276d800a1b2af1ac6` (original implementation; Woodpecker #1174 FAIL and first review FAIL)
- `832bfa7b93ed022c0dc13c439a229708fa082cd9` / `32de72ed6c1bfb6d7dc72eea713351cdcc283429` (CI #1174 and first review remediation; incremental review FAIL)
- `cec5fa0c8fb65ecd7d41e90ee779b220ecb8a885` / `6105e0eb38b8d1fa5c82eb2ae7a7dc0fce011d00` (third-round review PASS on source; Woodpecker #1188 canceled)
- `2e992d73cd83df350cc24db5f747faf5cfdb937b` / `1bffba28c305c95565bf4b1bf4d326033d89f571` (PR #809 performance candidate; independent review FAIL, retained)
- Current source: `fa7cb0a4bd0685df40f1241fddf5bbfdfc29d9ed` / tree `9a05936a2c913f49dd9bdb7d72e890f619ab43fa` (PR #809 performance remediation; round-5 independent review PASS, two non-blocking P3s retained)

## Third independent review (final) and CI status

- Third-round independent review of source `cec5fa0c8fb65ecd7d41e90ee779b220ecb8a885` / tree `dcf881c5bcc7e7a7c836e9347cf5bbc845278d4d`: **PASS**, P0/P1/P2 = 0, P3 = 4 non-blocking. This is the independent reviewer's verdict; the builder does not self-sign it.
- Woodpecker #1188 on head `6105e0eb38b8d1fa5c82eb2ae7a7dc0fce011d00` was **CANCELED**, not PASS (https://ci.kaicreator.com/repos/12/pipeline/1188/1). Historical #1174 FAIL remains retained; this final evidence commit is pushed only to trigger a fresh exact-SHA pipeline and does not reinterpret canceled as success.

## Incremental review round 2 (P1)

| Finding | Remediation | Fault counterexample |
|---|---|---|
| launcher spawn后 launch.json 写失败/缺失时 submit 直接 markWorkerFailed 释放设备，同卡两个 Worker 同时存活 | Launcher exits 12 for spawned-but-receipt-write failure (10 pre-spawn); submit records DISPATCH, then discovers launch receipt/identity; launch failure never calls markWorkerFailed until resolveLaunch+treeOf confirms real exit; unconfirmed keeps unknown/lease; live OS-birth-verified identity discovered from worker identity file and recorded with real osBirthMs | C01-14: forced receipt failure after spawn; launch.json absent, worker identity present/live, launch birth matches osBirthMs, lease held, domain unknown, second project on same device rejected, only one worker/identity, confirmExit false; cancel then confirmed failure releases |
| observe/confirmExit 对 failed 行无条件短路 true/failed | Failed rows run rowExitState over DB identity, launch receipt and live discoverable identity trees; observe returns unknown while any controlled process lives; confirmExit returns true only when tree is really exited (or DISPATCH proves never launched) | C01-15: forces row failed while worker alive; confirmExit false, observe unknown, tree still root; after real kill confirmExit true and observe failed |
| recordLaunch 保存 null 而非真实 osBirthMs；launch 回执失败身份不可发现 | `liveBirth` queries real osBirthMs (retry) on receipt/identity discovery; `recordLaunch` stores it and upgrades existing null birth; receipt failure identity file discovery verifies live OS birth then records launch+persists DB identity | C01-14 asserts launch birth non-null, within 2500ms of osBirthMs, and DB identity intact |
| launches 表改变已发布 r11-worker/1 | r11-worker/1 restored unchanged; launches table added via `r11-worker/2` `CREATE TABLE IF NOT EXISTS`; `r11WorkerMigrations` exported and applied by helpers | C01-16 asserts migration ids/order, v1 has no launches SQL, v2 creates launches |
| inFlightLaunches 授权窗口与死断言 | Authorization awaited before inFlight add/check; finally always removes; denied submit leak counterexample; empty cancel branch removed; redundant/dead assertion removed | C01-10 denied submit then observe returns unknown (not waiting); C01-13 members empty assertion instead of tautological root-null recheck |

## Independent review round 1 (P1/P2), retained

| Finding | Remediation | Fault counterexample |
|---|---|---|
| P1-1 DB-authoritative identity; disk must not redirect cancel | append-once SQLite identity; drift logged; cancel/tree/confirmExit use DB identity + OS birth + controlled tree | C01-08 |
| P1-2 crash windows / exit-before-identity reconcile to failed, free device | launch receipts + DISPATCH marker + explicit reconciliation; unconfirmed now stays unknown/lease per round-2 correction | C01-09 |
| P2 epoch mandatory, real OS tree/orphans/kill tree, running/waiting status, File NOT_DIRECTORY 409, authorize, missing lease, RunSpec budget | state/port/process-tree remediation and helpers | C01-05, 10, 11, 12, 13 |

## Woodpecker #1174 FAIL, retained

See `ci-1174-failure.txt`. Root cause: source-only CI lacks apps/tally-host dependencies while C01 imported host storage at module load. Fixed with lazy catalog, type-only storage imports, node:sqlite test-store fallback. Verified clean Linux without host node_modules: R11 source 40/40 PASS.

## Independent performance review FAIL (PR #809, round 4), retained and remediated

- Independent review of head `1bffba28c305c95565bf4b1bf4d326033d89f571` / source `2e992d73cd83df350cc24db5f747faf5cfdb937b`: **FAIL**, `P0=0 P1=1 P2=1 P3=3`; PR comment https://github.com/kaicreator-mm/tally/pull/809#issuecomment-8304878799; full report retained outside repo as `review-C01-perf-independent.md`.
- Remediated source: `fa7cb0a4bd0685df40f1241fddf5bbfdfc29d9ed` / tree `9a05936a2c913f49dd9bdb7d72e890f619ab43fa`. Evidence: `performance/REMEDIATION.md`, `performance/PERFORMANCE.md`, `performance/results.json`, `performance/red-regression.txt`, `performance/failure-r11-source-d01-windows.txt`.

| Finding | Remediation | Fault counterexample / regression |
|---|---|---|
| P1 non-fresh shared snapshot used for final exit/failed-row/confirm/cancel/default `treeOf`; stale table missing dead root + live orphan could confirm exit and release lease; birth mismatch/PID-present not fail-closed | `processSnapshot()` always fresh (`fresh:false` rejected, no in-flight sharing); `assessTree()` validates root state + descendants/orphans + PID+birth; fresh scans for `confirmExit`/`exitConfirmed`/`rowExitState`/`observe`/`cancel`/default `exitStateOf`; live orphan/mismatch/unverifiable fail closed | RED: C01-17 stale confirmExit `true`, C01-21 observe `failed`, C01-22 marked `complete` with live orphan, C01-18 mismatch `true`; green: C01-17/18/21/22 prove false/unknown and lease/device held |
| P2 cancel verification snapshot reused across DB transaction as kill round 0 | Verification snapshot validation-only; `killControlledTree` removed `initial`; every round including round 0 fresh-scans within 5 s and a second fresh pre-kill confirmation re-verifies root + target PID+OS birth; mismatch/reuse/timeout/unconfirmed throws 409 | RED: C01-19 stale snapshot killed unrelated live PID; green: C01-19 victim alive, cancel 409, provider calls show fresh round-0 and pre-kill verification |
| P3 empty process table trusted; helper timeout/pending cleanup and one-shot cascade; kill budget | Empty stdout/list rejected; helper timeout bounded by remaining budget, closes state and rejects/clears pending without one-shot cascade; one-shot bounded; kill passes remaining budget and fails closed | RED: C01-20 timeout resolved instead of rejecting; green: C01-20 empty rejected, timeout bounded, concurrent pending rejected, recovery scan succeeds, kill budget fails closed |
| P3 no concurrency/snapshot/helper tests | Added C01-17..C01-22; existing C01-01..C01-16 unchanged | 6/6 fail prior behavior (raw in `performance/red-regression.txt`); C01 22/22 green |
| P3 evidence overstatement/traceability | Corrected same-tick/fail-closed claims; added exact SHAs, Claim, timestamps, exit codes, raw RED/failure/retest logs; top-level SHA256SUMS covers `performance/*` | `performance/PERFORMANCE.md`, `performance/results.json`, `performance/SHA256SUMS`, `SHA256SUMS` |

Validation on `fa7cb0a4` (UTC; raw logs in `performance/`): C01 22/22 exit 0, 46,093 ms; R11 source 234/234 exit 0, 138,899 ms; full `--ci` exit 0, 164,618 ms, R11 234/234, `failed=[]`; R10 36/36 + host/contracts typecheck exit 0, 70,969 ms; explicit typechecks exit 0; `task-check.sh` exit 0. Intermediate D01 Windows `PermissionError` failure (`train/fixed.py:177`, not modified) retained in `performance/failure-r11-source-d01-windows.txt`; exact-SHA rerun passed. Round-5 independent re-review of exact HEAD `2e668a539866e87e4535f19620660959619f7fe5` / source `fa7cb0a4` returned **PASS** (`P0=0 P1=0 P2=0 P3=2` non-blocking retained); see the round-5 section below and `performance/REVIEW_RECEIPT_R2.md`. Not self-signed.

## Independent performance re-review (PR #809, round 5), PASS with two retained non-blocking P3s

- Reviewed exact HEAD: `2e668a539866e87e4535f19620660959619f7fe5` / tree `833f0d4307df486df8e43fab082c243f66d7d1c9`; source/test commit `fa7cb0a4bd0685df40f1241fddf5bbfdfc29d9ed` / tree `9a05936a2c913f49dd9bdb7d72e890f619ab43fa`; report `review-C01-perf-r2-independent.md`; receipt `performance/REVIEW_RECEIPT_R2.md`.
- Verdict: **PASS**, `P0=0 P1=0 P2=0 P3=2` (both non-blocking). Previous round-4 FAIL remains retained above and in `performance/REMEDIATION.md`/`execution-pack/FAILURE_MATRIX.yaml`.
- Reviewer independently verified: previous P1/P2/P3 closed (fresh scans, `assessTree` root/orphan/PID+birth fail-closed, cancel per-round fresh + pre-kill confirmation, helper empty/timeout/pending/kill-budget bounds); C01 22/22 (47.9 s wall, `duration_ms=47420.3275`), R11 source 234/234 (140.86 s), full `--ci` exit 0 / R11 234/234 `failed=[]` (158.29 s), R10 36/36 + both typechecks (71.6 s); independent behavioral RED 6/6 on prior `1bffba28` + minimal seam matching `performance/red-regression.txt` (failure lines 101/144/207/255/303/346); snapshot micro first 1168 ms / warm 437 ms, `fresh:false`→`PROC_SNAPSHOT_MUST_BE_FRESH`, `[]`→`PROC_SCAN_EMPTY`, generation `[1,2]`; SHA256SUMS 16/16 + top-level OK; existing 16 tests unchanged; write set compliant; CI #1208 SUCCESS at exact reviewed head.
- Retained P3-1 (non-blocking): `setProcessScanProviderForTest` test seam exported from production `process-tree.ts` without runtime guard; current production has no callers and tests reset it, but a mistaken production call could switch safety decisions to an injected table. Suggested later test-only build entry/environment guard or removal.
- Retained P3-2 (non-blocking): `snapshotCaptureGraceMs=250` lets a stuck non-Windows real-path scan exceed the kill 5 s budget by up to ~250 ms before `PROC_SCAN_TIMEOUT`; still fail-closed/bounded, and C01-20 kill-budget test covers only the provider (no-grace) path. Suggested later `graceMs=0` for kill scans / include grace in `timeoutMs` and add real-path timeout test.
- This round-5 receipt commit modifies C01 evidence only (no source/tests); a new exact-SHA Woodpecker pipeline is triggered on push and reported in PR #809 delivery; not merged, not self-signed.
