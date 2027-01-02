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

## Incremental independent re-review — PASS

- Reviewed remediation source `1f11227e3a0b15a3334d08321bee2a3343f85279` / tree `5cc2f195e910d97f3e363d72c199535320858b03` and evidence `c48f284c5f7933fd6d75fba380da89925d916c18` / tree `fed0edc797722d276d3d96bd871bf625d79c937c`.
- Verdict: **PASS**, P0/P1/P2 = **0/0/0**; only non-blocking P3 boundary items remain (local CPU fixture boundary and no GPU/real 1.8B quality evidence). The builder did not self-sign; this incremental review result is recorded independently of the builder.
- Original first-review PASS-with-P2/P3 findings remain retained above and in `execution-pack/FAILURE_MATRIX.yaml`; they are not erased or reassigned.

## Woodpecker #1176 canceled (diagnosis, not PASS)

- Pipeline [#1176](https://ci.kaicreator.com/repos/12/pipeline/1176/1) ran on `c48f284c5f7933fd6d75fba380da89925d916c18`: GitHub status pending/running at `2027-01-02T04:07:27Z`, then **error / "Pipeline was canceled"** at `2027-01-02T04:13:03Z`.
- Drive `Logs/woodpecker/tally/1176/failure.log` records `status: killed`, workflow `ci`, step `v220-task-source-verify` (`id=38770`) `state=killed exit=0`; output ends at `bash scripts/v220/ci-sdk-core.sh` before any test assertion output, so no failing product test is recorded.
- Local agent evidence (`woodpecker-agent-workstation`, registered agent ID 4, server `47.79.240.83:9000`) shows server connection instability before launch (`cannot connect` / agent shutdowns at 04:04:12–04:05:08Z, restarts=5) and `grpc: next(): code: Unavailable desc = error reading from server: EOF` for all runners at `2027-01-02T04:13:31Z`. This is consistent with CI control-plane/server connection loss or cancellation killing the running step, not a test assertion failure; it is recorded as **CANCELED / NOT PASS**, not as a pass.
- A fresh Woodpecker pipeline is triggered by this evidence commit on the new HEAD and is read back separately from the exact commit; #1169, #1171 and #1173 remain prior exact-commit successes.

## Current state

- Incremental independent re-review of `1f11227e` is **PASS** (P0/P1/P2=0; non-blocking P3 boundary retained); builder does not self-sign Release/V01/Z01.
- Prior Woodpecker pipelines: #1169 success on old source `3df15295`; #1171 and #1173 success on prior evidence commits; #1176 canceled on `c48f284c` (diagnosed above, not PASS). New evidence-commit pipeline is read back separately.
- Draft PR #802 remains Draft, open, not merged; no Release or V01/Z01 sign-off is claimed.
