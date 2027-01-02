# R11-G01 Review History (Round 1 FAIL retained; Round 2 remediation)

## Round 1 independent review verdict: FAIL (retained, not overwritten)

Reviewed original G01 source `01278f6811b0ab8f9f0408861f787666121e2045` / tree `fb185af2a58059fa382a368bb491c59f781e03c4`
and evidence `171d051313ed0aef6f197186d8c6659239d82ab6` / tree `27b6b2255235b0d3ec0a407955bf6f8b6c4414cc`
on branch `task/tally-i794-r11-g01-k3` (Draft PR #807). After the requested B01 tsc hotfix merge, the branch was rebased
onto `version/v2.2.0` at `6537c1b7` (tree `21756bbb0a527bfe1937cd85d8b5036ac5a593d4`); the rebased pre-remediation commits
are source `c01faaf4` / tree `dac5a2411c8e477dd10a33b699d3fc9b08ed1506` and evidence `3a1dae39` / tree
`0a4ed95ccb154b4286ab91cda5080a176dde31ce`. The FAIL findings below are preserved verbatim in substance:

1. D01 train 禁止 spawnSync 直接训练，改走 C01 PersistentWorkerPort/executeOnce/lease/domain_attempts/r11_workers，缺 workerEntry 在账本前拒绝，训练后/交付前 recheck，effect 走 runEffect，deliver 用统一 receipt 不重复写 delivered。
2. resolvePlanOrEffect 必须按调用者 effect+attempt 精确定位，旧 effect 不得操作新 attempt。
3. 用生产 Store/registerRoutes/openKnown/withCutover 做真实迁移/回退测试，生产安装包删 worker-entry 后真实 stage/start 预检失败，旧程序打开已迁移库被拒。
4. 覆盖真正 unknown 失联、同步 revision 与只读 bump 规则。
5. E01 只读授权可查看逐方向质量/失败率/成本 compare，调整 GET 与 POST 权限。
6. 清理 P3 complete state 分支、timeZone 丢弃、receipt 原子性和未使用 import。

Constraints recorded at review: do not modify out-of-write-set E01 `study-bridge.ts` or `.woodpecker/ci.yaml`; the 180s
R11 wrapper timeout is assigned to a separate mainline C01 performance fix and must not be waived or fixed from G01.

## Round 2 remediation mapping

| Review item | Remediation (source `8eeb49f545e3d5333583dd9995cd0e01ea4d610d` / tree `2efeee54c84655a463fdc9d95f006ff52fbb1920`) | Counterexamples |
|---|---|---|
| 1. D01 train durable worker | Removed Host `spawnSync` training. `train`/`submit` for fixed-train now create a real `Attempt` (provider `r11-fixed-train`, build planId, inputs `runSpec.sourceLock`, effect `runEffect`), go through `executeOnce`, C01 ledger tables/helpers (`r11_device_epochs`, `r11_worker_leases`, `r11_workers`, timeline/lease log), `cancelObserved`/`confirmWorkerFailure`, and a fixed Host-owned train entry/port (`routes/r11/train-worker.ts`, `routes/r11/train-worker-entry.ts`) because C01's fixed entry is fixture-only and C01 files are outside G01 write set. Missing worker-entry or train entry returns 503 before any `domain_attempts`/`r11_workers`/lease row. Observe rechecks after training; deliver rechecks before receipt verification and before write; deliver uses the single `domain_attempts` receipt, writes `r11_deliveries` once, updates plan `delivered` only when `plan.effect = effect` and `state <> 'delivered'`. | G01-04 (effect=runEffect, domain_attempts+r11_workers+lease+timeline, complete/observe, deliver once/idempotent, resubmit observes only, reload, restart), G01-11 (missing worker-entry 503 zero ledger for fixed train), G01-12 (revoke before observe 403 keeps running; revoke before deliver 403 writes no delivery). |
| 2. Exact effect+attempt resolution | Added additive `r11-g01/2` table `r11_attempts(effect, project, version, plan_id, attempt, body)`; `resolveAttempt` requires the caller effect and optional attempt to match the stored attempt, verifies `runEffect`, cross-checks planId, and reconstructs legacy attempts by matching `domain_attempts.request` hash. Observe/cancel/recover/deliver/reload all use the exact resolved attempt; old effect can never target the newer attempt. | G01-13 (old effect observe/cancel/recover/retrieve stay attempt 1/failed; mismatch attempt 2 is 409; new effect completes and delivers as attempt 2; old effect deliver/cancel 409). |
| 3. Production migration/rollback/install preflight | `production.test.mjs` G01-16 uses real `createNew`/`openKnown`/`withCutover(CUTOVER)`/`registerRoutes` on the pinned SDK Store: old DB with real `previousRegistry` lock, upgrade to full public migrations, old lock valid via `state.valid` and public `/api/v1/engineering` projection, old program `openKnown` on migrated layout refused (`UNREGISTERED_MIGRATION`), paired pre-migration copy opens with old migrations and old lock, additive `r11-g01/1 -> /2` keeps rows. G01-17 runs real `stage.mjs` (991-file package), checks worker-entry/train-worker-entry in manifest, deletes `worker-entry.ts` from the installed package, verifies real `start.mjs` with original pin fails `UNVERIFIED_PACKAGE`, then rewrites a consistent manifest/pin, starts the real installed Host, and verifies preflight/submit return 503 with 0 `domain_attempts`/`r11_workers`/`r11_worker_leases`. | G01-16, G01-17, G01-08/G01-09 (source-only fallback assertions retained for SDK-less CI). |
| 4. True unknown + revision rules | G01-14 deletes the active lease row while the worker is alive: observe returns `unknown` without bumping revision, GET shows unknown/running with null lease expiry, same-plan submit observes only (attempt 1), other project submit 409, recover stays unknown/unreconciled with no next attempt, restored lease allows controlled cancel + confirmed failure/nextAttempt 2. G01-15 asserts GET/preflight/observe/evalReview/evalRecompute/evalReevaluate/chatContinue/chatList/reload/idempotent commands keep the revision, and mutating commands return exactly the stored bumped revision. | G01-14, G01-15. |
| 5. E01 read-only authorization | GET `evaluations` now returns `review` (READ_ONLY `CompareDTO`) and `table` per direction for DEV/RETENTION with baseline/candidate mean quality, scored samples, failure rate, cost (ms/mib), budget steps/tokens and verdicts. `evalReview`, `evalRecompute`, `evalReevaluate` (plus preflight/reload/chatContinue/chatList) are allowed for `read` grants; all mutating actions still require `write`. | G01-06 (second user with `read` grant: GET table/compare, POST evalReview + evalRecompute 200; evalSeal/chatSend 403; owner revoke 403; cross-project 404). |
| 6. P3 cleanup | Removed dead `state==='complete'?'submitted':'submitted'` branch and the redundant existing-attempt plan write; `timeZone` is validated and threaded into chat state/cards/archive; TaskPort receipt insert now commits in the same SQLite transaction as consumed chat state + revision (`chatSaveTx` extra); unused imports removed from route/train worker/tests. | G01-18 (conflicting task id rolls back both receipt and consumed card; retry commits both atomically), G01-07 timeZone assertion. |

## Round 2 status

- Focused G01: **19/19 pass** (0 fail/skip), source-only without SDK node_modules: **19/19 pass**.
- R10 full verify: **36/36 + host tsc + contracts tsc exit 0** (B01 hotfix merged); A02 **38/38**; E01 **24/24**; Web **192/192** + build; runtime gate ok; stage/smoke **991 files**; production e2e PASS.
- R11 full `verify.mjs --task R11 --source`: still **TIMEOUT exit 2** at the script's 180s child timeout (combined R11 suite; C01 performance fix assigned to mainline; not a G01 assertion failure and not fixed from G01).
- Independent re-review, exact-SHA Woodpecker and merge/release: **NOT_RUN**; builder does not self-sign.

## Round 2 independent review verdict: FAIL (retained, not overwritten)

Independent reviewer report retained at workspace `_tmp/tally-i786-r11/review-G01-r2-independent.md` (independent of builder).

- Reviewed source: `8eeb49f545e3d5333583dd9995cd0e01ea4d610d` / tree `2efeee54c84655a463fdc9d95f006ff52fbb1920`;
  reviewed evidence: `db5dd94f81795d12e0d750687cf7510a97f55c15` / tree `0e8dad44e8e3d3307d2b465e99572ea3b795b2dc`;
  integration base at review: `6537c1b7ad691792d62c624ec69b632a80be06c9`.
- Verdict: **FAIL** — P0 0 / P1 2 / P2 3 / P3 7. G01 19/19 and E01 24/24 were independently rerun green,
  but the two P1 findings (missing installed `train-worker-entry.ts` not preflighted; fixed-train corpus
  carried in process argv under the Windows 32767 command-line limit) plus the three P2 findings
  (fixed-train launch receipt loss unrecoverable; intake `admissionFile`/`fit_file` containment escape;
  same-revision concurrent submit returning 500) blocked PASS.
- Round 2 findings retained verbatim in substance:
  1. P1-01 installed package missing `train-worker-entry.ts`: preflight returned ready, train/submit wrote
     `domain_attempts`/`r11_workers`/`r11_worker_leases` and stranded the device; Python trainEntry and other
     runtime entries were not all checked.
  2. P1-02 fixed-train request (FIT/DEV/retention corpus) passed through process argv (base64url), legal
     large plans hit ENAMETOOLONG and leaked reversible corpus into process arguments, leaving an
     unrecoverable running/unknown lease.
  3. P2-01 fixed-train WorkerPort lacked C01 launch-lost/exitCode=12 recovery; `readText` threw on
     directories/non-files; completed bound results stayed unknown/409 with lease held.
  4. P2-02 intake manifest path closure omitted `admissionFile` and admission JSON `fit_file`; external
     files could enter SourceLock/trainingAuthorized.
  5. P2-03 same-revision concurrent submit returned 500 INTERNAL (SQLite unique constraint not mapped);
     test Store regex also missed `ERR_SQLITE_ERROR`; same plan must be idempotent, busy device 409.
  6. P3-01 behavior tests mostly used the simplified Store and lacked checked-in production e2e/failure
     coverage; P3-02 preflight skipped external occupancy and work-dir containment; P3-03 recover bumped
     revision unconditionally; P3-04 silent revoke + immediate re-grant resurrected old chat partition;
     P3-05 REPORT changedPaths omitted `routes/index.ts` and Woodpecker record stale; P3-06 reload did not
     bind stored `resultDigest`; P3-07 legacy attempt reconstruction only tried the plan checkpoint.

## Round 3 remediation mapping (source `71562c3b7e33a4ffa9e2be37df9cb0dfe241fc42` / tree `ef30efe8b965c29012884b7329fce526c03ad974`, rebased on C01-merged base `70c18c7b71421886c8682282ff0f027d9bfdb390` / tree `83067b0b8c40703a774103db6df27db250fccff9`)

| Review item | Remediation | Counterexamples |
|---|---|---|
| P1-01 missing train-worker-entry / runtime entries | `assertRuntimeEntries` checks all installed R11 runtime entries (options worker/train/reload entries plus fixed worker modules, Python entries, train-worker-entry, domains/recovery and imported R11 business entries; same 18-path closure as stage). Called in async preflightChecks (with external probe and work-dir containment), in startSubmit before any ledger row, and inside both worker ports' executeOnce preflight before `domain_attempts` insert. Missing -> 503 SOURCE_UNAVAILABLE, no workers dir/ledger. | G01-17 real staged package: manifest rewritten without `train-worker-entry.ts` and second package without `worker-entry.ts`, real `start.mjs`, preflight/train/submit 503, `domain_attempts=0 r11_workers=0 leases=0`; G01-21 missing reloadEntry/trainEntry 503 zero ledger; G01-RED/G01-11. |
| P1-02 corpus in argv / Windows limit | Fixed-train request now written to Host-owned private file `<workerRoot>/<effect>.request.json` (dir 0700, file 0600, atomic temp+rename, exclusive, no symlink); launch/run argv carry only `<root> <effect>`; entry derives path inside root, rejects symlink/non-file/oversize, validates schemaVersion 2 attempt/effect/runEffect/attemptDigest/planId/device/inputs/run.key/graphRevision/training.workDir/fixed trainEntry; run removes request file after valid read; Host cleans on no-spawn failure and terminal/confirmed-exit; launch/identity/result bind attemptDigest. | G01-19 >32767-char base64url payload completes/delivers/reloads/restarts, no request/tmp files; G01-20 corpus sentinel absent raw and base64url-decoded in sampled Node/Python argv; G01-22 plan-valid 25k-char FIT source no ENAMETOOLONG and lease released after restart; G01-23 direct request-file dispatch + forged attemptDigest/arbitrary trainEntry/path traversal rejection. |
| P2-01 launch lost / exitCode=12 / readText | `readText` lstat regular-file only, any fs/non-file condition returns null (never 500); resolveLaunch adopts alive OS-birth-verified disk identity when receipt missing; observe adopts bound disk identity when alive-verified or process tree exited, verifies bindings (`attemptDigest`, effect/epoch, receipt sha256), converges complete/failed only on real exit proof and releases lease; unknown while alive/cancelled holds lease; confirmExit/rowExitState inspect disk identity; request cleanup on terminal/confirmed exit. | G01-24 exit12 directory at launch path converges complete + release + deliver; G01-25 lost launch completed result recovers complete, tampered receipt value does not complete; G01-26 exit12 live worker no-preempt then cancel/recover converges; G01-27 non-file result path controlled non-500 failure. |
| P2-02 intake containment | `validateManifestPaths` closes `file/dir/projectDir/reviewFile/admissionFile/fit_file`; `validateIntakeContainment` resolves every source/projectDir/pool path inside `intakeRoot`, enforces realpath containment (symlink escape 422), reads in-root admission JSON and validates its `fit_file` inside the pool dir; all before B01 import so escapes create no intake/SourceLock/trainingAuthorized. | G01-28 absolute + relative admissionFile escapes, admission fit_file absolute + relative escapes, projectDir escape, symlink escape all 422 with zero intakes/no revision bump; valid in-root dir-pool admission still READY with only in-root pins and no corpus text. |
| P2-03 concurrent submit 500 | Same-scope POSTs serialized by in-process keyed lock; `isSqliteConstraintError` maps raw node:sqlite/SDK uniqueness errors to 409; startSubmit returns the existing row without bump when the exact attempt request hash already exists; route maps residual constraint errors to 409; test Store `ERR_SQLITE_ERROR` constraint mapping fixed. | G01-29 test Store: same-plan concurrent both 200 same effect/one attempt/one SUBMIT/single bump; different-plan same device 200/409 CONFLICT one attempt; G01-30 concurrent chatConfirm both 200 one receipt/one bump; G01-36/37 same on real production SDK Store. |
| P3-01 checked-in production coverage | Added checked-in production Store e2e (submit/observe/deliver/restart/idempotent deliver + atomic TaskPort collision rollback/commit) and production concurrency tests; staged package test covers both missing entries; PROD_E2E is now a repository test (G01-35) not only a prose claim. | G01-35/36/37/17 (real SDK Store/registerRoutes and real stage/start); logs `TEST_LOG_R3.txt`. |
| P3-02 preflight external/work-dir | Preflight calls `inspectExternal` (throw/non-array/occupied -> 409, no timeline/ledger side effects), validates fixed workDir strictly inside dataRoot and lists checks. | G01-34 occupied/throw/empty probe cases; preflight 409 with zero ledger rows, checks include external/work-dir/runtime-entries. |
| P3-03 recover double bump | Recover bumps only when domain state changed or a new worker failure reconciliation occurred; idempotent repeats return stored revision. | G01-14 repeated unknown recover keeps revision; G01-13 failed repeat keeps revision; G01-15 revision matrix unchanged. |
| P3-04 silent revoke/regrant epoch | Additive `r11-g01/3` gives grants a monotonic AUTOINCREMENT incarnation; next request compares stored incarnation+access and bumps epoch on silent DELETE+re-INSERT or access change, hiding old chat partition. SDK single-statement contract forbids trigger/multi-statement migrations, so in-place access A->B->A with zero intervening R11 requests remains unobservable post-commit (retained limitation, explicit in REPORT/results). | G01-31 delete+insert identical grant with no R11 request in between -> epoch+1, old proposals/summaries/tasks hidden, new message fresh; G01-07 access update/revoke paths still pass. |
| P3-05 evidence accuracy | REPORT/results/matrix record full changedPaths including `apps/tally-host/src/routes/index.ts`, exact source SHA/tree, base after C01 merge, all test counts, and honest R11 source/--ci timeout context; Woodpecker readback recorded post-push. | `REPORT.md`, `results.json`, `SHA256SUMS`, `R11_SOURCE_R3.txt`, `CI_R3.txt` (if present). |
| P3-06 reload resultDigest binding | `reloadRun` parses workDir/result.json and requires `sha256(parsed) === receipt.value.resultDigest` before and after the independent reload process. | G01-32 tampered actualSteps and nested adapter refused 409, original bytes restore 200. |
| P3-07 legacy multi-checkpoint | `resolveAttemptFromRequest` enumerates every distinct recorded `r11_checkpoints` id (bounded 256) plus plan checkpoint/null for legacy fixture attempts. | G01-33 legacy attempt 2 with cp2 while plan row remembers cp3 resolves and delivers. |

## Round 3 status

- Rebased cleanly onto C01-merged `version/v2.2.0` `70c18c7b`; C01 source untouched by G01.
- Focused G01: **38/38 pass** (0 fail/skip); E01 **24/24**; C01 **22/22**; D01 **11/11**; Host tsc 0; contracts tsc 0; cutover smoke 991 files restored/driftRefused at pin `412be18ae2ebe05a6f06daf0ba4ca3f4faee8f93bc08bda4c4bef61daf5c28fe`; task-check green (root scripts absent).
- R11 combined `verify.mjs --task R11 --source` and full `--ci`: R11 directory probe runs test files sequentially in one process; baseline C01-merged 234 non-G01 R11 tests alone measure ~139s (mainline C01 receipt; ~125s local per-dir sum), and the checked-in G01 suite adds ~100s of sequential probe time (including real stage/start), exceeding the fixed 180s child timeout in `scripts/v220/verify.mjs` (outside G01 write set). Original timeout logs are retained; G01 focused/C01/D01/E01 run separately with counts above.
- Exact-SHA Woodpecker PR pipeline 1213 passed on source 71562c3b + evidence 61c69e56 (gh status `ci/woodpecker/pr/ci` success; pipeline 1212 failed exact-source before the `Refs: #794` trailer was added to evidence HEAD). Independent re-review and merge/release remain **NOT_RUN**; builder does not self-sign. Round 1 and Round 2 FAIL verdicts are preserved above.
