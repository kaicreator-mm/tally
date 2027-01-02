# R11-G01 Host Route Contract (Round 2)

Source: `8eeb49f545e3d5333583dd9995cd0e01ea4d610d` (tree `2efeee54c84655a463fdc9d95f006ff52fbb1920`), base `6537c1b7` (tree `21756bbb0a527bfe1937cd85d8b5036ac5a593d4`).
Mounted by `registerRoutes` as `GET /api/v1/engineering/r11` and `POST /api/v1/engineering/r11` (same `r11Routes` used by the temporary Host tests).

## Authority and transport

- Both methods require a live Host session (`sessions.live` for GET, `sessions.writer` + CSRF for POST). Actor is derived only from the session account; HTTP body fields `actor`, `userId`, `auth`, `session`, `grantId`, `grantEpoch`, `workDir`, `python`, `workerEntry`, `entry`, `root` are rejected with 422.
- `projectId`/`versionId` must name an existing version under a project grant. GET requires `read` or `write`; POST requires `write` except the read-only action allowlist (`preflight`, `evalReview`, `evalRecompute`, `evalReevaluate`, `reload`, `chatContinue`, `chatList`) which also accepts `read`. Missing grant -> 403. Cross-project/version rows are never returned.
- Every POST body must carry `revision` equal to the current per-project/version R11 revision; stale revision -> 409 `CONFLICT` before any effect. Every response returns `revision`; read-only actions/GET never bump it, mutating commands bump exactly once (idempotent repeats do not bump).
- Grant changes and revocations bump the Host grant epoch (`r11_grant_state`); re-granting starts a fresh chat/memory partition. Revoked users receive 403 for all R11 projections and actions.
- Host-owned paths: `dataRoot` (default `<store dir>/r11`), `intakeRoot` (default `<dataRoot>/intake`), `workerRoot` (`<dataRoot>/workers`), train work dir (`<dataRoot>/train/<planId>/attempt-<n>`). Device allowlist defaults to `['cpu-0']`; only registered devices are accepted. Python executable, worker/train/reload entries, external occupancy probe and R14 bindings enter only through trusted `registerRoutes` options (`r11`), never HTTP.

## GET projection

`GET /api/v1/engineering/r11?projectId=&versionId=` returns only authorized rows for that project/version:
`revision`, `plan`/`plans` (public plan metadata, not fit/dev rows), `attempts` (effect, planId, exact attempt number, state, device, worker state/epoch, lease expiry, checkpoint ids, last event), `deliveries` (verified result receipt values), `evaluations` (recordDigest, winner, createdAt, READ_ONLY `review` CompareDTO and per-direction `table` for DEV/RETENTION with baseline/candidate mean quality, scored samples, failure rate, cost ms/mib and budget steps/tokens), `intakes`, `trains` (delivered fixed-train receipts), `worker` (installed flag/entry/devices), and `chat` scoped to session actor + project + version + grant epoch.

## Attempt identity and resolution

Every submitted attempt is stored in `r11_attempts(effect, project, version, plan_id, attempt, body)` (additive migration `r11-g01/2`). Any action addressing an attempt accepts `effect` (and optional `attempt`, `planId`) and resolves that exact record: `attempt` mismatch, `planId` mismatch or `runEffect(attempt) !== effect` -> 409. A caller holding an old effect can only observe/cancel/recover/deliver/reload that old attempt; it never falls through to the plan's newer attempt. Legacy rows without `r11_attempts` are reconstructed only by matching `domain_attempts.request` hash across frozen plan attempts.

## POST actions

| action | required fields | behavior / idempotency |
|---|---|---|
| `plan` | `kind: cpu-fixture|fixed-train`, `device?`, `runLock` or `runSpec+recipe+fit+dev+retention?` | Validates D01 mapping (`createFixedTrainingRequest` for fixed-train), computes `planId`/digest; persists plan only, never trains or creates attempts. Same plan returns existing plan without bump. |
| `preflight` | `planId`, `device?` | Read-only, side-effect free checks: permission, revision, allowlisted device, `existsSync(workerEntry)` (missing -> 503 before any ledger), train entry for fixed-train, work-dir containment, external occupancy. |
| `submit` | `planId`, `confirm:true`, `resume?` | Explicit commit for both kinds; rechecks worker/train entries and external occupancy. Fixture uses C01 `createPersistentWorkerPort`; fixed-train uses the Host fixed train worker port sharing the same C01 ledger/lease tables and protocol. Both go through `executeOnce` (effect = `runEffect(attempt)`, `domain_attempts` + `r11_workers` + `r11_worker_leases` + timeline). Existing running/unknown/complete attempt is only observed (no new attempt). `resume:true` (fixture) consumes the single checkpoint after confirmed failure. |
| `train` | `planId`, `confirm:true` | Explicit fixed-train alias of `submit`; validates kind, runs worker/executeOnce/lease/ledger, no direct Host training. Never auto-started by plan/preflight. |
| `observe` | exact `effect`/`planId` (+ `attempt?`) | Re-observes that exact attempt via `executeOnce`/worker port with stored epoch/checkpoint; returns `running|waiting|unknown|failed|complete` + receipt; rechecks permission after training before returning; registers fixture checkpoint; never creates a new attempt or bumps revision. |
| `cancel` | exact `effect`/`planId` (+ `attempt?`) | `cancelObserved` on that exact attempt using Host DB identity/tree; bumps revision. |
| `recover` | exact `effect`/`planId` (+ `attempt?`) | Re-observes exact attempt; failed/unknown uses `confirmWorkerFailure` (OS exit proof) before reporting failed and `nextAttempt`; never auto-starts a new attempt; bumps revision. |
| `deliver` | exact `effect`/`planId` (+ `attempt?`), `confirm:true` | Requires that exact attempt's complete receipt, verifies `sha256(value)`, rechecks permission before/after, writes `r11_deliveries` once per effect, updates plan `delivered` only when `plan.effect` equals this effect; repeated delivery idempotent without re-writing state. |
| `reload` | fixed-train `planId` + `effect` (+ `attempt?`) | Read-only D01 independent-process reload of Host-derived `train/<planId>/attempt-<n>/result.json`; requires exact complete attempt receipt; read grant allowed; no revision bump. |
| `intake` | `manifest` | Host validates manifest project/version and relative paths inside `intakeRoot`; runs B01 `importR11Intake` with Host-derived output dir; persists sourceLock/counts/pins only; same manifest idempotent. |
| `evalSeal` | `input` | E01 `freezeEvaluation`; persists sealed record per digest; same digest idempotent; never returns raw corpus. |
| `evalReview` | `recordDigest` | E01 READ_ONLY review of persisted record + per-direction table; scoped project/version; read grant allowed. |
| `evalRecompute` | `recordDigest`, `input` | E01 FULL_CPU_REPLAY recompute against authorized raw input; read grant allowed; tamper returns `ok:false`. |
| `evalReevaluate` | `recordDigest`, `input` | E01 D2 re-evaluation pinned to stored candidate/runLock (mismatch -> 409); read grant allowed. |
| `chatSend` | `messageId`, `text`, `timeZone?`, `ttlMs?` | F01 `submitChatInput` persisted per user/project/version/grant epoch; timeZone validated and stored; two-intent text yields separate pending cards; `ALREADY_RECORDED` idempotent. |
| `chatFill` | `proposalId`, `patch` | F01 `fillProposalFields` persisted. |
| `chatConfirm` | `proposalId`, `confirmationId?` | F01 `confirmProposal` with Host TaskPort; receipt creation + consumed chat state + revision commit atomically in one SQLite transaction; receipt-only (`r11_task_receipts`, `autoStart:false`); repeated confirm `ALREADY_OPENED`; OPEN_EXISTING opens visible receipt only; never writes `dispatch_requests`/`domain_attempts`. |
| `chatArchive` / `chatContinue` / `chatList` | `timeZone?` / `lookbackDays?` / `date?` | F01 source-attributed daily clue archive and cross-day continuation, isolated by user/project/version/grant+epoch and source revocation; continuation/listing read-only. |
| `chatWithdraw` / `chatRevoke` | `summaryId` / `messageId` | F01 withdraw/revoke persisted; revoked sources invalidate pending cards and remove clues. |

Error vocabulary: 403 `FORBIDDEN`, 404 `NOT_FOUND`, 409 `CONFLICT` (stale revision, attempt mismatch, busy device, invalid state), 422 `INVALID_INPUT` (repairable field path), 503 `SOURCE_UNAVAILABLE` (missing fixed worker/train entries).

## Public migration registration

`registerMigrations()` and `withCutover()` register `r11-worker/1`, `r11-worker/2`, `r11-g01/1` and additive `r11-g01/2` after the cutover fence. `r11-g01/1` is unchanged from Round 1; `r11-g01/2` adds `r11_attempts`. Published `r11-worker/1` remains unchanged.
