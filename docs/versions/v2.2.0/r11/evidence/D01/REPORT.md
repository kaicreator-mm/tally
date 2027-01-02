# R11-D01 Implementation Evidence

- Issue/Claim: #791 / comment `8297580842` (`zcode:tally-r11-d01-builder-k3`).
- Base: `796109fbe8d65eca8878c380c81cccf7c06eba9b` / tree `fa06378dcac8e41396494f5b4140bbe2fc0ef622` (version/v2.2.0; predecessor R11-A01 #788 merged via PR #801). Version baseline `a35bea05900323371b9c349a074d36c48d712046`.
- Source/test SHA: `3df15295352e1a46ee041246480b99c572472932` / tree `8098686a90e0058ad5a09f8d11a2c95dbd99b578` (Draft PR #802). Evidence is a separate commit under this directory.
- ADS: 4.18.0 `2c395c55569fe2edf3f4135f12d3d069e526d0b7`; F1 bounded implementation; predecessor dependency completion A01.

## Implementation

- `packages/tally-model-business/src/r11/index.ts` exports `FIXED_CPU_BACKEND` and `createFixedTrainingRequest`. The mapper accepts the locked RunSpec and binds recipe digest, base `copy-prior-v1`, tokenizer `unicode-char-v1`, adapter `low-rank-residual`, precision `FP32`, effective batch samples=1/token bound, direction consistency, unique ordered FIT IDs and frozen recipe `samplingOrder`; Python recomputes runLock and rejects drift before the worker is called.
- `apps/tally-host/src/specialization/r11/train/fixed.py` adapts RunSpec requests to the existing fixed entry `worker.py` (`cpu-fit`) and `model_cpu.py` without rewriting SGD, logits, loss or selection. Pause after the completed half-way step writes `weights-0.json`, `weights-1.json`, `state.json`, `optimizer.json`, `scheduler.json`, `rng.json` and `checkpoint.json` in a temporary directory, then publishes the checkpoint directory by rename. The A01 `Checkpoint` contract binds owner, effect, runLock, globalStep, optimizer/scheduler (scaler null), samplingCursor, RNG, ordered shards with SHA-256 and byte sizes, and manifest digest.
- Resume validates the manifest, pins, shard sizes/digests, sampling order/cursor, fixed worker paused digest and fixed worker pin/lock, then continues from `globalStep + 1` to the exact total step budget. Different seed, recipe id/rank/digest, base, tokenizer, fit content/order, DEV provenance, missing/corrupt optimizer, scheduler, RNG, manifest or shard, and checkpoint reuse are refused with no `result.json` written.
- `entry.py` is the JSON stdin/stdout isolated Python entry. `reload.py` runs in an independent process, calls `worker.process("score-dev", ...)` against the complete model view, and greedily decodes the synthetic DEV rows through `model_cpu.logits` using the saved adapter alphabet; it returns base, tokenizer, adapter, model digest, score and translations.
- `worker.py`, `model_cpu.py`, A01 contracts, R10 paths and all lockfiles are unchanged.

## Validation

| Check | Exit | Discovered | Pass | Fail | Skip |
|---|---:|---:|---:|---:|---:|
| `node --experimental-strip-types --test "tests/v220/nodes/R11/D01/*.test.mjs"` | 0 | 9 | 9 | 0 | 0 |
| `node scripts/v220/verify.mjs --task R11` | 0 | 33 (A01 24 + D01 9) | 33 | 0 | 0 |
| `node scripts/v220/verify.mjs --task R10` | 0 | 36 | 36 | 0 | 0 |
| `node --experimental-strip-types --test "tests/v220/nodes/R11/A01/*.test.mjs"` | 0 | 24 | 24 | 0 | 0 |
| `node scripts/v220/verify.mjs --ci` | 0 | 15 public groups; R11 33, A02 38 | all discovered | 0 | 0 |
| `npm --prefix apps/tally-web test` | 0 | 184 | 184 | 0 | 0 |
| `node <existing-typescript>/bin/tsc --noEmit --strict ... packages/tally-model-business/src/r11/index.ts` | 0 | N/A | PASS | 0 | N/A |
| `npm run verify:runtime` | 0 | N/A | ok=true, findings=[] | 0 | N/A |

R11 full also ran `packages/tally-contracts typecheck` (exit 0), Web 184/184 (exit 0) and Web production build (176 modules, exit 0). R10 full ran Host typecheck (exit 0) and Contracts typecheck (exit 0). Generic CI reported `CI_SOURCE_CHECKS_PASSED` across 15 public groups; private-SDK groups stayed NOT_RUN in that generic mode and R10 was run separately. Runtime: Node.js v24.21.0, npm 11.19.0, Python 3.14.6, Windows win32 10.0.26300 x64. Dependencies were installed with pnpm from the existing package locks and the pinned Domain Harness core 0.11.11 tarball (SHA-256 `5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3`, lock SHA-512 verified); no `package.json` or `package-lock.json` changed and no pnpm lockfile was committed.

## Backend, mapping and recovery receipts

- Backend version: `model_cpu.py` code digest `354bab8e79e8018ff1373584f52bc662e71e700e7877c4dcba73c87b4d860ade`; `worker.py` digest `a1732a1d89abe56002c7cd428f6c397938ff4eb98797179d7a3c5182ba434d63`; Python 3.14.6; worker actions `cpu-fit` / `score-dev`.
- RunSpec runLock `745b3a6bb2fd80c46a36375ba8c915c4054b47af1082e90e534fde769746cab1`; recipe digest `15db75fa50147b3cac14abc188ab4c72bc0fa4d7f917637baf0a611fcdfd409a` (rank 2, recovery false, samplingOrder `fit-1`,`fit-2`); sampling-order digest `064d7376751b3d75071644875b822808598bc4bf378f4d13a195a0ffc9083c6e`.
- Pause: state `paused`, `actualSteps=3`, `nextStep=4`, checkpoint `globalStep=3`, manifest `2d2ffe5df503d0d55bbf8ff6e0fe9a9bc064ed44ce5d71fb2f33898449239f23`, effect `e99a2cc38a7230a83094a59c847267f8a35a6a5b2cdd1331222e5505ed2fc197`, shards `weights-0` / `weights-1` / `state` with recorded byte sizes.
- Continuous: `resumedAt=0`, `actualSteps=6`, completed steps 1-6, pin `2759e864d5726b930a6af6fffa47f42952975fa26046aabbdeee3c72009faf72`, adapter digest `8a40b317b5f178437751dcb5fc2542224e9adbd9ba3ded5223ed892eddc54241`, DEV loss `1.6488004037677058`.
- Resumed: `resumedAt=3`, `nextStep=4`, `actualSteps=6`, completed steps 1-6; adapter, E1, E2, lock and pin match the continuous run exactly.
- Independent reload: both continuous and resumed results reload in separate processes with scope `INDEPENDENT_PROCESS_RELOAD`, identical translations `[{"id":"dev-1","text":"甲"}]`, loss `1.6488004037677058` and model digest `8a40b317b5f178437751dcb5fc2542224e9adbd9ba3ded5223ed892eddc54241`. Tampered adapter and mismatched DEV inputs exit non-zero.
- Negative recovery: seed, recipe id, recipe rank, base and tokenizer variants exit 1 and write no `result.json`; missing optimizer, missing manifest and corrupted `weights-0.json` exit 1 with optimizer/manifest/shard-or-digest diagnostics and write no `result.json`; second consumption after completion is refused with `result already exists`.

Generated receipts are in `mapping-receipt.json` and `resume-reload-receipt.json`.

## Failures and repair retained

The initial wrong-directory invocation discovered zero tests and was not counted as PASS. In the assigned worktree, the pre-implementation RED exited 1 with 0/5 passing plus the mapping file failure because `entry.py` and `r11/index.ts` were absent. The first adapter then exposed a full-digest versus cursor-prefix mismatch (2/6 passing), and the first TypeScript check retained TS2775. A partial implementation reached 6/6 before audit added worker/environment digest and recovery fields, reload identity fields and three further tests. Dependency/toolchain setup failures and the first root-relative SHA256SUMS invocation from the wrong directory are also retained. Final local tuple is 9/9. Details are in `execution-pack/FAILURE_MATRIX.yaml`; no assertion was weakened and no test was skipped.

## Scope and limitations

- This is a micro CPU fixture over synthetic rows, using the fixed R10 `worker.py` / `model_cpu.py` entry. It is not Hy-MT3 1.8B training, does not load real weights, and makes no model-quality or translation-quality claim.
- GPU single-card interruption/recovery (R11-I01), real bidirectional experiment (R11-I02) and Windows installed journey (R11-J01) are NOT_RUN / outside this task; there is no GPU device gap closure here.
- Independent review is not self-signed. Source pipeline [#1169](https://ci.kaicreator.com/repos/12/pipeline/1169/1) was read back as **PASS/success** on exact source `3df15295352e1a46ee041246480b99c572472932` at 2027-01-02T03:46:20Z; evidence-commit CI is read back separately. Draft PR #802 targets `version/v2.2.0` and must not be merged by the builder.
- `TASK_LEARNING`: keep the adapter layer as a strict RunSpec/checkpoint boundary over the fixed worker; bind sampling order into the recipe digest and checkpoint cursor; validate ordered shard digests/sizes plus the fixed worker pin before resume; and keep independent reload in a separate process with explicit DEV provenance. These lessons apply to G01/I01 consumers, not as proof of them.
