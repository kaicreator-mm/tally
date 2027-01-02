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
| Deep-copy review | Mutate returned review compare directions/winner/order | Frozen record unchanged; re-review returns original winner/order; failed outcomes return compare null | `eval.test.mjs`, `vault.test.mjs` |
| differenceDigest binding | Reseal recordDigest only after changing candidate artifact or inputDigest | Review fails with `differenceDigest`; no usable compare | `eval.test.mjs`, `recompute-diff.json` |
| STOPPED / maxFailures | Two failures at maxFailures=2 | Status `STOPPED`, winner `INCOMPLETE`/`STOPPED`, compare directions `INCOMPLETE`, DEV pair facts retained | `eval.test.mjs`, `recompute-diff.json` |
| Retention regression | Retention candidate below baseline | DEV effective winner `INCOMPLETE`/`RETENTION_REGRESSION` or `RETENTION_INCOMPLETE`; DEV pair facts remain `CANDIDATE`; promotion blocked | `eval.test.mjs`, `recompute-diff.json` |
| Pins purpose and binding | SEALED_TEST/FIT purpose or role; tamper DEV/RETENTION pins | Freeze rejects protected/mismatched pins; recompute reports `pins`; resealed pin change fails differenceDigest | `eval.test.mjs`, `recompute-diff.json` |
| Failed sample resources | Failure run with real ms/mib and empty output | Quality denominator includes sample; scoredSamples excludes; empty translation digest; ms/mib preserved; failure rate separate | `eval.test.mjs`, `translation.test.mjs`, `recompute-diff.json` |
| D2 full locks | Score drift, baseline, protocol, order, budget, environment, pin changes | `ok:false`, `record:null`, `compare:null`; candidate artifact/runLock swap throws `CANDIDATE_MISMATCH` | `eval.test.mjs`, `vault.test.mjs`, `recompute-diff.json` |
| Unknown fields | Extra input/record/pin/failure-run keys | Freeze throws; review returns `ok:false`/compare null | `eval.test.mjs`, `recompute-diff.json` |
| metricDigest missingTerms | Change output term or reseal row missingTerms | Missing-term freeze changes metricDigest; resealed term tamper fails review | `eval.test.mjs` |
| Scored mean denominator | Failed/missing rows vs scored pairs | `meanScoredDelta` covers `scoredPairs` only; `qualityDenominator` stays fixed total; scored mean null when no scored pairs | `eval.test.mjs`, `translation.test.mjs`, `paired-table.json` |
| Candidate purpose whitelist | Purpose BOGUS/SEALED_TEST/FIT | Freeze rejects; TRAIN/DEV/CANDIDATE accepted | `eval.test.mjs`, `recompute-diff.json` |
| Unknown record fields in recompute | Extra or missing top-level record key | Recompute returns `ok:false`, `compare:null`, differences `record` | `eval.test.mjs`, `recompute-diff.json` |
| External digest pins | Mismatched `recordDigest` or `differenceDigest` reference | Review returns `ok:false`, `compare:null`; matching pins succeed | `eval.test.mjs`, `vault.test.mjs`, `recompute-diff.json` |
