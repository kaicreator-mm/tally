# R11-B01 Review History — 原独立审查 FAIL 原样保留与整改对照

本文件**不删除、不覆盖、不粉饰** R1 审查失败。R1 源码、R1 证据提交以及 R1 当时的报告、回执和 JIT 文件全部归档在 `review-history/r1/`，并已逐字节通过 R1 原 `SHA256SUMS` 校验（19/19 OK）。

## 1. 被审查的 R1 基线与原 FAIL 记录

- R1 source/test commit：`b20f493f41035a0b9e823bcb561dbf2841a75715`（tree `276de9bb0876ced4d270bf42a00667d58aee6630`）。
- R1 evidence / 被审查 HEAD：`0de75f7939f0b16496d8ae5de66bebc069cfc37d`（tree `28cdce858c56e22f6ea75dac1b3028cc76e7474e`）。
- R1 本地/CI 曾通过（Woodpecker #1181 `ci/woodpecker/pr/ci` `success`），但**CI PASS != 独立审查 PASS**：独立审查裁决为 **FAIL**。审查结论经由协调通道（主会话/协调者消息）下达；下达后立即拉取 GitHub PR #806 的 `issues/806/comments`、`pulls/806/reviews`、`pulls/806/comments` 核查，当时 PR 上只有实施者自己的 CI 回执评论（id `8298934394`），`reviews=[]`、review comments 为空，故无 PR review id 可填——如实记录审查传输渠道，不伪造评论编号。
- 独立审查在 R2 完成后仍为独立角色职责；R2 实施者同样**不自签复审 PASS**。

### 原始 FAIL 审查意见（逐字引用，未改写）

> B01 独立审查 FAIL，请完整整改并新增对应反例：P1-1 MAX_PAIRS=4096 导致真实 FIT+DEV/RETENTION 必冻结，改哈希索引/分角色有界扫描，真实多角色可达且真超限才拒绝；P1-2 缺 source/target 先过滤并计分母，trainingAuthorized=false 时 trainingRows/artifactPins/readback 不得发布；P1-3 无 outputDir 不得 readback.verified/sha256Verified/trainingAuthorized=true，缺 TS ID 一致性必须失败；P1-4 sealed/test/split role 大小写归一且全标签阻断，不能把原行硬改 FIT 漏检；P1-5 同源冲突支持 id、跨96块/跨池/跨FIT 同源异译阻断。P2：分片 pin 与 ordered publishedFiles 清单落盘并返回可回读；跨池 id 去重/冲突，默认持久 stateFile 重导 addedRows=0；SourceLock 分母/族只针对已锁定授权视图；术语 pin 绑完整内容和各自池，admitted 不可跨池 OR；SEALED 不伪装 RETENTION，阻断不暴露 FIT pin；输出 admission_problems 和 fit_rows 对账。保留原 FAIL，跑夹具/真实多角色/私有回归、R11/R10/typecheck，提交推送新 HEAD，不合并，并请求独立复审。

### 审查传输与 R1 快照完整性

- R1 归档位置：`docs/versions/v2.2.0/r11/evidence/B01/review-history/r1/`（含 R1 `REPORT.md`、`results.json`、`PRIVATE_RECONCILIATION.md`、`canonical-example.json`、`SHA256SUMS`、全部 R1 `private-receipts/*.json`、R1 `private-manifests/*` 及 R1 `execution-pack/*` 六文件）。
- 已从 Git 对象 `0de75f79…` 原样读取写入，并逐字节比对 R1 `SHA256SUMS`：**19/19 SHA-256 全部一致**，证明历史失败阶段的证据未被回改。

## 2. R2 整改 RED 证据（新反例先失败于旧实现）

- 新增反例文件：`tests/v220/nodes/R11/B01/review-remediation.test.mjs`（18 个顶层测试、28 个测试点，覆盖全部 P1/P2 项）。
- 在**未修改 R1 实现**上运行该文件：
  - 命令：`node --experimental-strip-types --test "tests/v220/nodes/R11/B01/review-remediation.test.mjs"`
  - 干净整改前 RED 结果：**28 discovered / 0 pass / 28 fail / 0 skip，exit 1**（日志 `remediation-red-final.log`，测试自身 `ReferenceError: t` 与 `fromCodePoint` 笔误在留档前已单独修正并重跑确认 0 笔误，测试笔误版本亦如实列在 `FAILURE_MATRIX.yaml`）。
  - 代表性产品级 RED 证据：
    - P1-1：2,000 FIT + 500 DEV + 300 RETENTION 干净多角色报 `ISOLATION_SCAN_TRUNCATED`（旧暴力对 1,750,000 >> 4,096）。
    - P1-4：`role: 'sealed_test'` 未命中封存守卫，得到 `["QUALITY_FILTER"]`（被当 FIT 送进质量筛查）。
    - P1-5：第 1 行与第 121 行（跨 96 行块）同源异译时 `freezeBlocked=false`；跨 140 行同 `id` 异内容时 `trainingAuthorized=true`；两个 FIT 池同源异译 `freezeBlocked=false`、同 `id` 异内容 `trainingAuthorized=true`。
    - P1-3：无 `outputDir` 时旧实现返回 `trainingAuthorized=true` 且 `readback.verified=true`（旧代码在 `if (outputDir && ...)` 条件下跳过 TS ID 核对）；导出辅助函数 `idsMatchByDigest`/`verifyPublishedIntake` 在旧实现不存在。
    - P2：旧 `sealed.pins` 不存在且封存 pin `purpose='RETENTION'`；`trainingAuthorized=false` 时 `trainingRows` 曾非空且 `outputDir` 落盘发布视图；术语 `admitted` 跨池 OR、pin `sha` 混合多池 digest；`SourceLock.denominators` 使用全局 15,719 原始行而非锁定视图行数。

## 3. 逐项整改映射（原 FAIL 项 → 修复 → 新反例与实测证据）

### P1-1：`MAX_PAIRS=4096` 暴力对预算导致真实多角色必冻结

- **根因**：旧实现对不同角色行做双层 `i,j` 循环并以 `MAX_PAIRS=4096` 对数截断；多角色池稍大必然在扫到真实冲突行之前就因预算耗尽而 fail-closed。
- **修复**（`core.py` `_run_hash_index_isolation`）：
  - 完全移除全局暴力对循环；`ISOLATION` 统计明确 `usesGlobalPairSet: false`、`mode: HASH_AND_TRIGRAM_INVERTED_INDEX_PREFIX_PROBE`。
  - 精确重叠用按语言侧归一化字符串哈希桶（O(桶大小)，无对循环）+ `(source,target)` 反转哈希表。
  - 近重复严格遵循 `batch.py` `compare_pools` 语义（`X.source` 对同向 `Y.source`、对反向 `Y.target`）用 **source/target 双倒排索引 + 全局词频升序稀有词优先前缀探测**：`probe_len = (sx//4)+1`（精确 pigeonhole 无损界，事先在 Python 对拍脚本 200+300 组随机/偏斜集合上对暴力 `J>=0.75` 验证 **100% 召回**）。尺寸比前置条件 `4*min(sx,sy) >= 3*max(sx,sy)` 也是无损必要条件。
  - 不使用跨行全局候选对集合（每行局部 `cand` `set` 用完即弃，内存 O(单行候选集)）；预算只约束**真实 Jaccard 评估次数** `isolationBudget.maxComparisons`（默认 `5,000,000`），常见三元组的自然词频扇出（实测单桶 3,262 乃至 **22,400** postings）不再被误判为截断。真超预算时抛 `_Trunc` 记 `ISOLATION_SCAN_TRUNCATED` 并 fail-closed。
- **新反例与真实/合成实测**：
  - 合成大尺度干净多角色（2,000 FIT + 500 DEV + 300 RETENTION = **1,750,000 暴力对 >> 4,096**）：测试 `P1-1 clean large FIT+DEV+RETENTION multi-role ... is NOT frozen by scan budget` -> **`freezeBlocked=false`、`trainingAuthorized=true`、无 `ISOLATION_SCAN_TRUNCATED`**。
  - 真超限反例（`isolationBudget.maxComparisons: 1` 配跨池近重对）：测试 `maxComparisons tiny budget exceeded by genuine near-duplicate candidates` -> 精确触发 `ISOLATION_SCAN_TRUNCATED`（`JACCARD_EVALUATION_BUDGET_EXCEEDED`），`trainingAuthorized=false` 且 `outputDir` 零文件。
  - 常见词频高扇出反例（600 行共享长前缀，单桶 ≥512 fanout）：测试 `natural-language high trigram fanout ... must NOT be mistaken for truncation` -> 无 `ISOLATION_SCAN_TRUNCATED`。
  - **真实多角色（干净案例，Windows Node24 全 TS 管线）**：真实 FIT `train_targeted_repair`(5,120)+`train_retention`(12) + 真实非封存 DEV `mobile-dev.jsonl`(1,000，映射 `target=reference, group=semantic_family`，0 行进训练） -> `trainingAuthorized=true`、`trainingRows=4,378`（`zh-my` 2,189 / `my-zh` 2,189）、`blockers=[]`、`truncated=false`（只做 130,351 次候选 Jaccard）、重导 `addedRows=0`、发布回读与 `verifyPublishedIntake` 全过。回执 `private-receipts/private-mr1-windows-multirole.json`，且 `private-measure.mjs` 在此清单上 **1/1 PASS**。
  - **真实多角色（真泄漏案例，LAN200 原地 58,050 FIT + 1,000 DEV）**：暴力跨角色对 **58,050,000**（旧上限 4,096 的 **14,162 倍**），哈希索引只做 **933,426** 次候选 Jaccard 即完整扫完，`ISOLATION_SCAN_TRUNCATED` 为 **false**（最大单桶扇出 22,400 仍正常处理），并**抓到真实跨池近重复泄漏 3 行**：`train_zhmy_1p8b` 第 **35,961** 行（`my-zh`）与第 **35,962** 行（`zh-my`）对 `mobile-dev` 第 **300** 行（`zh-my`），`CROSS_ROLE_NEAR_DUPLICATE` 阻断 -> `freezeBlocked=true`、`trainingAuthorized=false`、`trainingRows=[]`、`publishedShardCount=0`（暂存验证未通过故零发布），源文件 SHA 与目录 mtime 不变。旧暴力扫描在前 4,096 对（约第 1–80 行附近）就耗尽预算，永远扫不到第 35,961 行的真实泄漏。回执 `private-receipts/private-lan200-inplace.json` 的 `scenarioB_multiRoleFitDev`。

### P1-2：缺 source/target 先过滤并计分母；`trainingAuthorized=false` 时不得发布 `trainingRows`/`artifactPins`/`readback`

- **根因**：旧代码在 `src`/`tgt` 非字符串时不建 `d_entry`，计分母口径不一致；跨池冲突 `trainingAuthorized=false` 时仍写池视图文件到 `outputDir` 并返回非空 `artifactPins`/`loaded`。
- **修复**：先统一做行级过滤（封存标签守卫 → 准入/审核/角色一致性 → `source`/`target` 非空字符串与长度/方向检查），非有效行各产生 1 条带精确 `line` 的 `FILTER` finding 并计入 `byPool.filtered`；非扩展池严格满足 `raw = loaded + filtered`。
- **两阶段发布**：Python 只把**锁定授权 FIT 训练视图**写入系统临时 `stageDir`；TS 核验暂存后复制到 `outputDir` 再做最终 TS 磁盘回读；只有最终全过才设 `trainingAuthorized=true` 并在 `finally` 清理 `stageDir`。只要 `trainingAuthorized=false`（无论冲突、全池未准入、无 `outputDir` 还是回读失败）：
  - 回滚 `outputDir` 内本次新建的全部文件（测试断言 `!existsSync(out) || readdirSync(out).length === 0`）；
  - `trainingRows=[]`、`artifactPins=[]`、`sourceLock=null`、`publishedFiles=[]`；
  - `readback.published=false`、`readback.verified=false`、`readback.sha256Verified=false`。
- **测试**：`P1-2 missing/empty/non-string source or target...`（缺 source、`'   '` 空 target、数值 source 精确到第 2/3/4 行 `INVALID_FIELD`，`raw=5, loaded=2, filtered=3`）；`P1-2 whenever trainingAuthorized=false...`（cross-pool 冲突与 fit 哈希不匹配两种场景均断言零落盘、三字段全空/不发布）。R1 夹具中原先允许冲突时发布非 FIT 池视图或词典 `readback.verified=true` 的断言按新合同同步收紧为 `false`。

### P1-3：无 `outputDir` 不得 `readback.verified`/`sha256Verified`/`trainingAuthorized=true`；缺 TS ID 一致性必须失败

- **修复**：
  - `allowPublish` 由 `Boolean(options.outputDir)` 决定；无 `outputDir` 时 Python 不发布任何文件，`gateErrors` 含 `OUTPUT_DIR_REQUIRED`，三个布尔全 `false`。
  - TS 在暂存目录与提交后的最终 `outputDir` **各做一次独立回读核验**（`verifyBundleAt`），要求：逐片字节 SHA-256 匹配 + 逐片 `computeIdsDigest` == `pf.idsDigest` + **全局回读 ID 集合摘要** == Python 读回 `pythonIdsDigest` 且 == 原装载 `expectedIdsDigest`；任何一个不等 `idsVerified=false` → `verified=false` → `trainingAuthorized=false` 并回滚删除已写文件。
  - 导出纯函数 `idsMatchByDigest(expectedIds, actualIds)`（长度 + 排序 ID 摘要）和 `verifyPublishedIntake(result)`（对任意已发布结果从 `publicationDir` 重新读盘复核，可用于下游回读验证与篡改检测）。
- **测试**：`P1-3 without outputDir...`；`P1-3 TS ID set consistency...`（`['a','b']` vs `['a','c']` 同长度不同 ID 判 false、缺失 ID 判 false；再把已发布分片首行 `id` 篡改后写回磁盘，调用 `verifyPublishedIntake(r)` 返回 `verified=false, trainingAuthorized=false`）。

### P1-4：sealed/test/split 角色大小写归一且全标签阻断；不得把原行硬改 FIT 漏检

- **根因**：旧守卫只匹配精确大写 `SEALED_TEST`/`INDEPENDENT_EVAL` 与部分 `split` 字面量；且把 DEV/RETENTION 行复制到 `screen_rows` 时统一写死 `"role": "FIT"` 喂给 `assess`。
- **修复**：
  - `is_sealed_label(role, split)` 对角色标签 `.strip().upper()`（覆盖 `SEALED_TEST`、`INDEPENDENT_EVAL`、`TEST`、`SEALED` 及 `SEALED_`/`SEALED-` 前缀），对 `split` 标签 `.strip().lower()`（`test`、`sealed`、`sealed_test`、`sealed-test`、`independent_test`、`independent-test` 及 `sealed*`/`independent*` 前缀），在读取 `source`/`target` 之前拦截，给出 `SEALED_ROLE_IN_SOURCE` 并不入 `all_directional`/`sourceMapping`/训练。
  - `role`/`split` 一致性大小写不敏感（`role: 'dev'`、`role: 'dev_selection'`、`split: 'DEV'` 在 FIT 池均判 `ROLE_MISMATCH` 过滤，绝不入训练）。
  - `assess` **只对本来就是 `role == 'FIT'` 且方向为 trainer 支持方向的候选**执行（不再对非 FIT 行做 `role='FIT'` 伪装）；非 FIT 的 DEV/RETENTION 行遵循 `batch.py` protected 规则只做本地隔离比较（不发布、不入训练、不要求 review 字段才隔离），并在 `byPool._quality` 明示跳过原因。
- **测试**：`P1-4 sealed/test/split labels in any casing...`（12 种大小写/标签变体全部 `SEALED_ROLE_IN_SOURCE` 定位到第 5–16 行，且这些行故意复制了干净行文本也不污染隔离或训练）；`P1-4 role/split mismatch labels...`（`dev`/`DEV`/`dev_selection` 全 `ROLE_MISMATCH`）。

### P1-5：同源冲突支持 `id`、跨 96 块、跨池、跨 FIT 同源异译阻断

- **根因**：旧 `assess` 冲突/重复只在其 96 行块内检查，跨块异译漏检；`ID` 冲突若在 `assess` 后检查又会被 `assess` 的 `DUPLICATE_ROW_ID`/`NEAR_INPUT_MATCH` 先删行掩盖。
- **修复**：冲突与去重统一放在**行级准入/审核/字段过滤之后、`assess` 之前**的 `valid_rows` 上全局哈希完成：
  - `ID_CONFLICT`：相同 `id`（行主键字段）对应多个不同 `(direction, norm(source), norm(target))` -> 阻断全部相关行（`blockers` 含 `ID_CONFLICT`）；相同 `id` 且内容完全一致的同角色重复行 -> 去重保留首行，后续行以 `DUPLICATE_ID` 过滤并计分母。
  - `SOURCE_TRANSLATION_CONFLICT`：相同 `(direction, norm(source))` 对应多个不同 `norm(target)` -> 跨任意块、跨池、跨 FIT 全部阻断（不再依赖块内 `assess`）。`TRILINGUAL_SOURCE_CONFLICT`（`unit_id`/`pair_id`/`source_id` 跨角色或同 unit+方向签名冲突）保留并同样在 `valid_rows` 上跑。
- **测试**：`P1-5 same id with conflicting translations...`（同 `id` 不同源/目标 -> `ID_CONFLICT` 阻断）；`same normalized source text in chunk 0 and chunk 1...`（第 **1** 行与第 **121** 行跨块同源异译，且验证两行单独进 `assess` 均无 `QUALITY_FILTER` -> 仍 `SOURCE_TRANSLATION_CONFLICT` 全局阻断并精确定位第 1、121 行）；`same id across >96 rows...`（第 1 与第 141 行同 `id` 异内容阻断）；`cross-FIT-pool and cross-role...`（两个 FIT 池同源异译阻断 + 跨池同 `id` 异内容阻断）；`P2 identical duplicate id across FIT pools...`（同 `id` 同内容跨 FIT 去重，训练 ID 无重复且产生 `DUPLICATE_ID` 定位）。

### P2-1：分片 pin 与 ordered `publishedFiles` 清单落盘并返回可回读

- **修复**：仅对最终授权的 FIT 训练视图分片发布。每个视图生成 `<sha>.view.json`（`schema: tally-r11-view-manifest/v1`），其中 `shards` 按 `shardIndex` 严格升序记录 `{shardIndex, file (basename), sha256, rows, idsDigest}`；`ArtifactPin.sha` 直接等于**该 `.view.json` 文件字节 SHA-256**（文件名本身即其 SHA-256 前缀）。同时写出全局有序索引 `<indexSha>.published.json`（`files` 数组顺序即发布顺序），Python 在暂存目录用 `read_rows`/`check_data` 和 JSON 逐字节回读视图清单与索引，TS 在暂存与最终 `outputDir` 各回读一次；返回 `publishedFiles`（顺序与磁盘索引一致，且 `path` 指向最终 `outputDir`）、`publishedViews`、`publishedIndex`、`publicationDir`。
- **测试**：`P2 multi-shard publication...`（`shardRows=10` 切 3 片：验证磁盘索引 sha、返回 `publishedFiles` 顺序与磁盘一致、pin `sha` == 磁盘 `.view.json` 字节 sha、`.view.json` 内 `shards` 的 sha 顺序与 `publishedFiles` 一致且每个分片文件 sha 匹配）。

### P2-2：跨池 `id` 去重/冲突；默认持久 `stateFile` 重导 `addedRows=0`

- **修复**：跨池同 `id` 异内容阻断、同 `id` 同内容同角色去重（见 P1-5）。账本持久化改为**默认开启**：未显式传 `stateFile: false` 时默认 `stateFile = join(outputDir, 'intake-ledger.json')`；每次导入从磁盘 `stateFile` 与调用方 `ledger` 合并读取；只有 `trainingAuthorized=true` 且 `addedRows > 0`（或文件尚不存在）才原子写入，重导 `addedRows=0` 时不重写文件（保证目录清单和 mtime 不变）。
- **测试**：`P2 default stateFile persists ledger...`（两次不传 `ledger`/`stateFile` 的新调用第二次 `addedRows=0`，再 spawn 一个**全新 Node 子进程**导入同一清单同样 `addedRows=0`、`trainingAuthorized=true`）；`P2 identical duplicate id across FIT pools...`；P1 真实池跨池重复 2 个 `id` 实测去重（训练 4,380 → 4,378 且分母 `raw=loaded+filtered` 仍严格对账）。

### P2-3：`SourceLock` 分母/族只针对已锁定授权视图

- **修复**：`lockedView` 只从最终授权 FIT `trainingRows` 计算：`denominators.raw` = 锁定行来源的不同原始行（`(pool, line)`）数、`families` = 锁定行不同归一化族数、`directed` = 锁定训练方向行数，`familyDigest` = 锁定行排序族键的 SHA-256 集合摘要。`SourceLock.artifacts` 只包含锁定训练 FIT pin（`role/purpose` 全为 `FIT`）。全局原始行/族分母仍单独在 `denominators`/`counts` 返回供预览对账，但不进入 `SourceLock`。
- **测试**：`P2 SourceLock denominators/familyDigest bind only locked authorized training rows...`（含 10/20 行独立未准入噪声池时：`sourceLock.lock` 与 `familyDigest` 和“只含干净锁定池的单独导入”**完全相同**，`denominators={raw:4,families:4,directed:4}` 而全局 `raw` 更大；修改锁定行目标译文则 `lock` 改变）。

### P2-4：术语 pin 绑完整内容和各自池，`admitted` 不可跨池 OR

- **修复**：每个词典池单独构建该池规范化词条（`id, term, gloss, family, sourceLine`）的 canonical JSONL 完整字节载荷并取 SHA-256 作为该池 `contentSha256` 与 pin `sha`；pin `reviewDigest` 只用该池自己的 `reviewDigest`，`id` 为 `sourceId:poolName`。`terminology.pools[pool].admitted` 由**该池自身**准入、审核、哈希与许可独立计算；顶层 `terminology.admitted` 改为 `all(各词典池 admitted)` 严格逻辑与（无词典池时为 false），绝不再跨池 OR；不再把多池 digest 合并进某个 pin 的 `sha`。
- **测试**：`P2 terminology pins bind per-pool full content...`（`dict-good` 准入 + `dict-bad` 不准入同清单：只产 1 个 good pin，`terminology.pools['terms-bad'].admitted=false`、`terminology.admitted=false`（非 OR 成 true），`reviewDigest` 等于 `good-review.md` 字节 sha；good pin 的 `sha` 与单独导入 good 池完全相同（不受 bad 池内容影响），而修改 good 池词条内容后 `sha` 改变）。

### P2-5：`SEALED` 不伪装 `RETENTION`，阻断不暴露 FIT pin

- **修复**：封存 pin 不再混进 `artifactPins`，独立放在 `sealed.pins`（`role: 'SEALED_TEST'`、`purpose: 'SEALED_TEST'`、`kind: 'sealed-metadata'`、`bodyIncluded: false`），彻底删除 `purpose: 'RETENTION'` 伪装；`artifactPins` 只含已授权锁定的 FIT 训练视图 pin，并在 `trainingAuthorized=false` 时一律为空 `[]`。
- **测试**：`P2 SEALED metadata pins use purpose SEALED_TEST...` 两个子测试；且 R1 干净夹具测试也已更新为检查 `sealed.pins` 且断言无 `purpose === 'RETENTION'`。

### P2-6：输出 `admission_problems` 和 `fit_rows` 对账

- **修复**：结果顶层返回 `admission_problems`（`[{pool, code}]` 列表）并在 `counts.byPool[p].admission_problems` 返回每池问题码数组（六标志 `FLAG_*`、`SOURCE_HASH_MISMATCH`、`MISSING_REVIEW_FILE`、`REVIEW_INVALID`、`SOURCE_FILE_MISSING`、`ADMISSION_FILE_INVALID`、`SOURCE_NOT_ADMITTED`、`POOL_NOT_ADMITTED`、`FIT_ROWS_MISMATCH`、`FIT_DIRECTIONS_MISMATCH`、`LICENSE_INVALID_OR_UNKNOWN` 等）。顶层 `fit_rows` 返回 `byPool[p] = {declared, raw, actual, loaded, filtered, matchesDeclared, declaredDirections, actualDirections, directionsMatch}` 及汇总。声明的 `fit_rows` 或 `directions` 计数与物理文件实际不符时，记入 `FIT_ROWS_MISMATCH`/`FIT_DIRECTIONS_MISMATCH` 并令该池 `admitted=false`（防篡改对账）。非 FIT 保护池 `admission_problems` 仍如实记录审核缺失（`MISSING_REVIEW`）供审计查看，但不影响其非训练隔离参与。
- **测试**：`P2 result exposes admission_problems and fit_rows reconciliation...`（好池 `declared=2, raw=2, matchesDeclared=true`；问题池 `admission.json` 写 `fit_rows: 99`、实际 2 行 -> `FIT_ROWS_MISMATCH` + `FLAG_training_admitted` 出现在 `admission_problems`，`fit_rows.matchesDeclared=false`，池 `admitted=false` 且 0 训练行）。
- **真实实测 `fit_rows` 对账**：LAN200 真实池 `train_zhmy_1p8b` `declared=58,050 == raw=58,050`、`matchesDeclared=true`、`directionsMatch=true`（`zh-my` 27,872 / `my-zh` 30,178 与物理计数完全一致）；Windows P1 两池 `5,120` 与 `12` 也 `matchesDeclared=true`。

## 4. 旧测试断言中因审查明确修改合同而同步调整的清单（透明公开，便于 reviewer 复核未偷松）

以下 R1 断言与新审查明确要求冲突，已按新要求**收紧或改测正确位置**，其余 R1 断言原样保留并通过：

1. `intake.test.mjs` 干净夹具：
   - 旧：要求 `artifactPins` 含 `FIT/DEV/RETENTION/SEALED_TEST` 四种 `role` → 新：`artifactPins` 只含已锁定授权 FIT 视图（全部 `role='FIT', purpose='FIT'`），封存 pin 单独在 `sealed.pins` 且断言无 `purpose='RETENTION'`。
   - 旧：`sourceLock.denominators` 等于全局 `denominators`（6）→ 新：等于锁定视图分母 `{raw:4, families:4, directed:4}`（全局分母仍为 6 并单独断言）。
   - 旧：`readback.rows === 6`（含未发布的 DEV/RET 池）→ 新：`readback.rows === 4`（只发布并回读授权 FIT 训练视图，`readback.fitRows === 4`）。
2. `intake.test.mjs` 已准入 MM-Dict 纯词典导入（`trainingAuthorized=false`）：
   - 旧：要求 `readback.verified === true` → 新：按审查“`trainingAuthorized=false` 时 readback 不得发布”，断言 `trainingAuthorized === false` 且 `readback.verified === false`；术语完整内容绑定改由 P2 专项测试直接核验。
3. `review-remediation.test.mjs` 自身在写测试阶段修正过 4 次测试代码笔误（缺 `t` 回调参数、`randText` 传字符串给 `fromCodePoint`、`maxComparisons` 测试构造了精确重复源句导致先触发精确冲突、`SourceLock` 测试把文件级 `source_sha256` 血缘与分母混淆、多片测试源句长前缀触发 `assess` 自身近重），均已在证据中如实说明并只修正测试夹具，不删除产品断言。
