# R11-F01 Implementation Evidence

## Identity, Claim and immutable pins

- Issue / Claim: #793 / comment `8297583055` (`DISPATCH_CLAIMED`, `dispatch_id: tally-v220-r11-f01-builder-20270102-k3`, `session_ref: tally-r11-f01-20270102-k3`, `operator_id: zcode:tally-r11-f01-builder-k3`). Native predecessor `blocked_by` R11-A01 (#788) already merged into `version/v2.2.0` at `796109fbe8d65eca8878c380c81cccf7c06eba9b` (PR #801).
- Integration target / base branch: `version/v2.2.0` at `origin/version/v2.2.0` = `796109fbe8d65eca8878c380c81cccf7c06eba9b`, base tree `fa06378dcac8e41396494f5b4140bbe2fc0ef622`. Merge-base of branch HEAD with `origin/version/v2.2.0` equals `expected_base_sha` from Claim (`796109fbe8d65eca8878c380c81cccf7c06eba9b`).
- Source/test commit: `4791d937dfec3cfe2f9965ade6209c39f9fe4ea3`, tree `4d7c42b0f5ad92b117473b65f38ce6d24f019016`.
- Evidence commit: separate commit on `task/tally-i793-r11-f01-k3` containing only `docs/versions/v2.2.0/r11/evidence/F01/` (exact SHA recorded in Draft PR body and #793 handoff comment; `SHA256SUMS` covers all evidence files).
- ADS: 4.18.0 at `2c395c55569fe2edf3f4135f12d3d069e526d0b7` (`A1_MANUAL_PROTOCOL` per `.dev-standard/PROJECT_OVERRIDES.md`); F1 bounded implementation (`agent_freedom: F1_BOUNDED_IMPLEMENTATION`); `validation_scope: concern`, `validation_owner: independent-validator`, `review_policy: required`, `required_gates: [concern, review, woodpecker]`.
- Runtime / toolchain: Node `v24.21.0`, npm `11.19.0` (bundled with Node 24.21.0, matches overrides), pnpm `10.34.5` (used with `--lockfile=false --node-linker=hoisted`, zero lockfile changes), TypeScript `5.7.2`. Platform: Windows `win32 10.0.26300 x64`.
- JIT execution pack: `execution-pack/` (`MANIFEST.yaml`, `EXECUTION_CONTRACT.md`, `TEST_MATRIX.yaml`, `FAILURE_MATRIX.yaml`, `IMPLEMENTATION_MAP.md`, `REVIEW_CHECKLIST.md`), matching Claim `execution_pack_ref` `docs/versions/v2.2.0/r11/evidence/F01/execution-pack/`.

## Strict write set (actual)

Source/test commit `4791d937dfec3cfe2f9965ade6209c39f9fe4ea3` adds exactly 14 files, all inside three allowed directories:

- `apps/tally-web/src/features/v220/engineering/r11/chat/`: `TaskChatPanel.tsx`, `index.ts`, `view.ts`, `view.test.ts`
- `packages/tally-engineering-business/src/r11/`: `chat.ts`, `index.ts`, `memory.ts`, `r14.ts`, `templates.ts`, `types.ts`
- `tests/v220/nodes/R11/F01/`: `helpers.mjs`, `proposals.test.mjs`, `memory-auth.test.mjs`, `r14-capability.test.mjs`

Evidence commit touches only `docs/versions/v2.2.0/r11/evidence/F01/`. Nothing outside the four contract `allowed_changes` directories is modified. No `package.json`, `package-lock.json`, `pnpm-lock.yaml`, `scripts/v220/targets.json`, frozen contract, old lock or `apps/tally-host/src` file was touched.

## Validation results (executed on source HEAD tree)

| Check | Exact command | Exit | Discovered | Pass | Fail | Skip | Status |
|---|---|---:|---:|---:|---:|---:|---|
| F01 focused tests (real R14.1 verified & loaded) | `node --experimental-strip-types --test "tests/v220/nodes/R11/F01/*.test.mjs"` | 0 | 43 | 43 | 0 | 0 | PASS |
| F01 focused tests (simulated CI sparse without R14: `TALLY_F01_DISABLE_REAL_R14=1`) | `TALLY_F01_DISABLE_REAL_R14=1 node --experimental-strip-types --test "tests/v220/nodes/R11/F01/*.test.mjs"` | 0 | 26 | 26 | 0 | 0 | PASS |
| F01 focused tests without R14 via `verify.mjs` child runner | `TALLY_F01_DISABLE_REAL_R14=1 node scripts/v220/verify.mjs --task R11 --source` | 0 | 50 (A01 24 + F01 26) | 50 | 0 | 0 | PASS |
| Combined R11 node target + contracts typecheck + Web test + Web build | `node scripts/v220/verify.mjs --task R11` | 0 | node 67 (A01 24 + F01 43); Web 189 in package step | 67 node + 189 Web | 0 | 0 | PASS |
| Web unit tests | `npm --prefix apps/tally-web test` | 0 | 189 (184 baseline + 5 new F01 view tests) | 189 | 0 | 0 | PASS |
| Web production build | `npm --prefix apps/tally-web run build` | 0 | N/A (Vite production bundle emitted) | PASS | 0 | N/A | PASS |
| Runtime production closure gate | `npm run verify:runtime` | 0 | N/A | `ok=true, findings=[]` | 0 | N/A | PASS |
| Runtime gate on built Web bundle | `node scripts/v220/runtime-gate.mjs --web-dist apps/tally-web/dist` | 0 | N/A | `ok=true, findings=[]` | 0 | N/A | PASS |
| Contracts TypeScript | `node packages/tally-contracts/node_modules/typescript/bin/tsc --noEmit -p packages/tally-contracts/tsconfig.json` | 0 | N/A | PASS | 0 | N/A | PASS |
| Web TypeScript (entire `apps/tally-web`) | `node apps/tally-web/node_modules/typescript/bin/tsc --noEmit -p apps/tally-web/tsconfig.json` | 0 | N/A | PASS | 0 | N/A | PASS |
| Business TypeScript (entire `packages/tally-engineering-business`) | `node packages/tally-engineering-business/node_modules/typescript/bin/tsc --noEmit -p packages/tally-engineering-business/tsconfig.json` | 0 | N/A | PASS | 0 | N/A | PASS |
| Strict targeted business r11 tsc (`--exactOptionalPropertyTypes --noUncheckedIndexedAccess --verbatimModuleSyntax`) | `tsc --noEmit --strict --exactOptionalPropertyTypes ... packages/tally-engineering-business/src/r11/index.ts` | 0 | N/A | PASS | 0 | N/A | PASS |
| Engineering business existing test suite | `node --test "packages/tally-engineering-business/test/*.test.mjs"` | 0 | 196 | 196 | 0 | 0 | PASS |
| Contracts A02 regression | `node --experimental-strip-types --test "tests/v220/nodes/A02/*.test.mjs"` | 0 | 38 | 38 | 0 | 0 | PASS |
| R10 regression (after installing pinned Host SDK deps via pnpm) | `node --experimental-strip-types --test "tests/v220/nodes/R10/*.test.mjs"` | 0 | 36 | 36 | 0 | 0 | PASS |
| CI source gate (both default and `TALLY_F01_DISABLE_REAL_R14=1`) | `node scripts/v220/verify.mjs --ci` | 0 | all CI-runnable groups (`R11` 67 with R14 / 50 without) | `CI_SOURCE_CHECKS_PASSED` | 0 | 0 | PASS |

Timestamps (UTC) of primary battery: started `2027-01-02T03:46:24Z`, battery completed `2027-01-02T03:47:26Z`; R10 rerun after Host SDK pnpm install passed 36/36 with exit 0; `verify --ci` and both R14 modes also run on final source tree. Detailed structured records (exit codes, start/end timestamps per step, counts) are in `results.json`.

## Real R14.1 adoption evidence vs upstream tests

Domain Elements R14.1's own tests were not used as evidence of Tally adoption. `tests/v220/nodes/R11/F01/` loads the real `.mjs` modules from Domain Elements only after matching all six module SHA-256 digests against `56fd42b0203c93d3543e8453c462e7eb2dfd6a79` (LF/git-blob bytes), injects them into Tally's consumer adapter, and executes Tally-specific negative and positive scenarios against them (`planRoutes`, `reduceProposal`, `guardTransition`, `planMemory`, plus direct consumer calls to `validateTemplate` and `assessData`).

- Real-R14 consumer assertions include `cf.card.r14CreateIntent.proposalId === cf.card.proposalId` (emitted by real `reduceProposal`), `r14.planMemory` filtering `sourceRefs` revoked entries, `guardTransition` returning `WAITING_USER` for `ask`, and hidden targets rejected as `CLARIFY(hidden_target)` -> `TARGET_NOT_VISIBLE` with zero task sink calls.
- Upstream R14 docs (`docs/r14/adoption.md`) still list Tally external adoption as `PENDING_EXTERNAL`. F01 provides real local consumer verification of the pure functions, not Host persistent transaction wiring (G01), not independent validation (V01) and not Release Qualification.

## Failures, repairs and preserved RED

Original failures are preserved, never erased by later green. Full chronology is in `execution-pack/FAILURE_MATRIX.yaml`; raw RED output (sanitized to `<WORKTREE>` / `<USER_HOME>`) is in `RED_NODE.txt` and `RED_WEB.txt`.

1. **RED (intentional)**: Node F01 tests failed exit 1 (3 test files, 0 pass, 3 fail, `ERR_MODULE_NOT_FOUND` for `src/r11/index.ts`); Web `view.test.ts` failed exit 1 (`ERR_MODULE_NOT_FOUND` for `view.ts`).
2. **Environment (pnpm & DNS)**: Default isolated pnpm linker required proxy env `127.0.0.1:10808` for registry access and did not hoist transitive `esbuild` for 12 pre-existing web test files' `tsc` resolution. Repaired with pnpm `--lockfile=false --node-linker=hoisted` (same layout as A01 `.modules.yaml`); `tsc` web exit 0, Web tests 189/189, build PASS. Zero lockfile changes.
3. **CRLF vs LF module digests**: Initial raw-byte SHA-256 of Windows CRLF working-tree files did not match git-blob LF digests, so real R14 loader correctly refused to trust them and stayed in manual mode (26 tests). Verified `packages/` unchanged between `56fd42b0` and checkout HEAD, normalized `CRLF->LF` before SHA-256, and all six digests matched.
4. **Real R14 `planRoutes` `SEGMENT` rejection (21 real-R14 test failures on first real-R14 run)**: `segmentText` span boundary overlapped by the separator width (`part0.span=[0,12]`, `part1.span=[11,29]`). R14 `planRoutes` failed closed with `SEGMENT`, adapter fell back explicitly and missing `r14Doc` then rejected confirm (`PROPOSAL_REJECTED`). Fixed span boundary to `ranges[i][0]` so spans tile `[0, text.length]` exactly; also fixed a test file's missing `confirmProposal` import. Rerun passed all real-R14 tests without relaxing a single product assertion.
5. **Strict TypeScript findings**: Branded `Id` mismatch for `TaskKey` (fixed by constructing through `parseTaskKey`), `exactOptionalPropertyTypes` `r14` optional mismatch (widened internal parameter type), unused type import/local in `view.ts` (removed). All three package `tsc -p` runs now exit 0.
6. **R10 initial dependency failure**: First R10 run in the fresh worktree exited 1 (tests 13, pass 5, fail 8 at file load) solely because `apps/tally-host` private SDK dependency was not installed (`ERR_MODULE_NOT_FOUND` for `@kaicreator/domain-harness`). Installed the verified pinned vendor tarball (SHA-256 `5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3`) with pnpm `--lockfile=false` into gitignored `node_modules`/`dist` and reran: **36/36 PASS**.

## Acceptance evidence mapping

- **Two intents -> two independent pending cards**: `proposals.test.mjs` in both modes (`用中缅语料训练 8 步；导入 MM-Dict 作为 FIT` -> `train` card with `direction:'zh-my'`, `maxSteps:8` and `intake` card with `source:'MM-Dict'`, `purpose:'FIT'`, distinct `proposalId`s, `status:'pending'`). Editing card A leaves card B deep-equal. Identical `messageId` retry dedupes cards; different text with same `messageId` rejected `MESSAGE_CONFLICT`.
- **Duplicate confirm only opens correct Task**: 3 confirmations on card A with different `confirmationId`s invoke `taskPort.createOrGet` exactly once and return identical `taskId`; card B confirmation creates its own distinct `taskId` with B's `values` (`purpose:'DEV'` vs A's edited `goal`). `OPEN_EXISTING` opens `targetTaskId` via `openExisting` and never calls `createOrGet`; invisible target denied `TARGET_NOT_VISIBLE`. All tasks have `initialStatus:'waitingUser'`, `autoStart:false`, `trainingTriggered:false`, `dispatched:false`.
- **Field completion / 补字段**: incomplete inputs (`帮我微调模型；帮我导入词典`) produce non-empty `missingFields` and confirm returns `MISSING_FIELDS` with zero task sink calls until `fillProposalFields` fills required fields. Forbidden authority keys (`token`, `role`, `approved`, `execute`, `permission`, `shell`) are rejected atomically so partial patches never leak through.
- **Expired proposals never dispatched**: `now === expiresAt` expires; `fillProposalFields` on expired returns `PROPOSAL_EXPIRED`; subsequent `confirmProposal` with earlier clock value (`now < expiresAt`) still returns `PROPOSAL_EXPIRED` with zero task sink calls.
- **Cross-day resume & source-attributed daily summary**: summaries partition by `(userId, projectId, versionId, localDate, timeZone)` with `Intl` IANA zone dates; carry `sourceRefs`, 64-hex `sourceDigests`, `sourceVersions`, `supersedes` and supersede old version on same-day re-archive. Next-day `continueCrossDay` returns yesterday's source-attributed clues and unexpired, grant-matching pending cards (which can be confirmed on day 2 into distinct tasks). Summaries are `clueOnly:true`, `authoritative:false`, `kind:'daily-clue'` and never treated as task state, approval or training instructions.
- **Revocation invalidation, project isolation, version switch, withdrawal**: revoked `auth` blocks confirmation (`AUTH_REVOKED`) and invalidates the pending card (`status:'invalidated'`), blocks `archiveDailySummary` and returns empty `summaries`/`pendingCards` on retrieval; re-granting a new `grantId`/`epoch` does not revive invalidated cards and rejects old-epoch cards with `AUTH_GRANT_CHANGED` and excludes old-epoch summaries. Project filter and `projectIds` ACL prevent cross-project memory/card leakage (`PROJECT_FORBIDDEN` for unauthorized project); version mismatch returns `VERSION_MISMATCH`. `withdrawSummary` is owner-only and idempotent; `revokeSourceRef` invalidates citing pending proposals and excludes citing summaries (both in Host filter and R14 `planMemory`).
- **No R14 -> explicit partial completion**: all paths report `completion: 'PARTIAL_NO_R14'`, `mode: 'MANUAL_FALLBACK'`, `r14Connected: false`, `partial: true` (result) and `manualEntryAvailable: true`. Missing export, wrong commit pin, digest mismatch and lookalike stub functions all fail capability probes and resolve to `PARTIAL_NO_R14` with specific `missingCapabilities` / `reasonCodes`.
- **Component versions & capability differences**: `CAPABILITY_MATRIX.md` and `CAPABILITY_MATRIX.json` list exact component version (`0.1.0-alpha.12`), commit (`56fd42b0...`), six module LF SHA-256s, six capability probe outcomes, R14 vs manual behavioral differences and lockfile/SDK non-upgrade rationale.

## NOT_RUN / NOT_APPLICABLE / boundary items (never inferred PASS)

| Item | Status | Reason / evidence |
|---|---|---|
| Real browser screenshots (`交互录像或截图` 中的截图) | **NOT_RUN(no real browser session launched)** | No browser automation session was launched by F01 builder. Logic-level state transition trace is recorded in `INTERACTION_TRACE.json` (`kind: 'LOGIC_INTERACTION_TRACE'`), and Web view/component logic is covered by `view.test.ts` + Vite production build. Real Chrome screenshots/journeys are explicitly owned by R11-H01 (#795) and R11-J01 (#798). |
| Real browser interaction video recording | **NOT_RUN(no real browser session launched)** | Same as above; not replaced by fabricated images. |
| Independent source Review (`review_policy: required`, non-builder context) | **NOT_RUN** | Builder must not self-sign review (`PROJECT_OVERRIDES.md`). Draft PR left open and unmerged for independent review. |
| Independent validation `concern` (`validation_owner: independent-validator`) and Hidden Validation | **NOT_RUN** | Held-out/independent gates belong to independent validator / V01; builder never executes or tunes to hidden validation. |
| Remote Woodpecker pipeline result on final pushed SHA | **NOT_RUN_AT_EVIDENCE_COMMIT_TIME** | Local gates above are real local runs. Woodpecker remote result, if triggered on push, is read back separately on GitHub/PR and never inferred from local PASS. |
| Host route registration, Host SQLite/DomainHarness persistence wiring, real installation package execution | **NOT_APPLICABLE_TO_F01_WRITE_SET** (owned by G01 #794) | F01 intentionally ships pure consumer state machine + React panel + adapter inside its four allowed directories and does not edit `apps/tally-host/**` or `engineering/index.tsx`. |
| GPU, real 1.8B training, model quality, sealed Test, production cutover, PR merge, closeout | **NOT_RUN / NOT_AUTHORIZED** | Outside F01 scope and forbidden by task contract. |

## Reusable feedback (consumer -> Domain Elements / upstream R14)

Reusable lessons with exact applicability conditions (apply to G01/H01 consumers of R14.1 pure functions; they are not evidence of other domains' correctness):

1. **Segment spans must cover `[0, text.length]` contiguously including separators** (`span[i].start === span[i-1].end`). Splitting on delimiters and trimming content for `fragment` is fine, but passing trimmed-only non-contiguous spans throws `SEGMENT`. Applicability: any consumer calling `planRoutes` on natural language strings with `；` / punctuation.
2. **`reduceProposal` schema uses per-property `required: true`** and rejects extra keys on the `schema` root object (`fields.mjs` `shape()`). Keep UI metadata (`label`, `options`, `fields` list) outside `schema.properties` objects passed in `policy.schema`. Also, `edit` responses include `REQUIRED` entries in `issues` for other still-empty required fields — filter `code !== 'REQUIRED'` when deciding whether an incremental field edit was accepted. Applicability: incremental multi-field forms on R14 proposals.
3. **`planMemory` conflict and merge keys use `(scope, subject, key, kind)`**, `byId` requires unique `id` without `@` ambiguity (since `parseRef` splits on `@`), and `sourceRefs` IDs matching record IDs in the same batch trigger `VERSION_MISMATCH` checks. For versioned daily summaries use `id = <unique per version summaryId>` (no `@`), `subject = summaryId`, `key = localDate`, `kind = 'inference'` (never `'fact'` for unverified summaries), `scope = user|project|version` (shared scope for all candidates so `OUT_OF_SCOPE` never misfires), and keep `sourceRefs` pointing to message/source IDs distinct from summary IDs. Pass withdrawn summary IDs and revoked message IDs in `revokedRefs` so `REVOKED` and `SOURCE_REVOKED` compose naturally. Applicability: any consumer adapting `planMemory` to partitioned summaries.
4. **Windows checkout CRLF breaks naive raw-file SHA-256 pinning of LF git blobs**: normalize `CRLF -> LF` (or hash via `git show <commit>:<path>` / git blob hash) and document the canonical byte basis. Applicability: cross-repo source pinning on Windows builders.
5. **Web runtime-gate and built-bundle gate constraints**: `runtime-gate.mjs` rejects `@kaicreator/*` imports other than static root DomainHarness in business `src`, rejects dynamic `import(expr)` and machine paths, and `checkWebDist` rejects **any** `@kaicreator/` substring inside emitted JS chunks (even non-import display strings). Avoid npm-scope display literals in Web-imported business strings and use relative imports to Tally contracts (as existing `continuity/intent.ts` and `ConversationPage.tsx` do). Applicability: any Web + business cross-package TS feature on `version/v2.2.0`.
6. **Fresh-worktree pnpm setup without lockfile changes**: pass `HTTP_PROXY`/`HTTPS_PROXY` (`127.0.0.1:10808` locally) and use `pnpm install --lockfile=false --node-linker=hoisted` plus the pinned DH 0.11.11 vendor tarball (`dist/vendor/kaicreator-domain-harness-0.11.11.tgz`, SHA-256 `5ea2a438...`) for packages declaring `file:dist/vendor/...`. Default isolated linker hides transitive `esbuild` from `tsc` on existing web tests. Applicability: Windows local builders running Web/Host tests in fresh R11 worktrees without touching lockfiles.
7. **Keep sparse-checkout CI green without faking R14**: when tests optionally consume an external repo checkout, register extra real-R14 tests conditionally (`if (hasVerifiedR14) test(...)`) rather than `t.skip()`, and never inject fake modules under an R14 label. Verified locally that both modes (`43/43` with R14, `26/26` without R14) report `skipped: 0` and `verify.mjs --ci` returns `CI_SOURCE_CHECKS_PASSED`.

## Rollback / isolation per L3

If F01 is not accepted: stop consuming `r11` exports and `r11/chat` panel (nothing in existing pages imports them yet — no production or legacy entry point was switched). Original R10 manual project flows and old locks remain untouched. Unaccepted outputs are isolated to the four F01 directories; no old lock or frozen assertion was modified. Revert is a clean revert of the F01 PR without touching migrated data because F01 writes no persistent store.
