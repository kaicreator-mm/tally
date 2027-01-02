# R11-E01 Mutation and Coverage Matrix

Synthetic bilingual zh-my / my-zh fixtures; source commit `baf8a85e`. All rows are executable via `tests/v220/nodes/R11/E01/*.test.mjs`.

| Case | Mutation / input | Expected result | Evidence |
|---|---|---|---|
| Non-winning arm | Change baseline output while candidate wins, or reseal baseline arm digest | Recompute mismatch (`arms`, `dev`); sealed review mismatch (`arms` / `dev`); resealed record fails | `recompute-diff.json`, `eval.test.mjs` |
| Retention set | Change RETENTION candidate quality, retention row, or retention digest | Recompute/review difference on `retention`; retained failure denominator stays separate | `recompute-diff.json`, `eval.test.mjs` |
| Sample order | Reverse `design.samples` order, or reseal reversed `sampleOrder` | `sampleOrder` and `protocolDigest` differences; review rejects | `recompute-diff.json`, `eval.test.mjs` |
| Winner label | Set `winner=BASELINE` and reseal, or alter one direction verdict + winner | Review recomputes winner from stored directions/pairs and rejects; compare fails parse | `recompute-diff.json`, `eval.test.mjs` |
| Protocol | Change design + runs protocol coherently, or reseal `protocolDigest`, or pin a different reference protocol | `protocolDigest` / `design` difference; reference pin rejects | `recompute-diff.json`, `eval.test.mjs` |
| Missing arm | Remove one candidate run | Direction `INCOMPLETE` / `MISSING_ARM`; totalSamples keeps row count; overall `INCOMPLETE` | `recompute-diff.json`, `eval.test.mjs`, `translation.test.mjs` |
| Degradation | Lower candidate in one sample or direction | Direction `BASELINE` / `REGRESSION`; positive mean cannot hide loss; directional disagreement yields no candidate promotion; both directions degrade -> `BASELINE` | `recompute-diff.json`, `eval.test.mjs` |
| Missing terms | Candidate output omits required term | Direction `BASELINE` / `TERM_MISSING`; `termMissing` lists sample and term; NFC-normalized checks | `recompute-diff.json`, `eval.test.mjs`, `translation.test.mjs` |
| Budget inequality | Differing candidate steps or baseline tokens; run budget drift | `INCOMPLETE` / `BUDGET_MISMATCH` with A01 parseCompare valid; run drift rejected by R10 report | `recompute-diff.json`, `eval.test.mjs`, `translation.test.mjs` |
| Tie | Equal candidate and baseline quality in both directions | Direction and overall `TIE`, no promotion | `recompute-diff.json`, `eval.test.mjs` |
| Failed denominator | Replace one candidate run with failure | `failedSamples=1`, denominator unchanged 4, failure rate 0.25, empty output missing terms, `FAILED_SAMPLE`; baseline failure -> `INCOMPLETE` / `FAILURES` | `recompute-diff.json`, `eval.test.mjs`, `translation.test.mjs` |
| No input | Call recompute without input / read-only review | `INPUT_REQUIRED`; `READ_ONLY` returns null `inputDigest` and `completeRecompute=false` | `recompute-diff.json`, `eval.test.mjs`, `vault.test.mjs` |
| D2 re-evaluation | Re-run with same candidate vs different artifact SHA/runLock | Same candidate yields `FULL_CPU_REPLAY` and difference report; different candidate -> `CANDIDATE_MISMATCH`; review reference drift rejected | `recompute-diff.json`, `eval.test.mjs`, `vault.test.mjs` |
| Private vault | Seal, duplicate seal, review, recompute, unknown digest, tampered input | One sealed digest; no raw outputs in record; unknown record rejected; tamper difference list non-empty | `vault.test.mjs` |
