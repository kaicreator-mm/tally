# R11-D01 Review Checklist (Revision 2 — P2/P3 Remediation)

- [ ] Review exact remediation source/test `1f11227e3a0b15a3334d08321bee2a3343f85279` (tree `5cc2f195e910d97f3e363d72c199535320858b03`), not a later evidence SHA; confirm it builds on the reviewed source `3df15295352e1a46ee041246480b99c572472932` (tree `8098686a90e0058ad5a09f8d11a2c95dbd99b578`).
- [ ] Confirm all product writes are inside the D01 grants: `packages/tally-model-business/src/r11/`, `apps/tally-host/src/specialization/r11/train/`, `tests/v220/nodes/R11/D01/`; evidence is a separate commit under `docs/versions/v2.2.0/r11/evidence/D01/`.
- [ ] Confirm `packages/tally-contracts/src/r11/`, A01 locks/DTOs, `apps/tally-host/src/specialization/worker.py`, `model_cpu.py`, R10 paths and all lockfiles are unchanged.
- [ ] Confirm original review P2/P3 findings are retained in `REVIEW_HISTORY.md` and not rewritten.
- [ ] Check P2 convergence: `createFixedTrainingRequest` returns the exact `entry.py` stdin request (`action`, `run`, `recipe`, `fit`, `spec`, `inputs`, `samplingOrder`, `precision`, `adapter`, `workDir`, optional `pause`/`resume`), validates `parseRunSpec`/`runLock`/fixed `codeDigest`, and Python `mapped_request` consumes the mapped spec instead of reconstructing from RunSpec.
- [ ] Check tampered `runLock`, tampered `codeDigest`, unknown/extra RunSpec fields and wrong options are refused by the TS mapper; tampered TS output fed to `entry.py` is refused without writing `result.json`.
- [ ] Check P3 completion state: completed `nextStep = actual steps + 1` (7 for 6 steps), paused `nextStep = step + 1` (4), `actualSteps` comes from worker `lock.recipe.steps` (complete) / `step` (paused), and `completedSteps` is derived from that worker report.
- [ ] Re-run `node --experimental-strip-types --test "tests/v220/nodes/R11/D01/*.test.mjs"` under Node 24 (expect 11/11, no skip).
- [ ] Re-run `node scripts/v220/verify.mjs --task R11` and `--task R10`; verify R11 35 (A01 24 + D01 11), R10 36, Web 184 and build/typecheck results separately; run `--ci` generic source checks and typecheck with `--typeRoots apps/tally-host/node_modules/@types --types node`.
- [ ] Check no training logic was rewritten: `fixed.py` dispatches through `worker.process("cpu-fit", ...)` and `reload.py` through `worker.process("score-dev", ...)`; only validation/checkpoint/IO mapping is new.
- [ ] Check pause happens after completed step 3 (`globalStep`), resume starts at step 4, total `actualSteps` is 6, completed steps 1-6, and continuous/resumed adapter/E1/E2/lock/pin match.
- [ ] Check resume rejects different seed, recipe id/rank/digest, base, tokenizer, fit content/order, DEV provenance, tampered runLock/codeDigest, missing/corrupt optimizer/scheduler/RNG, missing manifest, missing/corrupted shards, and checkpoint reuse; rejected resume writes no result.json.
- [ ] Check checkpoint manifest binds runLock/effect/globalStep/samplingCursor/optimizer/scheduler/rng/ordered shards with SHA-256 and byte sizes, is published atomically, and matches A01 `parseCheckpoint`.
- [ ] Check independent-process reload returns comparable translations, loss, model digest and base/tokenizer/adapter receipt for continuous vs resumed models and rejects tampered adapter/mismatched DEV.
- [ ] Confirm evidence contains no weights, private corpus, credentials or local absolute paths; synthetic fixture translations only.
- [ ] Confirm Draft PR #802 is not self-reviewed, not merged and not signed for Release; record follow-up independent findings and exact-SHA Woodpecker status separately.
