# R11-G01 Review Checklist (Round 3)

- [ ] Review exact source `71562c3b7e33a4ffa9e2be37df9cb0dfe241fc42`, tree `ef30efe8b965c29012884b7329fce526c03ad974`, base `70c18c7b71421886c8682282ff0f027d9bfdb390` (C01-merged), not the evidence commit; retain Round 1 and Round 2 FAILs in `REVIEW_HISTORY.md`.
- [ ] Confirm all source/test changes stay inside G01 write set; C01/E01/F01/`study-bridge.ts`/CI/locks untouched; C01 merged baseline changes not modified.
- [ ] P1-01: runtime entry preflight/startSubmit/executeOnce-preflight covers train-worker-entry, worker-entry, Python trainEntry, reloadEntry and stage runtime closure; missing returns 503 before ledger/mkdir; real staged package missing both entries (G01-17) and missing overrides (G01-21).
- [ ] P1-02: fixed-train payload only in private request file (0700/0600, atomic/exclusive, path/binding validation); launch/run argv only root+effect; sampled argv contains no raw/base64url corpus; large >32767 payload/25k plan-valid/recovery/forged request tests (G01-19/20/22/23).
- [ ] P2-01: readText controlled on non-files; launch lost/exit12 adopts alive OS-verified disk identity, converges bound result only after real tree exit, releases lease; live unknown no-preempt; tampered results never complete; cancel/recover (G01-24..27).
- [ ] P2-02: admissionFile/fit_file/projectDir/reviewFile closed and contained with realpath; escape requests 422 zero intakes/SourceLock; valid dir-pool still READY (G01-28).
- [ ] P2-03: concurrent same-revision same-plan idempotent, different-plan busy device 409, never 500/double dispatch on both test Store and production SDK Store (G01-29/30/36/37).
- [ ] P3: production e2e/chat atomicity checked-in (G01-35); preflight external/work-dir (G01-34); recover no-op no bump (G01-14); grant incarnation silent revoke/regrant (G01-31) with SDK trigger limitation documented; reload resultDigest binding (G01-32); legacy multi-checkpoint (G01-33); changedPaths complete.
- [ ] Re-run G01 38/38, E01 24/24, C01 22/22, D01 11/11, Host/contracts tsc 0, stage/smoke 991 pin 412be18a, task-check green.
- [ ] Confirm R11 combined source/--ci timeout is recorded with C01-merged baseline context (script fixed 180s outside G01 write set; D01 transient Windows PermissionError noted) and independent re-review/Woodpecker/merge remain NOT_RUN.
