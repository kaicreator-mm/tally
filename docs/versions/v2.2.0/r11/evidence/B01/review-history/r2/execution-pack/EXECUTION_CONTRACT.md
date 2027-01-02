# R11-B01 JIT Execution Contract (R2 review remediation revision)

- Task / Issue: `R11-B01` / [#789](https://github.com/kaicreator-mm/tally/issues/789); integration target `version/v2.2.0`; Draft PR [#806](https://github.com/kaicreator-mm/tally/pull/806) (kept Draft, NOT merged).
- Claim: #789 comment `8297579748` (`operator_id: zcode:tally-r11-b01-builder-k3`, `dispatch_id: tally-v220-r11-b01-builder-20270102-k3`).
- Integration base: `796109fbe8d65eca8878c380c81cccf7c06eba9b`, tree `fa06378dcac8e41396494f5b4140bbe2fc0ef622`.
- R1 history (preserved, NOT accepted): source `b20f493f41035a0b9e823bcb561dbf2841a75715`, evidence/PR head `0de75f7939f0b16496d8ae5de66bebc069cfc37d` (tree `28cdce858c56e22f6ea75dac1b3028cc76e7474e`). R1 got Woodpecker #1181 PASS but **independent review FAIL** (full verbatim review text in `REVIEW_HISTORY.md` and snapshot in `review-history/r1/`).
- **R2 source/test commit**: `b414b050cd80c976a4e642b660dc947e784868ca`, tree `eef8c07252bf852b7a43656d4fe1cea45010e09d`. Evidence is committed separately after this SHA with `Refs: #789`.
- ADS 4.18.0 `2c395c55569fe2edf3f4135f12d3d069e526d0b7`; `F1_BOUNDED_IMPLEMENTATION`; `concern`, `validation_owner: independent-validator`; required gates `concern` / `review` / `woodpecker`.

## Allowed write set (unchanged, exclusive)

- `packages/tally-data-business/src/r11/`
- `apps/tally-host/src/specialization/r11/intake/`
- `tests/v220/nodes/R11/B01/`
- `docs/versions/v2.2.0/r11/evidence/B01/` (separate evidence commit)

## R2 remediation contract (in addition to R1 AC1 contract)

1. Isolation uses hash buckets + lossless rarest-prefix trigram inverted indexes (no brute-force `MAX_PAIRS` loop, no cross-row global pair-set); only genuine `isolationBudget.maxComparisons` Jaccard budget exceedance triggers `ISOLATION_SCAN_TRUNCATED` and fail-closed freeze. Natural trigram fanout (hundreds/thousands of postings) is not overflow.
2. Missing/invalid `source`/`target` filtered first and counted in denominators; whenever `trainingAuthorized === false`, `trainingRows = []`, `artifactPins = []`, `sourceLock = null`, `readback.verified = false`, `readback.sha256Verified = false`, and `outputDir` receives zero published files.
3. Without `outputDir` all three flags stay false. With `outputDir`, two-phase publish verifies in staging and after commit including TS global ID-set digest equality against both Python readback IDs and expected loaded IDs; failure rolls back all files created in `outputDir`.
4. Row `role`/`split` labels are case-normalized for seal/test/split guards (`SEALED_ROLE_IN_SOURCE` before text extraction) and role/split mismatches (`ROLE_MISMATCH`); non-FIT rows are never rewritten to `role='FIT'` for `assess` (`assess` runs only on genuine FIT rows).
5. Same-source / ID conflicts (`ID_CONFLICT`, `SOURCE_TRANSLATION_CONFLICT`, `TRILINGUAL_SOURCE_CONFLICT`) run globally on row-valid candidates BEFORE `assess` so quality screening cannot mask them across 96-row chunks, pools or FIT pools. Identical-ID duplicates deduplicate deterministically; cross-pool duplicate IDs never enter training twice.
6. Shard view pins (`ArtifactPin.sha`) equal the SHA-256 of an on-disk `<sha>.view.json` ordered shard manifest; an ordered `<sha>.published.json` manifest is written to disk and returned for readback. Ledger persistence defaults to `<outputDir>/intake-ledger.json` so re-import without passing `ledger` or `stateFile` (including across processes) gets `addedRows=0`.
7. `SourceLock` denominators and `familyDigest` cover only locked authorized training rows. Terminology pins bind per-pool full canonical entry payload SHA-256 and own pool reviewDigest; `terminology.admitted` is strict AND (never cross-pool OR). Sealed pins use `purpose: SEALED_TEST` (in `sealed.pins`, never `artifactPins` and never `RETENTION`). Result exposes `admission_problems` and `fit_rows` reconciliation and fails admission on declared `fit_rows`/directions count mismatch.
8. Preserve R1 FAIL history and snapshots (`review-history/r1/` + `REVIEW_HISTORY.md`). Implementer must not merge, self-review, or self-sign concern/V01/Z01/Release. Re-review is requested on the exact pushed R2 HEAD.

## Forbidden scope (unchanged from #789)

写集外改动、改冻结合同或分母、覆盖旧成果、生产部署、抢占现有队列、明文凭据及私有语料、使用封存 Test。不下载运行时入工作区；依赖安装只用 pnpm 且不改锁；不读取任何封存 Test 正文。

## Rollback

隔离未验收输出（暂存目录在 `finally` 删除、未授权不往 `outputDir` 留文件）、回到原 R10 路径、不回写旧锁、不调整既有有效断言。跨池冲突或真实预算截断即 fail-closed。
