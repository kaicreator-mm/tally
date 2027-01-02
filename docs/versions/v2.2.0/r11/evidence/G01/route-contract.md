# R11-G01 Host Route Contract

Source: `01278f6811b0ab8f9f0408861f787666121e2045` (tree `fb185af2a58059fa382a368bb491c59f781e03c4`).
Mounted by `registerRoutes` as `GET /api/v1/engineering/r11` and `POST /api/v1/engineering/r11` (same `r11Routes` used by the temporary Host tests).

## Authority and transport

- Both methods require a live Host session (`sessions.live` for GET, `sessions.writer` + CSRF for POST). Actor is derived only from the session account; HTTP body fields `actor`, `userId`, `auth`, `session`, `grantId`, `grantEpoch`, `workDir`, `python`, `workerEntry`, `entry`, `root` are rejected with 422.
- `projectId`/`versionId` must name an existing version under a project grant (`read` or `write` for GET; `write` for POST). Missing grant -> 403. Cross-project/version rows are never returned.
- Every POST body must carry `revision` equal to the current per-project/version R11 revision; stale revision -> 409 `CONFLICT` before any effect. Mutating actions bump the revision; preflight/observe/review reads do not.
- Grant changes and revocations bump the Host grant epoch (`r11_grant_state`); re-granting starts a fresh chat/memory partition. Revoked users receive 403 for all R11 projections and actions.
- Host-owned paths: `dataRoot` (default `<store dir>/r11`), `intakeRoot` (default `<dataRoot>/intake`), `workerRoot` (`<dataRoot>/workers`), train work dir (`<dataRoot>/train/<planId>/run-<runId>`). Device allowlist defaults to `['cpu-0']`; only registered devices are accepted. Python executable, worker/train/reload entries, external occupancy probe and R14 bindings enter only through trusted `registerRoutes` options (`r11`), never HTTP.

## GET projection

`GET /api/v1/engineering/r11?projectId=&versionId=` returns only authorized rows for that project/version:
`revision`, `plan`/`plans` (public plan metadata, not fit/dev rows), `attempts` (effect, planId, state, device, worker state/epoch, lease expiry, registered checkpoint ids, last event), `deliveries` (verified result receipt values), `evaluations` (recordDigest, winner, createdAt), `intakes` (sourceLock, counts, trainingAuthorized, read-only readback summary), `trains` (runId, resultDigest, actualSteps), `worker` (installed flag/entry/devices), and `chat` scoped to the session actor + project + version + grant epoch (proposal cards, active daily clues, task receipts).

## POST actions

| action | required fields | behavior / idempotency |
|---|---|---|
| `plan` | `kind: cpu-fixture|fixed-train`, `device?`, `runLock` or `runSpec+recipe+fit+dev+retention?` | Validates D01 mapping (`createFixedTrainingRequest` for fixed-train), computes `planId`/digest; persists plan only, never trains or creates attempts. Same plan returns existing plan. |
| `preflight` | `planId`, `device?` | Side-effect free checks: permission, revision, allowlisted device, `existsSync(workerEntry)` (missing -> 503 before any `domain_attempts`), train/reload entries for fixed-train, external occupancy. |
| `submit` | `planId`, `confirm:true`, `resume?` | Explicit fixture commit; rechecks worker entry and external occupancy, then C01 PersistentWorkerPort through `executeOnce` (single durable effect, `domain_attempts`+`r11_workers`). Existing running/unknown attempt is only observed, never duplicated. `resume:true` consumes the single committed checkpoint after confirmed failure. |
| `observe` | `planId` or `effect` | Re-observes through the durable effect with stored epoch/checkpoint; returns `running|waiting|unknown|failed|complete` plus receipt; registers disk checkpoint through C01 `port.checkpoint`; never creates a new attempt. |
| `cancel` | `planId` or `effect` | `cancelObserved` using Host DB identity/tree; bumps revision. |
| `recover` | `planId` or `effect` | Re-observes; for failed/unknown uses `confirmWorkerFailure` (OS exit proof) before reporting failed and `nextAttempt`; never auto-starts a new attempt. |
| `deliver` | `effect`/`planId`, `confirm:true` | Requires complete attempt receipt, verifies `sha256(value)`; persists `r11_deliveries` once per effect and is idempotent; bumps revision. |
| `intake` | `manifest` | Host validates manifest project/version and relative paths inside `intakeRoot`; runs B01 `importR11Intake` with Host-derived output dir/stateFile false; persists sourceLock/counts/pins only; same manifest idempotent. |
| `train` | `planId`, `confirm:true`, `runId?` | Explicit D01 fixed CPU entry run in Host-owned work dir; persists `r11_train_runs` + delivery projection; same plan/runId idempotent; never triggered by plan/preflight. |
| `reload` | `planId`, `runId?` | D01 independent-process reload of Host-derived result path with plan DEV rows; read-only. |
| `evalSeal` | `input` | E01 `freezeEvaluation`; persists sealed record per digest; same digest idempotent; never returns raw corpus. |
| `evalReview` | `recordDigest` | E01 READ_ONLY review of persisted record; scoped project/version (cross-project 404). |
| `evalRecompute` | `recordDigest`, `input` | E01 FULL_CPU_REPLAY recompute against authorized raw input; tamper returns `ok:false`. |
| `evalReevaluate` | `recordDigest`, `input` | E01 D2 re-evaluation pinned to stored candidate/runLock; mismatch -> 409. |
| `chatSend` | `messageId`, `text`, `timeZone?`, `ttlMs?` | F01 `submitChatInput` persisted per user/project/version/grant epoch; two-intent text yields separate pending cards; `ALREADY_RECORDED` idempotent. |
| `chatFill` | `proposalId`, `patch` | F01 `fillProposalFields` persisted. |
| `chatConfirm` | `proposalId`, `confirmationId?` | F01 `confirmProposal` with Host TaskPort writing only `r11_task_receipts` (`autoStart:false`); repeated confirm returns `ALREADY_OPENED` with same task; OPEN_EXISTING opens visible receipt only; never writes `dispatch_requests`/`domain_attempts`. |
| `chatArchive` / `chatContinue` / `chatList` | `timeZone?` / `lookbackDays?` / `date?` | F01 source-attributed daily clue archive and cross-day continuation, isolated by user/project/version/grant+epoch and source revocation. |
| `chatWithdraw` / `chatRevoke` | `summaryId` / `messageId` | F01 withdraw/revoke persisted; revoked sources invalidate pending cards and remove clues. |

Error vocabulary: 403 `FORBIDDEN`, 404 `NOT_FOUND`, 409 `CONFLICT` (stale revision, busy device, invalid state), 422 `INVALID_INPUT` (repairable field path), 503 `SOURCE_UNAVAILABLE` (missing fixed worker/train entries).

## Public migration registration

`registerMigrations()` and `withCutover()` register `r11-worker/1`, `r11-worker/2` and `r11-g01/1` after the cutover fence. `r11-g01/1` is additive: `r11_state`, `r11_grant_state`, `r11_plans`, `r11_attempt_plans`, `r11_deliveries`, `r11_eval_records`, `r11_intakes`, `r11_chat_states`, `r11_task_receipts`, `r11_train_runs`. Published `r11-worker/1` remains unchanged.
