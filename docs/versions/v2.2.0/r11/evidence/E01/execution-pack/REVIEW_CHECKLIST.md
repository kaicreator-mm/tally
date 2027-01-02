# R11-E01 Review Checklist

- [ ] Review exact source `baf8a85ecca453d47266a920c474ae3f73d7982f`, tree `49165b635f1ffa88ba30a520a9e7951e8ac0af37`, not a later evidence SHA.
- [ ] Confirm all product writes are inside the E01 grants and evidence is a separate commit; R10 `study.ts`, A01 contracts and existing worker allowlists are unchanged.
- [ ] Confirm R10 `register`/`report` are reused for design/run validation and that provider-free synthetic fixtures contain no private data.
- [ ] Verify sealed record binds both arms' outputs, metrics, environment, sample order, protocol, retention digest, candidate artifact/runLock and difference digest.
- [ ] Verify tampering of the non-winning arm, retention set, sample order, winner label and protocol fails; resealed consistency attacks are caught.
- [ ] Verify missing arm, directional regression, missing terms, unequal budget, tie and failed-sample denominator are independent outcomes.
- [ ] Confirm `FULL_CPU_REPLAY` requires raw input and `READ_ONLY` never claims full recompute (`inputDigest` null, `completeRecompute` false).
- [ ] Confirm D2 re-evaluation rejects a different actual candidate artifact or runLock.
- [ ] Re-run E01 19 tests, A01 24 tests, A02 38 tests and R10 36 tests under Node 24; check TypeScript results; do not count undiscovered tests as PASS.
- [ ] Record independent findings P0/P1/P2, exact-SHA Woodpecker result and the P2 residual limitations separately.

Independent reviewer must not infer real model quality, GPU training/recovery, installed-Host behavior, V01/Z01 or Release qualification from this CPU concern.
