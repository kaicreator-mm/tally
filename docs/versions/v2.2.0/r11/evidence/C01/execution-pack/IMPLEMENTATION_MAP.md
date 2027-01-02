# R11-C01 Implementation Map (remediation r2)

| Path | Responsibility |
|---|---|
| `apps/tally-host/src/domains/state.ts` | Sole attempt transition `executeOnce`; lazy catalog keeps source-only tests SDK-free; guards missing lease; forces outcome leaseEpoch match when port lease epoch exists; returns `{state:'waiting'|'running',effect,leaseEpoch}` for accepted states while keeping attempt running; unknown/failed remain fail-closed 409. |
| `apps/tally-host/src/domains/r11/worker.ts` | `r11-worker/1` tables: device epochs, leases, worker rows with active-device unique index, Host timeline, lease log, checkpoints, one-time consumption, launch receipts; DB-authoritative append-once identity; reconciliation and complete/failed release helpers. |
| `apps/tally-host/src/domains/r11/recovery.ts` | `recoverWorker` re-observes through `executeOnce`; `confirmWorkerFailure` reauthorizes, reconciles no-worker-row attempts, and releases old epoch only after confirmed exit/not-started. |
| `apps/tally-host/src/specialization/r11/worker/index.ts` | Persistent WorkerPort: RunSpec budget binding, authorize hook, external-occupancy preflight, DB-authoritative identity (~disk drift logged, never overwrites/redirects), launch receipt, exit-before-identity/no-launch reconciliation, OS-verified cancel/tree/confirmExit, WAITING/RUNNING/UNKNOWN observation, File NOT_DIRECTORY 409, missing-lease guard. |
| `apps/tally-host/src/specialization/r11/worker/process-tree.ts` | Real OS process list/tree: Linux /proc pid/ppid/pgid/sid/starttime excluding zombies; Windows CIM process IDs/parents/creation times; root birth verification; members/orphans; verified kill tree; fail-closed scan errors. |
| `apps/tally-host/src/specialization/r11/worker/worker-entry.ts` | Fixed Host-owned entry: launch mode spawns one detached run process and writes launch receipt; run mode writes worker-owned identity/events/checkpoint/result; supports checkpoint hold, child-process tree fixture and exit-before-identity fixture; validates stepBudget. |
| `tests/v220/nodes/R11/C01/helpers.mjs` | Shared fixtures; prefers real Host store and falls back to node:sqlite test store when SDK absent; settle understands running/waiting; optional evidence snapshots. |
| `tests/v220/nodes/R11/C01/test-store.mjs` | Dependency-free synchronous SQLite Store fallback over Node 24 `node:sqlite` for source-only CI; real SQLite transactions and cross-process reopen. |
| `tests/v220/nodes/R11/C01/worker.test.mjs` | 13 acceptance/fault tests covering reconnect, contention, expiry/external, identity/fencing, checkpoint consumption, CPU parallel, identity tamper, crash reconciliation, authorization/lease guards, File NOT_DIRECTORY/missing epoch, RunSpec binding, real OS tree/orphans/kill tree. |
| `fault-timeline.json` / `lease-log.json` / `process-checks.json` | Observed timelines, leases/checkpoints/consumption, workers/launches/PIDs/tree/orphan data for all 13 scenarios. |
| `ci-1174-failure.txt` | Retained Woodpecker #1174 failure excerpt and root cause. |
| `REVIEW_REMEDIATION.md` | Mapping from independent review findings and CI failure to code/tests. |

Fixed entry dispatch still uses the existing r8 Executor/File elements; no client-selected executable, path or shell string is accepted. Worker files remain the only worker-written run log; Host ledger rows are written only by Host transactions.
