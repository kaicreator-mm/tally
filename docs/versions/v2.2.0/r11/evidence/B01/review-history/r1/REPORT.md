# R11-B01 Implementation Evidence

- Issue / Task: [#789](https://github.com/kaicreator-mm/tally/issues/789) `R11-B01`（导入真实项目及冻结数据视图）。
- Claim: #789 comment `8297579748`（`operator_id: zcode:tally-r11-b01-builder-k3`，`dispatch_id: tally-v220-r11-b01-builder-20270102-k3`，`expected_base_sha: 796109fbe8d65eca8878c380c81cccf7c06eba9b`）。
- Integration base: `796109fbe8d65eca8878c380c81cccf7c06eba9b` / tree `fa06378dcac8e41396494f5b4140bbe2fc0ef622`（A01 PR #801 merge commit，已在 `origin/version/v2.2.0`）。
- Source/test commit（与证据提交分离）: `b20f493f41035a0b9e823bcb561dbf2841a75715` / tree `276de9bb0876ced4d270bf42a00667d58aee6630`。
- ADS 4.18.0 `2c395c55569fe2edf3f4135f12d3d069e526d0b7`；`F1_BOUNDED_IMPLEMENTATION`；`concern`，`validation_owner: independent-validator`，gates `concern` / `review` / `woodpecker`。

## 实现摘要

在严格四个允许写集内实现只读导入：

1. **TS 业务入口** `packages/tally-data-business/src/r11/`：`importR11Intake`、`parseIntakeManifest`（严格重复键/非有限数拒绝）、`createIntakeLedger`（内容绑定幂等账本，支持 `stateFile` 原子持久化）。调用隔离 `python -I -B cli.py`（最小非密钥环境变量、`PYTHONDONTWRITEBYTECODE=1`），生成按用途 `ArtifactPin`、术语参考 `terminologyPins`（词典永不混入训练）与通过 A01 `createSourceLock` / `parseSourceLock` 的 `SourceLock`；TS 独立从 `outputDir` 回读已发布分片做 SHA-256、行数、ID 集合摘要三重核对，输出 7 项等价性表。
2. **Python 只读 loader 桥** `apps/tally-host/src/specialization/r11/intake/`：支持 `dir` 真实 trainer 池目录（复刻 `plan.admitted` 六标志 + `fit.jsonl`/`review.md` SHA-256 合同）和 `file` 表（JSONL/JSON）、`projectDir` 已有微调工程根、字段映射与三语“先定族再展开方向”。复用仓库现有 `quality.assess`（按 96 行分块以免 `findings[:100]` 截断理由且满足 1 万行上限）、`batch.py` `key`/`grams`/`MAX_PAIRS`（4096 对预算，截断即 fail-closed 阻断）、`publish_rows`（内容寻址分片 ≤4,000 行且 ≤8 MiB，适配现有 16 MiB 上限）和 `_legacy_jsonl.read_rows`/`check_data` 回读。阻断 FIT/DEV/RETENTION/SEALED 间族、近重复、精确重叠、反向译对及三语同源冲突；漏 review、超长、未准入、方向不支持、哈希漂移、角色不符逐行带物理行号定位且不含原文。封存池路径从不触碰文件系统（0 open / 0 byte）。
3. **未做越界接线**：`package.json` exports、根 `index.ts`、`engineering.ts` 路由与 `targets.json` 均不在 B01 写集内，保持未动；Host 受控路由与包导出入口接线按 DAG 由后继 `R11-G01` 负责（详见 `execution-pack/IMPLEMENTATION_MAP.md` 与 `REVIEW_CHECKLIST.md`）。

## 验证汇总（Node 24.21.0；Windows win32 10.0.26300 x64；另 LAN200 Linux Python 3.14.4）

| 检查 | 退出码 | 发现 / 通过 / 失败 / 跳过 | 状态 |
|---|---:|---|---|
| `node --experimental-strip-types --test "tests/v220/nodes/R11/B01/*.test.mjs"`（L3 夹具 glob） | 0 | 22 / 22 / 0 / 0 | PASS |
| `private-measure.mjs`（带 `TALLY_R11_PRIVATE_MANIFEST` 私有实测） | 0 | 1 / 1 / 0 / 0 | PASS（单独计数） |
| `private-measure.mjs`（不带私有环境变量） | 1 | 0 / 0 / 1 / 0（`ENV_BLOCKED`） | 预期拒绝（证明不冒充 PASS，不计通过数） |
| 私有场景驱动 P1/P2/P3（本机 Node24） | 0 | 断言全过（无 node:test 计数） | PASS（回执在 `private-receipts/`） |
| LAN200 原地只读已有微调项目池（58,050 行） | 0 | 两次导入断言全过 | PASS（回执 `private-lan200-inplace.json`） |
| `tests/v220/nodes/R11/A01/*.test.mjs` | 0 | 24 / 24 / 0 / 0 | PASS |
| `tests/v220/nodes/A02/*.test.mjs` | 0 | 38 / 38 / 0 / 0 | PASS |
| `tests/v220/nodes/R10/*.test.mjs` | 0 | 36 / 36 / 0 / 0 | PASS |
| `node scripts/v220/verify.mjs --task R10` | 0 | R10 36/36（0 skip）+ Host/Contracts typecheck | PASS（`SOURCE_CHECKS_PASSED`） |
| `tests/v220/nodes/R91/domains.test.mjs` | 0 | 3 / 3 / 0 / 0 | PASS |
| `node scripts/v220/verify.mjs --task R11` | 0 | R11 node tests 46/46（A01 24 + B01 22，0 skip）；Web 184/184（0 skip）；contracts typecheck 与 Web build exit 0 | PASS（`SOURCE_CHECKS_PASSED`） |
| `node scripts/v220/verify.mjs --ci` | 0 | 15 组全 `SOURCE_CHECKS_PASSED`（合计 292 / 292 / 0 / 0）；40 组 `NEEDS_PRIVATE_SDK` NOT_RUN | PASS（`CI_SOURCE_CHECKS_PASSED`，NOT_RUN 不混入通过数） |
| `tsc --noEmit`（contracts、host、`src/r11/*.ts` 严格模式，TS 5.7.2） | 0 / 0 / 0 | N/A | PASS |
| `node scripts/v220/runtime-gate.mjs`（含 `--web-dist`） | 0 | `ok=true, findings=[]` | PASS |
| `node scripts/v220/sdk-digest.mjs core ...0.11.11.tgz` | 0 | `sha256 5ea2a438…`（1,412,226 bytes） | PASS |
| `node docs/versions/v2.2.0/r11/verify.mjs` | 0 | 13 tasks / 17 edges / 6 requirements | PASS |
| 工作区 `tools/task-check.sh .` | 0 | 根无 lint/typecheck/test 脚本，脚本级全跳过 | PASS_WITH_EXPLICIT_SKIP_NOTE（不作测试计数） |
| 远端 Woodpecker | 证据冻结时未运行 | PR 创建后触发 `pull_request`（base `version/v2.2.0`） | `NOT_RUN_AT_EVIDENCE_FREEZE`（实际结果在 PR / #789 回写） |

## 依赖与锁文件

- SDK 0.11.11 core tarball 从 A01 工位 `dist/vendor/` 复制到本工位 `apps/tally-host/dist/vendor/` 与 `packages/tally-engineering-business/dist/vendor/`（gitignored），SHA-256 `5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3` 经 `sdk-digest.mjs core` 校验通过。
- 依赖安装只用 pnpm（`pnpm install --lockfile=false --ignore-workspace ...`）；未运行 `npm install`/`npm ci`，未改动任何 `package.json`、`package-lock.json`、`pnpm-lock.yaml` 或 `scripts/v220/targets.json`。`verify.mjs` 内部用仓库自带 npm CLI 调用包脚本属于运行仓库验证器本身，不是安装依赖。

## 边界、限制与未完成门禁（给独立验证者）

- **独立审核 / concern 验证者裁决 / V01 / Z01 / Release**：全部 `NOT_RUN / PENDING`，实施者不自签（`REVIEW_CHECKLIST.md` 全部未勾选）。
- **Woodpecker**：远端结果依赖推送与 PR 事件后异步执行；本地只实测了本地 `verify.mjs` 与 Node 24 测试。若 Woodpecker 报非代码环境问题将原样报告，不冒充 PASS。
- **上游原生状态**：`R11-A01` 代码合并提交 `796109fb` 是当前分支祖先（已合入 `version/v2.2.0`），B01 Claim 已基于该合并 SHA 签发；但查询 `issues/789/dependencies/blocked_by` 时 GitHub Issue #788 仍为 `open`。如实记录给验证者核对。
- **已知筛查边界（请 reviewer 重点判断）**：
  - `quality.assess` 在 96 行分块内做 `NEAR_INPUT_MATCH`，保证逐行理由不被上游 `[:100]` 截断；跨块的在池内近重复不由 `assess` 全局索引，跨池近重复/反向重叠则由 `batch.py` 规则在全量方向行上做（受 `MAX_PAIRS=4096` 上限约束，超限 fail-closed `ISOLATION_SCAN_TRUNCATED`）。
  - 无 tokenizer 时不计算真实 BPE token 数，超长响应以行内声明 token 字段（若有）或 4,096 字符阈值判定；跨池比对若外部 dev panel 文件未在清单声明，不会擅自读取外部评测池正文。
  - 语义翻译质量未评测（`NOT_EVALUATED`）；本地准入 `release_ready=false`；合成授权 P2 不是上游或所有者正式准入，不能据此对外声称数据集已被业务正式接纳。

TASK_LEARNING: 复用现有 loader 时必须先核对其真实返回契约与容量上限：`quality.assess` 返回 `(report, clean)` 且 `report.findings` 截断到 100 条，大池必须小分块筛查（96 行可保证零理由截断）；`publish_rows` 单资产上限 16 MiB，真实万行池应以内容寻址分片发布并逐片 `read_rows` 回读，这样重导天然零新增文件。另外 ADS 通用验证器 `verify.mjs` 将任何 `skipped>0` 判为 `INCOMPLETE`，需要环境授权的私有实测不应放在默认 `*.test.mjs` glob 里用 skip 占位——分离文件并在缺授权环境时显式 `ENV_BLOCKED` 失败既守住了“未执行不称 PASS”，也不污染默认 concern 门禁。这些经验适用于 G01 接线及 C01/D01/E01 处理大文件与私有回执时，不证明其行为已通过验证。
