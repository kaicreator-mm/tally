# R11-A01 Review Checklist

- [ ] Review exact source `c85825ecb01c5066484db2241b60354534ca3921`, not a later evidence SHA.
- [ ] Confirm all product writes are inside the A01 source/test grants and evidence is a separate commit.
- [ ] Confirm root and `teams` runtime export snapshots remain unchanged.
- [ ] Re-run R11 24 tests and A02 38 tests under Node 24; no undiscovered tests counted as PASS.
- [ ] Check SourceLock and RunLock field coverage, canonical set ordering and digest substitution negatives.
- [ ] Check RunEvent same-content idempotency, conflicting retry and missing-sequence readback behavior.
- [ ] Check Checkpoint manifest includes optimizer/scheduler/scaler/cursor/RNG/shards and rejects valid-hex substitution.
- [ ] Check Result DEV/RETENTION separation and Compare unequal-budget/incomplete/winner invariants.
- [ ] Confirm synthetic examples contain no corpus, weights, credentials or local absolute paths.
- [ ] Record independent findings P0/P1/P2 and applicable Woodpecker exact-SHA result separately.

Independent reviewer must not infer model quality, GPU recovery, installed-Host behavior, V01/Z01 or Release qualification from this DTO concern.
