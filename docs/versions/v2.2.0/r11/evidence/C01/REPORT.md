# R11-C01 Implementation Evidence

- Issue/Claim: #790 / comment `8297580167`.
- Base: `796109fbe8d65eca8878c380c81cccf7c06eba9b` / tree `fa06378dcac8e41396494f5b4140bbe2fc0ef622`.
- Source/test SHA: `f934cf59b46602a96b743f012feb32a508dbda01` / tree `5f0c1f92200d2ea593307fd79a4425923ebe1911`.
- ADS: 4.18.0 `2c395c55569fe2edf3f4135f12d3d069e526d0b7`; F1 bounded implementation. Predecessor R11-A01 `c85825ecb01c5066484db2241b60354534ca3921` was merged at base.

## Validation

| Check | Exit | Discovered | Pass | Fail | Skip |
|---|---:|---:|---:|---:|---:|
| `node --experimental-strip-types --test "tests/v220/nodes/R11/C01/*.test.mjs"` | 0 | 7 | 7 | 0 | 0 |
| `node scripts/v220/verify.mjs --task R11` | 0 | 31 | 31 | 0 | 0 |
| Web suite inside R11 target (`npm --prefix apps/tally-web test`) | 0 | 184 | 184 | 0 | 0 |
| Production Web build | 0 | N/A | PASS | 0 | N/A |
| `node scripts/v220/verify.mjs --task R10` | 0 | 36 | 36 | 0 | 0 |
| `apps/tally-host` typecheck (`tsc --noEmit -p tsconfig.json`) | 0 | N/A | PASS | 0 | N/A |
| `packages/tally-contracts` typecheck | 0 | N/A | PASS | 0 | N/A |
| `node scripts/v220/verify.mjs --task A02` | 0 | 38 | 38 | 0 | 0 |
| `node scripts/v220/runtime-gate.mjs` | 0 | N/A | `ok=true, findings=[]` | 0 | N/A |
| `git diff --check` | 0 | N/A | PASS | 0 | N/A |

Runtime: Node 24.21.0, npm 11.19.0, pnpm 10.34.5, Windows 10.0.26300 x64. Dependencies were installed with pnpm offline (host already provisioned; engineering business, contracts and web installed from the pinned vendor/local store; web used hoisted layout for its existing esbuild render gate). No manifest or lockfile changed; generated pnpm lockfiles were removed. No test was discovered in a directory and omitted from counts.

## Failures and repair

The expected initial RED (missing `specialization/r11/worker/index.ts`), the intermediate C01-06 resume timeout, the C01-01 host-child kill warning race, the R10 dependency-missing failures and the isolated-pnpm Web skip are retained in `execution-pack/FAILURE_MATRIX.yaml`. The C01-01 fixture now waits for the Host ledger write marker before killing the Host, preserving the lost-submit-response scenario without killing mid-transaction. Final green does not erase those records.

## Evidence

- `fault-timeline.json`: Host timelines for reconnect (`SUBMIT, STARTED, OBSERVE, COMPLETED, EXIT_CONFIRMED`), contention (single worker, cancel then confirmed exit), lease expiry/external occupancy (`LEASE_EXPIRED`, `EXTERNAL_OCCUPIED`), identity/fencing cancel, checkpoint consumption/resume and parallel CPU devices.
- `lease-log.json`: device epochs, ACQUIRE/EXPIRE/RELEASE lease log, checkpoint rows and single consumption row. Final leases are empty for every scenario.
- `process-checks.json`: worker and attempt rows, identity file counts, matching PID/birth across Host restart, distinct parallel PIDs, and empty tree/orphan checks after exit.
- `execution-pack/`: JIT six-file pack (`MANIFEST.yaml`, `EXECUTION_CONTRACT.md`, `TEST_MATRIX.yaml`, `FAILURE_MATRIX.yaml`, `IMPLEMENTATION_MAP.md`, `REVIEW_CHECKLIST.md`).
- `results.json`: machine-readable command results. `SHA256SUMS`: evidence digests.

## Scope and limitations

The persistent port uses Host-owned SQLite for epochs/leases/worker rows/timeline/checkpoint consumption and a detached fixed CPU fixture entry for real OS process identity, killability and Host-death survival. The worker does not spawn descendants; tree checks therefore report the verified root only and no orphans in this fixture, not an OS-wide process-tree scanner. External occupancy is supplied by the Host's `inspectExternal` port; cross-host arbitration is left to the physical-device arbiter in later integration. No GPU, real training, private corpus, sealed Test, installed Host, production project or deployment was touched. Independent review, Woodpecker exact-SHA result, V01/Z01 and Release remain NOT_RUN/pending; this report does not self-sign independent acceptance.

TASK_LEARNING: Persist the worker submit intent and lease before detached launch, make the worker identity file the durable rendezvous, and only mark terminal completion after observing result plus OS exit; bind stale fencing epochs at `executeOnce` and consume checkpoint IDs transactionally. Reconciliation on expiry must never delete the active worker row/lease because expiry alone is not proof of exit.
