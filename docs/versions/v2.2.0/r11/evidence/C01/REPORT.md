# R11-C01 Implementation Evidence (remediation r3 + PR #809 performance remediation)

- Issue/Claim: #790 / comment `8297580167`; PR #809.
- Original C01 base: `796109fbe8d65eca8878c380c81cccf7c06eba9b` / tree `fa06378dcac8e41396494f5b4140bbe2fc0ef622`.
- PR #809 integration base: `6537c1b7ad691792d62c624ec69b632a80be06c9` / tree `21756bbb0a527bfe1937cd85d8b5036ac5a593d4` (`origin/version/v2.2.0`, includes B01 tsc hotfix).
- Historical source/evidence pairs retained in Git history: `f934cf59...`/`727682c3...`, `832bfa7b...`/`32de72ed...`, `cec5fa0c...`/`6105e0eb...`, and performance candidate `2e992d73cd83df350cc24db5f747faf5cfdb937b`/`1bffba28c305c95565bf4b1bf4d326033d89f571` (tree `d21c270ff6e0ef71dcca02bdf5c78bcd76cb8e03`).
- Historical original Woodpecker #1174 FAIL, both earlier review FAILs, and the performance independent review FAIL are retained in `execution-pack/FAILURE_MATRIX.yaml`/`REVIEW_REMEDIATION.md`/`ci-1174-failure.txt`/`performance/REMEDIATION.md`.
- Current source/test SHA: `fa7cb0a4bd0685df40f1241fddf5bbfdfc29d9ed` / tree `9a05936a2c913f49dd9bdb7d72e890f619ab43fa` (parent `1bffba28c305c95565bf4b1bf4d326033d89f571`). Evidence commit HEAD/tree are reported in PR #809 delivery.
- Independent re-review (round 5, performance remediation): reviewed exact HEAD `2e668a539866e87e4535f19620660959619f7fe5` / tree `833f0d4307df486df8e43fab082c243f66d7d1c9`; verdict **PASS**, `P0=0 P1=0 P2=0 P3=2` (two non-blocking P3s retained in `performance/REVIEW_RECEIPT_R2.md`; report `review-C01-perf-r2-independent.md`). Not self-signed; previous FAIL review remains retained.
- ADS: 4.18.0 `2c395c55569fe2edf3f4135f12d3d069e526d0b7`; F1 bounded implementation. Predecessor R11-A01 `c85825ecb01c5066484db2241b60354534ca3921` merged at original base.

## Remediation summary

### Performance independent review FAIL (PR #809, round 4)

Independent review of head `1bffba28` / source `2e992d73`: **FAIL**, `P0=0 P1=1 P2=1 P3=3` (PR comment https://github.com/kaicreator-mm/tally/pull/809#issuecomment-8304878799). Remediated in `fa7cb0a4`:

- **P1 non-fresh shared snapshot**: `processSnapshot()` now always performs a new real OS scan (`fresh:false` rejected; no in-flight/completed sharing). `confirmExit`, `exitConfirmed`, failed-row `rowExitState`, `observe` exit path, `cancel` verification and default `exitStateOf` all use fresh scans (one explicit fresh snapshot per logical round). `assessTree()` validates root state plus descendants/orphans and PID+OS birth; a live orphan, missing-alive root, or PID with mismatched/unverifiable birth fails closed and never marks complete/failed or releases the lease.
- **P2 cancel kill snapshot reuse**: verification snapshot is validation-only and never crosses the DB transaction into kill. Every kill round (including round 0) fresh-scans within the 5 s budget and a second fresh confirmation scan re-verifies root + each target PID+OS birth immediately before SIGKILL; reuse/reappearance/birth change/timeout/unconfirmed tree fails closed (409).
- **P3 helper/fallback**: empty process tables/stdout rejected (`PROC_SCAN_EMPTY`); helper query timeout bounded by remaining budget, closes helper state and rejects/clears all pending queries without one-shot cascade; one-shot fallback bounded by remaining deadline; `killControlledTree` fails closed within its budget.
- **Tests/evidence**: added `tests/v220/nodes/R11/C01/performance-regression.test.mjs` with C01-17..C01-22; all six fail on prior behavior (`performance/red-regression.txt`) and pass after remediation. Existing C01-01..C01-16 unchanged. `performance/PERFORMANCE.md` corrections, timestamps, exit codes, raw logs and SHA256SUMS updated. Intermediate D01 Windows transient failure retained in `performance/failure-r11-source-d01-windows.txt`; exact-SHA rerun passed.

### Independent re-review round 5 (PASS, retained)

- Independent reviewer re-reviewed exact HEAD `2e668a53` / source `fa7cb0a4` on 2027-01-02 (read-only): **PASS**, `P0=0 P1=0 P2=0 P3=2`; report `review-C01-perf-r2-independent.md`, receipt `performance/REVIEW_RECEIPT_R2.md`. Previous P1/P2/P3 findings were verified closed.
- Reviewer independently ran C01 22/22 (47.9 s wall, `duration_ms=47420.3275`), R11 source 234/234 (140.86 s), full `--ci` exit 0 / R11 234/234 `failed=[]` (158.29 s), R10 36/36 + both typechecks (71.6 s), and independently reproduced 6/6 behavioral RED of the new tests on prior `1bffba28` + minimal seam (failure lines matching `performance/red-regression.txt`); `SHA256SUMS` 16/16 and top-level all OK; CI #1208 SUCCESS at exact reviewed head.
- Two non-blocking P3s retained (no source/test change in this evidence-only receipt commit): (P3-1) `setProcessScanProviderForTest` test seam exported from production module without runtime guard; (P3-2) `snapshotCaptureGraceMs=250` can extend a stuck real-path scan up to ~250 ms beyond the 5 s kill budget, and the kill-budget test only covers the provider path. Both are recorded with locations and suggested follow-ups in `performance/REVIEW_RECEIPT_R2.md`.
- Reviewer limitations: Web tests/build, install smoke, Linux no-SDK container, non-source R11 Web part, and Woodpecker raw logs (API 401) were not run/read; disclosed in the report.

### Previous incremental round 2 (retained, rc3)

- Launch failure after spawn no longer marks failed/releases: launcher emits exit 10 pre-spawn / 12 spawned-but-receipt-failed; Host writes DISPATCH, resolves launch receipt or live OS-birth-verified worker identity, records real osBirthMs in launches, persists discoverable DB identity, and verifies the real OS process tree before any failed transition. Unconfirmed stays unknown with lease/device held; same-device second project is rejected (C01-14).
- Failed rows no longer short-circuit: observe and confirmExit verify the real process tree (DB identity, launch receipt, discoverable live identity) before terminal result; C01-15 proves confirmExit false/observe unknown while live and true/failed only after real exit.
- `r11_worker_launches` moved to additive migration `r11-worker/2`; published `r11-worker/1` unchanged (C01-16).
- In-flight launch guard is authorization-safe and leak-tested (C01-10); empty dead branch and tautological assertion removed; launch/kill tree scans optimized with final rescan verification.

## Validation

### PR #809 performance remediation (source `fa7cb0a4`, UTC timestamps from raw log headers)

| Check | Command | Start–Finish / Elapsed | Exit | Discovered | Pass | Fail | Skip |
|---|---|---|---:|---:|---:|---:|---:|
| C01 22 tests | `node --experimental-strip-types --test tests/v220/nodes/R11/C01/*.test.mjs` | 2027-01-02T10:56:38Z–10:57:24Z / 46,093 ms | 0 | 22 | 22 | 0 | 0 |
| R11 source | `node scripts/v220/verify.mjs --task R11 --source` | 10:57:31Z–10:59:50Z / 138,899 ms | 0 | 234 | 234 | 0 | 0 |
| R10 regression | `node scripts/v220/verify.mjs --task R10` | 11:00:00Z–11:01:11Z / 70,969 ms | 0 | 36 | 36 | 0 | 0 |
| Full `--ci` | `node scripts/v220/verify.mjs --ci` | 11:01:18Z–11:04:03Z / 164,618 ms | 0 | 15 ran tasks (R11 234) | all pass, `failed=[]` | 0 | 0 |
| Host typecheck | `node apps/tally-host/node_modules/typescript/bin/tsc --noEmit -p apps/tally-host/tsconfig.json` | 11:04:23Z–11:04:39Z (with contracts) / 15,439 ms | 0 | N/A | PASS | 0 | N/A |
| Contracts typecheck | `node apps/tally-host/node_modules/typescript/bin/tsc --noEmit -p packages/tally-contracts/tsconfig.json` | 11:04:23Z–11:04:39Z / 15,439 ms | 0 | N/A | PASS | 0 | N/A |
| `task-check.sh` | `bash <xDev>/tools/task-check.sh <worktree>` | 11:04:43Z–11:04:45Z / 1,650 ms | 0 | N/A | `task-check: 全绿` | 0 | N/A |
| RED regression (prior behavior) | `node --experimental-strip-types --test tests/v220/nodes/R11/C01/performance-regression.test.mjs` | 2027-01-02T10:56:08Z / 8,853 ms | 1 | 6 | 0 | 6 | 0 |
| Intermediate D01 transient (retained) | `node scripts/v220/verify.mjs --task R11 --source` | 10:20:25Z–10:22:57Z / 151,999 ms | 2 | 234 | 233 | 1 | 0 |

- Performance target met: C01 46.1 s, R11 source 138.9 s (41.1 s margin), full `--ci` 164.6 s (15.4 s margin), all below 180 s. No test deleted, skipped or relaxed.
- Raw logs: `performance/remediated-c01.txt`, `remediated-r11-source.txt`, `remediated-r10.txt`, `remediated-ci.txt`, `remediated-typecheck.txt`, `remediated-task-check.txt`, `red-regression.txt`, `failure-r11-source-d01-windows.txt`; per-test timings in `performance/results.json`.
- Linux container without Host SDK was not rerun in this remediation round; the prior historical run (16/16 on `cec5fa0c`) is retained below.

### Historical C01 rc3 validation (source `cec5fa0c`, retained)

| Check | Exit | Discovered | Pass | Fail | Skip |
|---|---:|---:|---:|---:|---:|
| `node --experimental-strip-types --test "tests/v220/nodes/R11/C01/*.test.mjs"` | 0 | 16 | 16 | 0 | 0 |
| `node scripts/v220/verify.mjs --task R11` | 0 | 40 | 40 | 0 | 0 |
| Web suite inside R11 target | 0 | 184 | 184 | 0 | 0 |
| Production Web build | 0 | N/A | PASS | 0 | N/A |
| Linux clean copy without host node_modules: `node scripts/v220/verify.mjs --task R11 --source` | 0 | 40 | 40 | 0 | 0 |
| `node scripts/v220/verify.mjs --task R10` | 0 | 36 | 36 | 0 | 0 |
| `apps/tally-host` typecheck (`tsc --noEmit`) | 0 | N/A | PASS | 0 | N/A |
| `packages/tally-contracts` typecheck | 0 | N/A | PASS | 0 | N/A |
| `node scripts/v220/verify.mjs --task A02` | 0 | 38 | 38 | 0 | 0 |
| `node scripts/v220/runtime-gate.mjs` | 0 | N/A | `ok=true, findings=[]` | 0 | N/A |
| `git diff --check` | 0 | N/A | PASS | 0 | N/A |

Runtime: Node 24.21.0, npm 11.19.0, pnpm 10.34.5, Windows 10.0.26300 x64; Linux container Node 24.21.0 without Host SDK (historical). No manifest/lock changes; generated pnpm lockfiles removed.

## Evidence

- `performance/`: `PERFORMANCE.md` (corrected claims, exact SHAs, timestamps, exit codes), `REMEDIATION.md` (P1/P2/P3 mapping), `REVIEW_RECEIPT_R2.md` (round-5 PASS receipt + two retained non-blocking P3s), `results.json`, `red-regression.txt`, `failure-r11-source-d01-windows.txt`, remediated/baseline/optimized logs, `SHA256SUMS` covering all performance files.
- `fault-timeline.json`, `lease-log.json`, `process-checks.json`: 15 scenario snapshots from the historical rc3 run (16 tests; C01-16 is pure migration assertion); unchanged.
- `ci-1174-failure.txt`, `REVIEW_REMEDIATION.md`: retained failures and remediation mapping including the performance review FAIL.
- `execution-pack/`: JIT six-file pack (historical rc3; `FAILURE_MATRIX.yaml` appended with the performance FAIL/RED/D01 entries).
- `results.json` (top-level), `SHA256SUMS` (top-level now includes `performance/` files).

## Independent review and CI status

| Review / CI item | Result | Notes |
|---|---|---|
| Independent performance review (`1bffba28` / source `2e992d73`) | **FAIL_RETAINED_REMEDIATED** | P0=0 P1=1 P2=1 P3=3; PR comment https://github.com/kaicreator-mm/tally/pull/809#issuecomment-8304878799; remediated in `fa7cb0a4` |
| Independent re-review round 5 (`2e668a53` / source `fa7cb0a4`) | **PASS** | P0=0 P1=0 P2=0 P3=2 non-blocking retained; report `review-C01-perf-r2-independent.md`; receipt `performance/REVIEW_RECEIPT_R2.md`; not self-signed |
| Woodpecker #1208 (`2e668a53`) | SUCCESS | https://ci.kaicreator.com/repos/12/pipeline/1208/1 — exact reviewed head |
| Independent review round 3 (`cec5fa0c`) | PASS_HISTORICAL | P0/P1/P2=0, P3=4 non-blocking; independent verdict, not self-signed |
| Woodpecker #1206 (`1bffba28`) | SUCCESS_ON_FAIL_HEAD | https://ci.kaicreator.com/repos/12/pipeline/1206/1 — does not close the P1 FAIL |
| Woodpecker #1188 (`6105e0eb`) | CANCELED_NOT_PASS | canceled is not PASS; retained |
| Woodpecker #1174 (`727682c3`) | FAIL_RETAINED | source-only CI missing Host SDK; fixed and retained in history |
| Exact-SHA pipeline for evidence push | REPORTED_IN_PR_DELIVERY | triggered on PR #809 push; status/URL recorded in PR delivery, not self-signed |

## Scope and limitations

CPU fixture and temporary SQLite only; real OS process tree for Linux /proc and Windows CIM. Cross-host arbitration and GPU/training remain outside this task. Web suite/build and Linux no-SDK container were not rerun for this worker-only remediation; historical rc3 results remain marked historical. D01 Windows `PermissionError` remains a baseline transient outside this PR's write set (raw failure and successful exact-SHA rerun retained). This report records the independent reviewer's PASS verdict but does not self-sign acceptance or Release PASS; the exact-SHA Woodpecker pipeline for the final evidence commit is reported in PR #809 delivery.

TASK_LEARNING: A process snapshot reused across an in-flight scan can be older than any caller; safety decisions (exit, orphan, failed-row, cancel, lease release) require a fresh OS scan per logical round with root+descendant/orphan and PID+birth validation, and PIDs must be re-verified before SIGKILL. Empty process tables and helper timeouts must fail closed within budget rather than fall through to another slow path. Never carry a verification snapshot across a DB transaction into a destructive action.
