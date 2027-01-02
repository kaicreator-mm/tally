# R11-E01 Woodpecker #1172 Failure and Remediation

- Failed pipeline: Woodpecker `ci/woodpecker/pr/ci` #1172 on PR #803, evidence commit `51377ed65b25c5827ed029ec12f77df96a972fc7` (source `baf8a85ecca453d47266a920c474ae3f73d7982f`).
- Failed-pipeline evidence is retained; nothing was merged.
- Remediation source commit: `d7e211ae07dce49dc5802b84f4c141a936b3321b` / tree `7f8ddcca11e5e524cb06d01a5b427f100e444c02`.
- All changes remain inside the E01 write set: `packages/tally-research-business/src/r11/`, `packages/tally-translation-business/src/r11/`, `apps/tally-host/src/specialization/r11/eval/`, `tests/v220/nodes/R11/E01/`, `docs/versions/v2.2.0/r11/evidence/E01/`. No `.woodpecker/ci.yaml`, `study.ts`, R10 translation index, lockfile or dependency change.

## Local reproduction

1. **exact-source trailer check**: the `.woodpecker/ci.yaml` `exact-source` step requires an ordinary single-parent HEAD commit to contain a `Refs:` trailer. On `51377ed6`:

   ```text
   $ git log -1 --format='parents=%P%nsubject=%s' HEAD
   parents=baf8a85ecca453d47266a920c474ae3f73d7982f
   subject=docs(v2.2.0): record R11 E01 implementation evidence
   $ git log -1 --format=%B HEAD | grep -qi '^Refs:' || echo REFS_MISSING
   REFS_MISSING
   ```

   Root cause: both E01 commits lacked the required `Refs: #792` trailer, so `CI_REFS_TRAILER_MISSING_ON_HEAD` fails the pipeline before tests.

2. **sparse-checkout import failure**: the Woodpecker clone step checks out only the paths in `.woodpecker/ci.yaml` `clone.settings.sparse`; that list includes `packages/tally-research-business` but omits `packages/tally-translation-business`. Reproduced by materialising only the sparse paths from `51377ed6`:

   ```text
   $ node --experimental-strip-types --test "tests/v220/nodes/R11/E01/*.test.mjs"
   ✖ tests\v220\nodes\R11\E01\eval.test.mjs
     Error [ERR_MODULE_NOT_FOUND]: Cannot find module '...\packages\tally-translation-business\src\index.ts'
       imported from '...\packages\tally-research-business\src\study.ts'
   ✖ tests\v220\nodes\R11\E01\translation.test.mjs
     Error [ERR_MODULE_NOT_FOUND]: Cannot find module '...\packages\tally-translation-business\src\r11\index.ts'
   ✖ tests\v220\nodes\R11\E01\vault.test.mjs
   tests 3, pass 0, fail 3
   ```

   Root cause: R10 `study.ts` imports `directions`/`missingTerms` from `packages/tally-translation-business/src/index.ts`, and E01 imported its translation subpath from the same omitted package. The registered R11 target is CI-runnable (`verify.mjs --ci` runs all R11 tests in source mode), so the sparse checkout fails R11 after the trailer issue is fixed.

3. **local full-checkout reproduction**: after installing the ignored web dependencies with pnpm (hoisted linker, no lockfile/dependency change), `node scripts/v220/verify.mjs --ci` exits 0 with `CI_SOURCE_CHECKS_PASSED` (R11 48/48: A01 24 + E01 24; W01-W10 all pass). Sparse-mode verification is the authoritative reproduction for the #1172 clone path omission.

## Remediation within the authorized write set

1. Added `Refs: #792` trailers to the remediation source commit and this evidence commit (exact-source HEAD check passes).
2. Moved the canonical bidirectional quality implementation to `packages/tally-research-business/src/r11/quality.ts`, a sparse-included path. `packages/tally-translation-business/src/r11/index.ts` re-exports that module unchanged; `quality.ts` also exports R10-compatible `directions` and NFC `missingTerms`.
3. Added `packages/tally-research-business/src/r11/study-bridge.ts`: only when `packages/tally-translation-business/src/index.ts` is physically absent (sparse checkout), it registers a scoped Node resolve hook that maps `study.ts`'s single `../../tally-translation-business/src/index.ts` import to `quality.ts`, then dynamically imports the real `../study.ts`. In a full checkout the hook is never registered and R10 `register`/`report` load normally. This preserves reuse of R10 `register`/`report` without duplicating them and without editing CI configuration or files outside the grants. Removal of this global hook and the reverse translation->research layering is recorded as a G01 follow-up once `.woodpecker/ci.yaml` sparse includes `packages/tally-translation-business`.

## Post-remediation verification

| Check | Result |
|---|---|
| E01 focused (full checkout) | 24/24 pass, exit 0 |
| A01 regression | 24/24 pass, exit 0 |
| A02 contracts | 38/38 pass, exit 0 |
| R10 regression | 36/36 pass, exit 0 |
| `node scripts/v220/verify.mjs --task R10` | `SOURCE_CHECKS_PASSED`, 36/36 + host/contracts typecheck exit 0 |
| `node scripts/v220/verify.mjs --ci` | `CI_SOURCE_CHECKS_PASSED`, exit 0, R11 48/48, all CI-runnable tasks pass |
| `npm run verify:runtime` | `ok=true, findings=[]` |
| Sparse checkout E01 tests | 24/24 pass, exit 0 |
| Sparse checkout `verify('R11', sparseDir, node, {source:true})` | 48/48 pass, `SOURCE_CHECKS_PASSED`, exit 0 |
| Host / Contracts / R11 business strict TypeScript | exit 0 |
| Translation subpath re-export check | `evaluateDirections`/`termGaps` identical references, `directions=['zh-my','my-zh']` |
| exact-source `Refs:` trailer | present on source and evidence remediation commits |

Woodpecker rerun on the new evidence commit is pending; no merge or independent acceptance is claimed.
