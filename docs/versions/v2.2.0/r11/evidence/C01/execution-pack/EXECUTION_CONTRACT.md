# R11-C01 JIT Execution Contract (remediation r3)

- Task: #790 R11-C01 持久 Worker 与设备互斥 (AC2, CPU).
- Integration base: `796109fbe8d65eca8878c380c81cccf7c06eba9b`, tree `fa06378dcac8e41396494f5b4140bbe2fc0ef622`.
- Historical source/evidence commits remain in history: `f934cf59...` / `727682c3...` and `832bfa7b...` / `32de72ed...`.
- Current source/test commit: `cec5fa0c8fb65ecd7d41e90ee779b220ecb8a885`, tree `dcf881c5bcc7e7a7c836e9347cf5bbc845278d4d`.
- Claim: #790 comment `8297580167`; predecessor R11-A01 `c85825ecb01c5066484db2241b60354534ca3921` merged at base.
- Write set: `apps/tally-host/src/domains/state.ts`, `apps/tally-host/src/domains/r11/`, `apps/tally-host/src/specialization/r11/worker/`, `tests/v220/nodes/R11/C01/`, `docs/versions/v2.2.0/r11/evidence/C01/`.
- Persistent WorkerPort over Host SQLite ledger + detached fixed CPU fixture entry, dispatched through existing r8 File/Executor; reuse `executeOnce`, `nextAttempt`, `checkpointBinding`, `cancelObserved`.
- Incremental remediation now enforced: launch receipt/launcher failure never marks failed/releases until resolveLaunch+real OS tree exit is confirmed; unconfirmed stays unknown with lease; failed rows never short-circuit observe/confirmExit; recordLaunch stores real osBirthMs; launch receipt failure keeps discoverable identity; same-device second project blocked; launch table added via new migration `r11-worker/2` without changing published `r11-worker/1`; inFlight window is authorization-safe with leak test; dead branch/assertions removed.
- No GPU, training, private corpus, sealed Test, production project or deployment access. Worker is a CPU fixture; process tree uses Linux /proc and Windows CIM.
- Completion requires focused C01 16/16, fault-injection C01-14/15, full R11 40/40 + Web 184/184 + build, R10 36/36 + typechecks, A02 38/38, runtime gate, Linux no-SDK R11 source 40/40, independent exact-SHA review and Woodpecker evidence. Local PASS is not V01/Z01 acceptance or Release PASS.

## Performance remediation addendum (PR #809, retained history)

- Independent performance review of head `1bffba28c305c95565bf4b1bf4d326033d89f571` / source `2e992d73cd83df350cc24db5f747faf5cfdb937b`: FAIL `P0=0 P1=1 P2=1 P3=3`.
- Remediated source/test commit: `fa7cb0a4bd0685df40f1241fddf5bbfdfc29d9ed` / tree `9a05936a2c913f49dd9bdb7d72e890f619ab43fa` (fresh snapshots, fail-closed tree/birth validation, per-round cancel kill verification, bounded helper/fallback; C01-17..22).
- Evidence, corrected statements, raw RED/failure/retest logs and SHA256SUMS: `../performance/` (`PERFORMANCE.md`, `REMEDIATION.md`, `results.json`). Original pack content above is retained as historical rc3.
- Round-5 independent review of exact head `2e668a539866e87e4535f19620660959619f7fe5` / source `fa7cb0a4`: PASS `P0=0 P1=0 P2=0 P3=2` (two non-blocking P3s retained: test seam export without runtime guard; 250 ms capture grace can extend kill budget by ~250 ms). Receipt: `../performance/REVIEW_RECEIPT_R2.md`. Not self-signed, not merged; previous FAIL retained above.
