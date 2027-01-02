# R11-B01 私有清单定位、计数对账、拒绝样本摘要与等价性表（R2 整改后）

> R1 版本未覆盖保存：已原样归档在 `review-history/r1/PRIVATE_RECONCILIATION.md`（由 R1 `SHA256SUMS` 字节级验证）。本文件全部由 R2 实测回执生成；数字与 `private-receipts/*.json` 一一对应。所有定位只使用逻辑定位符与哈希/行号，不含本机绝对路径、原始语料句或封存正文。

## 0. 证据类别严格分开

1. **确定性夹具**（纯合成）：`intake.test.mjs` + `review-remediation.test.mjs`（默认 `*.test.mjs` glob）→ **50 pass / 0 fail / 0 skip**。
2. **私有实测（真实准入清单原样 + 真实未准入数据原样）**：
   - P1（Windows Node24 `importR11Intake`）回执 `private-p1-windows.json`；
   - P1 经 `private-measure.mjs` Node 测试回执 `private-measure-node-test.json`（1/1 PASS）；
   - L1 单角色原地只读（LAN200 `r44-candidates-v2` 58,050 行）回执 `private-lan200-inplace.json` → `scenarioA_singleRoleFit`；
   - 无私有 env 时 `private-measure.mjs` 返回 exit 1 / `ENV_BLOCKED`（0 pass / 1 fail，不计通过数）。
3. **真实多角色实测**（真实 FIT + 真实非封存 DEV + 封存元数据诱饵）：
   - Windows 干净多角色 MR1（`train_targeted_repair`+`train_retention` FIT 与 `mobile-dev` DEV）：回执 `private-mr1-windows-multirole.json`；同清单经 `private-measure.mjs` 也 1/1 PASS（`private-mr1-measure-node-test.json`）；
   - LAN200 原地大池多角色 MR-B（58,050 FIT + 1,000 DEV）：回执 `private-lan200-inplace.json` → `scenarioB_multiRoleFitDev`。
4. **显式合成授权 / 反例探针**（明确标 `SYNTHETIC` 或探针声明，不冒充上游正式准入）：P2 合成授权套真实非封存数据（`private-p2-synthetic.json`）与 P3 封存族冲突探针（`private-p3-sealed-conflict.json`）。

上游真实准入事实（与 R1 核实一致，R2 复核仍成立）：
- `gdrive:MM-Dict/dictionary-Burmese.jsonl` 无 admission manifest；本地与 Drive SHA-256 均为 `cebafc524b9b8227546963f1a4717953438a6c925da04d9b582a54bbaf8673bd`（10,505 行，19,003,552 bytes）。P1 中全部判未准入并定位；仅 P2 明确合成术语授权产 `TERMINOLOGY` pin 且 0 训练行。
- `gdrive:MT-Pruning-R39-R2-v2.6.3-TRILINGUAL` 上游 `training_admitted=false`、`admission_status=PENDING_VERIFICATION`。只读取了 8 个已核 sha 的非封存 `candidates/train` 分片（共 82 行）；eval/calibration/Independent Test 目录正文均未读取。
- 真实 DEV `mobile-dev.jsonl` 来自 `lan200:mt-pruning-cache/r42-queue-v1/mobile-dev.jsonl`（`r44-candidates-v2/mobile-dev.jsonl` 同字节），SHA-256 `c4de63043bf7d0a1e69139cc3e01bd9ea71faa6cd89de04b1e9066517988247f`，493,143 bytes，1,000 行。它是 `plan.py` `extra()` 自己读取做重叠阻断的**非封存 dev 面板**，本任务只用于本地内存重叠隔离（映射 `target=reference, group=semantic_family`），**0 行进入 `trainingRows`、不发布到 `outputDir`**；封存 Test（Independent Test）绝不触碰。

## 1. 私有清单定位

| 逻辑定位符 | 角色/性质 | 指纹与规模 | 准入结论 |
|---|---|---|---|
| `gdrive:MM-Dict/dictionary-Burmese.jsonl` | `mm-dict` 词典 | sha256 `cebafc524b9b8227546963f1a4717953438a6c925da04d9b582a54bbaf8673bd`，10,505 行 | 原样 P1 未准入（10,505 行 `ROW_NOT_ADMITTED` 可定位）；P2 合成术语授权产 1 个独立 `TERMINOLOGY` pin |
| `gdrive:MT-Pruning-R39-R2-v2.6.3-TRILINGUAL`（8 个 `candidates/train` 分片） | 三语候选 `train` 视图 | 分片行数 `[4,37,6,4,3,5,10,13]` 合计 82 行；各分片 sha256 均与上游 `manifest.json` 一致；根 manifest `training_admitted=false` | P1 原样 82 行全部未准入阻断并定位；P2 派生视图用显式合成授权 |
| `gdrive:MT-Corpus/admission/MT_CORPUS_LOCAL_ADMISSION_V1_1_FOCUSED_DELTA/pools/train_targeted_repair` | 已准入训练池（`dir`） | `fit_rows` 5,120；sha256 `1bc82f90eb905ed8eab782a9e1092369a8853206a0775b11f0f9bddc887da231`；`review_sha256` `c893a426…`；六标志全 true | 池准入通过（`release_ready=false` 本地准入非发布） |
| 同上包内 `pools/train_retention` | 已准入训练池（`dir`） | `fit_rows` 12；sha256 `4ed09b6e55dda8a110d7a23466200a6b37de7c2a639aa6bc421f012579bd8a08`；`review_sha256` `a86cd81c…`；六标志全 true | 池准入通过（上游 `admission.json` 合同为 `fit.jsonl` 训练保留池） |
| `lan200:mt-pruning-cache/r44-candidates-v2`（`projectDir`）池 `inputs/train_zhmy_1p8b` | 已有微调项目原地只读 | `fit.jsonl` 58,050 行，sha256 `11cae73333b65d97550dc0998282347d49ca7f57aa6b18de5c3816814e6c4cd7`；`review.md` sha `85d35bca…`；`admission.json` 文件 sha `c0f5a0f2…` | 原地只读成功；源 sha256 与目录 `mtime_ns` 前后不变 |
| `lan200:mt-pruning-cache/r44-candidates-v2/mobile-dev.jsonl`（`role='DEV'`） | 真实非封存 DEV 隔离池 | 1,000 行，sha256 `c4de63043bf7d0a1e69139cc3e01bd9ea71faa6cd89de04b1e9066517988247f` | 只参与本地隔离比较；绝不发布、绝不入训练 |
| 各场景 `SEALED_TEST` 诱饵路径 | 封存元数据声明 | `file` 故意指向不存在路径；`sealed.pins[*].purpose='SEALED_TEST'` | `filesOpened=0, bytesRead=0` |

## 2. 计数对账（R2 回执实测值）

分母定义（R2）：
- `counts.byPool` 只含非封存池；非扩展池满足 `raw = loaded + filtered`（缺失/非法 `source`/`target`、未准入、漏审核、去重与质量过滤均先过滤并各计 1 个 FILTER 定位）。
- MM-Dict 池的 `byPool.loaded` 是该池被接受的**术语词条数**（同步汇总于 `terminology.accepted`），不是训练行；训练唯一口径是 `trainingRows`/`counts.training`。
- 全局 `denominators`（预览/总输入）与 `SourceLock.denominators`（**只含锁定训练视图**）分开返回；`SourceLock` 的 `denominators` 与 `familyDigest` 不再混入未准入或未锁定行。

### 2.1 P1 原样导入（Windows Node24）

- `trainingAuthorized = true`，`freezeBlocked = false`，`trainingRows` = **4,378**（方向分布 `{'my-zh': 2189, 'zh-my': 2189}`），重导 `addedRows = 0`。
- 原始非封存物理行对账：`5,120 + 12 + 10,505 + 82 = 15,719 = counts.raw`；`filtered` = **11,341**；`4,378 + 11,341 = 15,719 = raw` 精确对账。
- 全局 `families = 648`、`directed = 5214`；**锁定 `SourceLock.denominators` = `{'raw': 4378, 'families': 590, 'directed': 4378}`（只含锁定训练行）**，`SourceLock.lock = 53729285420fc0be8fd1318c76f1072c72c49a2451c4bb26fcad800420ca46db`，roles/purposes 仅锁定训练 pin。
- 各池 `raw / loaded / filtered`：

| 池 | raw | loaded | filtered | admitted | reviewOk | `fit_rows` 对账 (`declared`/`matchesDeclared`/`directionsMatch`) |
|---|---:|---:|---:|---|---|---|
| `mm-dict-raw` | 10,505 | 0 | 10,505 | `false` | `false` | 原始分母已逐项对账 `raw=loaded+filtered` |
| `train_retention` | 12 | 6 | 6 | `true` | `true` | 原始分母已逐项对账 `raw=loaded+filtered` |
| `train_targeted_repair` | 5,120 | 4,372 | 748 | `true` | `true` | 原始分母已逐项对账 `raw=loaded+filtered` |
| `tri-shard-1` | 4 | 0 | 4 | `false` | `false` | 原始分母已逐项对账 `raw=loaded+filtered` |
| `tri-shard-2` | 37 | 0 | 37 | `false` | `false` | 原始分母已逐项对账 `raw=loaded+filtered` |
| `tri-shard-3` | 6 | 0 | 6 | `false` | `false` | 原始分母已逐项对账 `raw=loaded+filtered` |
| `tri-shard-4` | 4 | 0 | 4 | `false` | `false` | 原始分母已逐项对账 `raw=loaded+filtered` |
| `tri-shard-5` | 3 | 0 | 3 | `false` | `false` | 原始分母已逐项对账 `raw=loaded+filtered` |
| `tri-shard-6` | 5 | 0 | 5 | `false` | `false` | 原始分母已逐项对账 `raw=loaded+filtered` |
| `tri-shard-7` | 10 | 0 | 10 | `false` | `false` | 原始分母已逐项对账 `raw=loaded+filtered` |
| `tri-shard-8` | 13 | 0 | 13 | `false` | `false` | 原始分母已逐项对账 `raw=loaded+filtered` |

### 2.2 Windows 真实多角色 MR1（干净多角色，全 TS `importR11Intake`）

- `trainingAuthorized = true`，`freezeBlocked = false`，`trainingRows` = **4,378**（`{'my-zh': 2189, 'zh-my': 2189}`），重导 `addedRows = 0`。
- `fit` 两池原始 `5120` + `12`，DEV `mobile-dev` 原始 `1,000`（loaded `1000`、filtered `0`，**DEV 进 `trainingRows` 数为 `0`**）。
- 隔离统计：`mode=HASH_AND_TRIGRAM_INVERTED_INDEX_PREFIX_PROBE`，`candidateComparisons=130,351`（对比暴力跨角色对 `>5,130,000`），`maxPostingBucketSizeObserved=1,658`，`truncated=false`，`usesGlobalPairSet=false`。
- 发布与回读：`readback.verified=true`、`sha256Verified=true`、`idsVerified=true`；等价检查 `equivalence` 7 项全 `equal=true`；`verifyPublishedIntake` 复核通过；`SourceLock` 通过 A01 `parseSourceLock`。

### 2.3 LAN200 原地 L1 与真实多角色 MR-B（大池 58,050 行）

- **L1 单角色**：`trainingAuthorized=true`，`trainingRows=58,036`（`{'my-zh': 30166, 'zh-my': 27870}`），`filterReasons={'QUALITY_FILTER': 14}`；15 个内容寻址分片全部经现有 `read_rows`/`check_data` 回读，`pythonVerified=true`，排序 ID 摘要 `pythonIdsDigest=89adf56333d085ea004a28b0a656d88a3d25258457f8494f6a47e8e3765fa953`；二次装载文件清单与 pin sha 完全一致；`fit_rows` `declared=58050`、`raw=58050`、`matchesDeclared=true`、`directionsMatch=true`。
- **MR-B 多角色（58,050 FIT + 1,000 DEV，暴力对 58,050,000）**：
  - `isolationScanTruncatedPresent = false`，`truncated = false`，实际候选 Jaccard 评估 `candidateComparisons = 933,426`，最大三元组桶扇出 `maxPostingBucketSizeObserved = 22,400`（22,400 扇出仍无假截断）。
  - **真实冲突检出**：哈希索引扫到第 35,961 行区域，检出真实跨池近重复 `CROSS_ROLE_NEAR_DUPLICATE`（受影响 FIT 行数 `[3]`，样例行定位 `[{'code': 'CROSS_ROLE_NEAR_DUPLICATE', 'count': 3, 'sampleLines': [{'direction': 'my-zh', 'line': 35961, 'pool': 'train_zhmy_1p8b'}, {'direction': 'zh-my', 'line': 35962, 'pool': 'train_zhmy_1p8b'}, {'direction': 'my-zh', 'line': 300, 'pool': 'mobile-dev'}]}]`），因此按真冲突 `freezeBlocked = true`、`trainingAuthorized = false`、`trainingRows = 0`。
  - **未授权零发布**：`publishedShardCount = 0`（远端暂存目录 `out-b` 两次运行均 0 文件），`fit_rows` 两池 `matchesDeclared`/`directionsMatch` 仍全部 true；源文件 SHA 与目录 mtime 前后不变。
  - 这组对照同时证明：(a) 干净真实多角色可以 `trainingAuthorized=true`（Windows MR1）；(b) 有真冲突的真实多角色按真实泄漏行阻断且**绝不因扫描预算误报**（LAN200 MR-B）。

### 2.4 P2 合成授权与 P3 探针（与真实准入分开）

- P2：派生三语 82 行（`zh-my` 14、`my-zh` 68）`trainingRows = 82`；MM-Dict 合成术语授权 `rawEntries=10505`、`accepted=10505`、`terminologyPins=1`（`role=REFERENCE, purpose=TERMINOLOGY`），`trainingRowsAdded=0`，重导 `addedRows=0`。每池 `contentSha256` 只绑定本池完整词条载荷。
- P3：`blockers=[('CROSS_ROLE_FAMILY', 2)]`，封存 pin `purpose` = `['SEALED_TEST']`，`filesOpened=0, bytesRead=0`。

## 3. 拒绝样本摘要

- **P1 `filterReasons`**：`{'DIRECTION_UNSUPPORTED': 752, 'DUPLICATE_ID': 2, 'MISSING_REVIEW': 10587, 'ROW_NOT_ADMITTED': 10587}`。其中 `MISSING_REVIEW` 与 `ROW_NOT_ADMITTED` 各 10587 次（10,505 词典 + 82 三语行同时带两码，多理由计数不等于行数）；`DIRECTION_UNSUPPORTED` 752 次；新增跨池同 `id` 同内容去重 `DUPLICATE_ID` 2 条（真实两池重叠 ID 去重后训练从 R1 的 4,380 变为 **4,378**，`raw=loaded+filtered` 仍成立）。
- **MR-B `filterReasons`**：`{'QUALITY_FILTER': 14}`（14 条 `QUALITY_FILTER` 原始 loader 码 `NEAR_INPUT_MATCH`）；冲突 finding 原因计数 `{'CROSS_ROLE_NEAR_DUPLICATE': 3}`，对应 `CONFLICT` finding 定位到 FIT 第 35,961 / 35,962 行与 DEV 第 300 行（脱敏回执 `conflictFindingsSample` 只含行号与 `idDigest`，不含原文）。
- **定位与正文隔离**：findings 与 `sourceMapping` 从不含 `source`/`target` 原句；封存标签守卫在读取文本前拦截。

## 4. 等价性表与分片清单回读

每次授权导入返回 7 项等价检查（P1/P2/MR1 全部 `equal=true`），由 TS 在**最终 `outputDir` 提交后**独立从磁盘核验得出：
1. `raw-denominator-reconciliation`：各池 `raw` 之和 vs `counts.raw`；
2. `directed-mapping-cardinality`：`sourceMapping.length` vs `counts.directed`；
3. `published-expected-rows`：发布分片预期行数总和 vs Python `expectedLoadedRows`；
4. `python-ts-readback-rows`：Python 磁盘回读行数 vs TS 磁盘回读行数；
5. `python-ts-readback-id-set`：Python 回读排序 ID 摘要 vs TS 回读排序 ID 摘要（且 TS 另要求等于原装载 `expectedIdsDigest` 与逐片 `idsDigest`）；
6. `source-mapping-inverse-roundtrip`：逆映射重提取一致行数 vs 检查总行数（L1 58,050/58,050，MR-B 59,050/59,050）；
7. `training-projection-boundary`：`trainingRows.length` vs 最终回读 FIT 行数。

此外：每视图 `<sha>.view.json`（`pin.sha` = 其字节 sha）与有序 `<sha>.published.json` 均落盘并经 Python 与 TS 双重回读；`verifyPublishedIntake` 可随时从 `publicationDir` 重读复核（篡改分片 ID 反例已验证返回 `trainingAuthorized=false`）。未授权时不存在已发布等价视图，返回非发布一致性检查且 `readback.published=false`。

## 5. 原始失败、历史 FAIL 与未运行项追溯

- 原 R1 **独立审查 FAIL** 逐字原文和 R1 全部证据快照在 `REVIEW_HISTORY.md` 与 `review-history/r1/`（R1 `SHA256SUMS` 19/19 字节级验证通过）。
- 原 R1 实现 RED、中途失败，以及 **R2 整改 RED（28 反例测试 0 pass / 28 fail）** 和 R2 实现期中间失败（`scan_near` 误迭代 None、冲突检查放在 `assess` 后遭掩盖、 postings 扇出 591 误判截断、`Counter` 全扇出与全局 `done_pairs` 导致 58k 候选对内存膨胀/换页超时并已安全清理自身远端临时进程）全部保留在 `execution-pack/FAILURE_MATRIX.yaml`。
- `private-measure.mjs` 不带 env 显式 exit 1 `ENV_BLOCKED`（不计通过）；`verify.mjs --ci` 中 40 组 `NEEDS_PRIVATE_SDK` 为 NOT_RUN（不计通过）；`tools/task-check.sh` 根脚本无 lint/typecheck/test 故脚本级跳过（不作测试计数）。
- 新 R2 HEAD 的 Woodpecker 在推送后异步运行；本证据冻结时旧 #1181 只属于 R1 `0de75f79`，不作为新 HEAD 的 CI 结果。新 HEAD 的 pipeline 结果将回写 PR #806 与 #789。独立复审由独立审核者执行，实施者不自签、不合并。
