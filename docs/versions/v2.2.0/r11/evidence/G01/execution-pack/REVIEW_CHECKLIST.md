# R11-G01 Review Checklist (Round 2)

- [ ] Review exact source `8eeb49f545e3d5333583dd9995cd0e01ea4d610d`, tree `2efeee54c84655a463fdc9d95f006ff52fbb1920`, base `6537c1b7`, not this evidence commit; retain Round 1 FAIL in `REVIEW_HISTORY.md`.
- [ ] Confirm all source/test changes stay inside G01 write set; C01/E01/CI/study-bridge and lockfiles untouched; old cpu-fit/score-dev path unchanged.
- [ ] Finding 1: D01 train uses durable worker port with `executeOnce`/effect `runEffect`/C01 lease/domain_attempts/r11_workers tables and fixed Host train entry; no Host spawnSync training; missing worker-entry/train entry rejected with 503 before ledger; observe/deliver rechecks; deliver uses unified receipt once and does not repeat delivered.
- [ ] Finding 2: `r11-g01/2` `r11_attempts`; observe/cancel/recover/deliver/reload resolve exact effect+attempt; mismatch 409; old effect cannot touch newer attempt (G01-13).
- [ ] Finding 3: G01-16 real production Store/createNew/openKnown/withCutover/registerRoutes migration/rollback/old-program `UNREGISTERED_MIGRATION` + additive /1->/2; G01-17 real stage 991 files, delete worker-entry, original pin `UNVERIFIED_PACKAGE`, consistent manifest start preflight/submit 503 with 0 ledger rows.
- [ ] Finding 4: G01-14 true unknown deleted-lease observation; G01-15 read-only keeps revision, mutating bumps once and returns stored revision; idempotent repeats keep revision.
- [ ] Finding 5: E01 GET evaluations includes READ_ONLY compare + per-direction quality/failureRate/cost table; read grant can POST read-only allowlist; mutations 403.
- [ ] Finding 6: P3 complete-state branch removed; timeZone validated/threaded; TaskPort receipt + consumed chat state atomic (G01-18); unused imports removed.
- [ ] Re-run G01 19/19, source-only 19/19, R10 verify 36/36 + host/contracts tsc 0, A02 38/38, E01 24/24, Web 192/192 + build, runtime gate, stage/smoke 991 files, production e2e.
- [ ] Confirm R11 full source wrapper timeout is recorded as TIMEOUT (mainline C01 performance fix, out of G01 write set); E01 sparse cleanup gap recorded; independent re-review/Woodpecker/merge NOT_RUN and not self-signed.
