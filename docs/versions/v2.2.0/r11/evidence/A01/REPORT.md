# R11-A01 Implementation Evidence

- Issue/Claim: #788 / comment `8289449559`.
- Base: `c591a1fe3bdcee3c2493f3523a782440389bec06` / tree `5aaee7014557476b370ab8fa636e74218cea734f`.
- Source/test SHA: `4fb4fd70f6912929dff3a47586c1f0c53d1bc31a` / tree `eee1d560ec25a673a1f710c73614cae579e2094a`.
- ADS: 4.18.0 `2c395c55569fe2edf3f4135f12d3d069e526d0b7`; F1 bounded implementation; dependency completion empty.

## Validation

| Check | Exit | Discovered | Pass | Fail | Skip |
|---|---:|---:|---:|---:|---:|
| `node --experimental-strip-types --test "tests/v220/nodes/R11/A01/*.test.mjs"` | 0 | 12 | 12 | 0 | 0 |
| `node --experimental-strip-types --test "tests/v220/nodes/A02/*.test.mjs"` | 0 | 38 | 38 | 0 | 0 |
| `node --experimental-strip-types --test "tests/v220/nodes/R10/*.test.mjs"` | 0 | 36 | 36 | 0 | 0 |
| `node "$EXISTING_TYPESCRIPT/bin/tsc" --noEmit -p packages/tally-contracts/tsconfig.json` | 0 | N/A | PASS | 0 | N/A |
| `git diff --check` | 0 | N/A | PASS | 0 | N/A |

Runtime: Node 24.21.0; TypeScript 5.7.2 reused from the existing R10 worktree. Host and Engineering dependencies were installed with pnpm from the pinned Domain Harness 0.11.11 SDK after the initial dependency-missing failures; no dependency declaration or lockfile changed. Platform: Windows win32 10.0.26300 x64. No test was discovered in a directory and omitted from these counts.

## Failures and repair

The original module-not-found RED, intermediate 5/9 and 6/9 failures, test-path correction and TypeScript failures are retained in `execution-pack/FAILURE_MATRIX.yaml`. Final green does not erase those records. Two product defects were repaired: locked fields leaked into exact no-lock body validation, and lock recomputation included the lock itself. One inconsistent purpose-mutation fixture and the test helper typing were corrected without weakening assertions.

## Scope and limitations

Added only the new `r11` source subpath and its tests in the source commit. Root/teams exports, legacy plans and old DTOs are unchanged. Canonical examples and this receipt are evidence-only. No private corpus, weights, credentials, raw project paths or sealed Test data are included.

Woodpecker and independent exact-SHA review are pending at this checkpoint. Browser, installation, GPU, model quality, V01/Z01 and Release are NOT_RUN / NOT_APPLICABLE to this pure DTO concern; no such acceptance is inferred.

TASK_LEARNING: preserve a single no-lock hashed body through create/parse/verify; reuse existing strict TaskKey/ArtifactPin/Attempt validators. Artifact SHA syntax alone cannot detect substitution, so bind the complete checkpoint manifest. These lessons apply to B01/C01/D01/E01 consumers, not as proof of their behavior.
