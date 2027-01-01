# R11-A01 JIT Execution Contract

- Integration base: `c591a1fe3bdcee3c2493f3523a782440389bec06`, tree `5aaee7014557476b370ab8fa636e74218cea734f`.
- Source/test commit: `bbeff878254031bd6aa69a58e6a95fdd046bafd2`, tree `466b1f2f2ebbe5cecb34eb970f216f216071ae1b`.
- Claim: #788 comment `8289449559`; no predecessor; #787 planning review is comment `8289389452`.
- Implement only `packages/tally-contracts/src/r11/` and `tests/v220/nodes/R11/A01/`; evidence is separate under this directory.
- Define SourceLock, RunSpec, RunEvent, Checkpoint, Result and Compare DTO v1. Reuse TaskKey, ArtifactPin, Attempt, canonical JSON and strict parsing. Do not mutate root/teams exports or legacy protocols.
- Reject duplicate keys, non-finite numbers, missing roles, unknown schema versions and digest substitutions. Locks bind all immutable experiment fields; retry/device lease fields stay outside RunLock.
- No GPU, real training, private corpus, sealed Test, production project or deployment access is authorized by this pack.

Completion requires the focused Node 24 tests, legacy contract regression, TypeScript, independent exact-SHA review and applicable Woodpecker evidence. A local PASS is not independent V01/Z01 acceptance or Release PASS.
