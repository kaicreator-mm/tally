# R11-G01 Implementation Map

| Path | Responsibility |
|---|---|
| `apps/tally-host/src/routes/r11/index.ts` | Single authorized R11 route surface (`r11Routes` GET/POST `/api/v1/engineering/r11`, `r11Route`) and additive `R11_MIGRATIONS` (`r11-g01/1`). Session-derived actor/role; rejects HTTP auth/path fields; per-project/version revision CAS; preflight worker-entry/device/external checks; explicit fixture submit/observe/cancel/recover/deliver over C01 PersistenceWorkerPort + executeOnce/confirmWorkerFailure; B01 intake rooted at Host intakeRoot; D01 plan/train/reload via fixed entries; E01 persisted vault seal/review/recompute/reevaluate; F01 persisted chat/TaskPort/daily summaries/grant epoch isolation; redacted GET projection. |
| `apps/tally-host/src/routes/index.ts` | Public registration: imports `r11Routes`/`R11_MIGRATIONS` and `r11WorkerMigrations`, appends both to `AFTER_CUTOVER_LAST` (so `registerMigrations()` and `withCutover()` include r11-worker/1,2 + r11-g01/1), adds trusted `r11?: R11HostOptions` option, mounts `r11Routes` on the Host. |
| `scripts/v220/package/stage.mjs` | Explicit `r11Required` runtime closure (worker-entry/index/process-tree, train entry/fixed/reload, intake cli/core, eval adapter, routes/r11, domains/r11 worker/recovery, model/data/research/engineering r11 modules); pre-copy `R11_RUNTIME_MISSING` and post-copy `R11_INSTALL_MISSING` checks before writing `integrity.json`. |
| `tests/v220/nodes/R11/G01/helpers.mjs` | Temporary real Host + SQLite harness using Host core migrations, extension/r11 worker/r11 g01 migrations, real session/project ports; mounts the same `r11Routes`; session login/create project/version/restart helper; optional node:sqlite fallback when SDK node_modules absent. |
| `tests/v220/nodes/R11/G01/sqlite-store.mjs` | Dependency-free synchronous SQLite Store for G01 tests (transactions, revision CAS, reopen). |
| `tests/v220/nodes/R11/G01/host-worker.test.mjs` | G01-01..03 preflight/submit/lost observe/restart/recover/checkpoint resume/deliver; lease expiry/busy device; revoke/cross-project/forged auth. |
| `tests/v220/nodes/R11/G01/train-intake.test.mjs` | G01-04 D01 fixed train/reload + no auto train; G01-05 B01 real intake root/path rejection/no corpus/idempotency. |
| `tests/v220/nodes/R11/G01/eval-chat.test.mjs` | G01-06 E01 persistent vault + scoping; G01-07 F01 chat/TaskPort persistence, two cards, idempotent create/open, no dispatch/attempts, restart, summary isolation, grant epoch re-grant invalidation, source revoke. |
| `tests/v220/nodes/R11/G01/migration-install.test.mjs` | G01-08 legacy SQLite additive migration/rollback + R10 lock validity; G01-09 public migration/stage manifest/worker-entry source contract. |
| `tests/v220/nodes/R11/G01/install-manifest.test.mjs` | G01-RED minimal missing worker-entry preflight/submit refusal before domain_attempts. |
| `tests/v220/nodes/R11/G01/stale-revision.test.mjs` | G01-10 stale revision 409 across all mutating actions with no side effects. |
| `route-contract.md` | Complete route/action/authority/error contract. |
| `install-manifest.json` | Staged manifest evidence (989 files, 16 required R11 runtime paths present, worker entries, smoke result). |
| `sqlite-restart-history.json` | Observed SQLite restart and legacy migration/rollback history. |
| `results.json` / `REPORT.md` / `TEST_LOG*.txt` / `RED_*.txt` | Executed counts, blockers, RED/retest logs and learning. |

Untouched by design: `apps/tally-host/src/routes/engineering.ts`, `domains/catalog.ts`, `domains/official.ts` (old cpu-fit/score-dev semantics unchanged), `packages/tally-research-business/src/r11/study-bridge.ts`, `.woodpecker/ci.yaml`, dependencies/lockfiles.
