# R11-F01 JIT Execution Contract

- Task: `R11-F01` (#793), AC5 `Task Chat 与跨日记忆的只读接入`.
- Integration target: `version/v2.2.0`.
- Integration base: `796109fbe8d65eca8878c380c81cccf7c06eba9b`, tree `fa06378dcac8e41396494f5b4140bbe2fc0ef622` (merge of A01 #801; matches `DISPATCH_CLAIMED` `expected_base_sha` and native predecessor completion).
- Source/test commit: `4791d937dfec3cfe2f9965ade6209c39f9fe4ea3`, tree `4d7c42b0f5ad92b117473b65f38ce6d24f019016`.
- Claim: #793 comment `8297583055` (`dispatch_id: tally-v220-r11-f01-builder-20270102-k3`, `session_ref: tally-r11-f01-20270102-k3`, `operator_id: zcode:tally-r11-f01-builder-k3`), branch `task/tally-i793-r11-f01-k3`.
- ADS 4.18.0 pin `2c395c55569fe2edf3f4135f12d3d069e526d0b7`; `agent_freedom: F1_BOUNDED_IMPLEMENTATION`; `execution_pack: JIT`.
- Allowed write set (strict, unchanged from Issue #793 contract):
  - `apps/tally-web/src/features/v220/engineering/r11/chat/`
  - `packages/tally-engineering-business/src/r11/`
  - `tests/v220/nodes/R11/F01/`
  - `docs/versions/v2.2.0/r11/evidence/F01/` (including this JIT pack, saved at `execution-pack/` per claim `execution_pack_ref`).
- Forbidden by contract: any path outside `allowed_changes`, frozen contract or denominator edits, overwriting old results, production deployment, preempting existing queues, plaintext credentials or private corpora, sealed Test usage, lockfile changes, merging PRs, self-signing independent review or Release.

## Behavioral invariants required by this pack

1. Two intents in one input produce two independent pending confirmation cards; sibling field edits never mutate the sibling card; the same `messageId` retried with identical content is idempotent and conflicting content is rejected.
2. Proposal lifecycle is intent proposal -> key-field completion (`fillProposalFields`) -> explicit user confirmation (`confirmProposal`) -> open original Task identity (`OPEN_EXISTING`) or idempotent create (`CREATE`).
3. Duplicate confirmation of the same proposal returns the same `taskId` with `duplicate: true`, never calls the task sink a second time, and confirming a sibling card returns that sibling's own Task and fields. Proposals with `OPEN_EXISTING` open `targetTaskId` and never create a replacement task; hidden/invisible targets fail closed with `TARGET_NOT_VISIBLE`.
4. Nothing in this concern dispatches execution or starts training. Created tasks start at `initialStatus: 'waitingUser'`, `autoStart: false`, with `dispatched: false` and `trainingTriggered: false` on every result.
5. Cross-day continuation finds yesterday's source-attributed summaries and still-valid pending proposals. Daily summaries partition by `(userId, projectId, versionId, localDate, timeZone)`, cite `sourceRefs` / `sourceDigests` / `sourceVersions`, and are clue-only (`clueOnly: true`, `authoritative: false`, `kind: 'daily-clue'`). Authorization is re-checked on every retrieval; revocation, grant epoch change, version switch, project switch, source revocation and summary withdrawal block stale or cross-project reuse. Re-archiving a day supersedes its prior version.
6. Proposals bind `expiresAt` and grant identity. `now >= expiresAt` is expired, can never dispatch (even on clock skew back or later field edits), and binding fields `token/role/approved/execute/...` are rejected atomically.
7. Domain Elements R14.1 is consumed via an injected bindings adapter pinned to commit `56fd42b0203c93d3543e8453c462e7eb2dfd6a79`, package `0.1.0-alpha.12`, verified by commit pin, LF-normalized module SHA-256 digests, export presence and behavioral probes across `planRoutes`, `reduceProposal`, `guardTransition`, `planMemory`, `validateTemplate`, `assessData`. No lockfile or package manifest is upgraded to force R14 in.
8. When R14 is absent, partial, pin-mismatched, digest-mismatched or fails probes, completion is explicitly `PARTIAL_NO_R14` (`mode: MANUAL_FALLBACK`, `partial: true`, `r14Connected: false` at result and card level and a visible `PARTIAL_NO_R14 / 部分完成` UI badge), and deterministic manual entry remains available (`manualEntryAvailable: true`, always rendered in UI).
9. Dependencies are installed with pnpm (`--lockfile=false --node-linker=hoisted`) and no `package.json` or lockfile is modified.

## Completion boundary

Local Node 24 tests, Web tests, production build, typechecks and runtime gate passing is builder-local evidence only. It is NOT independent review PASS, NOT real-browser journey PASS, NOT Host wiring (G01), NOT V01/Z01 acceptance and NOT Release PASS. PR is opened as Draft against `version/v2.2.0` without merging and without self-approval.
