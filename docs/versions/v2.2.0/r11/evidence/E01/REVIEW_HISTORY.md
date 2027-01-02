# R11-E01 Review History

- Local implementation and self-verification only: initial source `baf8a85ecca453d47266a920c474ae3f73d7982f`; CI-remediation source `e1e0f789531022944558a5f2b07be8aef2adb396`.
- Independent DTO/concern review: **FAIL** on PR #803 (P1-1 shallow-copy sealed review, P1-2 incomplete reevaluate locks, P1-3 differenceDigest missing candidate artifact/inputDigest, P2 findings). Remediated at `e1e0f789531022944558a5f2b07be8aef2adb396`; see `INDEPENDENT_REVIEW_REMEDIATION.md`. Independent re-review PENDING; implementer does not self-sign.
- Woodpecker exact-SHA pipeline: **#1172 FAIL** on `51377ed65b25c5827ed029ec12f77df96a972fc7`; root cause and remediation in `CI_REMEDIATION.md` (missing `Refs: #792` trailer; sparse checkout omission of `packages/tally-translation-business`). Local post-remediation `node scripts/v220/verify.mjs --ci` is `CI_SOURCE_CHECKS_PASSED` exit 0; Woodpecker rerun on the remediation evidence commit is PENDING and never inferred from local results.
- P0/P1/P2 independent findings: PENDING_REVIEW (no independent P0/P1/P2 declared here).
- Known P2 residual limitations are listed in `REPORT.md`: synthetic declared metrics without chrF++/COMET or real model; FULL_CPU_REPLAY requires authorized raw input (no-input review is READ_ONLY); Host route/worker wiring belongs to G01; independent review/Woodpecker pending.
