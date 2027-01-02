# R11-B01 Implementation Map (R2 review remediation)

Source/test commit `b414b050cd80c976a4e642b660dc947e784868ca` (tree `eef8c07252bf852b7a43656d4fe1cea45010e09d`).

| Path | Responsibility (R2 state) |
|---|---|
| `packages/tally-data-business/src/r11/index.ts` | Barrel export of `importR11Intake`, `parseIntakeManifest`, `createIntakeLedger` plus new exported helpers `computeIdsDigest`, `idsMatchByDigest`, `verifyPublishedIntake`. |
| `packages/tally-data-business/src/r11/intake.ts` | Strict manifest validation (incl. optional `shardRows` and `isolationBudget` positive ints); isolated Python spawn; **two-phase publish** (`stageDir` in OS temp -> TS `verifyBundleAt` on staging -> immutable copy into `outputDir` -> TS `verifyBundleAt` again on final files, rolling back created files on any failure); builds `ArtifactPin` only when `trainingAuthorized=true` (FIT locked views only) and `SourceLock` from `lockedView` denominators/familyDigest; merges on-disk default `stateFile` (`<outputDir>/intake-ledger.json`) with optional caller `ledger` and persists atomically only on authorized additions; exports `verifyPublishedIntake` for fresh disk re-verification and `idsMatchByDigest` for exact ID-set digest equality. |
| `apps/tally-host/src/specialization/r11/intake/cli.py` | Unchanged JSON-only isolated entry point (`python -I -B cli.py`), forwards `allowPublish` in request dict to `core.run_request`. |
| `apps/tally-host/src/specialization/r11/intake/core.py` | R2 pipeline order: (1) per-pool admission / review / SHA-256 + `fit_rows`/`directions` reconciliation (`admission_problems`, `fit_rows`); (2) sealed pool metadata-only descriptors (`purpose: SEALED_TEST`, zero FS); non-sealed row loop with case-insensitive seal/test/split guard before text access, case-insensitive role/split mismatch, admission/review/FIT-direction/source-target-length field filters (missing fields filtered first and counted); (3) global ID conflict/dedup, `SOURCE_TRANSLATION_CONFLICT`, `TRILINGUAL_SOURCE_CONFLICT` on pre-assess row-valid rows (`valid_rows`); (4) cross-role family maps + `_run_hash_index_isolation` (dual source/target trigram inverted indexes by language with rarest-first prefix probes and exact hash buckets, local per-row candidate sets, Jaccard evaluation budget `maxComparisons`); (5) FIT-only `assess` on non-deduplicated remaining FIT rows in 96-row chunks (non-FIT roles never relabeled to FIT); (6) locked FIT training view staged publish (`publish_rows` shards bounded by `shardRows`/4,000 rows and 8 MiB) + per-view `<sha>.view.json` + ordered `<sha>.published.json` + Python readback (`read_rows`/`check_data` + exact canonical comparison + manifest/index readback) **only when `eligible_training`** (no files otherwise). |

## Isolation algorithm summary (P1-1)

- Exact cross-role overlaps: language-side normalized string hash buckets swept in O(bucket size), plus `(source,target)` reverse hash map — no `O(N^2)` loop, no pair budget.
- Near cross-role overlaps: `batch.py` comparison rule (`X.source` vs `Y.source` for same direction, else `Y.target`) using two separate inverted indexes (`src_post[src_lang]` and `tgt_post[tgt_lang]`). For each row `X` (source grams `gx`, size `sx`), probe the `plen = (sx//4)+1` rarest trigrams (ascending `df` in the respective index) via C-level `set.update` union into a per-row `cand` set.
- Recall bound: for any candidate pair with `Jaccard >= 0.75` and size ratio `min/max >= 0.75`, required intersection `I >= ceil(0.75*sx)`, so non-shared elements of `gx` are `<= floor(0.25*sx) < plen`; pigeonhole guarantees `P ∩ gy` is non-empty. Verified against brute force in random/skewed set simulations (100% recall).
- Budget & memory: no global pair set; `cand` discarded per row; `candidateComparisons` counts actual Jaccard computations only and exceeding `maxComparisons` (default 5,000,000; configurable via `manifest.isolationBudget.maxComparisons` for genuine overflow tests) raises `_Trunc` → `ISOLATION_SCAN_TRUNCATED` blocker, `freezeBlocked=true`, zero training publication.

## Reused existing modules (unchanged imports)

- A01 `packages/tally-contracts/src/r11/` (`ArtifactPin`, `SourceLock` create/parse, `sha256`, `parseManifestJSON`).
- `xmodel_ext.data.quality.assess`, `xmodel_ext.data.intake.publish_rows`, `xmodel_ext.data._legacy_jsonl` (`read_rows`, `check_data`), `batch.py` (`key`, `grams`), `xmodel_ext.contracts` (`loads`).

## Tests and evidence

- `tests/v220/nodes/R11/B01/intake.test.mjs`: updated R1 suite (22 test points) with contract-adjusted assertions documented in `REVIEW_HISTORY.md` §4.
- `tests/v220/nodes/R11/B01/review-remediation.test.mjs`: **new** counterexample suite (18 top-level tests / 28 test points) mapped 1:1 to P1-1..P1-5 and P2 items (see `REVIEW_HISTORY.md` §3). Default `*.test.mjs` glob total = **50/50 pass, 0 skip**.
- `tests/v220/nodes/R11/B01/private-measure.mjs`: private measured test (non-glob, ENV_BLOCKED without env), verified on both P1 and real multi-role MR1 manifests.
- Evidence `docs/versions/v2.2.0/r11/evidence/B01/`: `REPORT.md`, `REVIEW_HISTORY.md`, `PRIVATE_RECONCILIATION.md` (updated in round 2 for v2 semantics — R1 version archived in `review-history/r1/`), `results.json`, `canonical-example.json`, `SHA256SUMS`, `private-receipts/` (R2 P1/P2/P3 + Windows MR1 + LAN200 L1/multi-role + two Node private measured receipts), `private-manifests/` (relative-path re-runnable P1/P2/MR1 manifests + derivation/provenance recipes), `review-history/r1/` (immutable R1 snapshot verified by R1 SHA256SUMS), and updated JIT six files.
