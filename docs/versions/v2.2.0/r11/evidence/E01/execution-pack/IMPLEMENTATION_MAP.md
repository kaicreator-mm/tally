# R11-E01 Implementation Map

| Path | Responsibility |
|---|---|
| `packages/tally-research-business/src/r11/quality.ts` | Canonical per-direction paired tables, NFC term gaps, failure-rate denominators and direction verdicts; frozen sample order; no automatic promotion. Located in the sparse-included package |
| `packages/tally-translation-business/src/r11/index.ts` | Thin re-export of the canonical quality module for the translation business subpath |
| `packages/tally-research-business/src/r11/study-bridge.ts` | Reuses R10 `register`/`report` from `study.ts`; only when the sparse checkout omits `tally-translation-business` maps study's single translation leaf to equivalent `quality.ts` exports via a scoped resolve hook; no R10 duplication |
| `packages/tally-research-business/src/r11/index.ts` | Reuses R10 `register`/`report`; seals per-arm outputs, metrics (including missingTerms), environment, DEV/RETENTION pins and candidate artifact (purpose whitelist TRAIN/DEV/CANDIDATE); `FULL_CPU_REPLAY` recompute with required raw input; deep-copied `READ_ONLY` review with no full-recompute claim; STOPPED/maxFailures and retention promo block; D2 re-evaluation locks candidate/baseline/protocol/order/budget/environment and fails closed without record/compare on drift; failed outcomes return compare null; difference digest binds candidate artifact and inputDigest |
| `apps/tally-host/src/specialization/r11/eval/index.ts` | Host-private evaluation vault keyed by record digest; seal/review/recompute/reevaluate operations; unknown record and missing input fail closed |
| `tests/v220/nodes/R11/E01/fixtures.mjs` | Synthetic bilingual zh-my/my-zh DEV and RETENTION fixtures; no private corpus, weights or sealed Test |
| `tests/v220/nodes/R11/E01/eval.test.mjs` | 19 tests: freeze/recompute/read-only + deep copy, tamper non-winning arm/retention/order/winner/protocol/candidate artifact/inputDigest, missing arm, regression, missing terms, budget inequality, tie, failed denominator with real ms/mib, STOPPED maxFailures, retention regression block, D2 full locks, pins SEALED_TEST/FIT rejection and binding, unknown fields, external record/difference pins, candidate purpose whitelist, metricDigest missingTerms |
| `tests/v220/nodes/R11/E01/translation.test.mjs` | 3 tests: ordered per-direction pair tables, NFC/empty/failed term checks with real ms/mib and quality denominator, missing rows and unequal budget |
| `tests/v220/nodes/R11/E01/vault.test.mjs` | 2 tests: private vault results and deep-copy isolation, no raw outputs in sealed record, tamper detection returning null compare, D2 candidate pin and full lock drift |
| `evidence/E01/paired-table.json` | Generated per-direction paired table and retention table from synthetic fixtures |
| `evidence/E01/recompute-diff.json` | Generated FULL_CPU_REPLAY vs READ_ONLY results and tamper/edge difference matrix |
| `evidence/E01/MUTATION_MATRIX.md` | Human-readable mutation and independent edge coverage matrix |
| `evidence/E01/CI_REMEDIATION.md` | Woodpecker #1172 reproduction and sparse/trailer remediation |
| `evidence/E01/INDEPENDENT_REVIEW_REMEDIATION.md` | Independent review P1/P2 findings, fixes and counterexamples |

Existing R10 `study.ts`, `tally-translation-business/src/index.ts`, A01 contracts and Host routes/worker allowlists are unchanged. R11-E01 is consumed by G01 for Host wiring; no write outside the task grant.
