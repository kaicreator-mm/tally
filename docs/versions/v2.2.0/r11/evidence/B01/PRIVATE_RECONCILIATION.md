# R11-B01 私有清单定位、计数对账、拒绝样本摘要与等价性表（R4）

> R1、R2、R3 版本均已原样归档：`review-history/r1/PRIVATE_RECONCILIATION.md`、`review-history/r2/PRIVATE_RECONCILIATION.md`、`review-history/r3/PRIVATE_RECONCILIATION.md`（已按各自历史 `SHA256SUMS` 核验，未改动）。本文件数值直接取自 R4 源码提交 `f0e89044` 上的实测回执（`private-receipts/*.json`），不含本机绝对路径与原始语料句。

## 0. 证据类别分离与上游准入事实（与前轮一致）

- **确定性夹具**：默认 `*.test.mjs` glob（22 + 28 + 8 + 9 = **67** TAP 测试点）→ **67/67 PASS，0 skip**。
- **私有真实原样准入实测**：P1（Windows TS `importR11Intake` 与 `private-measure.mjs` 1/1 PASS）及 LAN200 原地 L1（58,050 真实 FIT 池，R4 代码实测）。上游事实：
  - MM-Dict（`gdrive:MM-Dict/dictionary-Burmese.jsonl`）无 admission manifest（sha256 `cebafc524b9b8227546963f1a4717953438a6c925da04d9b582a54bbaf8673bd`，10,505 行）→ 原样未准入；仅显式合成术语授权产术语 pin（0 训练）。
  - 三语包 `MT-Pruning-R39-R2-v2.6.3-TRILINGUAL` 上游 `training_admitted=false`/`PENDING_VERIFICATION` → 8 个已核 sha 的 `train` 分片（82 行）原样全部未准入+漏审核定位阻断；eval/calibration/Independent Test 正文未读取。
- **真实多角色实测**：Windows MR1（真实两 FIT 池 + 真实 DEV `mobile-dev.jsonl`，R4 重跑 `private-mr1-windows-multirole.json`，`private-measure.mjs` 同清单 R4 实测 1/1 PASS）与 LAN200 原地 MR-B（58,050 FIT + 1,000 DEV，R4 实测 `private-lan200-inplace.json` 的 `scenarioB_multiRoleFitDev`）。DEV 是 `plan.py` 自身读取做重叠阻断的非封存面板（sha256 `c4de63043bf7d0a1e69139cc3e01bd9ea71faa6cd89de04b1e9066517988247f`，1,000 行），只做本地隔离比较，0 行进训练、不发布。
- **合成授权 / 探针**：P2（明确标 `SYNTHETIC_LOCAL_TEST_AUTHORIZATION`）与 P3（封存族冲突元数据探针）单独列出，不冒充上游正式准入。

## 1. 私有清单定位

| 逻辑定位符 | 性质 | 指纹与规模 | 准入/处理 |
|---|---|---|---|
| `gdrive:MM-Dict/dictionary-Burmese.jsonl` | MM-Dict 词典 | sha256 `cebafc524b9b8227546963f1a4717953438a6c925da04d9b582a54bbaf8673bd`，10,505 行 | 无上游准入 manifest：P1 全部 `ROW_NOT_ADMITTED` 可定位；P2 合成术语授权产独立 `TERMINOLOGY` pin |
| `gdrive:MT-Pruning-R39-R2-v2.6.3-TRILINGUAL` 的 8 个 `train` 分片 | 三语候选 train 视图 | 行数 `[4,37,6,4,3,5,10,13]` 合计 82，各分片 sha 与上游 `manifest.json` 一致；根 `training_admitted=false` | P1 原样 82 行全部未准入阻断；P2 合成授权派生视图另列 |
| `gdrive:MT-Corpus/admission/MT_CORPUS_LOCAL_ADMISSION_V1_1_FOCUSED_DELTA/pools/train_targeted_repair` | 已准入训练池（`dir`） | `fit_rows` 5,120，sha `1bc82f90…`，六标志 true | 池准入通过（`release_ready=false`） |
| 同包 `pools/train_retention` | 已准入训练池（`dir`） | `fit_rows` 12，sha `4ed09b6e…`，六标志 true | 池准入通过 |
| `lan200:mt-pruning-cache/r44-candidates-v2`（`projectDir`）池 `inputs/train_zhmy_1p8b` | 已有微调工程原地只读 | 58,050 行，fit sha `11cae73333b65d97550dc0998282347d49ca7f57aa6b18de5c3816814e6c4cd7` | 原地只读；源 sha 与目录 mtime 不变 |
| `lan200:mt-pruning-cache/r44-candidates-v2/mobile-dev.jsonl`（同 `r42-queue-v1` 字节） | 真实 DEV 保护池 | 1,000 行，sha `c4de63043bf7d0a1e69139cc3e01bd9ea71faa6cd89de04b1e9066517988247f` | 只做本地隔离比较，0 进训练、不发布 |
| 各场景 `SEALED_TEST` / `INDEPENDENT_EVAL` 元数据声明 | 封存元数据（无 file 或指向不存在诱饵） | `sealed.pins[*]` `role='SEALED_TEST'`, `purpose='SEALED_TEST'` | `filesOpened=0, bytesRead=0` |

## 2. 计数与分母/车道对账

R4 口径恒等式（代码、文档标记与测试三重保证）：
- `byPool`（非封存池）：`loaded = loadedFit + loadedIsolation + loadedTerminology`；非扩展池 `raw = loaded + filtered`。
- 顶层 `counts`：`raw/loaded/filtered` 等于 `byPool` 列和，`loaded = loadedFit + loadedIsolation + loadedTerminology`（三车道各自等于 `byPool` 对应列之和），且 `filtered` 等于 `kind='FILTER'` findings 数。
- `byDirection`（域由 `byDirection-domain:` 标记显式定义为 `all_directional`：`text_shape_ok` 的非词典文本方向行，与 `sourceMapping`、`counts.directed` 一一对应）：`loaded = loadedFit + loadedIsolation`、`filtered = raw - loaded`；`sum(byDirection.raw) = counts.directed = sourceMapping.length`；`sum(byDirection.loaded) = sourceMapping` 中 `loaded=true` 条数 `= counts.loaded - loadedTerminology`；`sum(byDirection.loadedFit) = counts.loadedFit`（授权时 `= trainingRows.length`）。注意物理 `counts.raw` 还包含未进入 `all_directional` 的非字符串/形状不合格源目标行或守卫先行拦截行，因此 `counts.raw` 可大于 `sum(byDirection.raw)`。
- 默认持久 `stateFile`（R4）：默认放在 `outputDir` **同级之外**的 `.r11-intake-ledger/<sha256(resolve(outputDir))前32位>.json`，发布目录内只含内容寻址不可变文件（分片、`.view.json`、全局索引），授权重导 `addedRows=0`。
- `SourceLock` 分母只取锁定训练视图（`lockedView`），与全局 `denominators` 分开。

### 2.1 P1 原样导入（R4 实测，Windows TS 管线）

- `trainingAuthorized = true`（`true`），训练行 **4,378**（`{'my-zh': 2189, 'zh-my': 2189}`），重导 `addedRows = 0`。
- 物理原始行对账：`5,120 + 12 + 10,505 + 82 = 15,719 = counts.raw`；`counts.filtered = 11,341`；`4,378 + 11,341 = 15,719`。非词典训练分母在 `SourceLock.denominators = {'raw': 4378, 'families': 590, 'directed': 4378}`（锁定视图自身分母）。

| 池 | raw | loaded | filtered | admitted | reviewOk | fit_rows declared | fit_rows matchesDeclared | fit_rows directionsMatch |
|---|---:|---:|---:|---|---|---|---|---|
| `mm-dict-raw` | 10,505 | 0 | 10,505 | `false` | `false` | `None` | `true` | `true` |
| `train_retention` | 12 | 6 | 6 | `true` | `true` | `12` | `true` | `true` |
| `train_targeted_repair` | 5,120 | 4,372 | 748 | `true` | `true` | `5120` | `true` | `true` |
| `tri-shard-1` | 4 | 0 | 4 | `false` | `false` | `None` | `true` | `true` |
| `tri-shard-2` | 37 | 0 | 37 | `false` | `false` | `None` | `true` | `true` |
| `tri-shard-3` | 6 | 0 | 6 | `false` | `false` | `None` | `true` | `true` |
| `tri-shard-4` | 4 | 0 | 4 | `false` | `false` | `None` | `true` | `true` |
| `tri-shard-5` | 3 | 0 | 3 | `false` | `false` | `None` | `true` | `true` |
| `tri-shard-6` | 5 | 0 | 5 | `false` | `false` | `None` | `true` | `true` |
| `tri-shard-7` | 10 | 0 | 10 | `false` | `false` | `None` | `true` | `true` |
| `tri-shard-8` | 13 | 0 | 13 | `false` | `false` | `None` | `true` | `true` |

（上表 `fit_rows` 三列直接取自 R4 回执 `first.fitRowsReconciliation.byPool`，表头与单元格一致；`mm-dict-raw` 池的 `declared` 为 null 因其未声明 trainer `fit_rows` 而按词典物理行对账，`matchesDeclared=true`。）

### 2.2 Windows 真实多角色 MR1（干净放行，R4 代码实测）

- `trainingAuthorized = true`、`trainingRows = 4,378`（`{'my-zh': 2189, 'zh-my': 2189}`）、`reimport.addedRows = 0`；DEV `mobile-dev` `raw=1,000`、DEV 进训练行数 **0**。
- **精确暴力跨角色对分母**：`(5,120 + 12) × 1,000 = 5,132,000` 对。哈希索引实际 Jaccard 评估 `130,351` 次（约为暴力对的 `2.5%`），最大桶扇出 `1658`，`truncated = false`。
- 回执已断言：lane 分项和 `loaded = loadedFit + loadedIsolation + loadedTerminology`、`counts.loadedFit == trainingRows`（授权时）、`byDirection` 逐方向 `raw = loaded + filtered`、`counts.filtered == FILTER finding 数`。

### 2.3 LAN200 原地单角色 L1 与真实多角色 MR-B（R4 代码原地实测）

- **L1**：`trainingAuthorized = true`，训练行 **58,036**（`{'my-zh': 30166, 'zh-my': 27870}`），`15` 个分片回读全过（`pythonVerified=true`），`fit_rows`：`declared=58050`、`raw=58050`、`matchesDeclared=true`、`directionsMatch=true`。R4 生成脚本另对 `countsByPool` 各池验证了 `loaded = loadedFit + loadedIsolation + loadedTerminology` 恒等式通过。
- **MR-B**：`ISOLATION_SCAN_TRUNCATED` 出现 = `false`，`truncated = false`（最大三元组扇出 `22,400`，Jaccard 评估 `933,426`）。精确暴力对 `58,050,000` 对旧 4,096 上限倍数 = `58,050,000 / 4,096` = **14,172.36 倍**（精确两位小数，历史笔误修正值持续保留）。
  - 检出的**真实冲突**：`CROSS_ROLE_NEAR_DUPLICATE` 3 行（FIT `train_zhmy_1p8b` 第 35,961 行 `my-zh`、第 35,962 行 `zh-my` 对 `mobile-dev` 第 300 行；详见回执 `blockers[0].sampleLines`）→ `freezeBlocked=true`、`trainingAuthorized=false`、`trainingRows=0`、`publishedShardCount=0`（未授权零文件发布），源 sha 与 mtime 不变。

### 2.4 P2 与 P3（合成授权/探针分离，含术语冻结边界实测）

- P2：派生三语训练 82 行（`zh-my` 14 / `my-zh` 68）；MM-Dict 合成术语授权 `accepted=10,505`，1 个独立 pin，`contentSha256` 只绑本池完整载荷，`trainingRowsAdded=0`。
  - **R4 术语冻结边界字段（直接取自入库 P2 回执 `first.terminology`）**：`frozen=false`、`pinsReleasedCount=1`、`releasedTotal=10,505`、池 `mm-dict-terms` 的 `released=10,505`（未冻结且池已准入 → `released == accepted`、pin 正常释放）。
  - 冻结分支由 `review-round4.test.mjs` 测试覆盖：跨池冲突 `freeze_blocked=true` 时 `frozen=true`、`terminologyPins` 空、`pinsReleasedCount=0`、`releasedTotal=0`、所有池 `released=0`，而 `accepted` 筛选计数与 `byPool.loadedTerminology` 仍保留可对账；`terminology.admitted` 始终为全词典池严格 AND。
- P3：封存声明族冲突 `CROSS_ROLE_FAMILY` 阻断，`sealed.pins[*].purpose = ['SEALED_TEST']`，`filesOpened=0`、`bytesRead=0`、`declaredRows=1`（探针回执 `sealed` 字段）。

## 3. 拒绝样本摘要（R4 实测）

- **P1 `filterReasons`**：`{'DIRECTION_UNSUPPORTED': 752, 'DUPLICATE_ID': 2, 'MISSING_REVIEW': 10587, 'ROW_NOT_ADMITTED': 10587}`。`MISSING_REVIEW` 与 `ROW_NOT_ADMITTED` 因同一批 10,587 行各含两个理由而计数相同（理由计数不等于行数）；按唯一 FILTER finding 计 `11,341` 条。P1 跨池同 `id` 同内容 `DUPLICATE_ID` 去重 2 条（去重后分母仍严格对账）。
- **MR1 干净多角色**：`filterReasons` 见 `private-mr1-windows-multirole.json`（FIT 侧方向外/质量过滤与前轮同口径，DEV 行不进训练）。
- **MR-B 多角色**：`filterReasons={'QUALITY_FILTER': 14}`（其中 14 条 `QUALITY_FILTER` 对应 loader 原始码 `NEAR_INPUT_MATCH`），冲突 `CROSS_ROLE_NEAR_DUPLICATE` 3 行单独在 `CONFLICT` findings 定位到精确行号。

## 4. 等价性表与回读验证

授权导入在最终 `outputDir` 由 TS 提交后回读计算 7 项等价检查，P1/P2/MR1 全部 `equal=true`（详见各回执 `first.equivalence`）：原始行对账、方向映射基数、发布预期行数、Python 与 TS 回读行数一致、Python 与 TS 回读排序 ID 摘要一致、来源映射逆映射往返 100% 匹配、训练投影与回读 FIT 行数一致。

TS 分片核验同时比对 `pf.idsDigest`、磁盘 `.view.json` 的 `vmShard.idsDigest` 两个独立摘要锚，并在导入期用 `idsMatchByDigest(ids, expectedIdsForShard)` 比对真实 ID 数组（无自比较）；`verifyPublishedIntake` 可随时对落盘结果做独立磁盘复核（R2 篡改 ID 测试在 R4 继续通过）。

## 5. 原始失败与未运行追溯

- 三轮审查与历史：R1 FAIL、R2 FAIL、R3 FAIL（原文均在 `REVIEW_HISTORY.md`），R1/R2/R3 快照分别在 `review-history/r1`（19 项核验）、`review-history/r2`（24 项 R2 自产条目核验）与 `review-history/r3`（24 项 R3 自产条目核验，25 个非 `review-history` 文件原字节归档）。
- CI 历史：#1181 PASS（R1）；#1193 **CANCELED / NOT_PASS**（保留）；#1194 PASS 属于 R2 `e9d26feb` 且未阻止 R2 review FAIL；#1196 PASS（2027-01-02T06:18:16Z）属于 R3 `5101c4e4` 且未阻止 R3 review FAIL。R4 新 HEAD 的 pipeline 在本证据冻结后触发，记 `NOT_RUN_AT_EVIDENCE_FREEZE`（在 PR #806 与 #789 回写精确 pipeline 编号与终态，不复用 #1196）。
- 本地私有测试无 env 时 `ENV_BLOCKED`（exit 1，不计 PASS）；`verify --ci` 中 40 组 `NEEDS_PRIVATE_SDK` NOT_RUN；`task-check.sh` 根脚本无对应 script 跳过（不计测试）。
- 独立复审、`concern` 验证、GPU 训练、模型质量、安装迁移均 `NOT_RUN` 或由独立角色负责；实施者不合并且不自签。
