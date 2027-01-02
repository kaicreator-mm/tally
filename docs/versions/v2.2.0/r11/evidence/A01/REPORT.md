# R11-A01 Implementation Evidence

- Issue/Claim: #788 / comment `8289449559`.
- Base: `c591a1fe3bdcee3c2493f3523a782440389bec06` / tree `5aaee7014557476b370ab8fa636e74218cea734f`.
- Source/test SHA: `c85825ecb01c5066484db2241b60354534ca3921` / tree `9ca09aa5bb7bdf46f4d715c9f407ba4820505d37`.
- ADS: 4.18.0 `2c395c55569fe2edf3f4135f12d3d069e526d0b7`; F1 bounded implementation; dependency completion empty.

## Validation

| Check | Exit | Discovered | Pass | Fail | Skip |
|---|---:|---:|---:|---:|---:|
| `node --experimental-strip-types --test "tests/v220/nodes/R11/A01/*.test.mjs"` | 0 | 24 | 24 | 0 | 0 |
| `node --experimental-strip-types --test "tests/v220/nodes/A02/*.test.mjs"` | 0 | 38 | 38 | 0 | 0 |
| `node --experimental-strip-types --test "tests/v220/nodes/R10/*.test.mjs"` | 0 | 36 | 36 | 0 | 0 |
| `node "$EXISTING_TYPESCRIPT/bin/tsc" --noEmit -p packages/tally-contracts/tsconfig.json` | 0 | N/A | PASS | 0 | N/A |
| `node scripts/v220/verify.mjs --task R11` | 0 | R11 24 + Web 184 | 24 + 184 | 0 | 0 |
| `node scripts/v220/verify.mjs --ci` | 0 | all public runnable groups | CI_SOURCE_CHECKS_PASSED | 0 | 0 |
| `npm run verify:runtime` | 0 | N/A | ok=true, findings=[] | 0 | N/A |
| `git diff --check` | 0 | N/A | PASS | 0 | N/A |

Runtime: Node 24.21.0; TypeScript 5.7.2 reused from the existing R10 worktree. Host and Engineering dependencies were installed with pnpm from the pinned Domain Harness 0.11.11 SDK after the initial dependency-missing failures; no dependency declaration or lockfile changed. Platform: Windows win32 10.0.26300 x64. No test was discovered in a directory and omitted from these counts.

## Failures and repair

The original module-not-found RED, intermediate 5/9 and 6/9 failures, 0/3 ordered-identity adversarial failures, 6/8 authority remediation failures, test-path correction and TypeScript failures are retained in `execution-pack/FAILURE_MATRIX.yaml`. The independent old-HEAD FAIL and its unified finding counts are retained in `REVIEW_HISTORY.md`. Final green does not erase those records. Product repairs separated locked fields from exact body validation, excluded locks from their own digest input, preserved shard/sample order, bound SourceLock upstream identity and rejected same-lease device substitution. One inconsistent purpose-mutation fixture and the test helper typing were corrected without weakening assertions.

## Scope and limitations

Added the new `r11` source subpath, its tests and the owner-approved `scripts/v220/targets.json` registration. Root/teams exports, legacy plans and old DTOs are unchanged. Canonical examples and this receipt are evidence-only. No private corpus, weights, credentials, raw project paths or sealed Test data are included.

Woodpecker #1160, #1162, #1163, #1164 and #1165 remain historical FAILs caused by the missing R11 target registration. The owner approved the minimal write-set revision (#788 comment `8297309315`), after which generic CI, full R11, Web 184/184, production build and runtime gate passed locally and Woodpecker **#1166 PASS** on `c85825ecb01c5066484db2241b60354534ca3921`. Independent DTO review remains PASS with P0/P1/P2/P3=0/0/0/2; independent target-amendment review also PASS with zero new findings (PR comment `8297482831`). Browser, installation, GPU, model quality, V01/Z01 and Release are NOT_RUN / NOT_APPLICABLE to this pure DTO concern; no such acceptance is inferred.

TASK_LEARNING: preserve a single no-lock hashed body through create/parse/verify; reuse existing strict TaskKey/ArtifactPin/Attempt validators. Artifact SHA syntax alone cannot detect substitution, so bind the complete checkpoint manifest. These lessons apply to B01/C01/D01/E01 consumers, not as proof of their behavior.
