# R11-F01 Review Checklist

Source commit under review: `4791d937dfec3cfe2f9965ade6209c39f9fe4ea3` (tree `4d7c42b0f5ad92b117473b65f38ce6d24f019016`).
Base: `796109fbe8d65eca8878c380c81cccf7c06eba9b` (`origin/version/v2.2.0`).

**Authority note:** Items below marked `[x]` are builder self-checks with local reproducible evidence only. Independent Review, Independent Validation (concern / V01), Hidden Validation and Release Qualification are **NOT** signed here. Per task contract `validation_owner: independent-validator`, `review_policy: required`, builder self-review is not independent review.

## Builder self-checks (local evidence)

- [x] Strict write set respected: `git show --stat 4791d937` touches only `apps/tally-web/src/features/v220/engineering/r11/chat/` (4 files), `packages/tally-engineering-business/src/r11/` (6 files), `tests/v220/nodes/R11/F01/` (4 files). Evidence files live only under `docs/versions/v2.2.0/r11/evidence/F01/` in a separate commit.
- [x] No manifest or lockfile edits: `package.json`, `package-lock.json`, `pnpm-lock.yaml` and `scripts/v220/targets.json` unchanged (`git diff origin/version/v2.2.0 --stat` on source commit shows only the 14 allowed source/test files).
- [x] Tests written and executed RED first: `RED_NODE.txt` and `RED_WEB.txt` preserve exit 1 `ERR_MODULE_NOT_FOUND` failures.
- [x] Two intents -> two independent pending cards: verified in both manual and real R14 modes; card edit isolation and messageId idempotency/conflict checked.
- [x] Duplicate confirm opens only the correct Task: 3 confirms on card A with 3 distinct `confirmationId`s produce 1 physical `taskPort.createOrGet` call and identical `taskId`; card B then opens its own distinct `taskId` with B's values; `OPEN_EXISTING` opens original `targetTaskId` and never calls `createOrGet`; hidden target returns `TARGET_NOT_VISIBLE`.
- [x] Missing fields gate confirm; forbidden keys (`token`, `role`, `approved`, `execute`, `permission`, `shell`) rejected atomically; expiry at `now === expiresAt` blocks forever, cannot be revived by `fillProposalFields` or backward clock skew.
- [x] Cross-day resume, revocation invalidation, grant-epoch rotation invalidation, project isolation, version-switch denial, source revocation, summary withdrawal (owner-only, idempotent) and supersede-on-rearchive all tested in both modes and pass.
- [x] Summary provenance and non-authority: `sourceRefs` contains only that partition's source messages, `sourceDigests` are 64-hex digests, `sourceVersions` recorded, `clueOnly: true`, `authoritative: false`, `kind: 'daily-clue'`; summary text cites `[src:<messageId>]`. Summaries are never fed into task creation without explicit proposal + confirm.
- [x] No direct training / dispatch: `dispatched: false`, `trainingTriggered: false`, `initialStatus: 'waitingUser'`, `autoStart: false` on all paths; R14 `guardTransition` checked for `ask` -> `waitingUser`.
- [x] R14.1 pinned to exact implementation commit `56fd42b0203c93d3543e8453c462e7eb2dfd6a79` (`0.1.0-alpha.12`); module SHA-256 verified on LF-normalized bytes; wrong commit, wrong digest, missing exports and lookalike stubs all rejected to explicit `PARTIAL_NO_R14`.
- [x] No-R14 explicit partial completion: machine fields (`completion`, `mode`, `r14Connected`, `partial`, `capability.missingCapabilities`), card fields, view model banner (`PARTIAL_NO_R14` + `部分完成`) and DOM data attribute (`data-r14-completion="PARTIAL_NO_R14"`).
- [x] Deterministic manual entry always available: business `createManualProposal` works with `r14: null`, is idempotent by `entryId` or canonical content hash, requires confirmation; UI `<section data-manual-entry="always">` renders unconditionally.
- [x] Runtime & bundle closure gates pass: `npm run verify:runtime` (`ok=true, findings=[]`) and `node scripts/v220/runtime-gate.mjs --web-dist apps/tally-web/dist` (`ok=true`).
- [x] Commit trailers carry `Refs: #793` on both source and evidence commits (`scripts/check-trailers.sh` semantics).
- [x] No raw corpus, model weights, credentials, or machine absolute paths committed. Evidence logs sanitized to `<WORKTREE>` / `<USER_HOME>`. Temporary logs and scripts kept outside the repo in `_tmp/tally-i793-r11-f01/`.

## Items deliberately NOT marked PASS

- Independent code Review by a non-builder context: **NOT_RUN** (no self-signing).
- Independent validator `concern` gate (V01/independent-validator): **NOT_RUN**.
- Real Chrome screenshots / interaction video recording: **NOT_RUN** (logic trace in `INTERACTION_TRACE.json` only; real browser UI journeys owned by H01 #795 / J01 #798).
- Remote Woodpecker pipeline on pushed PR head: recorded from GitHub/Woodpecker read-back if available in PR body, otherwise **NOT_RUN** at commit time; never inferred from local green.
- Host route wiring / persistence through DomainHarness Host (G01 #794), Workspace five-phase page integration (H01 #795): **NOT_APPLICABLE** to F01 write set (F01 provides the consumer modules and props for G01/H01 to wire).
- GPU, real training, sealed Test, production deployment, merge to `version/v2.2.0`: **NOT_RUN / NOT_AUTHORIZED** by this task.
