# R11-G01 Review History (Round 1 FAIL retained; Round 2 remediation)

## Round 1 independent review verdict: FAIL (retained, not overwritten)

Reviewed original G01 source `01278f6811b0ab8f9f0408861f787666121e2045` / tree `fb185af2a58059fa382a368bb491c59f781e03c4`
and evidence `171d051313ed0aef6f197186d8c6659239d82ab6` / tree `27b6b2255235b0d3ec0a407955bf6f8b6c4414cc`
on branch `task/tally-i794-r11-g01-k3` (Draft PR #807). After the requested B01 tsc hotfix merge, the branch was rebased
onto `version/v2.2.0` at `6537c1b7` (tree `21756bbb0a527bfe1937cd85d8b5036ac5a593d4`); the rebased pre-remediation commits
are source `c01faaf4` / tree `dac5a2411c8e477dd10a33b699d3fc9b08ed1506` and evidence `3a1dae39` / tree
`0a4ed95ccb154b4286ab91cda5080a176dde31ce`. The FAIL findings below are preserved verbatim in substance:

1. D01 train 禁止 spawnSync 直接训练，改走 C01 PersistentWorkerPort/executeOnce/lease/domain_attempts/r11_workers，缺 workerEntry 在账本前拒绝，训练后/交付前 recheck，effect 走 runEffect，deliver 用统一 receipt 不重复写 delivered。
2. resolvePlanOrEffect 必须按调用者 effect+attempt 精确定位，旧 effect 不得操作新 attempt。
3. 用生产 Store/registerRoutes/openKnown/withCutover 做真实迁移/回退测试，生产安装包删 worker-entry 后真实 stage/start 预检失败，旧程序打开已迁移库被拒。
4. 覆盖真正 unknown 失联、同步 revision 与只读 bump 规则。
5. E01 只读授权可查看逐方向质量/失败率/成本 compare，调整 GET 与 POST 权限。
6. 清理 P3 complete state 分支、timeZone 丢弃、receipt 原子性和未使用 import。

Constraints recorded at review: do not modify out-of-write-set E01 `study-bridge.ts` or `.woodpecker/ci.yaml`; the 180s
R11 wrapper timeout is assigned to a separate mainline C01 performance fix and must not be waived or fixed from G01.

## Round 2 remediation mapping

| Review item | Remediation (source `8eeb49f545e3d5333583dd9995cd0e01ea4d610d` / tree `2efeee54c84655a463fdc9d95f006ff52fbb1920`) | Counterexamples |
|---|---|---|
| 1. D01 train durable worker | Removed Host `spawnSync` training. `train`/`submit` for fixed-train now create a real `Attempt` (provider `r11-fixed-train`, build planId, inputs `runSpec.sourceLock`, effect `runEffect`), go through `executeOnce`, C01 ledger tables/helpers (`r11_device_epochs`, `r11_worker_leases`, `r11_workers`, timeline/lease log), `cancelObserved`/`confirmWorkerFailure`, and a fixed Host-owned train entry/port (`routes/r11/train-worker.ts`, `routes/r11/train-worker-entry.ts`) because C01's fixed entry is fixture-only and C01 files are outside G01 write set. Missing worker-entry or train entry returns 503 before any `domain_attempts`/`r11_workers`/lease row. Observe rechecks after training; deliver rechecks before receipt verification and before write; deliver uses the single `domain_attempts` receipt, writes `r11_deliveries` once, updates plan `delivered` only when `plan.effect = effect` and `state <> 'delivered'`. | G01-04 (effect=runEffect, domain_attempts+r11_workers+lease+timeline, complete/observe, deliver once/idempotent, resubmit observes only, reload, restart), G01-11 (missing worker-entry 503 zero ledger for fixed train), G01-12 (revoke before observe 403 keeps running; revoke before deliver 403 writes no delivery). |
| 2. Exact effect+attempt resolution | Added additive `r11-g01/2` table `r11_attempts(effect, project, version, plan_id, attempt, body)`; `resolveAttempt` requires the caller effect and optional attempt to match the stored attempt, verifies `runEffect`, cross-checks planId, and reconstructs legacy attempts by matching `domain_attempts.request` hash. Observe/cancel/recover/deliver/reload all use the exact resolved attempt; old effect can never target the newer attempt. | G01-13 (old effect observe/cancel/recover/retrieve stay attempt 1/failed; mismatch attempt 2 is 409; new effect completes and delivers as attempt 2; old effect deliver/cancel 409). |
| 3. Production migration/rollback/install preflight | `production.test.mjs` G01-16 uses real `createNew`/`openKnown`/`withCutover(CUTOVER)`/`registerRoutes` on the pinned SDK Store: old DB with real `previousRegistry` lock, upgrade to full public migrations, old lock valid via `state.valid` and public `/api/v1/engineering` projection, old program `openKnown` on migrated layout refused (`UNREGISTERED_MIGRATION`), paired pre-migration copy opens with old migrations and old lock, additive `r11-g01/1 -> /2` keeps rows. G01-17 runs real `stage.mjs` (991-file package), checks worker-entry/train-worker-entry in manifest, deletes `worker-entry.ts` from the installed package, verifies real `start.mjs` with original pin fails `UNVERIFIED_PACKAGE`, then rewrites a consistent manifest/pin, starts the real installed Host, and verifies preflight/submit return 503 with 0 `domain_attempts`/`r11_workers`/`r11_worker_leases`. | G01-16, G01-17, G01-08/G01-09 (source-only fallback assertions retained for SDK-less CI). |
| 4. True unknown + revision rules | G01-14 deletes the active lease row while the worker is alive: observe returns `unknown` without bumping revision, GET shows unknown/running with null lease expiry, same-plan submit observes only (attempt 1), other project submit 409, recover stays unknown/unreconciled with no next attempt, restored lease allows controlled cancel + confirmed failure/nextAttempt 2. G01-15 asserts GET/preflight/observe/evalReview/evalRecompute/evalReevaluate/chatContinue/chatList/reload/idempotent commands keep the revision, and mutating commands return exactly the stored bumped revision. | G01-14, G01-15. |
| 5. E01 read-only authorization | GET `evaluations` now returns `review` (READ_ONLY `CompareDTO`) and `table` per direction for DEV/RETENTION with baseline/candidate mean quality, scored samples, failure rate, cost (ms/mib), budget steps/tokens and verdicts. `evalReview`, `evalRecompute`, `evalReevaluate` (plus preflight/reload/chatContinue/chatList) are allowed for `read` grants; all mutating actions still require `write`. | G01-06 (second user with `read` grant: GET table/compare, POST evalReview + evalRecompute 200; evalSeal/chatSend 403; owner revoke 403; cross-project 404). |
| 6. P3 cleanup | Removed dead `state==='complete'?'submitted':'submitted'` branch and the redundant existing-attempt plan write; `timeZone` is validated and threaded into chat state/cards/archive; TaskPort receipt insert now commits in the same SQLite transaction as consumed chat state + revision (`chatSaveTx` extra); unused imports removed from route/train worker/tests. | G01-18 (conflicting task id rolls back both receipt and consumed card; retry commits both atomically), G01-07 timeZone assertion. |

## Round 2 status

- Focused G01: **19/19 pass** (0 fail/skip), source-only without SDK node_modules: **19/19 pass**.
- R10 full verify: **36/36 + host tsc + contracts tsc exit 0** (B01 hotfix merged); A02 **38/38**; E01 **24/24**; Web **192/192** + build; runtime gate ok; stage/smoke **991 files**; production e2e PASS.
- R11 full `verify.mjs --task R11 --source`: still **TIMEOUT exit 2** at the script's 180s child timeout (combined R11 suite; C01 performance fix assigned to mainline; not a G01 assertion failure and not fixed from G01).
- Independent re-review, exact-SHA Woodpecker and merge/release: **NOT_RUN**; builder does not self-sign.
