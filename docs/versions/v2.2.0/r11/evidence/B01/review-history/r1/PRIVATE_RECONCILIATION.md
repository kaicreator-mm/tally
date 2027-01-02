# R11-B01 私有清单定位、计数对账、拒绝样本摘要与等价性表

> 脱敏约束：本文件与 `private-receipts/*.json`、`private-manifests/*` 不含本机绝对路径、原始语料句、词典释义正文、密钥或封存内容。定位只使用逻辑定位符（`gdrive:...` / `lan200:...`）与 SHA-256；样本定位使用 pool、物理行号 `line` 与哈希化 `idDigest`。所有私有数据文件只读，输出只写入仓库外临时目录（`outputDir`）。

## 0. 三类证据严格分开

| 类别 | 来源/授权性质 | 文件/运行入口 | 是否计入确定性 CI 夹具计数 |
|---|---|---|---|
| A. 确定性合成夹具 | 纯合成构造授权清单（无任何私有语料） | `tests/v220/nodes/R11/B01/intake.test.mjs`（L3 默认 glob `*.test.mjs`） | 是：22 pass / 0 fail / 0 skip |
| B. 私有实测（真实清单原样 / 真实项目原地只读） | 真实上游准入池 `admission.json`（原样，不改准入位）+ 未准入真实 MM-Dict / 真实三语（按原样标未准入）+ 仅元数据声明的封存诱饵路径 | `private-receipts/private-p1-windows.json`、`private-receipts/private-lan200-inplace.json`、`private-receipts/private-measure-node-test.json`；复跑入口 `private-measure.mjs` + `private-manifests/p1-real.manifest.json` | 否，单独列计数：Node 私有测试 1/1 pass（另 LAN200 原地与多场景驱动断言全过） |
| C. 合成授权清单套在真实非封存数据上 | **明确标记为 `SYNTHETIC_LOCAL_TEST_AUTHORIZATION`** 的本地测试授权（`synthetic-review.md` 原文：“SYNTHETIC LOCAL TEST AUTHORIZATION … NOT OWNER OR PRODUCTION ADMISSION”） | `private-receipts/private-p2-synthetic.json`、`private-receipts/private-p3-sealed-conflict.json` | 否，单独列出；绝不冒充上游或所有者正式准入 |

上游真实授权现状（只读核实，不粉饰）：

1. **MM-Dict**：Google Drive `gdrive:MM-Dict/dictionary-Burmese.jsonl`（19,003,552 bytes，10,505 行）目录内只有该 JSONL 和一份 docx 说明，**没有 admission manifest / 准入回执**。本机已有同字节文件，本地 SHA-256 与 LAN200 流式 `rclone cat` 实时 SHA-256 **完全一致**（`cebafc524b9b8227546963f1a4717953438a6c925da04d9b582a54bbaf8673bd`）。xModel-Ext R48/R49 远端 `R49C04` 历史回执也记录字典准入为 `BLOCKED / UNVERIFIED_MISSING_R48C11_EVIDENCE`。因此原样导入（P1）将其全部 10,505 行判为 `ROW_NOT_ADMITTED` 可定位，0 术语 pin、0 训练行。
2. **三语视图**：`gdrive:MT-Pruning-R39-R2-v2.6.3-TRILINGUAL/manifest.json` 明示 `training_admitted: false`、`external_accepted: false`、`admission_status: "PENDING_VERIFICATION"`，`protected_data_policy: "Eval/calibration pools strictly unread"`。本次只下载并核 sha 了 8 个 `candidates/train/*_trilingual.jsonl` 非封存分片（共 82 行），**没有**列出或读取 `dev`、calibration、eval、quarantine、Independent Test 任何目录内部或正文（仅根 `manifest.json` 和 `rclone lsjson` 目录元数据）。P1 原样导入（`training_admitted=false` 行 + 无独立 review 证据）全部 82 行 `ROW_NOT_ADMITTED` + `MISSING_REVIEW` 可定位，0 训练行。P2 用显式合成授权处理从 `zh`/`my` 字段派生的非封存行（规则见 `private-manifests/p2-derivation-recipe.json`），仅证明准入后 loader 机制可跑通真实语言文本。
3. **已准入池与已有微调项目**：
   - Drive `gdrive:MT-Corpus/admission/MT_CORPUS_LOCAL_ADMISSION_V1_1_FOCUSED_DELTA`：`approval_summary.json` `decision="APPROVED"`；本次选用两个完整池目录（`admission.json` + `fit.jsonl` + `review.md`）——`train_targeted_repair` 与 `train_retention`，本地字节 SHA-256 与各自 `admission.json.sha256`、`review_sha256` 完全一致，六个准入标志均为 `true`（含 `fit_sha256`/`review_sha256` 校验），注意二者 `release_ready: false`（本地准入范围非发布）。
   - LAN200 原地已有微调项目：`lan200:mt-pruning-cache/r44-candidates-v2`（目录内有 `plan.py`、`train.py`、`recipes.json`、`build.py`、`worker.py`、`jobs/`），其准入池 `inputs/train_zhmy_1p8b` 六标志全 `true`、`training_admitted: true`、`trainer_directions_supported: true`、`fit_rows: 58,050`。导入前后 `fit.jsonl`/`admission.json`/`review.md` 的 SHA-256 与目录 mtime_ns 完全不变，证明原地只读。`plan.py`（`sha256 6a909507ed44e87bfe86d934475c3ef1e282b4be5340a4e849b0d5e45a41bafe`）中的 `admitted()`/`extra()` 六标志、`zh-my`/`my-zh` `DIRS`、以及 `actual_loader_validation.json` 的 `0<response<512, prompt+response<1024` 规则被映射为 loader 合同依据；`loader_dryrun.py` 的历史教训（真实 loader 逐行 `plan.extra` 非致命复验并分类计数）被落实为逐行可定位过滤而非一错整池崩溃。
4. **封存 Test 零接触**：LAN200 上 `MT-Pruning-Independent-Test-*` 各版本目录、`independent_test` 子目录和 `r44-candidates-v2/eval` 一律未读取正文。测试与私有实测中的 `SEALED_TEST` pin 只使用清单元数据（`sha256`、声明的 `families`）；对应 `file` 故意指向**不存在的路径**（测试还含目录诱饵路径），若实现尝试 open 会立即 `FileNotFoundError` 失败——实测导入成功且 `sealed.filesOpened=0, bytesRead=0`，从物理上证明未打开封存文件。

## 1. 私有清单定位（逻辑定位符与指纹）

| 逻辑定位符 | 类型 / 角色 | 关键指纹与计数（上游原始值） | 准入结论 |
|---|---|---|---|
| `gdrive:MM-Dict/dictionary-Burmese.jsonl` | `mm-dict` 词典 | bytes `19,003,552`；raw rows `10,505`；SHA-256 `cebafc524b9b8227546963f1a4717953438a6c925da04d9b582a54bbaf8673bd`（本地与 Drive 一致） | 无 admission manifest → P1 **未准入**；P2 合成术语授权仅产 `TERMINOLOGY` pin |
| `gdrive:MT-Pruning-R39-R2-v2.6.3-TRILINGUAL` | 三语候选视图（根 manifest） | manifest SHA-256 见 `private-receipts/private-p1-windows.json` 的 `upstreamProvenance.trilingualSourceManifest.sha256`；`training_admitted=false`，`admission_status=PENDING_VERIFICATION`；根 manifest 统计 `trilingual_candidates_total: 2002`（其中 train `1933`、dev `69`） | **未准入**；P1 仅抽验其 8 个 train 分片（82 行）并全部阻断/定位 |
| ↳ 8 个非封存 train 分片（D01–D08 各取最小分片） | `candidates/train/*.jsonl` | 每片行数 `[4, 37, 6, 4, 3, 5, 10, 13]`，合计 `82` 行；每片 SHA-256 与字节行数均等于上游 `manifest.json.shards[]` 声明（详见 `fetch-provenance` 节录于各回执） | 分片完整性 8/8 核对通过；上游准入仍 `false` |
| `gdrive:MT-Corpus/admission/MT_CORPUS_LOCAL_ADMISSION_V1_1_FOCUSED_DELTA/pools/train_targeted_repair` | 已准入训练池（`dir` 模式） | `fit.jsonl` `5,120` 行 / `3,620,490` bytes，SHA-256 `1bc82f90eb905ed8eab782a9e1092369a8853206a0775b11f0f9bddc887da231`；`review.md` SHA-256 `c893a426bafd7a7c122506c9ef7fc88c4a0a347c30384e70712e1abb7be1e4a5`；`admission_id` 同名 `MT_CORPUS_LOCAL_ADMISSION_V1_1_FOCUSED_DELTA`；六标志全 `true` | **池级准入通过**（`release_ready=false`，非发布授权） |
| `.../pools/train_retention`（同上准入包内池目录） | 已准入训练池（`dir` 模式） | `fit.jsonl` `12` 行 / `6,812` bytes，SHA-256 `4ed09b6e55dda8a110d7a23466200a6b37de7c2a639aa6bc421f012579bd8a08`；`review.md` SHA-256 `a86cd81c37622410493574f9fe046969720343c58b2754dde060a5b4ad287638`；`unique_records: 4` | **池级准入通过**（名称含 retention 但池合同为 `fit.jsonl` 训练保留池，按上游 `admission.json` 作为 `FIT` 导入；不含任何封存正文） |
| `lan200:mt-pruning-cache/r44-candidates-v2`（池 `inputs/train_zhmy_1p8b`） | 已有微调项目原地只读 | `projectDir` 指向该已有工程目录；池 `fit.jsonl` SHA-256 `11cae73333b65d97550dc0998282347d49ca7f57aa6b18de5c3816814e6c4cd7`，`review.md` SHA-256 `85d35bca864a655144293addbcfaeb48f6b283fe3818f87fd216d70878d74855`，`admission.json` 文件 SHA-256 `c0f5a0f29ed8300c19e6cc408b658b9f7e817e3365cb7281c7d1b8e9dbdfa1c4` | **原地只读导入成功**；导入前后源文件哈希与目录 mtime 不变 |
| 封存诱饵路径（P1/P2/L1 各自清单内 `SEALED_TEST` pool 的 `file`） | 封存元数据声明 | `sha256` 为清单声明的 64 位十六进制标识或 `9…9`/`e…e` 测试标记；路径对应文件**故意不存在** | `filesOpened=0`、`bytesRead=0`；不生成训练行或正文映射 |

## 2. 计数对账

### 2.1 分母定义（与代码一致，严格对账）

- `counts.raw` / `denominators.raw`：非封存来源的**物理原始行数总和**（含 MM-Dict 词典行与未准入行；封存池永不读取，因此不计入 `byPool` 与 `raw`）。满足 `counts.raw === sum(byPool[*].raw)`。
- `counts.families` / `denominators.families`：非封存、非词典方向行的归一化族键去重数（在方向展开之前/按族统计；非展开行与物理行一一对应）。
- `counts.directed` / `denominators.directed`：非封存、非词典来源的**方向行总数**（`sourceMapping` 长度；含已准入和未准入/被过滤的方向行，每行带 `loaded`/`inTraining` 标志；封存行绝不进入 `sourceMapping`）。恒满足 `directed >= families`。
- `byPool[*]`（只含非封存池）：
  - 普通双语/方向池：`raw` 为物理行数，`loaded` 为通过准入+审核+字段/长度+1.8B 方向支持+现有 `assess` 的行数，`filtered` 为被排除方向行 finding 数，满足 `raw = loaded + filtered`（P1、P2 逐池实测成立）。
  - MM-Dict 池：`loaded` 记为通过术语参考筛选的词典条数（同时汇总在 `terminology.accepted`），**不是训练行**；`filtered` 为被排除词典条数，`raw = loaded + filtered` 仍成立。
- **训练唯一口径**：`trainingRows` 与 `counts.training`（只含 `role='FIT'`、`purpose='FIT'` 的训练行）。跨池冲突时 `freezeBlocked=true` → `trainingRows=[]`（即使部分池 `byPool.loaded` 非零也不授权训练）；`sourceLock` 只在 `trainingAuthorized=true` 时由 A01 `createSourceLock` 生成并经 `parseSourceLock` 验证。

### 2.2 P1（真实清单原样，Windows Node24）

- 原始非封存物理行对账：`5,120 (train_targeted_repair) + 12 (train_retention) + 10,505 (MM-Dict) + 82 (8 个三语分片) = 15,719 = counts.raw`。
- 三语分片行数对账：`4+37+6+4+3+5+10+13 = 82`，每个 `tri-shard-*` 池 `raw=count, loaded=0, filtered=count`。
- 训练池分母对账：

| 池 | raw（= 上游 `fit_rows`） | loaded | filtered | 过滤明细对账 | 上游 `admission.json.directions` 核对 |
|---|---:|---:|---:|---|---|
| `train_targeted_repair` | 5,120 | 4,372 | 748 | 748 条非中缅方向（`en-my` 187 + `en-zh` 187 + `my-en` 187 + `zh-en` 187 = 748）以 `DIRECTION_UNSUPPORTED` 排除；剩余 4,372 全过 `assess` | 上游 `zh-my: 2186, my-zh: 2186` → `2,186 + 2,186 = 4,372` 精确相等 |
| `train_retention` | 12 | 8 | 4 | 4 条非中缅方向（`en-my` 1 + `en-zh` 1 + `my-en` 1 + `zh-en` 1 = 4）以 `DIRECTION_UNSUPPORTED` 排除 | 上游 `zh-my: 4, my-zh: 4` → `4 + 4 = 8` 精确相等 |
| 合计训练 FIT | 5,132 | **4,380** | 752 | `5,132 = 4,380 + 752` | `zh-my` 训练 `2186+4=2190`、`my-zh` 训练 `2186+4=2190`（双向相等） |

- 其余分母与汇总：`filtered` 总排除项 `= 10,505 + 4 + 748 + 82 = 11,339 = counts.filtered`，且 `loaded`（训练 4,380）+ 过滤 `11,339` 与非词典方向行 `5,214 + 词典 10,505` 全对账一致：`15,719 = 4,380 训练 + 11,339 排除`。`families = 648`、`directed = 5,214`（`4,372+8+82` 个非词典方向行 + 被排除非中缅方向 `752` → 实际 `4,380 + 752 + 82 = 5,214` 精确相等）。
- 幂等与锁：第一次导入 `addedRows = 4,380`（账本只记授权训练行），相同清单第二次导入 `addedRows = 0`、`ledgerSize = 4,380` 不变、`outputDir` 文件清单逐字节不变；`sourceLock.lock = b1fdb177c9279b21790ec96d790cb78500814b63e2dcb4ddeb5da97818a840f2`，两次 `lock` 相同且通过 A01 `parseSourceLock`（pin roles `FIT`、`SEALED_TEST`）。

### 2.3 P2（显式合成授权套在真实非封存数据上 —— 仅机制验证）

- 派生三语方向文件：从上述 82 行真实分片按 `row.direction === 'my-zh' ? 'my-zh' : 'zh-my'` 派生，`raw = 82`，`zh-my` 14 行、`my-zh` 68 行，全部通过现有 `assess`（`loaded = 82, filtered = 0, filterReasons = {}`），`trainingRows = 82`（`zh-my` 14 / `my-zh` 68），`status = READY`。
- MM-Dict 合成术语授权：`terminology.rawEntries = 10,505`、`terminology.accepted = 10,505`、`terminology.admitted = true`、`terminologyPins = 1`（`role: REFERENCE`, `purpose: TERMINOLOGY`），`trainingRowsAdded = 0`，`trainingRows` 中 MM-Dict 行数为 **0**。MM-Dict 源文件导入前后 SHA-256 不变。重导 `addedRows = 0`。
- `families`（非词典方向族）= `58`（`byPool['tri-derived-fit'].families = 58`；MM-Dict 行 `families: 0` 因词典不计入方向族统计）。

### 2.4 L1（LAN200 原地只读导入已有微调项目 `r44-candidates-v2`）

- 原始分母：`raw = 58,050`（= `admission.json.fit_rows`），`families = 11,096`，`directed = 58,050`。
- 逐方向对账（与上游 `admission.json.directions` 完全一致）：

| 方向 | 上游 `admission.json` 行数（= loader checked） | 训练行（loader accepted） | 过滤行 | 过滤原因（现有 `assess` 原始码） |
|---|---:|---:|---:|---|
| `zh-my` | 27,872 | 27,870 | 2 | `NEAR_INPUT_MATCH`: 2 |
| `my-zh` | 30,178 | 30,166 | 12 | `NEAR_INPUT_MATCH`: 12 |
| 合计 | **58,050** | **58,036** | **14** | `QUALITY_FILTER`: 14，`loaderReasonCounts.NEAR_INPUT_MATCH = 14` |

- 装载与回读：按现有 `publish_rows` 16 MiB / `read_rows` 1 万行上限切分为 **15 个内容寻址分片**（≤4,000 行且 ≤8 MiB/片），逐片通过 `publish_rows` 原子落盘后经现有 `_legacy_jsonl.read_rows` + `check_data` 回读，`pythonRows = pythonFitRows = expectedLoadedRows = 58,036`，`pythonVerified = true`，`mismatches = []`，排序 ID 集 SHA-256 `89adf56333d085ea004a28b0a656d88a3d25258457f8494f6a47e8e3765fa953`。
- 源项目只读与二次装载：源 `fit.jsonl`、`review.md`、`admission.json` 的 SHA-256 及池目录/项目根目录 `mtime_ns` 前后完全一致；第二次装载生成完全相同的 pin SHA 列表与完全相同的已发布文件列表（零新增文件），用时首跑 `24,050 ms`、第二跑 `24,101 ms`（LAN200 Linux Python 3.14.4，无 GPU/torch 加载）。远端临时代码与发布目录已删除，服务器 `/tmp/r11-b01-*` 零残留。

### 2.5 P3（封存元数据族冲突反例探针）

- 将真实池 `train_retention` 首行所在 `family`（该族在池内有 2 个方向行：第 1 行 `my-zh`、第 2 行 `zh-my`）声明到 `SEALED_TEST` 元数据池 `families`，封存文件路径不存在。
- 结果：`CROSS_ROLE_FAMILY` blocker `count = 2`（locators 定位到 `train_retention` 第 1、2 行及封存元数据池），`freezeBlocked = true`，`trainingAuthorized = false`，`trainingRows = []`，`sourceLock = null`，`sealed.filesOpened = 0, bytesRead = 0`。同池另有 4 条 `DIRECTION_UNSUPPORTED` 行过滤被如实保留在 findings 中，未掩盖冲突主因。

## 3. 拒绝样本摘要

### 3.1 过滤理由汇总（公开规范码 + 现有 loader 原始码并存）

| 场景 | `filterReasons`（按理由出现次数计） | `loaderReasons` 原始码 | 唯一定位对象数与对账说明 |
|---|---|---|---|
| P1 真实原样导入 | `DIRECTION_UNSUPPORTED: 752`；`MISSING_REVIEW: 10,587`；`ROW_NOT_ADMITTED: 10,587` | 无额外 `QUALITY_FILTER`（通过准入与方向过滤的 4,380 行 `assess` 全过） | **10,587 行同时携带 `MISSING_REVIEW` 和 `ROW_NOT_ADMITTED` 两个理由**（10,505 MM-Dict + 82 三语），因此理由计数之和 `22,926` 大于唯一过滤对象数 `11,339`；按行唯一计数为 `10,587（未准入+漏审核）+ 752（方向不支持）= 11,339 = counts.filtered`，每个排除对象恰有 1 条 `kind="FILTER"` finding |
| P2 合成授权 | `{}`（0 行过滤） | 无 | 派生三语 82 行与术语词典 10,505 条均接受；词典 10,505 条在 `terminology` 而非训练池 |
| P3 封存族冲突 | `DIRECTION_UNSUPPORTED: 4`（另有 2 个冲突族行标 `kind="CONFLICT"`，`CROSS_ROLE_FAMILY`） | 无 | 训练整体阻断：`trainingRows=0`；冲突双方通过 `line`、`pool` 与 `related` 定位 |
| L1 LAN200 原地真实池 | `QUALITY_FILTER: 14` | `NEAR_INPUT_MATCH: 14` | 14 行各自有唯一 finding（`pool`, `line`, `index`, `direction`），`loaderReasons` 保留 `NEAR_INPUT_MATCH` 原文码 |
| 夹具专项（确定性） | 覆盖 `MISSING_REVIEW`（无 `review`、缺 `reviewer`、缺/空 `review.md`）、`RESPONSE_TOO_LONG`（4,097 字目标串与 ≥512 token 规则）、`ROW_NOT_ADMITTED`（行 `training_admitted=false`、源/池未准入、`PENDING_VERIFICATION`）、`DIRECTION_UNSUPPORTED`、`ROLE_MISMATCH`、`INVALID_FIELD`、`SOURCE_HASH_MISMATCH`、`SEALED_ROLE_IN_SOURCE` | 夹具专门验证 `TARGET_SCRIPT_UNEXPECTED` 出现在 `loaderReasons`（原 `quality.assess` 脚本检查码不丢失） | 精确断言到物理 `line`（如第 2、3、4、5 行）与 `index = line - 1`，并断言 findings JSON 不含超长语料原文 |

定位能力保证：`findings[*]` 字段固定为 `{kind, pool, sourceId, sourceSha256, line, index, id, group, direction, reasons, loaderReasons, related}`（不含 `source`/`target` 正文），测试断言 `JSON.stringify(findings)` 不包含语料原句。

## 4. 等价性表（装载后回读与来源映射往返）

### 4.1 代码每次返回的 7 项自动等价检查（在 P1/P2 私有实测与干净夹具中全部 `equal = true`）

| 等价项 `name` | 左值来源（含义） | 右值来源（含义） | P1 实测值 |
|---|---|---|---|
| `raw-denominator-reconciliation` | 各池 `raw` 之和 | `counts.raw` | `15,719 = 15,719` |
| `directed-mapping-cardinality` | `sourceMapping.length` | `counts.directed` | `5,214 = 5,214` |
| `published-expected-rows` | 各已发布分片预期行数之和 | 装载预期总行数 `expectedLoadedRows` | `4,380 = 4,380` |
| `python-ts-readback-rows` | Python 从磁盘回读行数 | TS 独立从磁盘解析回读行数 | `4,380 = 4,380` |
| `python-ts-readback-id-set` | Python 回读行 ID 集 SHA-256 | TS 回读行 ID 集 SHA-256 | `90723e459aa0f812b0b96b0e57804accce159cf6bb5b23692b6e0a7feeff49ae` 两端一致 |
| `source-mapping-inverse-roundtrip` | 逆映射从原始行重提取后与输出一致的行数 | 检查的方向行总数（`sourceMapping` 全量） | P1 `5,214 / 5,214`；L1 `58,050 / 58,050` |
| `training-projection-boundary` | 授权时回读的 FIT 行数（未授权时强制 0） | `trainingRows.length` | `4,380 = 4,380` |

此外 P1/P2/L1 的 pin `sha` 为内容摘要，相同清单跨目录重导 `SourceLock.lock` 逐字节一致（`canonical-example.json` 用两组不同临时目录实测 `lock = 4d95f6d6d530baee1f77e459cdd4233ead978e8af6e1ec13daaa52571d0b0aac` 相同）。

### 4.2 与上游原工具/原清单语义的对照（差异与未覆盖项）

| 对照维度 | 上游/原工具语义 | B01 导入结果 | 差异 / 边界说明 |
|---|---|---|---|
| `admission.json` 池准入 | `r42-queue-v1/plan.py` `admitted(folder)`：六标志严格 `is True`、`fit.jsonl` SHA-256、`review.md` 非空且 SHA-256 匹配 | `dir` 模式逐项复刻校验；任一失败则 `admitted=false` 且全部行过滤/定位 | 一致；`admission.json` 额外 `trainer_directions_supported=false` 本身不作为上游池否决，而由逐行方向复验落到 `DIRECTION_UNSUPPORTED`（上游 `plan.extra` 同样按 `d in DIRS` 丢弃非中缅方向） |
| 逐行方向与句对检查 | `plan.extra` 要求 `split=='fit'`、`d in ('my-zh','zh-my')`、行 `training_admitted is True`、句对/归一化文本不与 dev panel 重合、token 长度 `0<resp<512` 且 `prompt+resp<1024` | `split` 接受 `fit`/`train`（非 fit/train 标 `ROLE_MISMATCH`）；`training_admitted=false` 或非准入状态码标 `ROW_NOT_ADMITTED`；方向外标 `DIRECTION_UNSUPPORTED`；长度超 4,096 字或声明 token ≥512 标 `RESPONSE_TOO_LONG`；`quality.assess` 做脚本/重复/近重检查 | **明确差异（不夸大）**：B01 在未配置外部 dev panel 文件时不额外加载 R40 dev panel（避免触碰非授权评测正文）；跨池泄漏由调用方在清单中声明的 DEV/RETENTION/SEALED 元数据做族/近重/反向隔离。无真实 tokenizer 时不跑 BPE token 计数，改用行内声明的 token 字段（若存在）+ 4,096 字符上限；在私有 `train_zhmy_1p8b` 实测中 58,036/58,050 行通过（14 行 `NEAR_INPUT_MATCH` 过滤），与 `admission.json` 逐向分母精确可对账，但不声称逐 token 复刻了 BPE 512 截断。 |
| 词典用途 | L1：词典默认只作术语参考 | 一律进 `terminologyPins`/`terminology`，0 词典训练行 | 与 L1 一致 |
| 来源映射往返 | 无统一跨格式映射 | `fieldMapping`（列名或 `lang:xx`）+ `line`/`index`/`originalRowId` 记录每个方向行来源，逆映射重提取值 100% 等于输出方向行 | 覆盖本次全部 `sourceMapping` 条目（P1 5,214/5,214，L1 58,050/58,050） |

## 5. 原始失败、跳过与未运行项可追溯

- 全部原始失败（RED、测试回调缺 `t`、误用 `assess` 返回结构、夹具自撞反向译对、pnpm `--no-fund` 参数错误、R10 缺 SDK 4 套件加载失败、`t.skip` 触发通用 `verify.mjs` `INCOMPLETE`、contracts `tsc` 不在 PATH、LAN200 真实池触发 `publish_rows` 16 MiB 上限、pnpm 非 hoist `esbuild` 导致 W01 18 失败及 Web 44 跳过、非 TTY hoist 中止）均按发生顺序原样记录在 `execution-pack/FAILURE_MATRIX.yaml`（含退出码、原始观测值与最小修复方式），未删除旧失败。
- 跳过/环境未执行：
  - L3 默认 `*.test.mjs` 专项：**0 skip**（22/22）。
  - `private-measure.mjs` 无环境变量显式运行：**exit 1 / ENV_BLOCKED（0 pass / 1 fail）**，作为“未执行绝不报 PASS”反例保留，不计入通过数。
  - `verify.mjs --ci`：**15 组 PASS（全部 0 fail / 0 skip）**，另 **40 组 `NEEDS_PRIVATE_SDK` 为 `notRun`（NOT_RUN）**，不混入通过数。`ran` 15 组总发现/通过数见 `results.json`（由实测 JSON 直接求和）。
  - `tools/task-check.sh` 因根 `package.json` 无 `lint/typecheck/test` 脚本而全部脚本级跳过并返回 exit 0（`TEST_MATRIX.yaml` 已标 `PASS_WITH_EXPLICIT_SKIP_NOTE`，不以它充当测试计数）。
  - `Woodpecker` 远端 CI：在证据冻结时尚未运行（需先 push 建 PR 触发 `pull_request` 到 `version/v2.2.0`）。在证据中如实标 `NOT_RUN_AT_EVIDENCE_FREEZE`；推送后实际精确 SHA 的 pipeline 结果由 PR 评论与 Issue #789 评论回写。
  - GPU 训练、模型质量、浏览器物理缩放、安装与迁移套件（L3 提及的 R10.10 安装 55、迁移 8+19、Windows 联合 98）：本节点均未运行（`NOT_RUN`），未继承历史计数冒充本轮实测。Web 184 为 `verify --task R11` 内本轮实跑的 `apps/tally-web test`（184/184，0 skip）。
