# R11-G01 Review Checklist

- [ ] Review exact source `01278f6811b0ab8f9f0408861f787666121e2045`, tree `fb185af2a58059fa382a368bb491c59f781e03c4`, not this evidence commit.
- [ ] Confirm all source/test changes stay inside G01 write set (`routes/index.ts`, `routes/r11/`, `stage.mjs`, `tests/v220/nodes/R11/G01/`) and evidence is a separate commit; no dependency lock change; old `engineering.ts` cpu-fit/score-dev path untouched.
- [ ] Confirm routes derive actor/grant/role only from session (`r11Routes` GET live / POST writer) and reject forged auth/path fields; GET projection and every action are filtered by project/version/grant; revoke hides all results 403; grant/access change bumps epoch so re-grant does not resurrect old chat.
- [ ] Confirm preflight has zero external effect and checks worker-entry existence before any `domain_attempts`/`r11_workers`/files; missing worker returns 503 and submit also refuses before rows; stage prechecks R11 runtime closure and staged manifest contains all 16 paths.
- [ ] Confirm G01-01 real Host SQLite flow: preflight, explicit submit, checkpoint observation, restart reconnect with single attempt/SUBMIT, cancel + OS-confirmed recover without auto-start, single-use checkpoint resume, verified idempotent delivery.
- [ ] Confirm expired revision 409 across all actions (`G01-10` plus G01-01); no side effects on stale rejection.
- [ ] Confirm lease expiry does not preempt; busy device second project 409.
- [ ] Confirm B01 intake real Python run under Host root, relative path enforcement, no raw corpus response, idempotent; D01 train/reload explicit confirm, no auto train, persisted receipts/restart; F01 TaskPort only receipts (`autoStart:false`, no dispatch_requests/domain_attempts), two cards, idempotent create/open, cross-day project/version/user/grant isolation.
- [ ] Confirm E01 vault persisted across restart, READ_ONLY vs FULL_CPU_REPLAY vs reevaluate candidate lock; cross-project 404; revoked 403.
- [ ] Confirm migration public registration (`registerMigrations` + `withCutover` include r11-worker/1,2 + r11-g01/1), additive legacy migration/rollback with old lock/output rows preserved and R10 lock valid.
- [ ] Re-run G01 11/11, source-only 11/11, E01 24/24, R10 node 36/36, A02 38/38, Web 192/192 + build, runtime gate, install stage/smoke 989 files, production e2e.
- [ ] Verify recorded baseline blocker: host strict tsc has only 3 pre-existing errors in unmodified `packages/tally-data-business/src/r11/intake.ts`; R11 full source verify wrapper timeout recorded as TIMEOUT (not PASS).
- [ ] Confirm E01 sparse `study-bridge.ts`/`.woodpecker/ci.yaml` cleanup gap recorded, not silently modified.
- [ ] Confirm independent review and Woodpecker exact-SHA remain NOT_RUN; no merge/release/self-sign.
