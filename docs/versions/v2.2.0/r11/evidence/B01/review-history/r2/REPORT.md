# R11-B01 Implementation Evidence (R2 after independent review FAIL remediation)

> R1 历史与原始 FAIL：R1 source `b20f493f…`、R1 evidence `0de75f7939f0b16496d8ae5de66bebc069cfc37d` 曾本地与 Woodpecker #1181 PASS，但**独立审查裁决 FAIL**（P1-1..P1-5 与 P2 多组问题）。原 FAIL 逐字原文、逐项整改对照、旧测试断言调整说明均完整保留在 `REVIEW_HISTORY.md`；R1 当时的全部报告、回执、清单与 JIT 六文件原样归档在 `review-history/r1/`（已按 R1 原 `SHA256SUMS` 19/19 字节级验证未被改动）。

- Issue / Task: [#789](https://github.com/kaicreator-mm/tally/issues/789) `R11-B01`; Draft PR [#806](https://github.com/kaicreator-mm/tally/pull/806)（保持 Draft，未合并、未自签）。
- Claim: #789 comment `8297579748`（`operator_id: zcode:tally-r11-b01-builder-k3`）。
- Integration base: `796109fbe8d65eca8878c380c81cccf7c06eba9b` / tree `fa06378dcac8e41396494f5b4140bbe2fc0ef622`。
- **R2 source/test commit**: `b414b050cd80c976a4e642b660dc947e784868ca` / tree `eef8c07252bf852b7a43656d4fe1cea45010e09d`。
- R2 evidence commit（本文件所在单独证据提交）：提交后以 `git rev-parse HEAD` 为准并写入 PR/#789 复审请求评论；相对 R2 源码提交只改 `docs/versions/v2.2.0/r11/evidence/B01/`。
- ADS 4.18.0 `2c395c55569fe2edf3f4135f12d3d069e526d0b7`；`concern`；`validation_owner: independent-validator`；required gates `concern` / `review` / `woodpecker`。

## R2 修复摘要（对应每条审查意见）

| 审查项 | 修复要点 | 验证入口 |
|---|---|---|
| P1-1 暴力对 `MAX_PAIRS=4096` 误冻结多角色 | 改双倒排索引（`src_post`/`tgt_post`）+ 全局词频稀有词优先前缀无损探测（`plen=sx//4+1`）+ 语言侧精确哈希桶；无全局候选对集合；预算只限真实 Jaccard 评估次数 `maxComparisons`（默认 500 万，超限 `ISOLATION_SCAN_TRUNCATED` fail-closed）；自然词频扇出不算超限 | `review-remediation.test.mjs` P1-1 三项（175 万暴力对干净多角色放行、`maxComparisons:1` 真超限拒绝、≥512 高扇出不误截）；Windows 真实多角色干净放行；LAN200 58k FIT+1k DEV 零截断并抓到真实 3 行近重复泄漏 |
| P1-2 缺 source/target 先过滤计分母；`trainingAuthorized=false` 不发布 | 守卫+行级字段过滤前置计分母；非扩展池 `raw=loaded+filtered`；`trainingAuthorized=false` 时 `trainingRows=[]`、`artifactPins=[]`、`sourceLock=null`、`readback` 全 false 且回滚已写文件，`outputDir` 零文件 | P1-2 两个测试 |
| P1-3 无 `outputDir` 不通过；缺 TS ID 一致性失败 | 无 `outputDir` 三布尔全 false；暂存与最终目录两次 TS 独立磁盘回读，要求逐片 `idsDigest` 和全局 ID 集摘要同时等于 `pythonIdsDigest` 与 `expectedIdsDigest`；导出 `idsMatchByDigest`、`verifyPublishedIntake` | P1-3 两个测试（含同长不同 ID false 与篡改已发布分片 ID 后 `verifyPublishedIntake` 拒绝） |
| P1-4 标签大小写归一、全标签阻断、不硬改 FIT | `is_sealed_label` 大小写归一并在读文本前拦截；`role`/`split` 大小写不一致 `ROLE_MISMATCH`；`assess` 只对原生 `role='FIT'` 候选运行，非 FIT 行绝不改写成 FIT | P1-4 两个测试（12 种大小写标签全部阻断） |
| P1-5 同源冲突支持 id、跨 96 块/跨池/跨 FIT 异译阻断 | 全局冲突与 ID 去重放在 `assess` 之前行有效集上，避免被 `DUPLICATE_ROW_ID`/`NEAR_INPUT_MATCH` 抢先删行掩盖；`ID_CONFLICT` 阻断、`DUPLICATE_ID` 同内容去重、`SOURCE_TRANSLATION_CONFLICT` 全局阻断、`TRILINGUAL_SOURCE_CONFLICT` 保留 | P1-5 五个测试点（含第 1 与第 121 行跨块且单独过 `assess` 仍被全局拦截） |
| P2 分片 pin 与 ordered `publishedFiles` 清单落盘可回读 | 每视图 `<sha>.view.json` 有序分片清单落盘，`pin.sha` = 该文件字节 SHA-256；全局 `<indexSha>.published.json` 有序清单落盘；返回有序 `publishedFiles`/`publishedViews`/`publishedIndex` | `P2 multi-shard publication...` |
| P2 跨池 id 去重/冲突、默认持久 `stateFile` | 冲突阻断/同内容去重；默认 `stateFile=<outputDir>/intake-ledger.json`（仅授权新增时原子写） | `P2 default stateFile persists...`（新调用 + 新 Node 子进程均 `addedRows=0`）及 `P2 identical duplicate id...` |
| P2 `SourceLock` 分母/族只针对锁定授权视图 | `lockedView` 从锁定 FIT 训练行计算 `raw`（不同源行）/`families`/`directed` 与 `familyDigest`，`artifacts` 仅 FIT 锁定 pin | `P2 SourceLock denominators...`（含噪声池时 lock 与纯净单池导入完全相同） |
| P2 术语 pin 绑完整内容与各自池、`admitted` 不 OR | pin `sha` = 该池规范化词条完整 canonical JSONL 字节 sha（`contentSha256`），`reviewDigest` 取本池；`terminology.admitted` = 全词典池严格 AND | `P2 terminology pins bind...` |
| P2 SEALED 不伪装 RETENTION、阻断不暴露 FIT pin | 封存 pin 独立放 `sealed.pins` 且 `purpose='SEALED_TEST'`；`artifactPins` 仅锁定 FIT pin，未授权为 `[]` | `P2 SEALED metadata pins...` 两个子测试 |
| P2 输出 `admission_problems` 和 `fit_rows` 对账 | 顶层与每池 `admission_problems`；`fit_rows` 对账 `declared`/`raw`/`loaded`/`filtered` 与 `directions` 声明/实际，不符记 `FIT_ROWS_MISMATCH` 并置 `admitted=false` | `P2 result exposes admission_problems and fit_rows...` + 真实池 58,050 / 5,120 / 12 `matchesDeclared=true` |

## 验证汇总（R2 最终代码；Node v24.21.0 Windows + LAN200 Linux Python 3.14.4）

| 检查 | 退出码 | 发现 / 通过 / 失败 / 跳过 | 状态 |
|---|---:|---|---|
| `node --experimental-strip-types --test "tests/v220/nodes/R11/B01/*.test.mjs"` | 0 | **50 / 50 / 0 / 0**（22 原有用例 + 28 新整改反例） | PASS |
| `private-measure.mjs` 带 env（P1 真实原样清单） | 0 | 1 / 1 / 0 / 0 | PASS（单独计数） |
| `private-measure.mjs` 带 env（MR1 真实多角色清单） | 0 | 1 / 1 / 0 / 0 | PASS（单独计数） |
| `private-measure.mjs` 不带 env | 1 | 0 / 0 / 1 / 0（`ENV_BLOCKED`） | 预期拒绝（不计通过） |
| Windows 私有场景驱动 P1 / P2 / P3（R2） | 0 | 断言全过；P1 训练 4,378（跨池同 ID 去重 2 条），P2 术语 10,505/训练 82，P3 封存族冲突阻断 | PASS（回执已更新） |
| **Windows 真实多角色 MR1**（TS `importR11Intake`） | 0 | `trainingAuthorized=true`、`freezeBlocked=false`、`trainingRows=4,378`、blockers `[]`、重导 0、Jaccard 评估 130,351（暴力对 >513 万）、最大桶扇出 1,658 | PASS |
| **LAN200 原地单角色 L1**（58,050 FIT） | 0 | `trainingAuthorized=true`、训练 58,036、15 分片回读 OK、`fit_rows`/`directions` 声明对账 OK、二次装载清单一致、源 sha/mtime 不变 | PASS |
| **LAN200 原地真实多角色 MR-B**（58,050 FIT + 1,000 DEV + 封存元数据） | 0（阻断为业务正确结果） | **`ISOLATION_SCAN_TRUNCATED` 未出现、`truncated=false`**（最大桶扇出 22,400 正常处理，只做 933,426 次候选 Jaccard 而非 5,805 万暴力对）；抓到**真实跨池近重复泄漏 3 行**（FIT 第 35,961、35,962 行 vs DEV 第 300 行）→ `CROSS_ROLE_NEAR_DUPLICATE` 阻断，`trainingAuthorized=false`、训练 0 行、**零文件发布**，源 sha/mtime 不变 | PASS（真冲突被正确阻断） |
| A01 / A02 / R10 / R91 domains | 0 | 24/24、38/38、36/36、3/3（全 0 skip） | PASS |
| `node scripts/v220/verify.mjs --task R10` | 0 | 36/36 + Host/Contracts typecheck | PASS |
| `node scripts/v220/verify.mjs --task R11` | 0 | node **74/74**（A01 24 + B01 50，0 skip）+ Web **184/184**（0 skip）+ contracts typecheck + Web build | PASS |
| `node scripts/v220/verify.mjs --ci` | 0 | 15 组全 `SOURCE_CHECKS_PASSED`（R11 74/74）；40 组 `NEEDS_PRIVATE_SDK` NOT_RUN | PASS（`CI_SOURCE_CHECKS_PASSED`） |
| `tsc --noEmit`（contracts、host、r11 新文件严格模式） | 0 / 0 / 0 | N/A | PASS |
| `runtime-gate`（含 `--web-dist`）/ `sdk-digest core` / `r11/verify.mjs` | 0 | `ok=true, findings=[]` / `5ea2a438…` / 13 tasks 17 edges | PASS |
| 新 HEAD 的远端 Woodpecker | 待新 HEAD 推送后触发 | PR #806 head 将更新为本轮新证据提交 | 在证据提交与推送后异步运行；旧 #1181 属于 R1 `0de75f79` 不复用为新 HEAD 结果，结果将回写 PR #806 与 #789 |

依赖与锁文件：仍只用 pnpm（不改任何 `package.json`/锁文件）；SDK tarball sha256 `5ea2a438…` 未变。

## 剩余未执行门禁与限制（如实保留）

- **独立复审 / `concern` 独立验证者 / V01 / Z01 / Release**：`NOT_RUN / PENDING`。本 PR 保持 Draft，实施者不合并且请求独立复审（复审请求评论将在新 HEAD 推送及观察新 CI 后发到 PR #806 和 Issue #789）。
- 已知算法与工程边界：`batch.py` 的 Jaccard 阈值 0.75 稀有词前缀探测为有界精确候选生成（经随机/偏斜对拍验证 100% 召回；若 reviewer 希望看边界尺寸比例 0.75 附近的额外穷举证明，可直接运行前缀对拍脚本思路复验）；跨池比对只覆盖清单声明的非封存池（不擅自读取未声明的外部评测池正文）；无 tokenizer 时不做真实 BPE token 截断模拟；`package.json` exports 与 Host 路由由 G01 写集负责；原生 Issue #788 在 GitHub `blocked_by` 中仍 `open`（代码 merge `796109fb` 已在祖先链）。
- 未修改 `OUTPUT_LEDGER.md`（在 B01 严格写集之外）；GitHub PR/Issue 评论承担外部持久化记录。未运行 `tools/task-done.sh`（工位保留给开放 Draft PR 的独立复审）。
