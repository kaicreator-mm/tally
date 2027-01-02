# R11-G01 JIT Execution Contract (Round 2 — review FAIL remediation)

- Task: #794 R11-G01 Host 接线及权限复核 (AC1, AC2, AC3, AC4; integration; CPU).
- Claim: #794 comment `8301236153` (`dispatch_id: tally-v220-r11-g01-builder-20270102-k3`).
- Integration base: `6537c1b7` (tree `21756bbb0a527bfe1937cd85d8b5036ac5a593d4`), after rebasing onto the merged B01 tsc hotfix; predecessors satisfied.
- Source/test commit (Round 2): `8eeb49f545e3d5333583dd9995cd0e01ea4d610d`, tree `2efeee54c84655a463fdc9d95f006ff52fbb1920`.
- Round 1 FAIL source/evidence retained: `01278f68`/`fb185af2` and `171d0513`/`27b6b225`; rebased pre-remediation `c01faaf4`/`dac5a241` and `3a1dae39`/`0a4ed95c`. Evidence is a separate commit under `docs/versions/v2.2.0/r11/evidence/G01/`.
- Write set: `routes/engineering.ts`, `routes/index.ts`, `routes/r11/`, `domains/catalog.ts`, `domains/official.ts`, `scripts/v220/package/stage.mjs`, `tests/v220/nodes/R11/G01/`, `docs/versions/v2.2.0/r11/evidence/G01/`. Changed source: `routes/r11/index.ts`, new `routes/r11/train-worker.ts`, new `routes/r11/train-worker-entry.ts`, `stage.mjs`, tests. `engineering.ts`/`catalog.ts`/`official.ts` unchanged; C01/E01/CI files untouched.
- Round 2 remediation:
  1. D01 fixed train no longer runs Host `spawnSync` training: `train`/`submit` use a real `Attempt` (effect `runEffect`), `executeOnce`, C01 ledger tables/helpers (`r11_device_epochs`, `r11_worker_leases`, `r11_workers`, timeline/lease log) and a fixed Host train entry/port because C01's fixed entry is fixture-only and out of G01 write set; missing worker-entry/train entry returns 503 before any ledger row; post-training/pre-delivery rechecks; unified `domain_attempts` receipt delivery persists once and does not re-write delivered.
  2. Additive `r11-g01/2` table `r11_attempts`; exact effect+attempt resolution for observe/cancel/recover/deliver/reload; legacy reconstruction only by matching request hash; old effect never targets a newer attempt.
  3. Real production Store/registerRoutes/openKnown/withCutover migration/rollback/old-program refusal and real installed-package stage/start missing-worker preflight tests (G01-16/G01-17); old program opening migrated DB is isolated `UNREGISTERED_MIGRATION`.
  4. True unknown lost observation (deleted lease) and read-only/mutating revision rules tests (G01-14/G01-15).
  5. E01 GET projections include READ_ONLY compare and per-direction quality/failure-rate/cost table; read grants can call read-only POST allowlist (`preflight`, `evalReview`, `evalRecompute`, `evalReevaluate`, `reload`, `chatContinue`, `chatList`) while all mutations require write.
  6. Removed P3 complete-state branch, threaded/validated timeZone, atomic TaskPort receipt + consumed chat state transaction, cleaned unused imports.
- Scope limits: temporary Host/SQLite and CPU fixtures only; no GPU, private corpus/weights/secrets, sealed Test, production deployment, merge or release. Independent re-review and Woodpecker remain NOT_RUN and are not self-signed. R11 180s wrapper timeout belongs to the mainline C01 performance fix; E01 study-bridge/CI cleanup remains out of G01 write set.
- Evidence: G01 19/19 (source-only 19/19), E01 24/24, R10 verify 36/36 + host/contracts tsc 0, A02 38/38, Web 192/192 + build, runtime gate ok, stage/smoke 991 files, production e2e PASS.
