# R11-C01 JIT Execution Contract (remediation r2)

- Task: #790 R11-C01 持久 Worker 与设备互斥 (AC2, CPU).
- Integration base: `796109fbe8d65eca8878c380c81cccf7c06eba9b`, tree `fa06378dcac8e41396494f5b4140bbe2fc0ef622`.
- Previous source/evidence: `f934cf59b46602a96b743f012feb32a508dbda01` / `727682c31e98e512a4cbb2d276d800a1b2af1ac6` (retained in history with original failures).
- Current source/test commit: `832bfa7b93ed022c0dc13c439a229708fa082cd9`, tree `4cba02cdd5ed1a167196338a231388c321d21e1f`.
- Claim: #790 comment `8297580167`; predecessor R11-A01 `c85825ecb01c5066484db2241b60354534ca3921` merged at base.
- Write set: `apps/tally-host/src/domains/state.ts`, `apps/tally-host/src/domains/r11/`, `apps/tally-host/src/specialization/r11/worker/`, `tests/v220/nodes/R11/C01/`, `docs/versions/v2.2.0/r11/evidence/C01/`.
- Implement persistent WorkerPort over Host SQLite ledger + detached fixed CPU fixture entry, dispatched through existing r8 File/Executor. Reuse `executeOnce`, `nextAttempt`, `checkpointBinding`, `cancelObserved`.
- Remediation requirements now enforced: Host SQLite identity is authoritative (disk drift logged, never overwrites or redirects cancel, OS birth verified); crash windows and exit-before-identity reconcile to failed and free device/lease so `nextAttempt` advances; missing/mismatched outcome epoch rejected when lease epoch exists; real OS process tree/orphan inspection and kill tree for cancel/tree/confirmExit; accepted running/waiting return status without unknown/409; File NOT_DIRECTORY maps to 409; authorize hook, missing lease guard and real RunSpec budget binding; source-only CI works without Host SDK via node:sqlite fallback test store.
- No GPU, training, private corpus, sealed Test, production project or deployment access. Worker is a CPU fixture; process tree uses Linux /proc and Windows CIM.
- Completion requires focused C01 13/13, full R11 37/37 + Web 184/184 + build, R10 36/36 + typechecks, A02 38/38, CI `--ci`, runtime gate, Linux no-SDK R11 source 37/37, independent exact-SHA review and applicable Woodpecker evidence. Local PASS is not V01/Z01 acceptance or Release PASS.
