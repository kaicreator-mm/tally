# R11-B01 Implementation Evidence (R3 after R2 re-review FAIL remediation)

> 保留全部历史审查失败：R1 与 R2 两轮独立审查均为 **FAIL**，原文逐字保存在 `REVIEW_HISTORY.md`；R1 快照归档在 `review-history/r1/`（R1 `SHA256SUMS` 19 项字节验证通过），R2 自产快照归档在 `review-history/r2/`（R2 原 `SHA256SUMS` 中 24 项 R2 自产条目字节验证通过）。CI PASS 从未替代 review PASS：R1 #1181 PASS 后 R1 review FAIL；R2 期间 #1193 **CANCELED**（保留 `CANCELED/NOT_PASS`），随后 R2 HEAD `e9d26feb` 的 #1194 **PASS**（05:47:27Z），但 R2 复审仍 **FAIL**。

- Issue / Task: [#789](https://github.com/kaicreator-mm/tally/issues/789) `R11-B01`；Draft PR [#806](https://github.com/kaicreator-mm/tally/pull/806)（保持 Draft，未合并、未自签）。
- Claim: #789 comment `8297579748`（`operator_id: zcode:tally-r11-b01-builder-k3`）。
- Integration base: `796109fbe8d65eca8878c380c81cccf7c06eba9b` / tree `fa06378dcac8e41396494f5b4140bbe2fc0ef622`。
- **R3 source/test commit**: `2f04fb3c9ad936794d71d7be443bb5efb871e735` / tree `f6d98cdb660ba51edd556ee6a9d739c6fe5f7f97`。
- **R3 evidence commit**: 本文件所在独立证据提交（含 R2 复审 FAIL 结果写入 + R3 整改证据的实质证据提交，推送后触发复审后新 Woodpecker pipeline）；精确 SHA/tree 在推送后的复审/CI 回执评论与最终交付报告中给出。
- ADS 4.18.0 `2c395c55569fe2edf3f4135f12d3d069e526d0b7`；`concern`；`validation_owner: independent-validator`；gates `concern` / `review` / `woodpecker`。

## R3 整改摘要（对应本轮复审意见）

| 复审项 | 修复要点 | 新反例 / 验证 |
|---|---|---|
| P1 FIT `role: 'eval'/'EVAL'/'validation'/数字/foo_bar` 无 finding 入训且获 SourceLock | 非词典行 `role` 白名单：存在 `role` 键必须为非空 string 且 `strip().upper()` **精确等于规范池角色**（FIT 池仅 `FIT`），非 string/空串/null 记 `INVALID_ROLE_LABEL`，字符串不等记 `ROLE_MISMATCH`，一律出 FILTER finding 且不入训练/锁；`EVAL`/`EVALUATION`/`VALIDATION`（含 `split` 同名标签）纳入评估/封存守卫（读文本前拦截，发 `EVAL_ROLE_IN_SOURCE`） | `review-round3.test.mjs` 前两项（12 种坏标签含数字/`null`/空串/`foo_bar`/`EVAL` 变体全定位到精确行，只入 4 个干净行、锁分母仅 4；全坏标签池 `trainingAuthorized=false`、`sourceLock=null`）。旧代码上整改前 RED 8/8 fail |
| P2 `byDirection` `loaded` 与 `byPool`/`counts`/`sourceMapping` 口径不一 | 显式拆分 `loadedFit`/`loadedIsolation`/`loadedTerminology`（池、顶层 `counts` 同步），`byDirection` 统一按最终 `all_directional`（与 `sourceMapping` 一一对应）计算 `raw/loaded/loadedFit/loadedIsolation` 且 `filtered = raw - loaded`；保证非扩展池 `raw=loaded+filtered`、`counts.filtered` = FILTER finding 数、`sum(byDirection.raw)=counts.directed=sourceMapping.length`、`sum(byDirection.loaded)=sourceMapping` `loaded` 数 `=counts.loaded-loadedTerminology`、授权时 `loadedFit=trainingRows.length` 且 `inTraining` 计数等于训练行数 | `R3-P2 byDirection / byPool / counts / sourceMapping...`（混合 FIT 坏角色/缺源 + DEV 坏角色 + RETENTION 下全恒等式通过）；真实多角色 MR1 私有驱动同样断言 `loaded` 分项与 `byDirection` 恒等式并在真实数据通过 |
| P2 `parseIntakeManifest` 与 `core.py` 统一 `pool.role` 归一；`INDEPENDENT_EVAL` 无 file 允许且零读取；消除小写 KeyError/绝对路径泄露 | TS 与 Python 同用 `FIT->FIT`、`DEV/DEV_SELECTION->DEV`、`RETENTION->RETENTION`、`SEALED_TEST/INDEPENDENT_EVAL->SEALED_TEST`（`.strip().upper()`），TS 回写规范 `pool.role`；封存判断基于规范后 `'SEALED_TEST'`，`INDEPENDENT_EVAL`/`independent_eval` 无 `file`/`dir` 直接放行；Python 安全 `.get`+白名单校验抛 `ValueError`（无 `KeyError`）；`declaredRows` 严格非负整数；`logical_file_label` 只给相对段或 basename，`sanitizePythonErrorText` 脱敏 traceback 与盘符/home 路径 | `R3-P2 pool.role normalization...` 与 `direct Python core.py...`（`parseIntakeManifest` 与直接调 `cli.py` 双端验证小写 `'fit'`/`'independent_eval'` 成功无 KeyError、无 file 封存 `filesOpened=0/bytesRead=0`，未知角色干净报错且无盘符绝对路径） |
| 顺带：ledgerSize 混用 | `mergedEntries`（持久 `stateFile` ∪ 调用方 `ledger`）双向 union 同步进 `options.ledger`，`ledgerSize` 统一取 `mergedEntries.size`，授权与失败路径均一致；失败 `addedRows=0` 且不写大 `stateFile` | `R3-fix ledgerSize...`（预置 2 条磁盘项 + 空调用方账本 -> 授权后 `ledgerSize=callerLedger.size=6`；新空账本重导 `0` 且 size=6；失败导入一致） |
| 顺带：死参数 `maxPostingsPerTerm` | 删除 `core.py` 常量、`max_post` 形参与读取逻辑（`_run_hash_index_isolation(rows, max_comp)` 两参数），TS 类型与校验同步移除，TS 与 Python 均显式拒绝该字段并提示用 `maxComparisons` | `R3-fix dead isolationBudget.maxPostingsPerTerm...`（断言抛出并提示 `maxComparisons`，`maxComparisons` 正常接受） |
| 顺带：`idsMatchByDigest` 自比较 | 移除 `idsMatchByDigest(ids, ids)`；每片 `ids` 的摘要同时比对 `pf.idsDigest` 与磁盘 `.view.json` 对应分片 `idsDigest` 两个独立锚，导入期另用 `idsMatchByDigest(ids, expectedIdsForShard)` 对真实预期 ID 数组比对，全局 ID 摘要比对 `expectedIdsDigest` 与 `pythonIdsDigest` | 同测试源码正则扫描无自比较模式；R2 `P1-3 TS ID set consistency` 篡改测试继续通过 |
| 顺带：证据笔误 | 修正比率笔误：`58,050,000/4,096 = 14,172.36`（原写 14,162）；修正 MR1 暴力对分母为精确两 FIT 池合计 `5,132×1,000 = 5,132,000`（旧回执只算了 5,120×1,000=5,120,000）；修正 `IMPLEMENTATION_MAP` 中 `non-deduplicated` 措辞为 `deduplicated` 并按实测 TAP 写准测试构成；`PRIVATE_RECONCILIATION.md` 的 P1 `fit_rows` 表直接填回执真实 `declared/matchesDeclared/directionsMatch` 数值（由 R3 驱动写入回执，不再列头与单元格不符） | 脚本生成 `results.json`/`PRIVATE_RECONCILIATION.md` 直接从 R3 回执取值；SHA256SUMS 全量自验 |

## 验证汇总（R3 最终代码实测）

| 检查 | 退出码 | 发现 / 通过 / 失败 / 跳过（或结果） | 状态 |
|---|---:|---|---|
| `node --experimental-strip-types --test "tests/v220/nodes/R11/B01/*.test.mjs"` | 0 | **58 / 58 / 0 / 0**（TAP：22 + 28 + 8） | PASS |
| `private-measure.mjs` 带 P1 私有 env | 0 | 1 / 1 / 0 / 0 | PASS（单独计数） |
| `private-measure.mjs` 带 MR1 真实多角色 env | 0 | 1 / 1 / 0 / 0 | PASS（单独计数） |
| `private-measure.mjs` 不带 env | 1 | 0 / 0 / 1 / 0（`ENV_BLOCKED`） | 预期拒绝（不计通过） |
| Windows P1/P2/P3 私有驱动 | 0 | 全断言过（含 lane/分母对账）；P1 训练 4,378、P2 训练 82/术语 10,505、P3 冲突阻断 | PASS |
| Windows 真实多角色 MR1（含 lane/分母/过滤计数恒等断言） | 0 | `trainingAuthorized=true`、训练 4,378、DEV 0 进训练、重导 0、精确暴力跨角色对 **5,132,000**（索引 Jaccard 评估 130,351）、零截断 | PASS |
| LAN200 原地单角色 L1（R3 代码） | 0 | `trainingAuthorized=true`、训练 58,036、15 分片回读通过 | PASS |
| LAN200 原地真实多角色 MR-B（R3 代码，58,050 FIT + 1,000 DEV） | 0（真冲突阻断） | `ISOLATION_SCAN_TRUNCATED` 无、`truncated=false`（最大扇出 22,400，Jaccard 评估 933,426），抓真实近重复泄漏 3 行（FIT 35,961/35,962 vs DEV 300）阻断、训练 0、发布文件 0；Python 侧 lane 分项和断言通过 | PASS |
| A01 / A02 / R10 / R91 domains | 0 | 24/24、38/38、36/36、3/3（0 skip） | PASS |
| `node scripts/v220/verify.mjs --task R10` | 0 | 36/36 + Host/Contracts typecheck | PASS |
| `node scripts/v220/verify.mjs --task R11` | 0 | R11 node **82/82**（A01 24 + B01 58，0 skip）+ Web **184/184**（0 skip）+ contracts typecheck + Web build | PASS |
| `node scripts/v220/verify.mjs --ci` | 0 | 15 组全 `SOURCE_CHECKS_PASSED`（共 **328/328**、0 fail/0 skip；R11 82/82）；40 组 `NEEDS_PRIVATE_SDK` NOT_RUN | PASS |
| `tsc --noEmit`（contracts、host、r11 严格模式） | 0 / 0 / 0 | N/A | PASS |
| `runtime-gate`（含 `--web-dist`）/ `sdk-digest core` / `r11/verify.mjs` | 0 | `ok=true, findings=[]` / `5ea2a438…` / 13 tasks 17 edges | PASS |
| 新 R3 证据 HEAD 的 Woodpecker | 证据冻结时尚未触发 | 推送本证据提交后自动触发 `pull_request`（base `version/v2.2.0`） | `NOT_RUN_AT_EVIDENCE_FREEZE`（旧 #1194 PASS 只属于 R2 `e9d26feb`，不复用；新 pipeline 结果将在 PR #806 与 #789 回写） |

依赖仍仅用 pnpm（`--lockfile=false`），SDK tarball 固定 sha `5ea2a438…`，未改任何 `package.json`/锁文件/`targets.json`。

## 剩余门禁与边界

- **独立复审 / `concern` 独立验证者 / V01 / Z01 / Release**：`NOT_RUN / PENDING`，实施者不自签、不合并；新 HEAD 推送后在新 HEAD 上请求独立复审（若复审再提意见，同样逐字保留追加历史）。
- 本节点业务范围边界同前：Host 路由与 `package.json` exports 由后继 G01 负责（写集外文件未动）；跨池比对只覆盖清单声明的非封存池，不擅自打开未声明的外部评测正文；无 tokenizer 时以声明 token 字段或字符阈值过滤超长响应；语义翻译质量 `NOT_EVALUATED`。
- `OUTPUT_LEDGER.md` 在严格写集外未改（持久化由 GitHub PR/Issue 评论承担）；未运行 `task-done.sh`（保留 Draft PR 工位供复审）。
