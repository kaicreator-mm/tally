# R11-G01 Implementation Evidence

## 1. Coordinates and scope

- Issue / Claim: #794 / comment `8301236153` (`dispatch_id: tally-v220-r11-g01-builder-20270102-k3`), branch `task/tally-i794-r11-g01-k3`.
- Integration target / base: `version/v2.2.0` at `aa7f520c732c053df4729938b01bc323e0d81b29`, tree `7b28773c523bdb5fbe8444f7f40d6319a5e3129e` (contains merged up to R11-B01 #806; Issue comment records native predecessors satisfied).
- **Source/test commit**: `01278f6811b0ab8f9f0408861f787666121e2045`, tree `fb185af2a58059fa382a368bb491c59f781e03c4`.
- Evidence commit: separate commit touching only `docs/versions/v2.2.0/r11/evidence/G01/`.
- ADS 4.18.0 `2c395c55569fe2edf3f4135f12d3d069e526d0b7` (`A1_MANUAL_PROTOCOL`), F1 bounded implementation, `validation_scope: integration`, `validation_owner: independent-validator`, `review_policy: required`.
- Actual changed source paths: `apps/tally-host/src/routes/r11/index.ts` (new), `apps/tally-host/src/routes/index.ts`, `scripts/v220/package/stage.mjs`, `tests/v220/nodes/R11/G01/`. `engineering.ts`, `domains/catalog.ts`, `domains/official.ts` were left untouched so old `cpu-fit`/`score-dev` semantics are unchanged. No dependency or lockfile edits; dependencies installed with pnpm only (`--lockfile=false --node-linker=hoisted`), no lock files created.
- Runtime: Node `v24.21.0`, npm `11.19.0`, pnpm `10.34.5`, Python `3.14.6`, TypeScript `5.7.2`, Windows `win32 10.0.26300 x64`.

## 2. What was implemented (minimal production wiring, no new Kernel/service)

- `r11Routes` GET/POST `/api/v1/engineering/r11` mounted by `registerRoutes`; session-derived actor (live GET / writer+CSRF POST), project/version grant checks, HTTP auth/path fields rejected, per-project/version revision CAS (stale revision -> 409), Host-controlled `dataRoot`/`intakeRoot`/worker/train paths and device allowlist via trusted `r11` options.
- Preflight (side-effect free), explicit submit (`confirm:true`), observe, cancel, recover, deliver over C01 `createPersistentWorkerPort`/`executeOnce`/`confirmWorkerFailure`; worker-entry existence checked before any `domain_attempts` row; checkpoint id persisted with the plan attempt and resume consumes it once; delivery verifies receipt sha and is idempotent across restart.
- B01 intake runs `importR11Intake` with manifest paths confined to Host `intakeRoot`, Host-derived output dir, no raw corpus in projection, idempotent manifest digest; D01 fixed-train plan validated by `createFixedTrainingRequest`, explicit `train`/`reload` with Host work dir and persisted receipts; E01 vault persisted in `r11_eval_records` (seal/review/recompute/reevaluate, cross-project 404, revoke 403); F01 chat persisted per user/project/version/grant epoch with TaskPort writing only `r11_task_receipts` (`autoStart:false`, no `dispatch_requests`/`domain_attempts`), two-intent cards, idempotent create/open, daily clue archive/continue/withdraw/revoke, project/version/user/grant isolation.
- Public migrations: `routes/index.ts` registers `r11-worker/1`, `r11-worker/2` and `r11-g01/1` in both `registerMigrations()` and `withCutover()` (31 migrations total). `r11-g01/1` tables: `r11_state`, `r11_grant_state`, `r11_plans`, `r11_attempt_plans`, `r11_deliveries`, `r11_eval_records`, `r11_intakes`, `r11_chat_states`, `r11_task_receipts`, `r11_train_runs`.
- `stage.mjs`: explicit 16-path R11 runtime list with pre-copy `R11_RUNTIME_MISSING` and post-copy `R11_INSTALL_MISSING` checks before `integrity.json`; staged manifest 989 files contains all required worker/train/intake/eval/business entries including `worker-entry.ts` (see `install-manifest.json`).

## 3. RED-first proof and remediation (raw logs retained)

- `RED_MINIMAL.txt`: minimal missing-worker-entry test before implementation exited 1 (tests 1 / pass 0 / fail 1, `ERR_MODULE_NOT_FOUND routes/r11/index.ts`). This exact test (`G01-RED`) is retained in the suite and now passes: missing worker-entry returns 503 in preflight/submit with 0 `domain_attempts`/`r11_workers` rows and no worker files created.
- `RED_LOG.txt`: first full run after initial wiring exited 1 (10 discovered / 5 pass / 5 fail) and records each cause/fix: checkpoint id not persisted on plan attempt, over-broad 409 conversion in `startSubmit`, test Host ID counter reset across restart, legacy fixture missing tables, intake fixture cross-pool duplicates. All fixes verified by rerun; no assertion weakened.
- `execution-pack/FAILURE_MATRIX.yaml` retains RED and baseline failures; `TEST_LOG.txt` and `TEST_LOG_SOURCE_ONLY.txt` are the final raw pass logs.

## 4. Validation results (actual executed counts)

| Check | Command | Exit | Discovered | Pass | Fail | Skip | Status |
|---|---|---:|---:|---:|---:|---:|---|
| G01 focused | `node --experimental-strip-types --test "tests/v220/nodes/R11/G01/*.test.mjs"` | 0 | 11 | 11 | 0 | 0 | PASS |
| G01 source-only (no Host SDK node_modules) | same suite with `node_modules` removed | 0 | 11 | 11 | 0 | 0 | PASS |
| E01 regression | `node --experimental-strip-types --test "tests/v220/nodes/R11/E01/*.test.mjs"` | 0 | 24 | 24 | 0 | 0 | PASS |
| R10 node tests | `node --experimental-strip-types --test "tests/v220/nodes/R10/*.test.mjs"` | 0 | 36 | 36 | 0 | 0 | PASS |
| R10 verify target | `node scripts/v220/verify.mjs --task R10` | 2 | 36 | 36 | 0 | 0 | FAIL baseline host typecheck (3 errors in unmodified `packages/tally-data-business/src/r11/intake.ts`) |
| A02 verify target | `node scripts/v220/verify.mjs --task A02` | 0 | 38 | 38 | 0 | 0 | PASS (+ contracts typecheck) |
| Contracts typecheck | `tsc --noEmit -p packages/tally-contracts/tsconfig.json` | 0 | N/A | PASS | 0 | N/A | PASS |
| Host typecheck | `tsc --noEmit -p apps/tally-host/tsconfig.json` | 2 | N/A | 0 G01 errors | 3 baseline | N/A | FAIL baseline only |
| Web tests | `pnpm --dir apps/tally-web test` | 0 | 192 | 192 | 0 | 0 | PASS |
| Web build | `pnpm --dir apps/tally-web run build` | 0 | N/A | PASS | 0 | N/A | PASS |
| Runtime gate | `node scripts/v220/runtime-gate.mjs` and `--web-dist apps/tally-web/dist` | 0 | N/A | ok=true findings=[] | 0 | N/A | PASS |
| Install smoke | `node tests/v220/cutover/smoke.mjs` | 0 | N/A | 989 files restored/driftRefused | 0 | N/A | PASS |
| Stage manifest | `node scripts/v220/package/stage.mjs OUT` | 0 | N/A | 989 files, all 16 R11 required present | 0 | N/A | PASS |
| Production e2e | real `createNew` + `registerRoutes` login/plan/preflight/submit/observe/deliver | 0 | N/A | revision 3, deliveries 1, attempts 1 | 0 | N/A | PASS |
| R11 full source wrapper | `node scripts/v220/verify.mjs --task R11 --source` | 2 | 0 | 0 | 0 | 0 | TIMEOUT (verify.mjs 180s child timeout on combined R11 suite; not a G01 assertion failure) |

## 5. Route contract, install manifest and SQLite restart/history logs

- Route contract: `route-contract.md` (authority, revision, projection, all actions/idempotency/errors, public migration registration). Contract summary also in `execution-pack/IMPLEMENTATION_MAP.md`.
- Install manifest: `install-manifest.json` (staged build pin `74d6baeb6e506da86be7fe69abc812c441afdee7e4eaf02c61bc8c10ce7186f8`, 989 files, 16 required R11 paths present with SHA-256, worker entries list, install smoke result pin `578dfd2f9e58a27e45083355b3e6d3ce2a6e719a8cb1d637bcb6f4587857aa15`, missing-worker preflight behavior). The pin is per-build (Web assets); both builds contained all required entries.
- SQLite restart/history: `sqlite-restart-history.json` summarizes observed cases: G01-01 Host restart reconnect single attempt/single SUBMIT, cancel+OS-confirmed recovery `nextAttempt=2`, single-use checkpoint resume startStep 1/steps 2, verified idempotent delivery persisted after restart; G01-04 train/reload idempotent and restart-stable; G01-06 vault record persists and review/recompute/reevaluate work after restart; G01-07 chat/proposals/task receipt survive restart with grant-epoch invalidation on re-grant; G01-08 legacy schema/lock rows byte-identical, `r11-worker/2` + `r11-g01/1` applied additively, real R10 previousRegistry lock validates true when SDK present, paired pre-migration copy opens under legacy migrations; production e2e revision 3/deliveries 1/attempts 1.

## 6. Blockers and remaining NOT_RUN

| Item | Status | Reason |
|---|---|---|
| Host strict typecheck / `verify.mjs --task R10` | **FAIL_BASELINE** | Only 3 errors, all in unmodified `packages/tally-data-business/src/r11/intake.ts` lines 385/656 (`noUncheckedIndexedAccess`/`exactOptionalPropertyTypes`), identical file at base `aa7f520c`; outside G01 write set and not modified. Zero errors in G01 files. |
| Full R11 `verify.mjs --task R11 --source` | **TIMEOUT (wrapper)** | Combined R11 suite exceeds verify.mjs 180s child timeout; G01 focused/source-only, E01, R10 node, A02, Web were run separately with actual counts above. Independent review may re-run with longer timeout/CI. |
| E01 sparse `study-bridge.ts` global resolve hook + reverse re-export + `.woodpecker/ci.yaml` sparse paths | **P2 follow-up recorded, not modified** | Outside G01 write set; cleanup still owed by CI/configuration owner. |
| Independent `concern` validation / review | **NOT_RUN** | `validation_owner: independent-validator`; builder does not self-sign. |
| Woodpecker exact-SHA pipeline | **NOT_RUN** | Pending push and pipeline readback; no PASS inferred. |
| Merge / release / R11-H01/I01 onward | **NOT_RUN / NOT_AUTHORIZED** | Draft PR only, no merge/release; GPU/real model remains I01/I02. |

No GPU, private corpus/weights/secrets, sealed Test, production project or deployment access was used. CPU fixtures and temporary SQLite only.

## 7. Evidence integrity

`SHA256SUMS` covers all files in this directory except itself, with paths relative to this directory. Verify with `cd docs/versions/v2.2.0/r11/evidence/G01 && sha256sum -c SHA256SUMS` in the working tree or a `git archive` extraction. Source/test file hashes are recorded in `results.json` (source commit) and `install-manifest.json` (staged bytes).

## 8. Reusable learning (TASK_LEARNING)

1. Persist the checkpoint id with the plan attempt so observation reconstructs the exact `sha(attempt)` request hash; otherwise C01 `executeOnce` correctly rejects observation after resume.
2. Keep revision CAS per project/version and bump it on every explicit command (including cancel/recover); stale-token rejection must occur before any effect.
3. Never trust HTTP auth/paths: derive actor/grant/role from session, reject auth/path-like body keys, confine intake/train/worker paths under Host-owned roots, and precheck worker-entry existence before recording `domain_attempts`.
4. Grant epoch must bump on revocation/access change; otherwise re-granting resurrects old chat/memory partitions.
5. Keep F01 TaskPort receipt-only (`autoStart:false`) and separate from dispatch/attempt tables; daily clues remain source-attributed and grant-isolated.
6. Make migrations publicly registered in both `registerMigrations()` and `withCutover()` and validate legacy rows and paired rollback copies; stage prechecks must fail closed on missing fixed worker entries.
7. Test harnesses that restart a Host must keep Host ID counters persistent, or synthetic commands collide on `project_id`; distinguish observation-transition 409s from precondition 409s.
