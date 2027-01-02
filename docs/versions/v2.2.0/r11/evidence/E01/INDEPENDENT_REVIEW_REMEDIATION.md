# R11-E01 Independent Review FAIL Remediation

- Independent review verdict: FAIL on PR #803 (source `baf8a85e` / CI fix `e327b7c2` state).
- Remediation source commit: `e1e0f789531022944558a5f2b07be8aef2adb396` / tree `914c801d5718b76d66d4011ab1e94df97bde11c1`.
- All changes remain inside the E01 write set; no merge or self-signed acceptance.

## P1 findings resolved

| Finding | Remediation | Counterexample |
|---|---|---|
| P1-1 `vault.review`/`reviewEvaluation` shallow copies allow caller mutation of sealed data | `reviewEvaluation` returns `structuredClone` of the compare view; failed outcomes return `compare:null`; vault stores/seals clones and never exposes internal record references | `eval.test.mjs` deep-copy test and `vault.test.mjs` mutate returned compare directions/winner/order and re-read stored record unchanged |
| P1-2 `reevaluate` only locked candidate | `reevaluateEvaluation` now requires candidate artifact/runLock (else `CANDIDATE_MISMATCH`) and returns `ok:false, record:null, compare:null` on any score drift, baseline runLock, protocol/design, sample order, budget, environment or pin change | `eval.test.mjs` D2 matrix and `vault.test.mjs` drift/baseline cases |
| P1-3 `differenceDigest` omitted candidate.artifact and inputDigest | `differenceCore` binds full candidate artifact+runLock, baseline runLock, protocol/design digests, pins, inputDigest, both sides, arms, winner and incompleteReason | resealing `recordDigest` after changing candidate artifact or inputDigest fails review with `differenceDigest`; `eval.test.mjs` and `recompute-diff.json` |

## P2 findings resolved

| Finding | Remediation | Counterexample |
|---|---|---|
| maxFailures/STOPPED | Side computes total failures; when `>= design.maxFailures` status is `STOPPED`, all compare direction verdicts are `INCOMPLETE`, winner/incompleteReason `INCOMPLETE`/`STOPPED`, DEV pair facts remain | `maxFailures STOPPED` test and `recompute-diff.json` |
| Failed sample empty translation in quality denominator with real ms/mib | Failure runs accept optional real `ms`/`mib` (and empty `output`); failed row keeps status `FAILED`, quality `null` (not zero), empty-translation output digest `sha256('')`, all terms missing; `totalSamples`/`qualityDenominator` include it, `scoredSamples` and `failureRate` reported separately | failed-denominator tests in `eval.test.mjs`/`translation.test.mjs` and `recompute-diff.json` |
| RETENTION regression blocks promotion | DEV effective verdict becomes `INCOMPLETE` / `RETENTION_REGRESSION` (or `RETENTION_INCOMPLETE`) when retention verdict is `BASELINE`/`INCOMPLETE`; DEV pair facts stay `CANDIDATE` | retention regression and partial-retention tests, `recompute-diff.json` |
| SEALED_TEST/FIT purpose rejection and DEV/RETENTION pin binding | Input requires `pins.dev` (purpose `DEV`) and `pins.retention` (purpose `RETENTION`); SEALED_TEST/FIT purpose or role on pins or candidate artifact is rejected; pins are bound into inputDigest, record and differenceDigest | pin rejection/binding tests and `recompute-diff.json` |
| Failed results must not return usable winner compare | `reviewEvaluation`, `recomputeEvaluation` and `reevaluateEvaluation` return `compare:null` whenever `ok:false`; reevaluate also returns `record:null` | tamper/D2 tests assert null compare/record, `recompute-diff.json` |
| Unknown top-level fields rejected | Input, record, pins, retention, environment, budget, reference and failure-run key sets are exact; unknown fields fail closed | unknown-field assertions in `eval.test.mjs`, `recompute-diff.json` |
| metricDigest misses missingTerms | Both per-direction arm metric digests and top-level arm metric digests include ordered `missingTerms`; resealed term tampering fails review | metricDigest test in `eval.test.mjs` |

## Verification after review remediation

| Check | Result |
|---|---|
| E01 focused (full checkout) | 23/23 pass, exit 0 |
| A01 regression | 24/24 pass, exit 0 |
| A02 contracts | 38/38 pass, exit 0 |
| R10 regression | 36/36 pass, exit 0 |
| `node scripts/v220/verify.mjs --task R10` | `SOURCE_CHECKS_PASSED` |
| Sparse-checkout `verify('R11', sparseDir, node, {source:true})` | 47/47 pass, `SOURCE_CHECKS_PASSED` |
| Host / Contracts / R11 business strict TypeScript | exit 0 |
| `Refs: #792` trailer on HEAD | present |

Independent re-review and Woodpecker rerun remain PENDING; no acceptance is inferred.
