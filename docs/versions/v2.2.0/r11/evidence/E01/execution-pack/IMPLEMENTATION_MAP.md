# R11-E01 Implementation Map

| Path | Responsibility |
|---|---|
| `packages/tally-translation-business/src/r11/index.ts` | Per-direction paired tables, NFC term gaps, failure-rate denominators and direction verdicts; frozen sample order; no automatic promotion |
| `packages/tally-research-business/src/r11/index.ts` | Reuses R10 `register`/`report`; seals per-arm outputs, metrics and environment; `FULL_CPU_REPLAY` recompute with required raw input; `READ_ONLY` review with no full-recompute claim; D2 re-evaluation pinned to the same actual candidate; retention side and difference digest |
| `apps/tally-host/src/specialization/r11/eval/index.ts` | Host-private evaluation vault keyed by record digest; seal/review/recompute/reevaluate operations; unknown record and missing input fail closed |
| `tests/v220/nodes/R11/E01/fixtures.mjs` | Synthetic bilingual zh-my/my-zh DEV and RETENTION fixtures; no private corpus, weights or sealed Test |
| `tests/v220/nodes/R11/E01/eval.test.mjs` | 14 tests: freeze/recompute/read-only, tamper non-winning arm/retention/order/winner/protocol, missing arm, regression, missing terms, budget inequality, tie, failed denominator, D2 candidate pin |
| `tests/v220/nodes/R11/E01/translation.test.mjs` | 3 tests: ordered per-direction pair tables, NFC/empty/failed term checks, missing rows and unequal budget |
| `tests/v220/nodes/R11/E01/vault.test.mjs` | 2 tests: private vault results, no raw outputs in sealed record, tamper detection, D2 candidate pin |
| `evidence/E01/paired-table.json` | Generated per-direction paired table and retention table from synthetic fixtures |
| `evidence/E01/recompute-diff.json` | Generated FULL_CPU_REPLAY vs READ_ONLY results and tamper/edge difference matrix |
| `evidence/E01/MUTATION_MATRIX.md` | Human-readable mutation and independent edge coverage matrix |

Existing R10 `study.ts`, `tally-translation-business/src/index.ts`, A01 contracts and Host routes/worker allowlists are unchanged. R11-E01 is consumed by G01 for Host wiring; no write outside the task grant.
