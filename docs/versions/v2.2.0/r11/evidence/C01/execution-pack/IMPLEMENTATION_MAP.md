# R11-C01 Implementation Map

| Path | Responsibility |
|---|---|
| `apps/tally-host/src/domains/state.ts` | Existing `executeOnce` remains the sole attempt transition; adds optional Host preflight before a new attempt is recorded and validates optional lease epoch on observations. |
| `apps/tally-host/src/domains/r11/worker.ts` | Additive `r11-worker/1` migration: device epochs, worker leases, worker rows with active-device unique index, Host timeline, lease log, checkpoints and one-time checkpoint consumption; transactional mark complete/failed and lease expiry helpers. |
| `apps/tally-host/src/domains/r11/recovery.ts` | Recovery re-observes the durable effect through `executeOnce`; `confirmWorkerFailure` releases the old epoch only after `confirmExit` confirms exit. |
| `apps/tally-host/src/specialization/r11/worker/index.ts` | Persistent `WorkerPort`: device-scoped lease and monotonic epoch, Host preflight for external occupancy, detached fixed-entry launch via r8 Executor, File-element reads, identity token validation, OS birth check for cancel/tree, exit confirmation and tree projection. |
| `apps/tally-host/src/specialization/r11/worker/worker-entry.ts` | Fixed Host-owned entry: launcher mode starts one detached run process; run mode writes worker-owned identity/events/checkpoint/result atomically, holds after checkpoint when requested, and resumes only from a validated checkpoint. |
| `tests/v220/nodes/R11/C01/` | Seven acceptance tests covering reconnect, contention, expiry/external, identity/fencing cancel, stale writeback, checkpoint consumption and CPU parallelism; optional evidence snapshots; killable Host child fixture. |
| `fault-timeline.json` | Observed Host timeline events for every acceptance scenario. |
| `lease-log.json` | Observed leases, ACQUIRE/EXPIRE/RELEASE logs, checkpoint rows and consumption rows. |
| `process-checks.json` | Worker/attempt rows, identity file counts, PIDs and tree/orphan/external checks. |

`worker-entry.ts` is dispatched only by fixed absolute path under the Host source tree; its payload is a Host-built base64url request validated inside the entry. No client-selected executable, free path or shell string is accepted. Worker files remain the only worker-written run log; Host ledger rows are written only by Host transactions.
