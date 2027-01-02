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


---

## R3 历史：R2 复审 FAIL 原样保留与 R3 整改对照

### R2 被审基线、CI 事实与快照核验

- R2 source/test：`b414b050cd80c976a4e642b660dc947e784868ca`（tree `eef8c07252bf852b7a43656d4fe1cea45010e09d`）。
- R2 第一次证据 HEAD：`b3db035d5ee060816ab8e43c2dcd084ce182b299`（其上 Woodpecker **#1193** 于 05:40:06Z 启动、05:42:19Z 被取消 `Pipeline was canceled`；按要求保留 **`CANCELED / NOT_PASS`**，未写成 PASS，原因未在无 token 情况下猜断）。
- R2 第二次证据 HEAD（被 R2 复审 FAIL 的 HEAD）：`e9d26febdc1bb6d250b6c9861b2f21f015e8b2cf`（tree `f5c9c226cf5cad8b697ccf8ef9c4302c271bf349`；其上 Woodpecker **#1194** 于 **2027-01-02T05:47:27Z PASS / success**，URL `https://ci.kaicreator.com/repos/12/pipeline/1194/1`）。**尽管 #1194 CI PASS，R2 复审仍判 FAIL**，再次证明 CI PASS 不能替代独立 review。
- 审查传输：同 R1 一样经协调通道消息下达（非 GitHub PR review 事件）；收到 R2 FAIL 时已立即基于该文本设计反例并执行。
- R2 证据快照：R2 自产文件原样归档在 `review-history/r2/`（不重复嵌套 R1 快照子目录），按 `0de75f79` 后继 R2 提交 `e9d26feb` 中的原 `SHA256SUMS` 过滤非 `review-history/` 条目核验：**24/24 R2 自产条目 SHA-256 全部一致**（另 1 个 R2 根 `SHA256SUMS` 文件本身也已归档）。R1 快照仍在顶层 `review-history/r1/`（19/19 验证通过）。

### 原始 R2 复审 FAIL（逐字引用，未改写）

> B01 R2 复审仍有 P1：FIT 文件 role:'eval'/'EVAL'/'validation'/数字/foo_bar 均可无 finding 入训并获 SourceLock。请按池角色白名单：存在 role 键必须 string 且 strip().upper() 精确匹配当前池角色（FIT 池只能 FIT），EVAL/VALIDATION 也纳入封存/评估守卫，补反例。P2：byDirection loaded 口径与 byPool/counts/sourceMapping 一致或拆 loadedFit/loadedIsolation，保证 raw=loaded+filtered 与总计一致；parseIntakeManifest 与 core.py 统一 pool.role 归一，INDEPENDENT_EVAL 无 file 的封存元数据允许且零读取，消除小写 KeyError/绝对路径泄露。顺带修 ledgerSize 混用、死参数 maxPostingsPerTerm、idsMatchByDigest 自比较和证据笔误。保留原 FAIL，重跑 B01/私有多角色/R11/R10/typecheck，提交推送新 HEAD，不合并，并请求复审。

### R3 整改前 RED（未改动 R2 代码）

- 新反例文件：`tests/v220/nodes/R11/B01/review-round3.test.mjs`（8 个顶层 `test()`，TAP 8 个测试点；文件内路径均用 `import.meta.url` 相对推导，无硬编码盘符路径）。
- 在未改动的 R2 实现（`e9d26feb` 的代码，等价于源码 `b414b050`）上运行：
  - 命令：`node --experimental-strip-types --test "tests/v220/nodes/R11/B01/review-round3.test.mjs"`
  - 干净 RED 结果（日志 `r3-red-clean.log`）：**8 discovered / 0 pass / 8 fail / 0 skip，exit 1**。
  - 8 条 RED 各自对应的真实产品失败：
    1. 白名单测试：`trainingRows` 包含大量坏 `role` 行（`deepEqual` 失败），坏行无 `INVALID_ROLE_LABEL`/`EVAL_ROLE_IN_SOURCE` finding；
    2. 全坏标签 FIT 池：`trainingAuthorized` 返回 `true`（`true !== false`，确实产生了训练和锁）；
    3. `INDEPENDENT_EVAL` 无 `file`：`parseIntakeManifest` 抛 `Error: pool sealed-no-file requires file or dir`（误拒合法封存元数据池）；
    4. 直接调 Python `pool.role: 'fit'`：非零退出且 stderr 为 `Traceback`（小写 KeyError，且含盘符绝对路径）；
    5. `byDirection` 一致性：`trainingAuthorized` 测试受口径/夹具影响提前失败且 `loadedFit` 等分项字段在旧实现缺失；
    6. `ledgerSize`：预置 2 条磁盘 `stateFile` 项时返回 `ledgerSize=4` 而期望合并值 `6`（`4 !== 6`，`options.ledger` 与 `mergedEntries` 混用）；
    7. `maxPostingsPerTerm`：`Missing expected exception`（死参数仍被接受）；同测试内源码正则检出 `idsMatchByDigest(ids, ids)`；
    8. 绝对路径测试：坏 `role:'foo_bar'` 行仍入训且 `sourceMapping` 携带来源绝对 `pool.file`。

### R3 逐项整改映射（R2 复审 FAIL 项 → 实现 → 测试/实测）

| 项 | 修复实现位置 | 新反例与验证结果 |
|---|---|---|
| P1 `role` 白名单（存在键必须 string 且 `strip().upper()` 精确匹配池规范角色） | `core.py` 非词典行循环：先 seal/eval 守卫，再处理 `"role" in raw`（含 `null`）：非 string 或空串记 `INVALID_ROLE_LABEL`，`rv.strip().upper() != role`（规范池角色）记 `ROLE_MISMATCH`；所有标签违规均进入 FILTER findings 并令 `_eligible=False`，绝不进 `trainingRows`/`SourceLock` | `R3-P1 FIT pool role whitelist...`：12 种坏标签（`'eval'`/`'EVAL'`/`'validation'`/`'VALIDATION'`/`123`/`0`/`'foo_bar'`/`''`/`'   '`/`null`/`'dev'`/`'RETENTION'`）全部精确到第 5–16 行 finding，仅 4 个干净行入训，`SourceLock.denominators` 仅 4 且 `parseSourceLock` 通过；`FIT containing ONLY invalid role rows` 返回 `trainingAuthorized=false`、`sourceLock=null` |
| P1 EVAL/VALIDATION 纳入封存/评估守卫 | 新增 `EVAL_LABEL_UP = {EVAL, EVALUATION, VALIDATION}`、`is_eval_label`（同时检查 `role` 和 `split` 的 `.strip().upper()`）与 `guard_reasons`，在 `expand_row` 最前端（读 `source`/`target` 前）拦截并发出 `EVAL_ROLE_IN_SOURCE`（seal 标签仍为 `SEALED_ROLE_IN_SOURCE`） | 上述前 4 个 eval/validation 标签断言精确 `EVAL_ROLE_IN_SOURCE`、精确 `line`，且这些行故意复制了合法中文/缅文文本也无法绕过守卫入训 |
| P2 `byDirection`/`byPool`/`counts`/`sourceMapping` 一致 + 分项 | 见 `IMPLEMENTATION_MAP.md` 的 lane 恒等式定义：`loadedFit`/`loadedIsolation`/`loadedTerminology` 三车道在 `byPool` 与顶层 `counts` 同口径，`byDirection` 单循环基于最终 `all_directional` 且 `filtered=raw-loaded`，`sourceMapping.loaded` 取同一 `_eligible` 标志 | `R3-P2 byDirection / byPool / counts / sourceMapping...` 逐项断言全部恒等式（`counts.filtered == FILTER finding 数`、授权时 `loadedFit == trainingRows.length`、`inTraining` 数 == 训练行数）；Windows 真实多角色 MR1 驱动额外在真实数据上断言同一组恒等式并通过 |
| P2 统一 `pool.role` 归一、`INDEPENDENT_EVAL` 无 file、`小写 KeyError`/绝对路径泄露 | TS `POOL_ROLE_MAP` 与 Python `ROLES_MAP` 同一别名映射 + `.strip().upper()`，TS 写回 `pool.role = canonical`（在 `parseManifestJSON` 克隆上操作不改调用方原对象），Python 本地也规范化并构造 `pool_norm`；TS `sealed` 判断基于规范 `'SEALED_TEST'` 允许无 `file`/`dir`；Python `require(role_key in ROLES_MAP, ...)` 抛 `ValueError` 而非 `KeyError`，`declaredRows` 非负整数校验；`logical_file_label` 只输出相对逻辑段或 basename，`sanitizePythonErrorText` 清除 traceback 路径/盘符/home 路径 | `R3-P2 pool.role normalization...`（`INDEPENDENT_EVAL`/`independent_eval` 无 `file` 解析后角色为 `'SEALED_TEST'` 且导入成功、`filesOpened=0, bytesRead=0`；小写 `'  fIt '` 池导入成功）；`direct Python core.py...`（直接 `python -I -B cli.py` 传小写 `'fit'`/`'independent_eval'` exit 0 无 KeyError，未知 `'foo_bar'` 非零且无 `KeyError` 字样；TS 报错无盘符路径；Python 非整数 `maxResponseChars` 真实触发 ValueError 后断言 TS 包装错误不含绝对路径）；`R3-P1 absolute path...`（绝对 `pool.file` 输入下 `sourceMapping`/`findings`/`fit_rows`/`admission_problems`/`byPool` 零绝对路径） |
| 顺带 `ledgerSize` 混用 | 构建 `mergedEntries`（`stateFile` ∪ `ledger`）后立即 union 同步进 `options.ledger._entries`，`ledgerSize = mergedEntries.size`（单一数据源），失败路径强制 `addedRows=0` 且不写 `stateFile` | `R3-fix ledgerSize...`：预置 2 条磁盘项 + 空 `callerLedger` 首次导入 `addedRows=4, ledgerSize=6=callerLedger.size`；新空账本二次导入 `addedRows=0, ledgerSize=6=callerLedger2.size`；失败导入 `addedRows=0` 且 `ledgerSize===failLedger.size` |
| 顺带死参数 `maxPostingsPerTerm` | 删除 `DEFAULT_MAX_POSTINGS` 与 `_run_hash_index_isolation` 的 `max_post` 形参/局部变量（现为 `(rows, max_comp)` 两参数）；TS 类型去掉该字段，TS `parseIntakeManifest` 与 Python `run_request` 均显式拒绝 `maxPostingsPerTerm` 并提示 `maxComparisons` | `R3-fix dead isolationBudget.maxPostingsPerTerm...`：`parseIntakeManifest` 对 `maxPostingsPerTerm` 断言抛出且消息含字段名/`maxComparisons`；`maxComparisons:500` 正常接受 |
| 顺带 `idsMatchByDigest` 自比较 | 删除 `idsMatchByDigest(ids, ids)`；`verifyBundleAt` 先读验磁盘 `.view.json` 建立 `vmShardByKey`，每片校验 `computeIdsDigest(ids) === pf.idsDigest` 且 `=== vmShard.idsDigest`（两个不同锚对象），导入期另做 `idsMatchByDigest(ids, expectedIdsForShard)`（实际解析 ID 数组 vs 原始预期 ID 数组，两个不同变量） | 同测试源码正则 `/idsMatchByDigest\(\s*([A-Za-z_$][\w$]*)\s*,\s*\1\s*\)/` 断言不匹配；R2 `P1-3` 篡改分片 ID 测试继续 PASS |
| 顺带证据笔误 | 精确比率：`58,050,000 / 4,096 = 14,172.36`（原 R2 文字误写 14,162）；MR1 暴力跨角色对精确值 `5,132,000`（两 FIT 池 5,132×DEV 1,000；旧 MR1 回执字段误只乘了单池 5,120）；修正 `IMPLEMENTATION_MAP.md` 的 `non-deduplicated` 误词为 `deduplicated` 并按 TAP 实测写准 `intake.test.mjs`（18 顶层/TAP 22）与 `review-remediation.test.mjs`（18 顶层/TAP 28）构成；`PRIVATE_RECONCILIATION.md` P1 `fit_rows` 表格改为直接读取 R3 回执里的 `fitRowsReconciliation` 真实字段（`declared`/`matchesDeclared`/`directionsMatch`），消除表头承诺字段与单元格空泛文字不符 | 本文件、`REPORT.md`、`IMPLEMENTATION_MAP.md`、`PRIVATE_RECONCILIATION.md`、`results.json` 均由脚本/实测值写入并做 SHA256SUMS 全量自验 |

### R3 对测试夹具的透明微调（不断言放松）

- `fixtures.mjs` 与 `intake.test.mjs` 中 3 处 DEV 池内行的 `role` 标签由旧值 `'DEV_SELECTION'` 改为规范值 `'DEV'`：新白名单按审查原文要求 `strip().upper()` **精确等于规范池角色**（DEV 池规范角色为 `DEV`），旧标签在新规则下本就属于 `ROLE_MISMATCH`；若保留旧标签，这些“跨池族冲突”测试夹具会先被角色白名单过滤而无法纯粹检验族冲突本身，因此把夹具角色对齐为合法 `'DEV'` 以保留原有族冲突测试目标（冲突断言一字未改）。
- R3 `byDirection` 测试夹具首轮手写 `'保留句一'`/`'补充'` 后缀意外产生真实跨池近重被正确阻断（`r3-run-1.log` 57 pass / 1 fail）后，仅把测试夹具文本换成固定种子 PRNG 低重叠文本（保留坏角色 `role:'fit'` 的 `ROLE_MISMATCH` 场景），所有恒等式断言原样保留并在下一跑 58/58 全过。
- R3 首轮草稿 `review-round3.test.mjs` 曾写两处 `盘符绝对路径` 测试辅助路径字面量，在留档干净 RED 前已改为 `fileURLToPath(new URL(...))` 相对推导（干净 RED 日志本身零 `ReferenceError`/绝对路径硬编码）。


---

## R4 历史：R3 复审 FAIL 原样保留与 R4 整改对照

### R3 被审基线、CI 事实与快照核验

- R3 source/test：`2f04fb3c9ad936794d71d7be443bb5efb871e735`（tree `f6d98cdb660ba51edd556ee6a9d739c6fe5f7f97`）。
- R3 evidence HEAD（被 R3 复审 FAIL 的 HEAD）：`5101c4e41ffe88158518f31bb6d7c933d18a766c`（tree `2e44c73ae07ca0c33e82bd20c0602409b768790b`）。其上 Woodpecker **#1196**（context `ci/woodpecker/pr/ci`）于 **2027-01-02T06:18:16Z** `state=success`、description `Pipeline was successful`、URL `https://ci.kaicreator.com/repos/12/pipeline/1196/1`。**尽管 #1196 CI PASS，R3 复审仍判 FAIL**——这是连续第三次（R1 #1181、R2 #1194、R3 #1196）证明 CI PASS 不能替代独立 review。
- 审查传输：同前经协调通道消息下达（非 GitHub PR review 事件）；收到 R3 FAIL 后立即先写反例并在未改 R3 代码上跑出干净 RED，再实现修复。
- R3 证据快照：R3 非 `review-history/` 文件共 **25** 个（含根 `SHA256SUMS`）从 Git 提交 `5101c4e4` 原字节复制到 `review-history/r3/`（不嵌套旧快照子目录），按 `review-history/r3/SHA256SUMS` 中非 `review-history/` 的 **24** 个 R3 自产条目逐个核验 SHA-256 **24/24 一致**。R1（19/19）与 R2（24/24 R2 自产条目）快照亦继续逐字节通过（见本文件末尾全量自验）。

### 原始 R3 复审 FAIL（逐字引用，未改写）

> B01 R3 复审仍有 P1：行 role:'DEV_SELECTION' 在 DEV/DEV_SELECTION 池被 ROLE_MISMATCH 过滤并移出隔离，FIT 重叠仍 trainingAuthorized=true。请把行级白名单比较改为 ROLES_MAP.get(rv.strip().upper()) === role（先非空 string 校验与 sealed/eval guard），兼容 DEV_SELECTION 别名但 FIT 池仍拒绝；保留 DEV_SELECTION 跨池重叠阻断反例。顺带处理可变 stateFile 发布目录、byDirection 文档和术语冻结边界。保留原 FAIL，重跑 B01/私有多角色/R11/R10/typecheck，提交推送新 HEAD，不合并，并请求复审。

### R4 整改前 RED（未改动 R3 代码）

- 新反例文件：`tests/v220/nodes/R11/B01/review-round4.test.mjs`（9 个顶层 `test()`，TAP 9 个测试点；文件内路径均用 `import.meta.url` 相对推导，无硬编码盘符路径）。
- 在未改动的 R3 实现（`5101c4e4` 的代码，等价于源码 `2f04fb3c`）上运行 `review-round4.test.mjs`：
  - 干净 RED 结果（日志 `r4-red.log`，退出码 `exit 1`）：**9 discovered / 2 pass / 7 fail / 0 skip**。
  - 7 个失败测试与对应真实产品缺陷：
    1. `R4-P1 DEV pool with row role DEV_SELECTION overlapping FIT family...`：DEV 池内 `role:'DEV_SELECTION'` 行被旧白名单（`rv.strip().upper() != role` 精确字符串比较）误判 `ROLE_MISMATCH` 过滤并移出隔离，未触发族重叠阻断；
    2. `R4-P1 pool role DEV_SELECTION alias normalizes...`：`DEV_SELECTION` 池别名与行别名场景同样漏隔离或反向重叠未阻断；
    3. `R4-P1 clean DEV rows with role DEV_SELECTION alias load into isolation...`：干净 `DEV_SELECTION` 行出现 `ROLE_MISMATCH`、未进入 `loadedIsolation`；
    4. `R4-P1 row role comparison uses ROLES_MAP.get(rv.strip().upper()) === role...`：`' dev_SeLeCtIoN '` 等别名未按 `ROLES_MAP` 归一比较；
    5. `R4-incidental mutable default stateFile lives OUTSIDE publication outputDir...`：旧默认 `stateFile` 落在 `outputDir` 内的 `intake-ledger.json`，`readdirSync(outputDir)` 包含未声明可变文件；
    6. `R4-incidental byDirection documentation marker...`：源码无 `byDirection-domain:` 文档标记（以及混合域恒等说明缺失）；
    7. `R4-incidental terminology freeze boundary...`：`terminology.frozen` 为 `undefined`（`undefined !== false`），缺 `frozen`/`pinsReleasedCount`/`releasedTotal`/`pools[p].released` 边界字段。
  - RED 中 2 个原已通过项：`FIT pool still rejects row role DEV_SELECTION / DEV / dev_selection`（FIT 池拒绝 DEV 系标签是 R3 已有行为，R4 必须保持）与 `different default outputDir ledgers do not cross-contaminate and stateFile:false...`（显式账本参数行为原已正常，保留回归断言）。

### R4 逐项整改映射（R3 复审 FAIL 项 → 实现 → 测试/实测）

| 项 | 修复实现位置 | 新反例与验证结果 |
|---|---|---|
| P1 行 `role:'DEV_SELECTION'` 在 DEV 池被误滤出隔离；改为 `ROLES_MAP.get(rv.strip().upper()) === role`（先非空 string 与 seal/eval guard），兼容别名但 FIT 仍拒绝，保留跨池重叠阻断反例 | `core.py` 非词典行 `"role" in raw` 分支改为：`rv = raw["role"]`；`not isinstance(rv, str) or not rv.strip()` -> `INVALID_ROLE_LABEL`；`elif ROLES_MAP.get(rv.strip().upper()) != role:` -> `ROLE_MISMATCH`（与审查伪代码 `===` 等价的 Python 不等判断，先保证非空 string 才不调用非 string 的 `.strip()`）。seal/eval `guard_reasons` 仍在 `expand_row` 最前端先执行。DEV/DEV_SELECTION 池规范 `role='DEV'`，`ROLES_MAP['DEV_SELECTION']='DEV' == role` 放行并留在 `valid_rows`（隔离对象）与 `loadedIsolation`；FIT 池 `role='FIT'`，`DEV_SELECTION` 映射 `'DEV' != 'FIT'` 仍拒 | `review-round4.test.mjs` 5 个 P1 测试全 PASS：DEV 池 `DEV_SELECTION` 行与 FIT 族重叠触发 `CROSS_ROLE_FAMILY` 阻断并双方行号定位（不再因 `ROLE_MISMATCH` 漏阻断），池 `role:'DEV_SELECTION'` 与行别名反向重叠同样阻断，`trainingAuthorized=false`、`sourceLock=null`；干净 `DEV_SELECTION` 行 `loadedIsolation` 等于行数、`loadedTerminology=0`、0 `ROLE_MISMATCH`、0 训练行；FIT 池仍拒 `DEV_SELECTION`/`DEV`/`dev_selection` 且 `SourceLock` 不含它们；`' dev_SeLeCtIoN '` 按别名归一通过 DEV 白名单而 FIT 拒绝 |
| 顺带可变 `stateFile` 发布目录 | `intake.ts` 默认 `stateFile`（`options.stateFile !== false` 且非字符串、`outputDir` 存在时）改为 `join(dirname(outputDir), '.r11-intake-ledger', nodeSha(resolve(outputDir)).slice(0, 32) + '.json')`——位于 `outputDir` 同级之外，且以解析后 `outputDir` 的 sha256 前 32 位隔离不同发布目录。保留字符串显式路径与 `stateFile:false`。原子写（`.tmp-<pid>` + `renameSync`）仍在授权分支内，失败强制 `addedRows=0`、不写 `stateFile`、回滚本次新建发布文件 | `R4-incidental mutable default stateFile...`：默认导入后 `readdirSync(outputDir)` 精确等于 `publishedFiles` + `publishedViews` + `publishedIndex` 的文件名集合，重导 `addedRows=0` 且文件集合不变；`R4-incidental different default outputDir ledgers...`：两个不同 `outputDir` 默认账本互不污染，`stateFile:false` 完全不落账本文件 |
| 顺带 `byDirection` 文档 | `intake.ts` `byDirection` 类型上方与 `core.py` `by_direction` 输出构造前均写入 `byDirection-domain:` 标记注释，明确域为 `all_directional`（`text_shape_ok` 的非词典方向行，与 `sourceMapping`、`counts.directed` 一一对应），说明非字符串源/守卫先行拦截行与词典行使 `counts.raw` 可大于 `sum(byDirection.raw)` | `R4-incidental byDirection documentation marker...`：检查两处源码标记存在；在同时含非字符串 `source` 行、文本形状合格的 `ROLE_MISMATCH` 行、MM-Dict 词典池与封存元数据池的混合清单上验证 `sum(raw)=counts.directed=sourceMapping.length`、逐方向 `raw=loaded+filtered`、`loaded=loadedFit+loadedIsolation`、`sum(loadedFit)=counts.loadedFit`（授权时 `=trainingRows.length`）全部成立 |
| 顺带术语冻结边界 | `core.py` 术语输出段：`terminology_pins_out` 仅在 `not freeze_blocked` 时从本池已准入 `_term_pin_candidate` 生成；`released_pool_keys = {pkey for ... if (not freeze_blocked and ps["admitted"])}` 并 `require(len(released_pool_keys) == len(terminology_pins_out))`；`ps["released"] = ps["accepted"] if pkey in released_pool_keys else 0`；`terminology_summary` 增加 `frozen`、`pinsReleasedCount`、`releasedTotal`、`pools`；`admitted` 保持严格 `all(...)`，`accepted` 筛选计数保留 | `R4-incidental terminology freeze boundary...`：未冻结两已准入词典池 2 pin、`pinsReleasedCount=2`、`releasedTotal=accepted`；跨池训练冲突冻结时 `frozen=true`、`terminologyPins=[]`、`pinsReleasedCount=0`、`releasedTotal=0` 且各池 `released=0`，筛选 `accepted` 与 `byPool` 对账保留；P2 真实词典重跑回执自包含确认 `frozen=false, pinsReleasedCount=1, releasedTotal=10505`。`canonical-example.json`（v4）含 `terminologyReleaseSummary` |

### R4 对 R3 测试文件路径参数的透明微调（无断言放松）

- 首轮把 R4 代码跑全部 B01 glob 时（日志 `r4-run-1.log`）结果为 **67 tests / 66 pass / 1 fail / 0 skip**，唯一失败是 R3 的 `R3-fix ledgerSize never mixes mergedEntries and caller ledger`：`ledgerSize` 为 `4`，期望 `6`（`4 !== 6`）。
- 原因（测试自身路径假设过时，非产品回归）：R3 该测试预置种子账本写到硬编码旧默认路径 `out/intake-ledger.json`，且三次 `importR11Intake` 调用都**未传 `stateFile`**。R4 按复审要求把默认账本移到 `outputDir` 外之后，产品不再读取 `out/intake-ledger.json`，因此预置的 2 条磁盘项未被读到（得到 `2 条新导入 + 0 条预置` 相关计数 `4` 而非 `6`）。
- 修复方式（仅改测试设置，不改产品代码、不改任何期望数值）：在 `review-round3.test.mjs` 该测试中改为 `const stateFile = join(dir, 'external-state.json')` 写预置种子文件，并在首次导入、新 `ledger` 重导与失败导入三次调用中显式传同一个 `stateFile` 参数。原有 `ledgerSize=6`、`addedRows=4`、重导 `addedRows=0`、`ledgerSize === callerLedger.size` 及失败路径断言**一字未改**。修后 `r4-final-glob.log` 实测 **67/67 PASS（0 fail / 0 skip）**。
- R4 私有驱动回执自包含性微调（不影响产品代码）：首轮 `run_private_windows.mjs` 的 `summarize` 已在内存断言 `p2First.terminology.frozen === false / releasedTotal === 10505 / pinsReleasedCount === 1` 并打印通过（见 `r4-win-private.log`），但落盘摘要 JSON 的 `terminology` 子对象未抄入这三个新字段。随后仅扩充 `_tmp` 驱动脚本（仓库外）摘要投影补上 `frozen`/`pinsReleasedCount`/`releasedTotal`/`pools.released` 与 `counts` 三车道字段，在 R4 提交代码上原样重跑 P1/P2/P3 全过（`r4-win-private-2.log`），入库 `private-receipts/` 现已自包含可直接核对。

### 历史 CI 与本轮状态（不复用旧 pipeline）

- #1181 PASS（R1 `0de75f79`）、#1193 **CANCELED / NOT_PASS**（R2 `b3db035d`，永久保留）、#1194 PASS（R2 `e9d26feb`）、#1196 PASS（R3 `5101c4e4`，06:18:16Z）均为历史 pipeline，**不得**充当 R4 新 HEAD 的 CI 证据。
- 本证据提交推送后在新 HEAD 触发的 Woodpecker pipeline 编号与终态将在 PR #806、Issue #789 评论回写，证据冻结时记 `NOT_RUN_AT_EVIDENCE_FREEZE`。


---

## Post-merge Hotfix (Host tsc)

- 外部合并事实：B01 PR #806（`dd080908…`）于 `2027-01-02T06:52:37Z` 被外部合并入 `version/v2.2.0`（merge commit `aa7f520c732c053df4729938b01bc323e0d81b29`），非本实施代理合并。本段 R1–R4 既有文字与 `review-history/` 归档均原样未改。
- 问题：G01（PR #807，`171d051313ed0aef6f197186d8c6659239d82ab6`）Host 路由接线拉入 B01 `packages/tally-data-business/src/r11/intake.ts` 后，Host `tsc -p apps/tally-host/tsconfig.json`（开启 `noUncheckedIndexedAccess` 与 `exactOptionalPropertyTypes`）报 3 错：`intake.ts:385` 两处 `TS18048 'pf' is possibly 'undefined'`（`Boolean(pf)` 非类型谓词不窄化）与 `intake.ts:656` `TS2322`（`shaVerified: boolean | undefined` 不能赋给精确可选 `shaVerified?: boolean`）。在 `merge-tree` `27b6b2255235b0d3ec0a407955bf6f8b6c4414cc` 临时解包与单文件两 flag `tsc` 上均精确复现同样 3 错（exit 2）；新增测试 `tsc-hotfix.test.mjs` 测试 RED 为 **4 / 2 pass / 2 fail / 0 skip**。
- 修复与验证：仅改 B01 自有 `intake.ts`（`if (!pf) return false` 窄化替代 `Boolean(pf)`，`shaVerified: pf.shaVerified ?? false`）并新增 `tests/v220/nodes/R11/B01/tsc-hotfix.test.mjs`，热修复源码提交 `e2a40eb6b78e3f6b6a0a3493b535e5c2c6827e98`（tree `3e8abb7cd6448fe7324c0bef795e7901a017db77`）。Host 全量 `tsc` exit 0、G01+B01 合并树替换 `intake.ts` 后 Host `tsc` exit 0 且 G01 测试 11/11、B01 glob **71/71**（0 skip）、MR1/P1 `private-measure` 各 1/1 与 MR1 真实多角色驱动全过。不触碰 G01 文件/分支/PR，不合并不自签。
- 完整证据与透明披露（测试正则词边界首轮笔误、C01 进程树杀树测试并发互扰及串行单跑对照 16/16）见 `HOTFIX_TSC.md` 与 `hotfix-tsc/tsc-results.json`。
