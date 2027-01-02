# R11-D01 Review Checklist

- [ ] Review exact source/test `3df15295352e1a46ee041246480b99c572472932` (tree `8098686a90e0058ad5a09f8d11a2c95dbd99b578`), not a later evidence SHA.
- [ ] Confirm all product writes are inside the D01 grants: `packages/tally-model-business/src/r11/`, `apps/tally-host/src/specialization/r11/train/`, `tests/v220/nodes/R11/D01/`; evidence is a separate commit under `docs/versions/v2.2.0/r11/evidence/D01/`.
- [ ] Confirm `packages/tally-contracts/src/r11/`, A01 locks/DTOs, `apps/tally-host/src/specialization/worker.py`, `model_cpu.py`, R10 paths and all lockfiles are unchanged.
- [ ] Re-run `node --experimental-strip-types --test "tests/v220/nodes/R11/D01/*.test.mjs"` under Node 24 (expect 9/9, no skip).
- [ ] Re-run `node scripts/v220/verify.mjs --task R11` and `--task R10`; verify R11 33 (A01 24 + D01 9), R10 36, Web 184 and build/typecheck results separately.
- [ ] Check RunSpec mapping: base `copy-prior-v1`, tokenizer `unicode-char-v1`, adapter `low-rank-residual`, FP32 only, recipe digest includes rank/recovery/ordered samplingOrder, effective batch sample=1 and token bound.
- [ ] Check no training logic was rewritten: `fixed.py` dispatches through `worker.process("cpu-fit", ...)` and `reload.py` through `worker.process("score-dev", ...)`; only checkpoint/IO mapping is new.
- [ ] Check pause happens after completed step 3 (`globalStep`), resume starts at step 4, total `actualSteps` is 6, completed steps 1-6, and continuous/resumed adapter/E1/E2/lock/pin match.
- [ ] Check resume rejects different seed, recipe id/rank/digest, base, tokenizer, fit content/order, DEV provenance, missing/corrupt optimizer/scheduler/RNG, missing manifest, missing/corrupted shards, and checkpoint reuse; rejected resume writes no result.json.
- [ ] Check checkpoint manifest binds runLock/effect/globalStep/samplingCursor/optimizer/scheduler/rng/ordered shards with SHA-256 and byte sizes, is published atomically, and matches A01 `parseCheckpoint`.
- [ ] Check independent-process reload returns comparable translations, loss and model digest for continuous vs resumed models and rejects tampered adapter/mismatched DEV.
- [ ] Confirm evidence contains no weights, private corpus, credentials or local absolute paths; synthetic fixture translations only.
- [ ] Confirm Draft PR #802 is not self-reviewed, not merged and not signed for Release; record independent findings and exact-SHA Woodpecker status separately.
