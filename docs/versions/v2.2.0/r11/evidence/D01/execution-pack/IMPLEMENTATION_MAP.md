# R11-D01 Implementation Map (Revision 2)

| Path | Responsibility |
|---|---|
| `packages/tally-model-business/src/r11/index.ts` | `FIXED_CPU_BACKEND`, `FIXED_CPU_CODE_DIGEST` and `createFixedTrainingRequest`: validates `parseRunSpec` (including `runLock`), fixed `model_cpu.py` code digest, recipe digest, fixed base/tokenizer/adapter/FP32, batch and direction constraints, and returns the exact `entry.py` stdin contract (`action`, `run`, `recipe`, `fit`, mapped `spec`, `inputs`, `samplingOrder`, `precision`, `adapter`, `workDir`, optional `pause`/`resume`) |
| `apps/tally-host/src/specialization/r11/train/fixed.py` | Validates the converged request (`validate_run` exact RunSpec/runLock/key/digests; `mapped_request` validates RunSpec/runLock/codeDigest and consistency of the TS-mapped `spec`/`inputs`/`samplingOrder` with `run`/`recipe`/`fit`), dispatches unchanged through `worker.process("cpu-fit", ...)`, atomically writes/publishes the checkpoint directory (`weights-0.json`, `weights-1.json`, `state.json`, `optimizer.json`, `scheduler.json`, `rng.json`, `checkpoint.json`), validates resume pins/cursors/shards, reports paused `nextStep = step + 1` and completed `nextStep = actual steps + 1` with `actualSteps` from the worker report |
| `apps/tally-host/src/specialization/r11/train/entry.py` | JSON stdin/stdout isolated Python entry (`python -I -B`) for the converged `train` contract |
| `apps/tally-host/src/specialization/r11/train/reload.py` | Separate-process `score-dev` reload via `worker.process`, deterministic fixture decoding from the saved adapter alphabet/weights, returns base/tokenizer/adapter/score/model digest and comparable translations |
| `tests/v220/nodes/R11/D01/fixture.mjs` | Synthetic two-row FIT / one-row DEV fixture; `request()` builds the entry request through `createFixedTrainingRequest`; isolated Python execution helpers |
| `tests/v220/nodes/R11/D01/mapping.test.mjs` | Single-contract mapping positives, `parseRunSpec`/`runLock`/`codeDigest`/options rejects, precision/base/tokenizer/adapter/batch/recipe/sampling-order drift |
| `tests/v220/nodes/R11/D01/training.test.mjs` | Direct TS-output-to-`entry.py` integration (positive and tampered negatives), pause at step 3 / resume at step 4 to total 6, completed `nextStep=7` and worker-reported `actualSteps`, continuous/resumed equality, seed/recipe/base/tokenizer/fit/DEV/runLock/codeDigest/optimizer/scheduler/RNG/shard/manifest/reuse refusals, independent reload comparison/tamper refusal, checkpoint/backend receipt |
| `mapping-receipt.json` | Generated backend, recipe, RunSpec lock, converged contract keys/fields and negative mapping receipt |
| `resume-reload-receipt.json` | Generated pause/continuous/resume digests, `nextStep`/worker-reported steps and losses, independent reload receipt, negative exit receipt |
| `REVIEW_HISTORY.md` | Retained independent-review PASS with P2/P3 findings and remediation record |

## Parameter and checkpoint mapping

| Concern | Source of truth | Mapping to fixed worker |
|---|---|---|
| Base | RunSpec `base.id` | Must equal `copy-prior-v1`; TS emits `spec.base`; RunLock and worker lock bind it; Python verifies run and spec consistency |
| Tokenizer | RunSpec `tokenizer.id` | Must equal `unicode-char-v1`; TS emits `spec.tokenizer`; alphabet saved in adapter/checkpoint and used by reload |
| LoRA | RunSpec `adapter.id` + recipe `rank` | Must be `low-rank-residual`; rank 1-4 emitted as `spec.rank`; weights split into two matrix shards |
| Precision | RunSpec `precision` | Must be `FP32`; TS/Python validate both run and request precision; no GPU or BF16/FP16 path |
| Sampling order | recipe `samplingOrder` + FIT row order | Recipe digest binds ordered IDs; TS emits/validates exact order; Python re-validates; checkpoint envelope and `samplingCursor` bind `sha256(ids)` |
| Checkpoint | RunSpec `runLock` + fixed worker paused state | A01 Checkpoint contract with optimizer/scheduler/RNG pins, three ordered shards with SHA-256/size, manifest digest; published by temp-dir rename; resume replays only from `globalStep = stepBudget // 2` after validating all pins and fixed worker pin/lock |
| Completion state | Fixed worker result | Paused: `actualSteps = result["step"]`, `nextStep = actualSteps + 1`. Complete: `actualSteps = result["lock"]["recipe"]["steps"]` (validated against budget), `nextStep = actualSteps + 1`, `completedSteps = 1..actualSteps` |

`worker.py` and `model_cpu.py` remain unchanged and read-only inputs; `fixed.py` calls `worker.process` rather than duplicating SGD, logits, loss or selection logic. `reload.py` only calls `worker.process("score-dev", ...)` for scoring and uses `model_cpu.logits` for deterministic greedy fixture output.
