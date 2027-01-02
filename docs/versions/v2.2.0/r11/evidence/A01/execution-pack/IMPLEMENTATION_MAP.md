# R11-A01 Implementation Map

| Path | Responsibility |
|---|---|
| `packages/tally-contracts/src/r11/common.ts` | Strict ArtifactPin/Attempt/TaskKey helpers, canonical SHA-256 and shared enums |
| `source.ts` | SourceLock normalization, digest binding, old-lock readback and duplicate-key JSON entry |
| `run.ts` | RunSpec/RunLock, RunEvent idempotency/gap/conflict reduction, Checkpoint manifest binding |
| `compare.ts` | Result resource/failure accounting and Compare direction/budget/winner validation |
| `samples.ts` | Deterministic synthetic two-purpose/two-direction examples; no private data |
| `index.ts` | New relative `r11` source subpath only; existing root and teams exports untouched |
| `tests/v220/nodes/R11/A01/contracts.test.mjs` | Nine behavior and negative tests |
| `tests/v220/nodes/R11/A01/invariants.test.mjs` | Three upstream identity, ordered shard/sample and device substitution negatives |
| `tests/v220/nodes/R11/A01/authority.test.mjs` | Nine role/effect/transition/conflict-precedence/arm-budget/JSON/shard-size/incomplete/legacy-plan tests |
| `tests/v220/nodes/R11/A01/snapshot.test.mjs` | Three SHA-256 interoperability, frozen lock and shard substitution tests |
| `canonical-examples.json` | Actual serialized DTO examples generated from source commit `c85825ec` |

R10 `legacy-plan.json` supplied the existing `planDigest`, SDK and domain-lock context; the R11 RunSpec sample intentionally carries a digest reference rather than rewriting that legacy plan. xModel-Ext `RunSpec` provided the established identity boundary: immutable recipe/input/adapter/parameter identity is not execution authorization.
