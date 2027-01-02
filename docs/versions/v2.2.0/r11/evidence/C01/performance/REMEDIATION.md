# R11-C01 Performance Candidate — Independent Review FAIL Remediation

- Issue / Claim / PR: #790 / claim comment `8297580167` / PR #809.
- Independent review report (retained outside repo): `review-C01-perf-independent.md`; verdict **FAIL** `P0=0 P1=1 P2=1 P3=3`.
- Reviewed head: `1bffba28c305c95565bf4b1bf4d326033d89f571` / tree `d21c270ff6e0ef71dcca02bdf5c78bcd76cb8e03`.
- Reviewed source: `2e992d73cd83df350cc24db5f747faf5cfdb937b` / tree `1aea96e122a79e1cf1b1a63582425b41e54a1593`.
- Review PR comment: https://github.com/kaicreator-mm/tally/pull/809#issuecomment-8304878799 (2027-01-02T10:35:32Z).
- Remediated source/test commit: `fa7cb0a4bd0685df40f1241fddf5bbfdfc29d9ed` / tree `9a05936a2c913f49dd9bdb7d72e890f619ab43fa`.
- Integration base: `6537c1b7ad691792d62c624ec69b632a80be06c9` / tree `21756bbb0a527bfe1937cd85d8b5036ac5a593d4`.

## Finding mapping

| Finding | Prior behavior reproduced | Remediation | Regression test(s) |
|---|---|---|---|
| P1 non-fresh shared snapshot used for final exit/failed-row/confirm/cancel/default `treeOf`; guard missed orphans and birth mismatch | C01-17 `confirmExit` returned `true` from a stale in-flight table missing a live orphan; C01-21 failed row `observe` returned `failed`; C01-22 complete result marked `complete` while orphan lived; C01-18 mismatched birth returned `true` | `processSnapshot()` always scans fresh (`fresh:false` rejected, no in-flight sharing); `assessTree()` validates root state + descendants/orphans + PID+birth; `confirmExit`/`exitConfirmed`/`rowExitState`/`observe`/`cancel`/default `exitStateOf` use fresh scans or one explicit fresh per logical round; mismatched/unverifiable birth fails closed | C01-17, C01-18, C01-21, C01-22 |
| P2 cancel verification snapshot reused across DB transaction as kill round 0 | C01-19 old code killed the unrelated live victim PID from the stale verification snapshot (alive assertion failed `false !== true`) | Cancel verification snapshot is validation-only; `killControlledTree` removed `initial`; every round (round 0 included) fresh-scans within the 5 s budget and a second fresh pre-kill scan re-verifies root + target PID+OS birth; mismatch/reuse/reappearance/timeouts throw 409 | C01-19 |
| P3 helper/fallback empty output trusted; helper timeout pending cleanup and one-shot cascade; kill budget exceeded | C01-20 old provider timeout resolved instead of rejecting; empty helper output could be accepted; timeout did not close pending state | Empty stdout/list (`''`, `[]`, `null`, invalid) rejected; helper query timeout bounded by remaining budget, closes state and rejects/clears all pending, never cascades to one-shot; one-shot fallback bounded by remaining deadline; kill passes remaining budget and fails closed | C01-20 |
| P3 no concurrency/snapshot/helper tests | Six new tests failed on prior behavior (see `red-regression.txt`) | Added `tests/v220/nodes/R11/C01/performance-regression.test.mjs` (C01-17..22); existing 16 tests unchanged | C01-17..22 |
| P3 evidence overstatement and traceability | Prior `PERFORMANCE.md` claimed same-tick coalescing and broad fail-closed guards | `PERFORMANCE.md` corrected with explicit remediation; `results.json` has exact SHAs, Claim, timestamps, exit codes; raw RED/failure/retest logs; top-level `SHA256SUMS` includes `performance/*` | evidence files |

## RED → green proof

- RED (prior `1bffba28` behavior with only additive test seams; no behavior changes): `node --experimental-strip-types --test tests/v220/nodes/R11/C01/performance-regression.test.mjs` → **6/6 fail**, exit 1, 8,853 ms; raw output in `red-regression.txt` (section 1). Section 2 retains the untouched prior-source module-load failure (new exports absent).
- Green on remediated source `fa7cb0a4`: C01 22/22 PASS in 46,093 ms (exit 0); R11 source 234/234 PASS in 138,899 ms (exit 0); full `--ci` exit 0 in 164,618 ms (R11 234/234, `failed=[]`); R10 36/36 + host/contracts typecheck exit 0; explicit host/contracts typechecks exit 0; `tools/task-check.sh` exit 0.
- Intermediate raw failure retained: R11 source run on a working tree matching the final fix hit the baseline D01 Windows transient `PermissionError [WinError 5]` at `train/fixed.py:177` (`233/234`, exit 2, 151,999 ms); exact-SHA rerun passed 234/234 in 138,899 ms. Raw output in `failure-r11-source-d01-windows.txt`.

## Safety notes

- No test was deleted, skipped, or relaxed; existing C01-01..C01-16 assertions are unchanged.
- All decision paths fail closed: a snapshot/helper/scan timeout, empty table, root PID birth mismatch/unverifiable, live orphan, root reuse/reappearance, or kill-round birth change returns `unknown`/`false`/409 and never releases the lease or allows a second same-device Worker.
- The test-only scan provider seam (`setProcessScanProviderForTest`) is never set by production code; real-process tests still assert the actual OS tree, PID and birth.
