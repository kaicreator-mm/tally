# R11-D01 Implementation Map

| Path | Responsibility |
|---|---|
| `packages/tally-model-business/src/r11/index.ts` | `FIXED_CPU_BACKEND` identity and `createFixedTrainingRequest`: maps the locked RunSpec/recipe/FIT-batch to the fixed worker request, checks recipe digest, pins base/tokenizer/adapter/precision, freezes sampling order by ordered FIT IDs, validates FIT/DEV/RETENTION direction consistency and supervised token bounds; Python recomputes runLock before dispatch |
| `apps/tally-host/src/specialization/r11/train/fixed.py` | RunSpec runLock validation, fixed worker request dispatch through `worker.process("cpu-fit", ...)`, atomic checkpoint directory (`weights-0.json`, `weights-1.json`, `state.json`, `optimizer.json`, `scheduler.json`, `rng.json`, `checkpoint.json`), A01 Checkpoint manifest/pins, resume validation and rejection, backend receipt |
| `apps/tally-host/src/specialization/r11/train/entry.py` | JSON stdin/stdout isolated Python entry (`python -I -B`) for `train` |
| `apps/tally-host/src/specialization/r11/train/reload.py` | Separate-process `score-dev` reload via `worker.process`, deterministic fixture decoding from the saved adapter alphabet/weights, returns comparable translations, score, model digest, base/tokenizer receipt |
| `tests/v220/nodes/R11/D01/fixture.mjs` | Synthetic two-row FIT / one-row DEV micro fixture, RunSpec construction with exact model_cpu code digest, isolated Python execution helpers |
| `tests/v220/nodes/R11/D01/mapping.test.mjs` | Mapping positives and negative precision/base/tokenizer/adapter/batch/recipe/sampling-order drift |
| `tests/v220/nodes/R11/D01/training.test.mjs` | Pause at completed step 3, resume from step 4 to total 6, continuous/resumed equality, seed/recipe/base/tokenizer/fit/DEV/optimizer/scheduler/RNG/shard/manifest/reuse refusal, independent reload comparison and tamper refusal, backend/checkpoint receipt checks |
| `mapping-receipt.json` | Generated backend, recipe, RunSpec lock, mapped parameter and negative mapping receipt |
| `resume-reload-receipt.json` | Generated pause/continuous/resume digests and losses, independent reload translations/score, negative exit receipt |

## Parameter and checkpoint mapping

| Concern | Source of truth | Mapping to fixed worker |
|---|---|---|
| Base | RunSpec `base.id` | Must equal `copy-prior-v1`; passed as `spec.base`; bound in RunLock and worker lock |
| Tokenizer | RunSpec `tokenizer.id` | Must equal `unicode-char-v1`; passed as `spec.tokenizer`; alphabet saved in adapter/checkpoint and used by reload |
| LoRA | RunSpec `adapter.id` + recipe `rank` | Must be `low-rank-residual`; rank 1-4 passed as `spec.rank`; weights split into two matrix shards |
| Precision | RunSpec `precision` | Must be `FP32`; recorded in receipt; no GPU or BF16/FP16 path |
| Sampling order | recipe `samplingOrder` + FIT row order | Recipe digest binds the ordered IDs; mapper and adapter require exact order; checkpoint envelope and `samplingCursor` bind `sha256(ids)` |
| Checkpoint | RunSpec `runLock` + fixed worker paused state | A01 Checkpoint contract with optimizer/scheduler/RNG pins, three ordered shards with SHA-256/size, manifest digest; published by temp-dir rename; resume replays only from `globalStep = stepBudget // 2` after validating all pins and fixed worker pin/lock |

`worker.py` and `model_cpu.py` remain unchanged and read-only inputs; `fixed.py` calls `worker.process` rather than duplicating SGD, logits, loss or selection logic. `reload.py` only calls `worker.process("score-dev", ...)` for scoring and uses `model_cpu.logits` for deterministic greedy fixture output.
