# R11-G01 Implementation Evidence (Round 3 — Round 2 independent FAIL remediation)

## 1. Coordinates and retained FAILs

- Issue / Claim: #794 / comment `8301236153` (`dispatch_id: tally-v220-r11-g01-builder-20270102-k3`), branch `task/tally-i794-r11-g01-k3`.
- Integration base: `version/v2.2.0` at `70c18c7b71421886c8682282ff0f027d9bfdb390`, tree `83067b0b8c40703a774103db6df27db250fccff9` (C01 performance remediation merged; G01 rebased cleanly, C01 source untouched by G01).
- **Round 3 source/test commit**: `71562c3b7e33a4ffa9e2be37df9cb0dfe241fc42`, tree `ef30efe8b965c29012884b7329fce526c03ad974`.
- **Round 2 independent review FAIL is retained** in `REVIEW_HISTORY.md`: reviewed source `8eeb49f545e3d5333583dd9995cd0e01ea4d610d` / tree `2efeee54c84655a463fdc9d95f006ff52fbb1920`, evidence `db5dd94f81795d12e0d750687cf7510a97f55c15` / tree `0e8dad44e8e3d3307d2b465e99572ea3b795b2dc`. Round 1 FAIL is also retained (`01278f68`/`fb185af2`, evidence `171d0513`/`27b6b225`). Rebased pre-remediation commits: `0a0e4d6a`, `3782d45f`, `e0048840`, `68d50c2e`.
- ADS 4.18.0 `2c395c55569fe2edf3f4135f12d3d069e526d0b7`, F1 bounded implementation, `validation_scope: integration`, `validation_owner: independent-validator`, `review_policy: required`.
- Actual changed paths relative to base `70c18c7b` (write set only):
  - Source: `apps/tally-host/src/routes/index.ts`, `apps/tally-host/src/routes/r11/index.ts`, `apps/tally-host/src/routes/r11/train-worker.ts`, `apps/tally-host/src/routes/r11/train-worker-entry.ts`, `scripts/v220/package/stage.mjs`.
  - Tests: `tests/v220/nodes/R11/G01/*` (new `concurrency.test.mjs`, `grant-epoch.test.mjs`, `intake-containment.test.mjs`, `legacy-attempt.test.mjs`, `preflight-external.test.mjs`, `reload-binding.test.mjs`, `train-recovery.test.mjs`, `train-transport.test.mjs`, `transport-helpers.mjs`; updated `attempt-isolation.test.mjs`, `install-manifest.test.mjs`, `migration-install.test.mjs`, `production.test.mjs`, `sqlite-store.mjs`).
  - Evidence: `docs/versions/v2.2.0/r11/evidence/G01/`.
  - Untouched: `apps/tally-host/src/routes/engineering.ts`, `domains/catalog.ts`, `domains/official.ts`, C01/E01/F01 sources including `worker/index.ts`/`process-tree.ts` (C01 merge was baseline, not modified by G01), `study-bridge.ts`, `.woodpecker/ci.yaml`, dependency locks.
- Runtime: Node `v24.21.0`, npm `11.19.0`, pnpm `10.34.5`, Python `3.14.6`, TypeScript `5.7.2`, Windows `win32 10.0.26300 x64`.

## 2. Round 2 independent FAIL findings and Round 3 remediation

Round 2 verdict: **FAIL**, P0 0 / P1 2 / P2 3 / P3 7 (report retained at workspace `_tmp/tally-i786-r11/review-G01-r2-independent.md`; findings preserved in `REVIEW_HISTORY.md`).

| # | Finding | Remediation | Red-first / regression evidence |
|---|---|---|---|
| P1-01 | Installed package missing `train-worker-entry.ts` still preflight-ready and wrote ledger/lease; runtime entry closure incomplete | `assertRuntimeEntries` covers the 18-path stage closure plus configured worker/train/reload entries; called in async preflight, startSubmit before any ledger row, and inside both worker ports' executeOnce preflight before `domain_attempts` insert; missing -> 503, no worker dirs/ledger | G01-17 real staged package rewritten without `train-worker-entry.ts` AND second package without `worker-entry.ts`: original pin `UNVERIFIED_PACKAGE`, consistent-manifest real `start.mjs` preflight/train/submit 503, `domain_attempts=0 r11_workers=0 leases=0`; G01-21 missing reloadEntry/trainEntry 503; G01-RED/G01-11 |
| P1-02 | Fixed-train request whole payload/FIT/DEV/retention corpus in argv; >32767 Windows failure + leakage | Private Host request file `<workerRoot>/<effect>.request.json` (root 0700, file 0600, atomic temp+rename, exclusive, symlink-free); launch/run argv only `<root> <effect>`; entry derives path inside root, validates regular file/limit and schemaVersion 2 attempt/effect/runEffect/attemptDigest/planId/device/inputs/run key/graphRevision/training.workDir/fixed trainEntry; run removes request after valid read; Host cleans on no-spawn failure/terminal/confirmed exit; identity/launch/result bind attemptDigest | G01-19 >32767-char base64url payload completes/delivers/reloads/restarts, no request/tmp leftovers; G01-20 sentinel absent raw/base64url in sampled process argv; G01-22 25k-char plan-valid FIT source no ENAMETOOLONG, restart terminal, lease released; G01-23 direct request-file dispatch + forged attemptDigest/trainEntry/path traversal rejection |
| P2-01 | Fixed-train WorkerPort lacked launch-lost/exit=12 recovery; `readText` threw on dirs/non-files | `readText` lstat regular-file only, non-file/unreadable controlled null; alive OS-birth-verified disk identity adopted and recorded as launch; dead bound identity + bound result converges only after real process tree exit, then complete/failed releases lease; live unknown/cancelling never preempts; tampered binding never completes; disk identity also checked in rowExitState/confirmExit; request cleanup on terminal/confirmed exit | G01-24 exit12 directory launch path converges complete + lease release + deliver; G01-25 lost launch completed bound result recovers, tampered receipt value not complete; G01-26 exit12 live worker no-preempt then cancel/recover converges; G01-27 non-file result path controlled 200/409 non-500 |
| P2-02 | Intake `admissionFile` and admission JSON `fit_file` not closed; outside files authorized SourceLock/training | `validateManifestPaths` closes `file/dir/projectDir/reviewFile/admissionFile/fit_file`; `validateIntakeContainment` resolves all source/projectDir/pool paths inside `intakeRoot`, realpath containment rejects symlink escapes, reads in-root admission and validates `fit_file` inside pool dir before B01 import | G01-28 absolute/relative admissionFile escapes, admission fit_file absolute/relative escapes, projectDir escape, symlink escape -> 422 zero intakes/no revision bump; valid dir-pool admission still READY with only in-root pins/no corpus |
| P2-03 | Same-revision concurrent submit 500 INTERNAL; test Store constraint regex missed `ERR_SQLITE_ERROR` | Keyed same-scope in-process lock serializes POSTs; `isSqliteConstraintError` maps raw node:sqlite/SDK uniqueness errors to 409; startSubmit returns existing exact attempt row without bump; route maps residual constraint errors to 409; test Store maps `ERR_SQLITE_ERROR` constraint to conflict | G01-29 test Store same-plan both 200 same effect/one attempt/one SUBMIT/single bump; different-plan 200/409 CONFLICT one attempt; G01-30 concurrent chatConfirm 200/200 one receipt/one bump; G01-36/37 real production SDK Store |
| P3-01 | Behavior coverage mostly Store double; PROD_E2E/production real path not checked-in | Added checked-in production Store e2e/chat atomicity (G01-35) and production concurrency (G01-36/37); staged real package G01-17 covers both missing entries | G01-35 real `createNew`/`registerRoutes`/`openKnown` submit/observe/deliver/restart/idempotent deliver + TaskPort collision rollback/commit |
| P3-02 | Preflight skipped external occupancy and work-dir containment | Async preflightChecks probes `inspectExternal` (throw/non-array/occupied -> 409, zero side effects), strictly validates fixed workDir inside dataRoot, lists runtime-entries/train-entry/work-dir/external checks | G01-34 occupied/throw/empty cases, zero ledger rows, checks list |
| P3-03 | Recover unconditional revision bump | Recover bumps only on domain state change or new confirmed worker failure reconciliation; repeated no-op/terminal recover returns stored revision | G01-14 repeated unknown recover no bump; G01-13 repeated failed recover no bump; G01-15 revision matrix |
| P3-04 | Silent revoke + immediate re-grant did not refresh epoch | Additive `r11-g01/3` rebuilds `grants` with AUTOINCREMENT incarnation (copies all existing grants) + `r11_grant_state.incarnation`; next request bumps epoch on incarnation/access change, hiding old chat partition | G01-31 silent DELETE+INSERT identical grant with no R11 request between -> epoch+1, old proposals/summaries/tasks hidden, fresh partition; G01-07 access update/revoke still pass |
| P3-05 | changedPaths omitted `routes/index.ts`; Woodpecker record stale | This REPORT/results/matrix list full changedPaths incl. `routes/index.ts` and updated base/source SHAs/counts; Woodpecker readback recorded after push | `REPORT.md`, `results.json`, `SHA256SUMS` |
| P3-06 | Reload not bound to stored resultDigest | `reloadRun` requires `sha256(parsed result.json) === receipt.value.resultDigest` before and after independent process reload | G01-32 tampered actualSteps/nested adapter 409; original bytes 200 |
| P3-07 | Legacy attempt rebuild only tried plan checkpoint | `resolveAttemptFromRequest` enumerates distinct recorded `r11_checkpoints` ids (limit 256) + plan checkpoint/null | G01-33 legacy attempt 2 with cp2 while plan row remembers cp3 resolves/delivers |

### Retained P3 limitation (explicit, not hidden)

P3-04's "in-place `UPDATE grants SET access=A->B->A` between two R11 requests" is post-commit observationally identical (same row, same incarnation, same access) and cannot be detected by a read-side projection. The published SDK Store rejects any semicolon in prepared SQL (single-statement contract), so a SQLite trigger-based harness cannot be registered through the public migration API. Actual revoke/re-grant (DELETE + immediate INSERT) and single access changes are fixed and tested; the A->B->A no-request case remains a retained P3 limitation.

## 3. Actual executed validation (Round 3, rebased on C01-merged baseline)

| Check | Command | Exit | Discovered | Pass | Fail | Skip | Status | Log |
|---|---|---:|---:|---:|---:|---:|---|---|
| G01 focused | `node --experimental-strip-types --test "tests/v220/nodes/R11/G01/*.test.mjs"` | 0 | 38 | 38 | 0 | 0 | PASS (`40.1s`) | `TEST_LOG_R3.txt` |
| E01 regression | `node --experimental-strip-types --test "tests/v220/nodes/R11/E01/*.test.mjs"` | 0 | 24 | 24 | 0 | 0 | PASS | `E01_R3.txt` |
| C01 regression | `node --experimental-strip-types --test "tests/v220/nodes/R11/C01/*.test.mjs"` | 0 | 22 | 22 | 0 | 0 | PASS (C01-merged) | `C01_R3.txt` |
| D01 regression | `node --experimental-strip-types --test "tests/v220/nodes/R11/D01/*.test.mjs"` | 0 | 11 | 11 | 0 | 0 | PASS | `D01_R3.txt` |
| Host typecheck | `apps/tally-host/node_modules/.bin/tsc --noEmit -p apps/tally-host/tsconfig.json` | 0 | N/A | PASS | 0 | N/A | PASS | `TEST_LOG_R3.txt` |
| Contracts typecheck | `apps/tally-host/node_modules/.bin/tsc --noEmit -p packages/tally-contracts/tsconfig.json` | 0 | N/A | PASS | 0 | N/A | PASS | `TEST_LOG_R3.txt` |
| Cutover smoke / stage rollback | `node tests/v220/cutover/smoke.mjs` | 0 | N/A | 991 files restored, driftRefused | 0 | N/A | PASS pin `412be18a…` | `SMOKE_R3.txt` |
| task-check | `tools/task-check.sh <worktree>` | 0 | N/A | 全绿 (root package has no lint/typecheck/test scripts; Host tsc run directly) | 0 | N/A | PASS | `TEST_LOG_R3.txt` |
| G01 real stage/start | G01-17 in focused suite | 0 | 2 scenarios | PASS | 0 | N/A | PASS | `TEST_LOG_R3.txt` |
| G01-16 production migration/rollback | focused suite | 0 | 1 | PASS | 0 | N/A | PASS | `TEST_LOG_R3.txt` |
| R11 combined source | `node scripts/v220/verify.mjs --task R11 --source` | 2 | 0 | 0 | 0 | 0 | TIMEOUT (fixed 180s child timeout) | `R11_SOURCE_R3.txt` |
| Full `--ci` | `node scripts/v220/verify.mjs --ci` | 1 | — | A01 39/39, A02 38/38, A03 23/23, R8 5/5, W01..W10 all pass | R11 TIMEOUT (fixed 180s) | 0 | FAIL (only R11 wrapper timeout; other tasks green) | `CI_R3.txt` |

### R11 combined source / `--ci` baseline context

The C01-merged baseline (without G01's draft-branch tests) has 234 R11 tests and its mainline C01 receipt measures ~139s (local per-directory probe sum ~125s). The R11 probe runs test files sequentially in one process; the checked-in G01 suite adds 38 tests / ~100s of sequential probe time, including the mandatory real `stage.mjs` + two installed-Host scenarios (~22s), real recovery/cancel process-tree checks, and production SDK Store tests. `scripts/v220/verify.mjs` fixes a 180s child timeout (`id==='R82'`/`'R81'` have larger limits) and is outside the G01 write set, so `--task R11 --source` and full `--ci` exceed 180s on this branch and record TIMEOUT (not a G01 assertion failure). Combined runs also occasionally hit the documented D01 Windows transient `PermissionError [WinError 5]` at `fixed.py:177` `stage.rename`; D01 standalone passes 11/11 and the same transient is recorded in the C01 baseline failure receipt. G01 focused, C01, D01, E01 were executed separately with the counts above.

## 4. Contract, install manifest and SQLite history

- Route contract: `route-contract.md` (Round 3; runtime entries, private request-file transport, launch/exit12 recovery, intake containment, concurrency/idempotency, grant incarnation, reload binding, legacy checkpoint enumeration, migrations `/1`, `/2`, `/3`).
- Install manifest: `install-manifest.json` (stage pin `412be18ae2ebe05a6f06daf0ba4ca3f4faee8f93bc08bda4c4bef61daf5c28fe`, 991 files, 18 required R11 paths with updated SHA-256; smoke; staged missing train-worker-entry and worker-entry tests).
- SQLite restart/history: `sqlite-restart-history.json` (Round 1/2 cases retained; Round 3 grant incarnation, intake containment, Store/production concurrency, legacy rebuild, preflight external, reload binding, launch-lost/exit12/cancel, private-file transport, staged missing entries, production e2e/chat, recover no-op, C01-merged migrations/grants rebuild).
- Original RED failures: `RED_LOG_R3.txt` records pre-fix failures for P1/P2/P3; `RED_LOG.txt`/`RED_MINIMAL.txt` Round 1 preserved; `REVIEW_HISTORY.md` preserves both independent FAIL verdicts.

## 5. Blockers / NOT_RUN

| Item | Status | Reason |
|---|---|---|
| R11 combined `verify.mjs --task R11 --source` / full `--ci` (local Windows) | **TIMEOUT (local wrapper)** | 180s fixed child timeout in `scripts/v220/verify.mjs` (outside G01 write set); C01-merged non-G01 baseline ~139s mainline/125s local + G01 sequential probe ~100s; D01 transient Windows PermissionError also observed; G01/C01/D01/E01 run separately green. Woodpecker Linux PR pipeline 1213 on exact source 71562c3b + evidence 61c69e56 PASSED (`ci/woodpecker/pr/ci` success; `results.json`). |
| P3-04 in-place access `A->B->A` with no intervening R11 request | **retained P3 limitation** | Post-commit identical row; SDK Store single-statement contract forbids trigger DDL (semicolons); delete+re-insert revoke/regrant and single access changes fixed/tested |
| E01 sparse `study-bridge.ts` global hook + reverse re-export + `.woodpecker/ci.yaml` sparse paths | **P2 follow-up, not modified** | Outside G01 write set |
| Independent re-review | **NOT_RUN** | Requested after push; builder does not self-sign; Round 1/2 FAIL retained |
| Exact-SHA Woodpecker pipeline | **PASS pipeline 1213** | gh status `ci/woodpecker/pr/ci` success on source 71562c3b + evidence 61c69e56 (https://ci.kaicreator.com/repos/12/pipeline/1213/1); pipeline 1212 failed exact-source because evidence HEAD lacked `Refs: #794` trailer; local Windows `verify --ci` exit 1 only at R11 fixed 180s timeout |
| Merge / release / R11-H01/I01 onward | **NOT_RUN / NOT_AUTHORIZED** | Draft PR only, no merge; no real model/GPU claims |

No GPU, real model quality claim, private corpus/weights/secrets, sealed Test, production project or deployment access used. CPU fixtures and temporary SQLite only.

Final evidence-only follow-up commit does not change source or tests; exact-SHA PR pipeline readback is queried from `gh pr checks 807` after push.

## 6. Evidence integrity

`SHA256SUMS` covers all files in this directory except itself, paths relative to this directory. Verify with `cd docs/versions/v2.2.0/r11/evidence/G01 && sha256sum -c SHA256SUMS` in the working tree or a `git archive` extraction. Source/test git blob SHA-256 hashes are recorded in `results.json`; staged bytes in `install-manifest.json`.

## 7. TASK_LEARNING

1. Runtime-entry completeness must cover every installed fixed entry (including the Host-owned train worker entry and Python entries), not just the C01 worker entry, and be rechecked after executeOnce preflight before any ledger row; real staged-package tamper tests are required.
2. Never pass training requests/corpus in argv; a Host-owned private request file plus a short `<root> <effect>` reference bound to attempt/effect/runEffect/attemptDigest avoids Windows command-line limits and argv corpus exposure, with request-file cleanup on both worker read and Host terminal/no-spawn paths.
3. A lost launch receipt (exit 12/directory path) must not strand a lease: adopt alive OS-verified disk identity, and converge a dead bound result only after real process-tree exit proof; treat non-file reads as controlled absence, never 500.
4. Intake path closure must include admission-referenced files (`admissionFile`, admission `fit_file`) with both lexical and realpath containment before B01 import, otherwise external files enter SourceLock/authorization.
5. Concurrent same-revision commands need a scope lock plus SQLite constraint mapping; same plan should be idempotent, different plan busy device 409, never 500 or duplicate dispatch; test both test Store and production SDK Store.
6. The SDK Store's single-statement contract forbids trigger DDL; grant-lifecycle tracking must use additive schema (AUTOINCREMENT incarnation) and document the residual in-place-update limitation rather than hidden claims.
7. Bind reload to the stored receipt `resultDigest` before/after the independent process; legacy attempt reconstruction must enumerate recorded checkpoints, not only the plan's latest one.
