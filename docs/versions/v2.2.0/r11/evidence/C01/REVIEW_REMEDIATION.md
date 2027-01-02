# R11-C01 Review and CI Remediation

Historical source/evidence commits (retained in Git history):
- `f934cf59b46602a96b743f012feb32a508dbda01` / `727682c31e98e512a4cbb2d276d800a1b2af1ac6` (original implementation; Woodpecker #1174 FAIL and first review FAIL)
- `832bfa7b93ed022c0dc13c439a229708fa082cd9` / `32de72ed6c1bfb6d7dc72eea713351cdcc283429` (CI #1174 and first review remediation; incremental review FAIL)
- Current source: `cec5fa0c8fb65ecd7d41e90ee779b220ecb8a885` / tree `dcf881c5bcc7e7a7c836e9347cf5bbc845278d4d`

## Third independent review (final) and CI status

- Third-round independent review of source `cec5fa0c8fb65ecd7d41e90ee779b220ecb8a885` / tree `dcf881c5bcc7e7a7c836e9347cf5bbc845278d4d`: **PASS**, P0/P1/P2 = 0, P3 = 4 non-blocking. This is the independent reviewer's verdict; the builder does not self-sign it.
- Woodpecker #1188 on head `6105e0eb38b8d1fa5c82eb2ae7a7dc0fce011d00` was **CANCELED**, not PASS (https://ci.kaicreator.com/repos/12/pipeline/1188/1). Historical #1174 FAIL remains retained; this final evidence commit is pushed only to trigger a fresh exact-SHA pipeline and does not reinterpret canceled as success.

## Incremental review round 2 (P1)

| Finding | Remediation | Fault counterexample |
|---|---|---|
| launcher spawn后 launch.json 写失败/缺失时 submit 直接 markWorkerFailed 释放设备，同卡两个 Worker 同时存活 | Launcher exits 12 for spawned-but-receipt-write failure (10 pre-spawn); submit records DISPATCH, then discovers launch receipt/identity; launch failure never calls markWorkerFailed until resolveLaunch+treeOf confirms real exit; unconfirmed keeps unknown/lease; live OS-birth-verified identity discovered from worker identity file and recorded with real osBirthMs | C01-14: forced receipt failure after spawn; launch.json absent, worker identity present/live, launch birth matches osBirthMs, lease held, domain unknown, second project on same device rejected, only one worker/identity, confirmExit false; cancel then confirmed failure releases |
| observe/confirmExit 对 failed 行无条件短路 true/failed | Failed rows run rowExitState over DB identity, launch receipt and live discoverable identity trees; observe returns unknown while any controlled process lives; confirmExit returns true only when tree is really exited (or DISPATCH proves never launched) | C01-15: forces row failed while worker alive; confirmExit false, observe unknown, tree still root; after real kill confirmExit true and observe failed |
| recordLaunch 保存 null 而非真实 osBirthMs；launch 回执失败身份不可发现 | `liveBirth` queries real osBirthMs (retry) on receipt/identity discovery; `recordLaunch` stores it and upgrades existing null birth; receipt failure identity file discovery verifies live OS birth then records launch+persists DB identity | C01-14 asserts launch birth non-null, within 2500ms of osBirthMs, and DB identity intact |
| launches 表改变已发布 r11-worker/1 | r11-worker/1 restored unchanged; launches table added via `r11-worker/2` `CREATE TABLE IF NOT EXISTS`; `r11WorkerMigrations` exported and applied by helpers | C01-16 asserts migration ids/order, v1 has no launches SQL, v2 creates launches |
| inFlightLaunches 授权窗口与死断言 | Authorization awaited before inFlight add/check; finally always removes; denied submit leak counterexample; empty cancel branch removed; redundant/dead assertion removed | C01-10 denied submit then observe returns unknown (not waiting); C01-13 members empty assertion instead of tautological root-null recheck |

## Independent review round 1 (P1/P2), retained

| Finding | Remediation | Fault counterexample |
|---|---|---|
| P1-1 DB-authoritative identity; disk must not redirect cancel | append-once SQLite identity; drift logged; cancel/tree/confirmExit use DB identity + OS birth + controlled tree | C01-08 |
| P1-2 crash windows / exit-before-identity reconcile to failed, free device | launch receipts + DISPATCH marker + explicit reconciliation; unconfirmed now stays unknown/lease per round-2 correction | C01-09 |
| P2 epoch mandatory, real OS tree/orphans/kill tree, running/waiting status, File NOT_DIRECTORY 409, authorize, missing lease, RunSpec budget | state/port/process-tree remediation and helpers | C01-05, 10, 11, 12, 13 |

## Woodpecker #1174 FAIL, retained

See `ci-1174-failure.txt`. Root cause: source-only CI lacks apps/tally-host dependencies while C01 imported host storage at module load. Fixed with lazy catalog, type-only storage imports, node:sqlite test-store fallback. Verified clean Linux without host node_modules: R11 source 40/40 PASS.
