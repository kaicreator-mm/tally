# R11-C01 Implementation Evidence (remediation r2)

- Issue/Claim: #790 / comment `8297580167`.
- Base: `796109fbe8d65eca8878c380c81cccf7c06eba9b` / tree `fa06378dcac8e41396494f5b4140bbe2fc0ef622`.
- Previous source/evidence (historical, retained): `f934cf59b46602a96b743f012feb32a508dbda01` / tree `5f0c1f92200d2ea593307fd79a4425923ebe1911`; evidence `727682c31e98e512a4cbb2d276d800a1b2af1ac6` / tree `7a2d1c74ca3f85cc987701003d096788dbac6fec`.
- Current source/test SHA: `832bfa7b93ed022c0dc13c439a229708fa082cd9` / tree `4cba02cdd5ed1a167196338a231388c321d21e1f`.
- ADS: 4.18.0 `2c395c55569fe2edf3f4135f12d3d069e526d0b7`; F1 bounded implementation. Predecessor R11-A01 `c85825ecb01c5066484db2241b60354534ca3921` merged at base.

## Remediation summary

Independent review FAIL (P1-1, P1-2, P2) and Woodpecker #1174 FAIL were addressed together inside the authorized write set; mapping in `REVIEW_REMEDIATION.md` and retained failure log in `ci-1174-failure.txt`.

- P1-1: Host SQLite identity is authoritative; disk identity drift is logged, never overwrites DB or redirects cancel; cancel/tree/confirmExit use DB-bound identity with OS birth verification and real controlled-tree kill.
- P1-2: launch receipts and reconciliation exits cover domain/no-worker, submitted/no-launch and exit-before-identity windows; failed attempts release lease/device and `nextAttempt` advances.
- P2: mandatory outcome epoch; real OS process tree/orphan checks and kill tree; accepted waiting/running statuses without unknown/409; File NOT_DIRECTORY 409; authorize hook; missing-lease guard; real RunSpec budget binding; fault counterexamples C01-08..C01-13.
- CI #1174: root cause was source-only CI missing `apps/tally-host` deps while C01 imported host storage at module load. Fixed with lazy catalog, type-only storage imports, and `test-store.mjs` node:sqlite fallback when SDK absent; no CI/script/lock changes.

## Validation

| Check | Exit | Discovered | Pass | Fail | Skip |
|---|---:|---:|---:|---:|---:|
| `node --experimental-strip-types --test "tests/v220/nodes/R11/C01/*.test.mjs"` | 0 | 13 | 13 | 0 | 0 |
| `node scripts/v220/verify.mjs --task R11` | 0 | 37 | 37 | 0 | 0 |
| Web suite inside R11 target | 0 | 184 | 184 | 0 | 0 |
| Production Web build | 0 | N/A | PASS | 0 | N/A |
| `node scripts/v220/verify.mjs --ci` | 0 | all runnable | PASS | 0 | N/A (host/business NOT_RUN NEEDS_PRIVATE_SDK as designed) |
| Linux clean copy without host node_modules: `node scripts/v220/verify.mjs --task R11 --source` | 0 | 37 | 37 | 0 | 0 |
| `node scripts/v220/verify.mjs --task R10` | 0 | 36 | 36 | 0 | 0 |
| `apps/tally-host` typecheck (`tsc --noEmit`) | 0 | N/A | PASS | 0 | N/A |
| `packages/tally-contracts` typecheck | 0 | N/A | PASS | 0 | N/A |
| `node scripts/v220/verify.mjs --task A02` | 0 | 38 | 38 | 0 | 0 |
| `node scripts/v220/runtime-gate.mjs` | 0 | N/A | `ok=true, findings=[]` | 0 | N/A |
| `git diff --check` | 0 | N/A | PASS | 0 | N/A |

Runtime: Node 24.21.0, npm 11.19.0, pnpm 10.34.5, Windows 10.0.26300 x64; Linux container Node 24.21.0 without Host SDK. Dependencies installed with pnpm offline; no manifest/lock changes; generated pnpm lockfiles removed. Linux validation excluded Host node_modules exactly as CI sparse checkout does.

## Evidence

- `fault-timeline.json`, `lease-log.json`, `process-checks.json`: all 13 scenario timelines, leases/lease events, checkpoints/consumption, workers/launches/PIDs/trees/orphans.
- `ci-1174-failure.txt`, `REVIEW_REMEDIATION.md`: retained failures and remediation mapping.
- `execution-pack/`: JIT six-file pack.
- `results.json`: machine-readable results; `SHA256SUMS`: evidence digests.

## Scope and limitations

CPU fixture and temporary SQLite only; real OS process tree is implemented for Linux /proc and Windows CIM. The fixture worker spawns at most one controlled child for tree/orphan tests. Cross-host arbitration and GPU/training remain outside this task. Independent review and exact-SHA Woodpecker re-run remain pending; this report does not self-sign independent acceptance or Release PASS.

TASK_LEARNING: In source-only CI, tests must not assume Host-private dependencies; keep pure state modules SDK-free and provide a real built-in SQLite fallback rather than skipping. Persist launch receipts before identity so crash windows can reconcile; never let disk identity override Host SQLite; use OS process tree plus birth checks for cancel/orphan safety and treat zombies as exited.
