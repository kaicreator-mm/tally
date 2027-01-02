# R11-D01 Independent Review History

## First independent review — PASS with mandatory P2 remediation

- Scope: D01 source/test `3df15295352e1a46ee041246480b99c572472932` / tree `8098686a90e0058ad5a09f8d11a2c95dbd99b578` and evidence `8d38e1b5eb8decba68d35ffedec5dcee8e4dc028` / tree `3f765150e5e2c8a51166451481622635c0a3f2b1` (Draft PR #802, base `version/v2.2.0` @ `796109fbe8d65eca8878c380c81cccf7c06eba9b`).
- Verdict: **PASS** with P2 required before acceptance; builder must not self-sign the follow-up re-review.
- Retained P2 findings:
  1. `packages/tally-model-business/src/r11/index.ts` `createFixedTrainingRequest` output could not be fed directly to `apps/tally-host/src/specialization/r11/train/entry.py` (`unsupported action`), while `fixed.py` maintained a separate RunSpec-to-worker mapping.
  2. A tampered `runLock` was still accepted by the TypeScript mapper; `parseRunSpec`/runLock/`codeDigest` validation was not converged at the TS boundary.
- Retained P3 findings:
  1. Completed-state `nextStep` was not the next step after the budget (should be `budget + 1` or null), and `actualSteps` was copied from the request budget instead of the actual worker report.
  2. Test gaps: no integration counterexample feeding TS output directly into `entry.py`, no tampered-`runLock`/`parseRunSpec`/`codeDigest` coverage, and no assertions for completed `nextStep`, worker-reported `actualSteps`, or reload base/tokenizer/adapter receipt fields.

## Builder remediation — `1f11227e`

- Source/test commit: `1f11227e3a0b15a3334d08321bee2a3343f85279` / tree `5cc2f195e910d97f3e363d72c199535320858b03`, built on the reviewed base without touching contracts, worker, model_cpu, R10 paths or lockfiles.
- TS `createFixedTrainingRequest` now returns the exact `entry.py` request contract (`action`, parsed `run`, `recipe`, `fit`, `spec`, `inputs`, `samplingOrder`, `precision`, `adapter`, `workDir`, optional `pause`/`resume`), calls `parseRunSpec` and validates `runLock`, `FIXED_CPU_CODE_DIGEST`, recipe digest, fixed backend fields and request options.
- Python `fixed.py` `mapped_request` consumes the TS-mapped `spec`/`inputs`/`samplingOrder`/`precision`/`adapter` instead of reconstructing a separate mapping, and validates full RunSpec/runLock/codeDigest plus consistency with `run`/`recipe`/`fit` before dispatch.
- Completed results report `nextStep = actual steps + 1` and take `actualSteps` from the worker report (`lock.recipe.steps` complete; `step` paused); paused results keep `nextStep = committed step + 1`.
- Tests expanded from 9 to 11, including direct TS-output-to-`entry.py` integration positives and tampered-output negatives (`runLock`, `codeDigest`, base, tokenizer, adapter, precision, spec steps, sampling order, inputs, workDir), `parseRunSpec`/option checks, completed `nextStep`/`actualSteps`, and reload receipt fields.
- Re-run at remediation source: D01 11/11, R11 full 35/35 + Web 184/184 + build, R10 36/36 + typechecks, A02 38/38, generic CI 15 groups PASS, TypeScript/Python syntax/runtime gate/plan/task-check PASS.

## Current state

- Follow-up independent review of `1f11227e` is **PENDING**; the builder does not self-sign. Original PASS-with-P2/P3 findings above remain part of the record and are not moved to the remediation commit.
- Prior Woodpecker pipelines: #1169 success on old source `3df15295`; #1171 and #1173 success on prior evidence commits. Remediation source/evidence pipeline results are read back separately from exact commits.
- Draft PR #802 remains Draft, open, not merged; no Release or V01/Z01 sign-off is claimed.
