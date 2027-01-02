# R11-A01 JIT Execution Contract

- Integration base: `c591a1fe3bdcee3c2493f3523a782440389bec06`, tree `5aaee7014557476b370ab8fa636e74218cea734f`.
- Source/test commit: `c85825ecb01c5066484db2241b60354534ca3921`, tree `9ca09aa5bb7bdf46f4d715c9f407ba4820505d37`.
- Claim: #788 comment `8289449559`; no predecessor; #787 planning review is comment `8289389452`. Owner-approved minimal scope revision: #788 comment `8297309315`, adding only `scripts/v220/targets.json`.
- Implement only `packages/tally-contracts/src/r11/`, `tests/v220/nodes/R11/A01/` and the owner-approved `scripts/v220/targets.json` registration; evidence is separate under this directory.
- Define SourceLock, RunSpec, RunEvent, Checkpoint, Result and Compare DTO v1. Reuse TaskKey, ArtifactPin, Attempt, canonical JSON and strict parsing. Do not mutate root/teams exports or legacy protocols.
- Reject duplicate keys, non-finite numbers, missing roles, unknown schema versions and digest substitutions. Locks bind all immutable experiment fields; retry/device lease fields stay outside RunLock.
- No GPU, real training, private corpus, sealed Test, production project or deployment access is authorized by this pack.

Completion requires the focused Node 24 tests, legacy contract regression, TypeScript, independent exact-SHA review and applicable Woodpecker evidence. A local PASS is not independent V01/Z01 acceptance or Release PASS.
