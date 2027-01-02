# R11-D01 Implementation Evidence (Review Remediation)

- Issue/Claim: #791 / comment `8297580842` (`zcode:tally-r11-d01-builder-k3`).
- Base: `796109fbe8d65eca8878c380c81cccf7c06eba9b` / tree `fa06378dcac8e41396494f5b4140bbe2fc0ef622` (version/v2.2.0; predecessor R11-A01 #788 merged via PR #801). Version baseline `a35bea05900323371b9c349a074d36c48d712046`.
- Remediation source/test SHA: `1f11227e3a0b15a3334d08321bee2a3343f85279` / tree `5cc2f195e910d97f3e363d72c199535320858b03` (Draft PR #802). Previously reviewed source: `3df15295352e1a46ee041246480b99c572472932` / tree `8098686a90e0058ad5a09f8d11a2c95dbd99b578`; prior evidence: `63b26fab8e24ab42bc444ec3b16f6e5dd5b01ff6` + `8d38e1b5eb8decba68d35ffedec5dcee8e4dc028`. Evidence is a separate commit under this directory.
- ADS: 4.18.0 `2c395c55569fe2edf3f4135f12d3d069e526d0b7`; F1 bounded implementation; predecessor dependency completion A01.
- Independent review: first verdict PASS with mandatory P2 remediation and P3 findings; incremental re-review of remediation source `1f11227e` / evidence `c48f284c` returned **PASS** with P0/P1/P2 = 0/0/0 and only non-blocking P3 boundary items remaining. Original findings remain retained in `REVIEW_HISTORY.md`; the builder does not self-sign Release/V01/Z01.

## Review remediation (P2 / P3)

- **P2 single contract**: `createFixedTrainingRequest` now returns the exact JSON stdin request accepted directly by `entry.py`: `action: "train"`, validated `run` (from `parseRunSpec`), `recipe`, `fit`, mapped `spec`, `inputs`, `samplingOrder`, `precision`, `adapter`, `workDir`, and optional `pause`/`resume`. It calls `parseRunSpec`, rejects tampered/unknown RunSpec fields and `runLock` mismatch, validates `run.codeDigest` against the actual fixed `model_cpu.py` digest (`FIXED_CPU_CODE_DIGEST`), and validates request options. The Python side no longer maintains a separate RunSpec-to-spec mapping: `fixed.py` `mapped_request` consumes the TS-produced `spec`/`inputs`/`samplingOrder`/`precision`/`adapter`, validates full RunSpec/runLock/codeDigest and consistency with `run`/`recipe`/`fit`, then dispatches unchanged to `worker.process("cpu-fit", ...)`.
- **P3 completion state**: completed results report `nextStep = actual steps + 1` (7 for the 6-step fixture); paused results report `nextStep = committed step + 1` (4). `actualSteps` is taken from the worker report (`result["lock"]["recipe"]["steps"]` for complete, `result["step"]` for paused) and checked against the RunSpec budget rather than copied unconditionally from the request; `completedSteps` is derived from that worker-reported count.
- **P3 test gaps**: D01 tests increased from 9 to 11: direct TS-mapped request feeding `entry.py` (positive and tampered `runLock`/`codeDigest`/base/tokenizer/adapter/precision/spec steps/sampling order/inputs/workDir negatives), TS `parseRunSpec`/`runLock`/`codeDigest`/option validation, completed `nextStep`/`actualSteps` assertions, and reload base/tokenizer/adapter receipt assertions.

## Implementation

- `packages/tally-model-business/src/r11/index.ts` exports `FIXED_CPU_BACKEND`, `FIXED_CPU_CODE_DIGEST`, `FIXED_CPU_CODE_FILE` and `createFixedTrainingRequest`. It validates RunSpec through A01 `parseRunSpec`, fixed code digest, recipe digest, base `copy-prior-v1`, tokenizer `unicode-char-v1`, adapter `low-rank-residual`, precision `FP32`, effective batch samples=1/token bound, direction consistency, unique ordered FIT IDs and frozen recipe `samplingOrder`.
- `apps/tally-host/src/specialization/r11/train/fixed.py` validates the converged request, dispatches through existing `worker.py` (`cpu-fit`) and `model_cpu.py` without rewriting SGD, logits, loss or selection, writes a temporary checkpoint directory (`weights-0.json`, `weights-1.json`, `state.json`, `optimizer.json`, `scheduler.json`, `rng.json`, `checkpoint.json`) and publishes it by rename. The A01 Checkpoint contract binds owner, effect, runLock, globalStep, optimizer/scheduler (scaler null), samplingCursor, RNG, ordered shards with SHA-256/size and manifest digest.
- Resume validates manifest, pins, shards, sampling order/cursor, fixed worker digest/pin/lock and continues from `globalStep + 1` to the exact budget. Different seed, recipe id/rank/digest, base, tokenizer, fit content/order, DEV provenance, missing/corrupt optimizer, scheduler, RNG, manifest or shard, and checkpoint reuse are refused with no `result.json`.
- `entry.py` is the JSON stdin/stdout isolated Python entry. `reload.py` runs in an independent process, calls `worker.process("score-dev", ...)`, greedily decodes synthetic DEV rows via `model_cpu.logits` using the saved adapter alphabet, and returns base, tokenizer, adapter, model digest, score and translations.
- `worker.py`, `model_cpu.py`, A01 contracts, R10 paths and all lockfiles are unchanged.

## Validation (remediation source `1f11227e`)

| Check | Exit | Discovered | Pass | Fail | Skip |
|---|---:|---:|---:|---:|---:|
| `node --experimental-strip-types --test "tests/v220/nodes/R11/D01/*.test.mjs"` | 0 | 11 | 11 | 0 | 0 |
| `node scripts/v220/verify.mjs --task R11` | 0 | 35 (A01 24 + D01 11) | 35 | 0 | 0 |
| `node scripts/v220/verify.mjs --task R10` | 0 | 36 | 36 | 0 | 0 |
| `node --experimental-strip-types --test "tests/v220/nodes/A02/*.test.mjs"` | 0 | 38 | 38 | 0 | 0 |
| `node scripts/v220/verify.mjs --ci` | 0 | 15 public groups; R11 35, A01 39, A02 38 | all discovered | 0 | 0 |
| `npm --prefix apps/tally-web test` | 0 | 184 | 184 | 0 | 0 |
| `node apps/tally-host/node_modules/typescript/bin/tsc --noEmit --strict ... --typeRoots apps/tally-host/node_modules/@types --types node packages/tally-model-business/src/r11/index.ts` | 0 | N/A | PASS | 0 | N/A |
| `python -I -B -c "<ast.parse for each of the four D01 Python files>"` | 0 | 4 | 4 | 0 | 0 |
| `node docs/versions/v2.2.0/r11/verify.mjs && node docs/versions/v2.2.0/r11/verify-native.mjs` | 0 | 13 tasks / 17 edges / 57 paths | PASS | 0 | 0 |
| `npm run verify:runtime` | 0 | N/A | ok=true, findings=[] | 0 | N/A |
| `<workspace-tools>/task-check.sh <worktree>` | 0 | N/A | root scripts undefined and printed as skipped | 0 | N/A |

R11 full also ran `packages/tally-contracts typecheck` (exit 0), Web 184/184 (exit 0) and Web production build (176 modules, exit 0). R10 full ran Host typecheck (exit 0) and Contracts typecheck (exit 0). Runtime: Node.js v24.21.0, npm 11.19.0, Python 3.14.6, Windows win32 10.0.26300 x64. Dependencies were installed with pnpm from existing package locks and the pinned Domain Harness core 0.11.11 tarball (SHA-256 `5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3`); no `package.json`/`package-lock.json` changed and no pnpm lockfile was committed.

## Backend, mapping and recovery receipts

- Backend version: `model_cpu.py` code digest `354bab8e79e8018ff1373584f52bc662e71e700e7877c4dcba73c87b4d860ade`; `worker.py` digest `a1732a1d89abe56002c7cd428f6c397938ff4eb98797179d7a3c5182ba434d63`; Python 3.14.6; worker actions `cpu-fit` / `score-dev`.
- Converged request contract keys: `action`, `adapter`, `fit`, `inputs`, `precision`, `recipe`, `run`, `samplingOrder`, `spec`, `workDir` (plus optional `pause`/`resume`). TS mapper output is fed directly to `entry.py` in all training tests.
- RunSpec runLock `745b3a6bb2fd80c46a36375ba8c915c4054b47af1082e90e534fde769746cab1`; recipe digest `15db75fa50147b3cac14abc188ab4c72bc0fa4d7f917637baf0a611fcdfd409a`; sampling-order digest `064d7376751b3d75071644875b822808598bc4bf378f4d13a195a0ffc9083c6e`.
- Pause: state `paused`, `actualSteps=3`, `nextStep=4`, checkpoint `globalStep=3`, manifest `2d2ffe5df503d0d55bbf8ff6e0fe9a9bc064ed44ce5d71fb2f33898449239f23`, effect `e99a2cc38a7230a83094a59c847267f8a35a6a5b2cdd1331222e5505ed2fc197`, worker-reported paused step 3.
- Continuous: `resumedAt=0`, `actualSteps=6` from worker `lock.recipe.steps`, `nextStep=7`, completed steps 1-6, pin `2759e864d5726b930a6af6fffa47f42952975fa26046aabbdeee3c72009faf72`, adapter digest `8a40b317b5f178437751dcb5fc2542224e9adbd9ba3ded5223ed892eddc54241`, DEV loss `1.6488004037677058`.
- Resumed: `resumedAt=3`, `actualSteps=6` from worker report, `nextStep=7`, completed steps 1-6; adapter, E1, E2, lock and pin match the continuous run exactly.
- Independent reload: both continuous and resumed results reload with scope `INDEPENDENT_PROCESS_RELOAD`, base/tokenizer/adapter receipt, identical translations `[{"id":"dev-1","text":"甲"}]`, loss `1.6488004037677058` and model digest `8a40b317b5f178437751dcb5fc2542224e9adbd9ba3ded5223ed892eddc54241`. Tampered adapter and mismatched DEV exit non-zero.
- Negative recovery: seed, recipe id/rank, base, tokenizer, tampered runLock, tampered codeDigest, missing optimizer, missing manifest and corrupted `weights-0.json` all exit 1 and write no `result.json`; second consumption is refused with `result already exists`; TS mapper rejects tampered runLock, tampered codeDigest, extra RunSpec fields, unknown schema, missing/empty workDir and pause+resume.

Generated receipts are `mapping-receipt.json` and `resume-reload-receipt.json`.

## Failures and repair retained

The original RED/repair history is preserved in `execution-pack/FAILURE_MATRIX.yaml` (wrong-directory zero discovery, pre-implementation missing entry/index, cursor-prefix mismatch, TS2775, dependency/toolchain setup, SHA256SUMS cwd). The first independent review PASS required P2 before acceptance and listed P3 findings; these are preserved in `REVIEW_HISTORY.md` and `FAILURE_MATRIX.yaml` (`D01-REVIEW-P2`, `D01-REVIEW-P3`). Remediation source `1f11227e` converges TS-to-entry.py mapping, validates `parseRunSpec`/`runLock`/`codeDigest`, fixes completed `nextStep`/`actualSteps`, and expands tests to 11/11. No original finding was deleted or rewritten, no assertion was weakened, and no test was skipped.

## Scope and limitations

- Micro CPU fixture over synthetic rows using the fixed R10 `worker.py` / `model_cpu.py` entry. It is not Hy-MT3 1.8B training, loads no real weights and makes no model-quality or translation-quality claim.
- GPU single-card interruption/recovery (R11-I01), real bidirectional experiment (R11-I02) and Windows installed journey (R11-J01) remain NOT_RUN / outside this task.
- Independent review: initial verdict PASS with P2/P3; incremental re-review of `1f11227e` / `c48f284c` is **PASS** (P0/P1/P2=0/0/0, non-blocking P3 boundary); builder does not self-sign Release/V01/Z01.
- Woodpecker: prior pipelines #1169 (old source), #1171 and #1173 (prior evidence) were success. Pipeline #1176 on `c48f284c` was **CANCELED / killed** at `2027-01-02T04:13:03Z`: Drive `failure.log` shows `status: killed`, step `v220-task-source-verify` `state=killed exit=0`, output ending at `bash scripts/v220/ci-sdk-core.sh` with no failing test; local agent logs show server connection loss (`grpc ... EOF` at `04:13:31Z`) and earlier restarts, consistent with CI control-plane cancellation/connection loss. It is recorded as CANCELED, **not PASS**. This evidence commit triggers a fresh pipeline, read back separately from the exact new HEAD. Draft PR #802 targets `version/v2.2.0` and must not be merged by the builder.
- `TASK_LEARNING`: keep one TS-to-entry.py request contract; validate `parseRunSpec`/`runLock`/fixed `codeDigest` at the TypeScript boundary and re-verify RunSpec/mapped-spec consistency in Python; bind sampling order in recipe digest and checkpoint cursor; report completed `nextStep = actual steps + 1` from the worker-reported step count; keep independent reload with explicit DEV provenance. These lessons apply to G01/I01 consumers, not as proof of them.
