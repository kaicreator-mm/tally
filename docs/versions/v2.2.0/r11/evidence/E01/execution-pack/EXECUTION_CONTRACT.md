# R11-E01 JIT Execution Contract

- Integration base: `796109fbe8d65eca8878c380c81cccf7c06eba9b`, tree `fa06378dcac8e41396494f5b4140bbe2fc0ef622`.
- Dependency: R11-A01 (`c85825ecb01c5066484db2241b60354534ca3921`, tree `9ca09aa5bb7bdf46f4d715c9f407ba4820505d37`, merged by #801) is present in the base.
- Claim: #792 comment `8297581589` (DISPATCH_CLAIMED, branch `task/tally-i792-r11-e01-k3`, expected base `796109fb`).
- Initial source/test commit: `baf8a85ecca453d47266a920c474ae3f73d7982f`, tree `49165b635f1ffa88ba30a520a9e7951e8ac0af37`.
- CI-remediation source commit: `d7e211ae07dce49dc5802b84f4c141a936b3321b`, tree `7f8ddcca11e5e524cb06d01a5b427f100e444c02`; see `CI_REMEDIATION.md` for #1172 reproduction (missing Refs trailer and sparse omission of tally-translation-business). No CI config or out-of-grant file changed; commit trailers include `Refs: #792`. Independent review P1-1/P1-2/P1-3 and P2 remediation is recorded in `INDEPENDENT_REVIEW_REMEDIATION.md`; failed outcomes return compare null, pins reject SEALED_TEST/FIT, retention regression blocks promotion and STOPPED halts ranking.
- Implement only `packages/tally-research-business/src/r11/`, `packages/tally-translation-business/src/r11/`, `apps/tally-host/src/specialization/r11/eval/`, `tests/v220/nodes/R11/E01/`; evidence is separate under this directory.
- Reuse R10 `register`/`report` without modifying them. Freeze per-arm outputs, metrics and environment into a sealed record with digest binding. Offer `FULL_CPU_REPLAY` (raw authorized input required) and `READ_ONLY` review (never claims full recompute). D2 re-evaluation must reference the same actual candidate artifact and runLock.
- Keep failed samples in the fixed denominator with a separate failure rate. Missing arms, regressions, missing required terms, unequal budgets and ties stay independently visible; no automatic promotion.
- Reject tampering of the non-winning arm, retention set, sample order, winner label and protocol. No raw corpus, weights, credentials, sealed Test, GPU or production access is authorized by this pack.

Completion requires focused Node 24 tests, legacy contract/research regressions, TypeScript checks, independent exact-SHA review and applicable Woodpecker evidence. A local PASS is not independent V01/Z01 acceptance or Release PASS.
