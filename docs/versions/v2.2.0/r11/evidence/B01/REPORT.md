# R11-B01 Implementation Evidence (R4 after R3 re-review FAIL remediation)

> 保留全部历史审查失败：R1、R2、R3 三轮独立审查均为 **FAIL**，原文逐字保存在 `REVIEW_HISTORY.md`；R1 快照归档在 `review-history/r1/`（R1 `SHA256SUMS` 19 项字节验证通过），R2 自产快照在 `review-history/r2/`（R2 原 `SHA256SUMS` 中 24 项 R2 自产条目验证通过），R3 自产快照在 `review-history/r3/`（R3 原 `SHA256SUMS` 中 24 项 R3 自产条目验证通过；R3 非 `review-history/` 文件共 25 个含根 `SHA256SUMS` 全部按原字节复制）。CI PASS 从未替代 review PASS：R1 #1181 PASS 后 R1 review FAIL；R2 #1193 **CANCELED**（保留 `CANCELED/NOT_PASS`）、R2 HEAD `e9d26feb` 的 #1194 **PASS**（05:47:27Z）后 R2 review 仍 **FAIL**；R3 HEAD `5101c4e4` 的 #1196 **PASS**（`https://ci.kaicreator.com/repos/12/pipeline/1196/1`）后 R3 review 仍 **FAIL**。

- Issue / Task: [#789](https://github.com/kaicreator-mm/tally/issues/789) `R11-B01`；Draft PR [#806](https://github.com/kaicreator-mm/tally/pull/806)（保持 Draft，未合并、未自签）。
- Claim: #789 comment `8297579748`（`operator_id: zcode:tally-r11-b01-builder-k3`）。
- Integration base: `796109fbe8d65eca8878c380c81cccf7c06eba9b` / tree `fa06378dcac8e41396494f5b4140bbe2fc0ef622`。
- **R4 source/test commit**: `f0e89044165e777683f8f50ee1e0ecc0a04bc4f2` / tree `a35e36551befd3c9255e567e5ab7ae48796ea743`。
- **R4 evidence commit**: 本文件所在独立证据提交（含 R3 复审 FAIL 结果与 R4 整改证据的实质证据提交，推送后触发新 HEAD 的 Woodpecker `pull_request` pipeline）；精确 SHA/tree 在推送后的复审/CI 回执评论与最终交付报告中给出。
- ADS 4.18.0 `2c395c55569fe2edf3f4135f12d3d069e526d0b7`；`concern`；`validation_owner: independent-validator`；gates `concern` / `review` / `woodpecker`。

## R4 整改摘要（对应 R3 复审意见，逐字原文见 `REVIEW_HISTORY.md`）

| 复审项 | 修复要点 | 新反例 / 验证 |
|---|---|---|
| P1 行 `role:'DEV_SELECTION'` 在 DEV/DEV_SELECTION 池被 `ROLE_MISMATCH` 过滤并移出隔离，FIT 重叠仍 `trainingAuthorized=true`；要求白名单比较改为 `ROLES_MAP.get(rv.strip().upper()) === role`（先非空 string 校验与 sealed/eval guard），兼容 `DEV_SELECTION` 别名但 FIT 池仍拒绝，保留 `DEV_SELECTION` 跨池重叠阻断反例 | `core.py` 非词典行 `"role" in raw` 分支顺序严格为：(1) `expand_row` 最前端 seal/eval `guard_reasons`（先于文本展开）；(2) `isinstance(rv, str) and bool(rv.strip())` 非空 string 校验，否则 `INVALID_ROLE_LABEL`；(3) `ROLES_MAP.get(rv.strip().upper()) != role` 判 `ROLE_MISMATCH`（`ROLES_MAP` 含 `DEV_SELECTION->DEV`、`DEV->DEV`、`FIT->FIT`、`RETENTION->RETENTION`、`SEALED_TEST/INDEPENDENT_EVAL->SEALED_TEST`）。`DEV_SELECTION` 行在 DEV/DEV_SELECTION 池映射为 `DEV == role` 通过白名单、留在 `valid_rows` 与隔离扫描中并计入 `loadedIsolation`（0 进训练）；在 FIT 池映射为 `DEV != 'FIT'` 仍 `ROLE_MISMATCH` | `review-round4.test.mjs` 5 个 P1 测试（前 3 个在未改 R3 代码上 RED 失败）：DEV 池 `DEV_SELECTION` 行与 FIT 族冲突阻断并双方定位、池 `role:'DEV_SELECTION'` 别名与反向译对阻断、干净 `DEV_SELECTION` 行进 `loadedIsolation` 且无 `ROLE_MISMATCH`；FIT 池仍拒 `DEV_SELECTION`/`DEV`/`dev_selection` 且不进 `SourceLock`（RED 中已通过，保留）；`' dev_SeLeCtIoN '` 空白大小写别名映射正确 |
| 顺带：可变 `stateFile` 混入发布目录 | 默认 `stateFile` 移出 `outputDir`，改为 `join(dirname(outputDir), '.r11-intake-ledger', sha256(resolve(outputDir))[:32] + '.json')`（按解析后 `outputDir` 绝对路径散列隔离，不同 `outputDir` 账本互不串写）；仍支持显式 `options.stateFile` 字符串与 `stateFile:false` 关闭持久化；`stateFile` 只在导入完成且 `trainingAuthorized=true` 时原子写，失败不写 | `review-round4.test.mjs` 2 个 stateFile 测试：默认导入后 `readdirSync(outputDir)` 精确等于 `publishedFiles + publishedViews + publishedIndex` 声明的文件集合（无 `intake-ledger.json` 或额外可变状态文件），同目录重导 `addedRows=0`；不同 `outputDir` 默认账本隔离与 `stateFile:false` 不持久化（RED 中已通过） |
| 顺带：`byDirection` 文档 | 在 `intake.ts` `byDirection` 类型上方和 `core.py` `byDirection` 计算处写入显式 `byDirection-domain:` 标记注释，声明域为 `all_directional`（`text_shape_ok` 的非词典文本方向行，与 `sourceMapping`、`counts.directed` 一一对应），不含非字符串/缺失源目标或守卫拦截未进 `all_directional` 的物理行、词典术语行与封存池；`counts.raw` 可大于 `sum(byDirection.raw)` | `R4-incidental byDirection documentation marker...` 断言源码标记存在，并在含非字符串 `source` 行、`ROLE_MISMATCH` 文本合格行、MM-Dict 词典池与封存元数据池的混合清单上验证 `sum(raw)=counts.directed=sourceMapping.length`、逐方向 `raw=loaded+filtered`、`loaded=loadedFit+loadedIsolation`、`sum(loadedFit)=counts.loadedFit`（授权时 `=trainingRows.length`） |
| 顺带：术语冻结边界 | `core.py` 仅在 `not freeze_blocked` 时输出 `terminology_pins_out`（绑本池 `contentSha256` 与 `reviewDigest`）；`terminology.frozen = bool(freeze_blocked)`、`pinsReleasedCount = len(terminology_pins_out)`、`releasedTotal = sum(p.released)`、`pools[p].released = accepted`（仅在 `released_pool_keys` 中，即 `not freeze_blocked and ps.admitted`）否则 `0`，并 `require(len(released_pool_keys) == len(terminology_pins_out))`；`terminology.admitted` 保持全词典池严格 `all(...)`（不 OR），冻结时筛选 `accepted`/`byPool.loadedTerminology` 仍保留可审计 | `R4-incidental terminology freeze boundary...`：未冻结两词典池产 2 pin、`releasedTotal == accepted`、各池 `released == accepted`；跨池训练冲突冻结时 `frozen=true`、`terminologyPins.length=0`、`pinsReleasedCount=0`、`releasedTotal=0` 但筛选 `accepted` 与 `byPool` 对账保留。P2 真实回执（R4 重跑并自包含写入字段）确认 `frozen=false, pinsReleasedCount=1, releasedTotal=10505` |

### R4 对 R3 测试路径的透明调整（已在 `REVIEW_HISTORY.md` 与 `FAILURE_MATRIX.yaml` 披露）

R3 的 `ledgerSize` 测试原先把预置种子账本硬编码写到旧默认路径 `out/intake-ledger.json` 且未传 `stateFile` 参数。R4 把默认 `stateFile` 移到 `outputDir` 外后，`r4-run-1.log` 出现一次 `66 pass / 1 fail`（该测试 `ledgerSize` 得 `4` 而非预置 2 条合并后的 `6`）。修复方式只改测试（`review-round3.test.mjs`）：改用 `dir` 下外部 `external-state.json` 并在三次调用中显式传同一 `stateFile` 路径，断言 `addedRows/ledgerSize` 数值与合并语义完全未放松；随后 B01 glob 实测 `67/67 PASS`。`review-round4.test.mjs` 未做后补修改即通过。

## 验证汇总（R4 源码提交 `f0e89044` 实测）

| 检查 | 退出码 | 发现 / 通过 / 失败 / 跳过（或结果） | 状态 |
|---|---:|---|---|
| `node --experimental-strip-types --test "tests/v220/nodes/R11/B01/*.test.mjs"` | 0 | **67 / 67 / 0 / 0**（TAP：22 + 28 + 8 + 9） | PASS |
| `private-measure.mjs` 带 P1 私有 env | 0 | 1 / 1 / 0 / 0 | PASS（单独计数） |
| `private-measure.mjs` 带 MR1 真实多角色 env | 0 | 1 / 1 / 0 / 0 | PASS（单独计数） |
| `private-measure.mjs` 不带 env | 1 | 0 / 0 / 1 / 0（`ENV_BLOCKED`） | 预期拒绝（不计通过） |
| Windows P1/P2/P3 私有驱动（R4 代码重跑） | 0 | 全断言过：P1 训练 4,378、重导 0；P2 训练 82 / 术语 10,505（`frozen=false`、`releasedTotal=10,505`、`pinsReleasedCount=1`，训练新增 0）；P3 `CROSS_ROLE_FAMILY` 冲突阻断、`filesOpened=0/bytesRead=0` | PASS |
| Windows 真实多角色 MR1（R4 代码） | 0 | `trainingAuthorized=true`、训练 4,378、DEV 0 进训练、重导 0、精确暴力跨角色对 **5,132,000**（索引 Jaccard 评估 130,351），lane/`byDirection`/`filtered` 恒等式在真实数据断言通过 | PASS |
| LAN200 原地单角色 L1（R4 代码） | 0 | `trainingAuthorized=true`、训练 58,036，分片回读通过 | PASS |
| LAN200 原地真实多角色 MR-B（R4 代码，58,050 FIT + 1,000 DEV） | 0（真冲突阻断） | `ISOLATION_SCAN_TRUNCATED` 无、`truncated=false`（最大扇出 22,400），抓真实近重复泄漏 3 行（FIT 35,961/35,962 vs DEV 300）阻断、训练 0、发布文件 0 | PASS |
| A01 / A02 / R10 / R91 domains | 0 | 24/24、38/38、36/36、3/3（0 skip） | PASS |
| `node scripts/v220/verify.mjs --task R10` | 0 | 36/36 + Host/Contracts typecheck | PASS |
| `node scripts/v220/verify.mjs --task R11` | 0 | R11 node **91/91**（A01 24 + B01 67，0 skip）+ contracts typecheck + Web **184/184**（0 skip）+ Web build | PASS |
| `node scripts/v220/verify.mjs --ci` | 0 | `CI_SOURCE_CHECKS_PASSED`：15 组全过（共 **337/337**、0 fail/0 skip；R11 91/91）；40 组 `NEEDS_PRIVATE_SDK` NOT_RUN | PASS |
| `tsc --noEmit`（contracts、host、r11 严格模式） | 0 / 0 / 0 | N/A | PASS |
| `runtime-gate`（含 `--web-dist`）/ `sdk-digest core` / `r11/verify.mjs` | 0 | `ok=true, findings=[]` / `5ea2a438…` / 13 tasks 17 edges | PASS |
| 新 R4 证据 HEAD 的 Woodpecker | 证据冻结时尚未触发 | 推送本证据提交后自动触发 `pull_request`（base `version/v2.2.0`） | `NOT_RUN_AT_EVIDENCE_FREEZE`（旧 #1196 PASS 只属于 R3 `5101c4e4`，不复用；新 pipeline 精确编号与终态将在 PR #806 与 #789 回写） |

依赖仍仅用 pnpm（`--lockfile=false`），SDK tarball 固定 sha `5ea2a438…`，未改任何 `package.json`/锁文件/`targets.json`。

## 剩余门禁与边界

- **独立复审 / `concern` 独立验证者 / V01 / Z01 / Release**：`NOT_RUN / PENDING`，实施者不自签、不合并；新 HEAD 推送后在新 HEAD 上请求独立复审（若复审再提意见，同样逐字保留追加历史）。
- 本节点业务范围边界同前：Host 路由与 `package.json` exports 由后继 G01 负责（写集外文件未动）；跨池比对只覆盖清单声明的非封存池，不擅自打开未声明的外部评测正文；无 tokenizer 时以声明 token 字段或字符阈值过滤超长响应；语义翻译质量 `NOT_EVALUATED`。
- `OUTPUT_LEDGER.md` 在严格写集外未改（持久化由 GitHub PR/Issue 评论承担）；未运行 `task-done.sh`（保留 Draft PR 工位供复审）。
