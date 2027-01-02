# R11-D01 JIT Execution Contract

- Integration base: `796109fbe8d65eca8878c380c81cccf7c06eba9b`, tree `fa06378dcac8e41396494f5b4140bbe2fc0ef622` (version/v2.2.0 with R11-A01 merged via PR #801).
- Source/test commit: `3df15295352e1a46ee041246480b99c572472932`, tree `8098686a90e0058ad5a09f8d11a2c95dbd99b578`.
- Claim: #791 comment `8297580842`, operator `zcode:tally-r11-d01-builder-k3`, predecessor R11-A01 is merged.
- Implement only inside `packages/tally-model-business/src/r11/`, `apps/tally-host/src/specialization/r11/train/`, `tests/v220/nodes/R11/D01/`; evidence is a separate commit under this directory.
- Reuse the existing fixed training entry `apps/tally-host/src/specialization/worker.py` (`cpu-fit` / `score-dev`) and `model_cpu.py`. Do not rewrite the training framework, touch R10 paths, or change A01 contracts or lockfiles.
- Map tokenizer (`unicode-char-v1`), low-rank residual adapter (`low-rank-residual`, rank 1-4), precision (FP32 only), frozen FIT sampling order (recipe digest + ordered IDs), and checkpoint save/load to the fixed worker.
- Use only the micro CPU fixture with synthetic rows. Implement atomic checkpoint publication, resume from the next step after a completed step, rejection of seed/recipe/base/tokenizer/optimizer/shard/manifest drift or corruption, and independent-process reload with comparable translations.
- No GPU, real Hy-MT3 1.8B weights, private corpus, sealed Test, production project, deployment or installation access is authorized by this pack.
- Completion requires the focused Node 24 tests, R11 full verification, R10/A02 regression, typecheck and runtime gate evidence, followed by independent exact-SHA review and applicable Woodpecker results. A local PASS is not independent V01/Z01 acceptance, GPU recovery, model quality or Release PASS.
