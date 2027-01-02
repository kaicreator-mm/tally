# R11-E01 Implementation Evidence

- Issue/Claim: #792 / comment `8297581589` (DISPATCH_CLAIMED); branch `task/tally-i792-r11-e01-k3`.
- Base: `796109fbe8d65eca8878c380c81cccf7c06eba9b` / tree `fa06378dcac8e41396494f5b4140bbe2fc0ef622` (contains merged R11-A01 via #801).
- Dependency completion: R11-A01 source `c85825ecb01c5066484db2241b60354534ca3921` / tree `9ca09aa5bb7bdf46f4d715c9f407ba4820505d37`; no other execution dependency.
- Source/test commit: `baf8a85ecca453d47266a920c474ae3f73d7982f` / tree `49165b635f1ffa88ba30a520a9e7951e8ac0af37` (recorded before this evidence commit).
- ADS: 4.18.0 `2c395c55569fe2edf3f4135f12d3d069e526d0b7`; F1 bounded implementation; CPU concern only.

## Validation

| Check | Exit | Discovered | Pass | Fail | Skip |
|---|---:|---:|---:|---:|---:|
| `node --experimental-strip-types --test "tests/v220/nodes/R11/E01/*.test.mjs"` | 0 | 19 | 19 | 0 | 0 |
| `node --experimental-strip-types --test "tests/v220/nodes/R11/A01/*.test.mjs"` | 0 | 24 | 24 | 0 | 0 |
| `node --experimental-strip-types --test "tests/v220/nodes/A02/*.test.mjs"` | 0 | 38 | 38 | 0 | 0 |
| `node --experimental-strip-types --test "tests/v220/nodes/R10/*.test.mjs"` | 0 | 36 | 36 | 0 | 0 |
| `node scripts/v220/verify.mjs --task R10` | 0 | 36 | 36 | 0 | 0 |
| Host `tsc --noEmit -p apps/tally-host/tsconfig.json` | 0 | N/A | PASS | 0 | N/A |
| Contracts `tsc --noEmit -p packages/tally-contracts/tsconfig.json` | 0 | N/A | PASS | 0 | N/A |
| R11 business modules strict `tsc --noEmit` | 0 | N/A | PASS | 0 | N/A |

Runtime: Node.js 24.21.0, npm 11.19.0, Python 3.14.6, TypeScript 5.7.2, pnpm 10.34.5; Windows win32 10.0.26300 x64. Host, Engineering and Contracts dependencies were installed with pnpm from the pinned Domain Harness 0.11.11 tarball after dependency-missing RED; no lockfile or dependency declaration changed. No test was discovered in a directory and omitted from these counts.

## What was implemented

- Reused R10 `register`/`report` unchanged to validate the frozen study design, arms, protocol and budget; no R10/A01 contract mutation.
- Frozen per-arm outputs, metrics and environment into a sealed `R11.EvalRecord` binding design/protocol digest, ordered sample ids, candidate artifact and runLock, DEV and RETENTION tables, failure denominators, budget and difference digest.
- Provided `FULL_CPU_REPLAY` recompute (raw authorized input required; missing input throws `INPUT_REQUIRED`) and `READ_ONLY` review (no input; `inputDigest` null, `completeRecompute` false; never claims full recompute, per A01 Compare invariants).
- D2 re-evaluation checks the same actual candidate artifact and runLock; a different artifact digest or runLock fails with `CANDIDATE_MISMATCH`.
- Bidirectional paired tables preserve frozen sample order and report each direction separately; directional regression, missing terms, missing arms, unequal budgets and ties remain independent outcomes and no automatic promotion occurs.
- Failed samples stay in the fixed denominator with separate failure counts/rate and treated as empty translations for terminology checks.
- Host-private vault keeps sealed records keyed by record digest; sealed records contain digests rather than raw output text.

## Per-direction paired table and recompute differences

- `paired-table.json`: synthetic zh-my / my-zh DEV and RETENTION paired rows, per-direction verdicts, arm digests and environments; winner `CANDIDATE`, DEV denominator 4, RETENTION denominator 2, failure rate 0.
- `recompute-diff.json`: `FULL_CPU_REPLAY` with input digest and zero differences; `READ_ONLY` with null input digest and `completeRecompute=false`; tamper/edge matrix (non-winning arm, retention, sample order, protocol, resealed winner label/protocol, missing arm, regression, missing terms, unequal budget, tie, failed denominator, D2 candidate mismatch, no-input recompute).
- `MUTATION_MATRIX.md`: human-readable mutation and independent coverage matrix.

## Failures and repair

The module-not-found RED (0/3 files), intermediate 17/19 failures (review summary exception on tampered retention row; incoherent protocol-tamper fixture) and legacy dependency/typecheck REDs are retained in `execution-pack/FAILURE_MATRIX.yaml`. Final green does not erase those records.

## P2 remaining limitations

1. **Synthetic declared metrics only**: this task verifies pairing, sealing, replay and comparison over declared per-sample quality/resource values with synthetic zh-my/my-zh fixtures. It does not compute chrF++/COMET or load a real model; real bilingual quality, chrF++/COMET availability and GPU training/reload remain R11-I01/I02 and G01 consumers.
2. **FULL_CPU_REPLAY depends on authorized raw input**: read-only review can verify seals, both arms' digests, environment, protocol/order, retention, per-direction verdicts and winner consistency, but cannot re-derive outputs from scratch without the original input lock and raw per-arm outputs; this preserves the R10 P2 boundary for non-winning arm and RETENTION recomputation.
3. **Host route/worker wiring not included**: the task write set excludes `worker.py`, `port.mjs`, routes and UI; E01 exposes business logic and a host specialization vault adapter for G01 to wire with authorization, leases and job storage.
4. **Independent review and Woodpecker pending**: local results are not independent V01/Z01 acceptance, Release qualification or model-quality proof. No P0/P1/P2 independent findings are self-signed; reviewer must record them separately.

TASK_LEARNING: keep both arms' output/metric digests, retention, sample order and protocol inside a single difference digest; derive the winner from per-direction verdicts rather than trusting stored labels; separate raw-input FULL_CPU_REPLAY from no-input READ_ONLY; keep failed samples in the denominator with a separate failure rate; pin D2 re-evaluation to the same actual candidate artifact and runLock. These lessons apply to G01/J01 consumers, not as proof of their behavior.
