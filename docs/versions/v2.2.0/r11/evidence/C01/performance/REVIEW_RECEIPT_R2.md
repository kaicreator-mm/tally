# R11-C01 Performance Remediation — Independent Review Round 5 Receipt (PASS)

- Issue / Claim / PR: #790 / claim comment `8297580167` / PR #809.
- Branch: `task/tally-i790-r11-c01-perf-k3`.
- Reviewed exact HEAD: `2e668a539866e87e4535f19620660959619f7fe5` / tree `833f0d4307df486df8e43fab082c243f66d7d1c9`.
- Reviewed source/test commit: `fa7cb0a4bd0685df40f1241fddf5bbfdfc29d9ed` / tree `9a05936a2c913f49dd9bdb7d72e890f619ab43fa` (parent `1bffba28c305c95565bf4b1bf4d326033d89f571`).
- Integration base: `6537c1b7ad691792d62c624ec69b632a80be06c9` / tree `21756bbb0a527bfe1937cd85d8b5036ac5a593d4`.
- Previous candidate FAIL retained (not deleted):
  - Reviewed head `1bffba28c305c95565bf4b1bf4d326033d89f571` / tree `d21c270ff6e0ef71dcca02bdf5c78bcd76cb8e03`.
  - Reviewed source `2e992d73cd83df350cc24db5f747faf5cfdb937b` / tree `1aea96e122a79e1cf1b1a63582425b41e54a1593`.
  - Verdict **FAIL**, `P0=0 P1=1 P2=1 P3=3`; report `review-C01-perf-independent.md`; PR comment https://github.com/kaicreator-mm/tally/pull/809#issuecomment-8304878799 (2027-01-02T10:35:32Z).
- Reviewer verdict (round 5): **PASS**, `P0=0 P1=0 P2=0 P3=2` (two non-blocking observations retained below).
- Review report: `review-C01-perf-r2-independent.md` (independent reviewer, read-only, retained outside repo); review time 2027-01-02 (local). The builder does not self-sign this verdict; this file records the independent reviewer's result.
- Recorded at: 2027-01-02T11:34:09Z.
- Environment: Node.js `v24.21.0`, Windows `10.0.26300` x64, PowerShell 5.1 CIM; C01 backend `domain-harness-sqlite` (Host SDK present).
- CI at reviewed HEAD: GitHub commit status `ci/woodpecker/pr/ci` **SUCCESS** for `2e668a53` — pipeline #1208 https://ci.kaicreator.com/repos/12/pipeline/1208/1 (2027-01-02T11:16:49Z), verified read-only via `gh api`; Woodpecker API returned 401 so raw pipeline logs were not directly read.

## Reviewer closure summary

The reviewer verified the previous P1/P2/P3 findings are substantively closed in `fa7cb0a4`:

- Fresh-scan semantics: `processSnapshot()` performs a new real OS scan on every call; `fresh:false` is rejected; no pending/in-flight/TTL sharing; all exit, failed-row, confirm, default `treeOf`/`exitStateOf`, observe and cancel-verification paths use fresh scans.
- Fail-closed tree/birth validation: `assessTree()` root states `matched/missing/reused/unverified` plus descendants/orphans and PID+OS birth; live orphan, missing-alive root, mismatched/unverifiable birth return `unknown`/`false`/409 and keep the lease.
- Cancel kill safety: `initial` snapshot removed; every round including round 0 fresh-scans within the 5 s budget and a second fresh confirmation scan re-verifies root and target PID+OS birth before SIGKILL; root reuse/reappearance, target birth change, timeout or unconfirmed tree throws 409.
- Helper/fallback: empty output/tables rejected; helper query timeout bounded by remaining budget, closes helper state and rejects/clears all pending without one-shot cascade; one-shot bounded by remaining deadline; kill passes remaining budget and fails closed.
- Tests: C01 22/22 PASS (independent `duration_ms=47420.3275`, wall 47.9 s, exit 0); R11 source 234/234 PASS (wall 140.86 s, exit 0, <180 s); full `--ci` exit 0, R11 234/234 `failed=[]` (wall 158.29 s); R10 36/36 PASS + host/contracts typechecks (wall 71.6 s). Independent behavioral RED on prior `1bffba28` + minimal test seam: 6/6 FAIL with the same assertions as `red-regression.txt` (failure lines 101/144/207/255/303/346); untouched prior source fails at module load. Existing 16 C01 tests byte-identical; no test deleted/skipped/relaxed.
- Evidence/CI consistency: both `SHA256SUMS` files verified 16/16 and all-OK; `fa7cb0a4` tree matches `9a05936a...`; write set compliant; D01 Windows transient retained and explained as non-PR baseline issue; snapshot micro-test first 1168 ms / warm 437 ms, `fresh:false` → `PROC_SNAPSHOT_MUST_BE_FRESH`, `[]` → `PROC_SCAN_EMPTY`, generation `[1,2]`, no leftover PowerShell helper.
- Reviewer limitations: did not run Web tests/build, install smoke, Linux no-SDK container, non-source R11 Web part, or read Woodpecker raw logs (API 401); these are disclosed in the report and do not affect the C01 source review verdict.

## Retained non-blocking P3 findings (after PASS)

### P3-1 (non-blocking): test-only scan provider seam is exported from the production module without a runtime guard

- **Location**: `apps/tally-host/src/specialization/r11/worker/process-tree.ts:27-30` (`scanProvider` + `export function setProcessScanProviderForTest`), production scan path branch at `239-251`, tests using it at `tests/v220/nodes/R11/C01/performance-regression.test.mjs:52-68` etc.
- **Assessment**: If production code or another module mistakenly called the export, all safety decisions (exit, orphan, kill) would switch to an injected arbitrary table. Current production code has no callers (repository grep), tests reset it in `finally`/`t.after`, and the real OS scan still runs inside work paths via `next()`, so current risk is low. It shares module-level global state, which could cross-contaminate future parallel same-process tests if not reset.
- **Suggested follow-up (not applied in this evidence-only commit)**: make the seam test-build-only or add an environment guard; remove the export if not needed.
- **Disposition**: retained, non-blocking; source unchanged per this receipt instruction.

### P3-2 (non-blocking): production scan deadline adds `snapshotCaptureGraceMs=250`, so a stuck real-path scan can exceed the kill 5 s budget by up to ~250 ms; the timeout test only covers the provider path without grace

- **Location**: `process-tree.ts:25` (`snapshotCaptureGraceMs=250`), `273` (real path `withDeadline(work, deadline+snapshotCaptureGraceMs)` vs provider path `deadline`), `386-411` (kill passes `timeoutMs:left` and checks `confirmationLeft`); `tests/v220/nodes/R11/C01/performance-regression.test.mjs:260-270` tests the kill budget through the provider without grace.
- **Assessment**: A Linux `/proc` or other scan that does not self-enforce the deadline could delay `killControlledTree` to about 5.25 s before `PROC_SCAN_TIMEOUT`; Windows helper enforces its own deadline and normally fails earlier. Behavior remains fail-closed and bounded, not a safety defect; the prior "within 5 s budget" wording is approximate by the 250 ms grace, and the C01-20 kill-budget test does not exercise the real-path grace.
- **Suggested follow-up (not applied in this evidence-only commit)**: pass `graceMs=0` for kill-scoped scans or include grace inside `timeoutMs`, and add a real-path timeout test.
- **Disposition**: retained, non-blocking; source unchanged per this receipt instruction.

## Receipt commit scope

This commit only appends this receipt and the two retained P3s and updates C01 evidence metadata/SHA256SUMS; it does not modify source or tests. The previous FAIL review, RED/failure logs and historical CI entries remain retained. A new exact-SHA Woodpecker pipeline is triggered by this evidence commit; its result is reported in the PR #809 delivery, and the builder does not merge or self-accept.
