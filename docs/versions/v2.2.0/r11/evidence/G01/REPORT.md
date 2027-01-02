# R11-G01 Implementation Evidence (Round 2 — review FAIL remediation)

## 1. Coordinates and retained FAIL

- Issue / Claim: #794 / comment `8301236153` (`dispatch_id: tally-v220-r11-g01-builder-20270102-k3`), branch `task/tally-i794-r11-g01-k3`.
- Integration base: `version/v2.2.0` at `6537c1b7`, tree `21756bbb0a527bfe1937cd85d8b5036ac5a593d4` (rebased onto merged B01 Host tsc hotfix).
- **Round 2 source/test commit**: `8eeb49f545e3d5333583dd9995cd0e01ea4d610d`, tree `2efeee54c84655a463fdc9d95f006ff52fbb1920`.
- **Round 1 independent review FAIL is retained** in `REVIEW_HISTORY.md`: reviewed source `01278f68` / tree `fb185af2`, evidence `171d0513` / tree `27b6b225`; rebased pre-remediation equivalents `c01faaf4` / tree `dac5a241` and `3a1dae39` / tree `0a4ed95c`. Original logs (`TEST_LOG.txt`, `TEST_LOG_SOURCE_ONLY.txt`, `RED_*.txt`) remain in the directory; Round 2 logs are appended as `*_R2.txt`.
- ADS 4.18.0 `2c395c55569fe2edf3f4135f12d3d069e526d0b7`, F1 bounded implementation, `validation_scope: integration`, `validation_owner: independent-validator`, `review_policy: required`.
- Actual changed source/test paths (write set only): `apps/tally-host/src/routes/r11/index.ts`, new `routes/r11/train-worker.ts`, new `routes/r11/train-worker-entry.ts`, `scripts/v220/package/stage.mjs`, `tests/v220/nodes/R11/G01/` (new `attempt-isolation.test.mjs`, `chat-atomicity.test.mjs`, `production.test.mjs`, `revision-rules.test.mjs`). Untouched: `engineering.ts`, `catalog.ts`, `official.ts`, C01/E01 source, `study-bridge.ts`, `.woodpecker/ci.yaml`, dependency locks.
- Runtime: Node `v24.21.0`, npm `11.19.0`, pnpm `10.34.5`, Python `3.14.6`, TypeScript `5.7.2`, Windows `win32 10.0.26300 x64`. Dependencies installed with pnpm `--lockfile=false --node-linker=hoisted`; no lock file created or changed.

## 2. Round 2 remediation of the six review findings

| # | Finding | Remediation | Counterexamples |
|---|---|---|---|
| 1 | D01 train used Host `spawnSync` instead of C01 durable worker/executeOnce/lease/domain_attempts/r11_workers; missing worker must fail before ledger; recheck after training/before delivery; effect via runEffect; deliver unified receipt without re-writing delivered | Removed Host training; `train`/`submit` fixed-train create a real Attempt (provider `r11-fixed-train`, build planId, inputs `runSpec.sourceLock`, effect `runEffect`), run through `executeOnce`, C01 ledger tables/helpers (`r11_device_epochs`, `r11_worker_leases`, `r11_workers`, timeline/lease log) and fixed Host train entry/port (`train-worker.ts`/`train-worker-entry.ts`) because C01's fixed entry is fixture-only and C01 is out of G01 write set. Missing workerEntry/trainEntry returns 503 before any ledger row. Observe rechecks after training; deliver rechecks before/after and writes `r11_deliveries` once using the attempt receipt; plan `delivered` updates only when `plan.effect=effect` and `state<>delivered`. | G01-04 (effect=runEffect, domain_attempts/r11_workers/lease/timeline, no auto train, deliver once/idempotent, resubmit observes only, reload, restart), G01-11 (missing worker-entry 503 zero ledger for fixed train), G01-12 (revoke before observe 403 keeps running; revoke before deliver 403 zero deliveries). |
| 2 | `resolvePlanOrEffect` must locate exact caller effect+attempt; old effect must not operate new attempt | Added additive `r11-g01/2` table `r11_attempts`; `resolveAttempt` matches exact effect+optional attempt, verifies runEffect/planId, reconstructs legacy attempts only via `domain_attempts.request` hash. Observe/cancel/recover/deliver/reload all use resolved exact attempt. | G01-13 (old effect stays attempt 1/failed; mismatch attempt 2 409; new attempt unaffected; old deliver/cancel 409; new deliver attempt 2 succeeds). |
| 3 | Production Store/registerRoutes/openKnown/withCutover migration/rollback tests; installed package missing worker-entry stage/start preflight; old program opening migrated DB refused | G01-16 uses real `createNew`/`openKnown`/`withCutover(CUTOVER)`/`registerRoutes` on pinned SDK Store: real previousRegistry old lock, upgrade, old lock valid via `state.valid` + public `/api/v1/engineering` projection, old program refused `UNREGISTERED_MIGRATION`, paired rollback copy opens old layout, additive `/1 -> /2` preserves rows. G01-17 runs real `stage.mjs` (991 files), deletes `worker-entry.ts` from installed package, verifies original pin start fails `UNVERIFIED_PACKAGE`, then consistent manifest start yields preflight/submit 503 with 0 `domain_attempts`/`r11_workers`/`r11_worker_leases`. | G01-16, G01-17 (+ source-only fallback assertions for SDK-less CI). |
| 4 | True unknown lost observation, synchronized revision and read-only bump rules | G01-14 deletes active lease while worker alive: observe returns `unknown` without bumping revision; GET shows unknown/running/null lease; resubmit observes only attempt 1; other project 409; recover unknown unreconciled/no nextAttempt; restored lease -> cancel + confirmed failure nextAttempt 2. G01-15 asserts GET/preflight/observe/evalReview/evalRecompute/evalReevaluate/chatContinue/chatList/reload and idempotent repeats keep revision; mutations bump once and return stored revision. | G01-14, G01-15. |
| 5 | E01 read-only authorization can view per-direction quality/failure-rate/cost compare; adjust GET/POST permissions | GET `evaluations` returns READ_ONLY CompareDTO + DEV/RETENTION per-direction table with baseline/candidate meanQuality, scoredSamples, failureRate, cost ms/mib, budget steps/tokens and verdicts. Read grants allowed POST `preflight`, `evalReview`, `evalRecompute`, `evalReevaluate`, `reload`, `chatContinue`, `chatList`; all mutations require write. | G01-06 (read user GET table/compare, POST evalReview/evalRecompute 200; evalSeal/chatSend 403; owner revoke 403; cross-project 404). |
| 6 | P3 complete-state branch, timeZone discard, receipt atomicity, unused imports | Removed dead `complete?'submitted':'submitted'` branch and redundant plan write; validated/threaded timeZone into chat state/cards/archive; TaskPort receipt + consumed chat state + revision commit in one SQLite transaction (`chatSaveTx` extra); cleaned unused imports. | G01-18 (conflicting task id rolls back receipt+state; retry commits both), G01-07 timeZone Asia/Shanghai assertion. |

## 3. Actual executed validation (Round 2)

| Check | Command | Exit | Discovered | Pass | Fail | Skip | Status |
|---|---|---:|---:|---:|---:|---:|---|
| G01 focused | `node --experimental-strip-types --test "tests/v220/nodes/R11/G01/*.test.mjs"` | 0 | 19 | 19 | 0 | 0 | PASS (`TEST_LOG_R2.txt`) |
| G01 source-only (no SDK node_modules) | same suite with `node_modules` removed | 0 | 19 | 19 | 0 | 0 | PASS (`TEST_LOG_SOURCE_ONLY_R2.txt`) |
| E01 regression | `node --experimental-strip-types --test "tests/v220/nodes/R11/E01/*.test.mjs"` | 0 | 24 | 24 | 0 | 0 | PASS |
| R10 verify | `node scripts/v220/verify.mjs --task R10` | 0 | 36 | 36 | 0 | 0 | PASS + host tsc 0 + contracts tsc 0 (`R10_VERIFY_R2.txt`) |
| A02 verify | `node scripts/v220/verify.mjs --task A02` | 0 | 38 | 38 | 0 | 0 | PASS |
| Host typecheck | `tsc --noEmit -p apps/tally-host/tsconfig.json` | 0 | N/A | PASS | 0 | N/A | PASS |
| Contracts typecheck | `tsc --noEmit -p packages/tally-contracts/tsconfig.json` | 0 | N/A | PASS | 0 | N/A | PASS |
| Web tests | `pnpm --dir apps/tally-web test` | 0 | 192 | 192 | 0 | 0 | PASS |
| Web build | `pnpm --dir apps/tally-web run build` | 0 | N/A | PASS | 0 | N/A | PASS |
| Runtime gate | `node scripts/v220/runtime-gate.mjs` and `--web-dist` | 0 | N/A | ok=true findings=[] | 0 | N/A | PASS |
| Install smoke | `node tests/v220/cutover/smoke.mjs` | 0 | N/A | 991 files restored/driftRefused | 0 | N/A | PASS |
| Stage manifest | `node scripts/v220/package/stage.mjs OUT` | 0 | N/A | 991 files, 18 R11 required present | 0 | N/A | PASS |
| Production e2e | real `createNew` + `registerRoutes` login/plan/preflight/submit/observe/deliver | 0 | N/A | revision 3, deliveries 1, attempts 1 | 0 | N/A | PASS |
| R11 full source wrapper | `node scripts/v220/verify.mjs --task R11 --source` | 2 | 0 | 0 | 0 | 0 | TIMEOUT (180s child timeout on combined R11 suite; mainline C01 performance fix assigned; not a G01 assertion failure) |

## 4. Contract, install manifest and SQLite history

- Route contract: `route-contract.md` (authority, read-only allowlist, revision rules, exact attempt resolution, actions/idempotency/errors, additive migrations).
- Install manifest: `install-manifest.json` (stage pin `1f6af44b26c3309bccce7838fedaae1b58f50d250b2dccfe1d0bd4ec72d9c2a3`, 991 files, 18 required R11 paths incl `worker-entry.ts`, `train-worker.ts`, `train-worker-entry.ts` with SHA-256; smoke result; missing-worker installed test).
- SQLite restart/history: `sqlite-restart-history.json` covers Round 1 cases plus G01-14 unknown lease, G01-15 revision rules, G01-16 production migration/rollback/old-program refusal/additive /2, G01-17 installed missing-worker start/preflight, G01-18 atomic receipt/state, production e2e.

## 5. Blockers / NOT_RUN

| Item | Status | Reason |
|---|---|---|
| R11 full `verify.mjs --task R11 --source` | **TIMEOUT (wrapper)** | 180s child timeout on combined R11 suite; mainline assigned C01 performance fix; G01 did not modify out-of-set verify/C01 files. G01 focused/source-only, E01, R10, A02, Web executed separately with counts above. |
| E01 sparse `study-bridge.ts` global hook + reverse re-export + `.woodpecker/ci.yaml` sparse paths | **P2 follow-up, not modified** | Outside G01 write set. |
| Independent re-review | **NOT_RUN** | Requested after push; builder does not self-sign. Round 1 FAIL retained in REVIEW_HISTORY.md. |
| Woodpecker exact-SHA pipeline | **NOT_RUN** | Pending push/pipeline readback; canceled/pending never reported PASS. |
| Merge / release / R11-H01/I01 onward | **NOT_RUN / NOT_AUTHORIZED** | Draft PR only, no merge; GPU/real model remains I01/I02. |

No GPU, private corpus/weights/secrets, sealed Test, production project or deployment access used. CPU fixtures and temporary SQLite only.

## 6. Evidence integrity

`SHA256SUMS` covers all files in this directory except itself, paths relative to this directory. Verify with `cd docs/versions/v2.2.0/r11/evidence/G01 && sha256sum -c SHA256SUMS` in the working tree or a `git archive` extraction. Source/test git blob SHA-256 hashes are recorded in `results.json`; staged bytes in `install-manifest.json`.

## 7. TASK_LEARNING

1. Host must never run training synchronously; use the durable worker ledger + `executeOnce` + fixed Host entry while reusing C01 lease/worker tables and process-tree checks; reject missing fixed entries before any ledger row and recheck permission after completion and before delivery.
2. Persist exact attempt records in an additive table; resolving only by plan lets old effects hit newer attempts. Include `attempt` in resolution and verify `runEffect`.
3. Test migrations with the production Store/openKnown/withCutover and a real installed package, including old-program refusal and manifest-consistent missing worker preflight; fallback source-only assertions keep SDK-less CI honest.
4. A deleted lease is a true unknown, not a failure: keep the attempt/lease exclusive, never preempt, never auto-start; recover requires OS exit proof.
5. Read-only authorization needs an explicit read projection (per-direction quality/failure-rate/cost compare) and a POST read-only action allowlist; every mutation remains write-only.
6. F01 TaskPort receipt creation must share the SQLite transaction with consumed chat state/revision; otherwise a collision leaks a receipt or a consumed card.
