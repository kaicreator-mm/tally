# R11-C01 JIT Execution Contract

- Task: #790 R11-C01 持久 Worker 与设备互斥 (AC2, CPU).
- Integration base: `796109fbe8d65eca8878c380c81cccf7c06eba9b`, tree `fa06378dcac8e41396494f5b4140bbe2fc0ef622`.
- Source/test commit: `f934cf59b46602a96b743f012feb32a508dbda01`, tree `5f0c1f92200d2ea593307fd79a4425923ebe1911`.
- Claim: #790 comment `8297580167`; predecessor R11-A01 source `c85825ecb01c5066484db2241b60354534ca3921` merged at base.
- Write set: `apps/tally-host/src/domains/state.ts`, `apps/tally-host/src/domains/r11/`, `apps/tally-host/src/specialization/r11/worker/`, `tests/v220/nodes/R11/C01/`, and this evidence directory.
- Implement WorkerPort `submit`/`run`/`observe`/`identity`/`cancel`/`checkpoint`/`confirmExit`/`tree` over an append-only Host ledger and detached fixed worker entry. Reuse `executeOnce`, `nextAttempt`, `checkpointBinding`, `cancelObserved` and the existing r8 File/Executor elements.
- Physical-device exclusivity is keyed by device UUID/name, monotonic fencing epoch, active worker row and lease. Lost response or Host restart observes the durable worker before any new attempt; expiry records reconciliation only and never preempts; external occupancy is a Host preflight refusal with no identity file.
- Identity is checked by exact stored PID/birth plus live OS process birth for cancel/tree; old epoch cannot write terminal receipt (Host rejects mismatched outcome epoch). Cancel kills only the exact verified root process and waits for exit; only confirmed exit releases the lease and permits `nextAttempt` to advance.
- Checkpoint resume requires confirmed source failure, matching checkpoint binding/runLock, and a single consumption row; resumed attempts start from committed globalStep.
- No GPU, training, private corpus, sealed Test, production project or deployment access is authorized. The worker is a CPU fixture; OS identity checks cover Windows and Linux.
- Completion requires focused C01 7/7, full R11 31/31 + Web 184/184 + build, R10 36/36 + typechecks, A02 38/38, runtime gate, independent exact-SHA review and applicable Woodpecker evidence. Local PASS is not V01/Z01 acceptance or Release PASS.
