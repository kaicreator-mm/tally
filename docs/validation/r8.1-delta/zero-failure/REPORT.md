# TALLY_V220_R81_D02C_ZERO_FAILURE_DELTA — 修复与验证证据报告

- **任务**：`TALLY_V220_R81_D02C_ZERO_FAILURE_DELTA`
- **Issue / 验收意见**：[#780 独立复验评论 8072227086](https://github.com/kaicreator-mm/tally/issues/780#issuecomment-8072227086)（结论 `HOLD_D02C_ONLY`；D01、D02A、D02B、D03 已被独立验收方接受，本轮不重开、不修改、不重跑）
- **分支**：`task/tally-v220-r81-continuity`（非合并、非发布、非部署）
- **BASE（任务开始时 HEAD）**：`e6343396ad44bc48dbea2366fb761d776255b39f`（tree `967d9e9845bf89fd5f76f6c0b6d49ee0a73cc4a5`）
- **SOURCE（修复+新测试源码提交）**：`6ceebcb49a2263fa3a2aec42054e98ba31f3acf1`（tree `8c0de0402a9294365aed6bbfe7cb32c4d7005bb7`，唯一父提交 `e6343396ad44bc48dbea2366fb761d776255b39f`，已推送并经 GitHub API 回读核验）
- **EVIDENCE 提交与 REMOTE_HEAD**：本目录随一个独立证据提交（另在 `docs/research/v2/OUTPUT_LEDGER.md` 追加一行）推送；证据提交自身 SHA/tree 与最终分支 REMOTE_HEAD 在推送后通过 GitHub API 只读回读并单独报告给主协调者（自嵌入会改变 tree，故不在本提交内硬写自身 SHA）。全程无 amend、无强推。
- **证据边界声明**：本报告为实施方自测证据（self-test evidence），**不代替独立验收签字**，本轮**未发布任何 Issue 评论/最终回执**（按任务要求由主协调者处理）。

## 1. 范围与改动清单（最小化）

源码提交 `SOURCE_SHA` 仅含 2 个路径（`git diff BASE..SOURCE` 实测）：

| 文件 | 变更 | 说明 |
|---|---|---|
| `packages/tally-engineering-business/src/continuity/material-brief.ts` | +83 / -9 行 | 唯一产品源码改动；commit blob `bab0eb2bf8d34bc6ccedb3d6cd7825a7262589da` |
| `tests/v220/nodes/R81/D02C/zero-failure.test.mjs` | +576 / 0 行（新增） | 新增 8 个测试；commit blob `ad9e4ac917077ace079074aa8f1f24b435d1e827`，SHA-256 `39e3a3a67551a0e2aea136b62ed8abbe1d0af77129404d68b63c7467fbcab46d` |

未改动任何其他产品文件：`reconcile.ts`、`apps/tally-host/src/continuity/next.ts`、`candidate-confirmation.ts` 均通过既有导出（`materialEvidenceFor` / `classifyMaterialTextEvidence` / `nextEvidenceOrder` / `sortNextSuggestionsByEvidence` / `fitMaterialWindow`）自动获得修复后语义，无需联动修改。
未改动任何既有测试断言；`tests/v220/nodes/R81/{D01,D02A,D02B,D03}`、D00 测试文件及 `D02C/evidence-priority.test.mjs` 字节零差异（`evidence/integrity/scope-and-historical-integrity.json` 已核验）。

## 2. 修前复现与根因

### 2.1 原样复现（基线 `e6343396` 产品源码未改，diff = 0 字节）

按评论给定构造：D00 的 `SCOPE` / `ANCHOR` / `inScopeTask` 与 C03 `makeObs`，`tasks=[inScopeTask('A01'), inScopeTask('B02')]`、`taskIndex=[]`、`ads:{present:false}`，两条未映射 comment 的 `stableId` 分别为 `github:comment:sample/app:1` 与 `:2`，`facts` 为 `{kind:'comment', id, issueNumber:1, body}`：

- `classifyMaterialTextEvidence("A01 Web 171/171 通过，0 失败")` → **`explicit-failure`**；英文 `"A01 Web 171/171 passed, 0 failed"` 同样为 `explicit-failure`。
- `proposal.unmatched` = 两个 sourceId，`matches` = 0。`proposal.next[0]` 错误为指向 `:1`（A01）的 `review-candidates`：`待核对材料 · A01 Web 171/171 通过，0 失败 · 缺独立通过证据 · 线索 A01 待确认 · 需人工归类`。
- A01 任务自身的 `review-evidence` 建议出现 **`明确失败检查/缺证核对 · A01 ...`**；Host `continue_next` 首卡同样落在 A01 零失败材料并给出“来源材料记录明确失败检查”原因。
- 空任务 `tasks=[]` 时，`Web 171/171 通过，0 失败` 材料排在真实缺证材料 `导出模块缺少验收证据` 之前。
- 单点分类基线值：`测试通过，失败0项`、`全部通过，无失败`、`Tests passed, 0 failed`、`零失败`、`不是失败` 均错误返回 `explicit-failure`；`no failures`、`zero failures` 因复数 `failures` 不在旧正则中返回 `unclassified`（非失败但未归为声明）；`未通过`、`非零失败` 为 `explicit-failure`（本属正确，须保留）。

原始输出：`evidence/pre/baseline-repro-exact.log`、`evidence/pre/baseline-repro-details.log`；修前既有 D02C + D00 D02 测试 14/14 通过（`evidence/pre/pre-existing-d02c-and-d00-baseline.tap`），证明基线既有用例未覆盖本反例。

### 2.2 根因

1. `segmentEvidenceClass` 用段级 `EV_FAIL_RE.test(text)` 直接判定 `explicit-failure`，不区分局部计数（`0 失败`、`失败0项`、`failed: 0`）与否定语境（`无失败`、`不是失败`），且英文正则漏掉复数 `failures`。
2. 因为 `materialEvidenceFor` 把零失败材料标为 `explicit-failure`（tier 1、subRank 0），未匹配材料卡进入失败档（同为 tier1/subRank0 时 `:1` 稳定排在 `:2` 前），同时 `reconcile.ts` 的 `taskReviewLabel` 对 `mat.evidence.evidenceClass==='explicit-failure'` 走 `明确失败检查/缺证核对` 分支，使 A01 任务也显示明确失败。
3. `windowForClass` 与 `fitMaterialWindow` 的截断锚点取第一个原始 `EV_FAIL_RE` 命中；若同段先写 `0 失败` 后写真失败且超长，可能锚在零失败词上导致真失败标记被截掉，进而令标签二次分类与材料分类不一致。

## 3. 最小修复设计（仅 `material-brief.ts`）

1. **按失败词逐个、按局部语句判定**（`analyzeFailureMentions`）：用 `\bFAIL(?:ED|URES?)?\b` 等失败词全局匹配，每个命中只取其紧邻局部子句上下文（前向在 `，,。；;！？!?、：:` 等子句边界截断；后向在 `，`/句号/分号等截断但保留 `:` 以支持 `failed: 0`），前后窗口各限 60 字符，绝不整篇遇零跳过。
2. **零计数识别**：
   - 前缀：`0`/`零`/`zero`/`no`（带词边界与前字符校验，`10`/`20`/`A01` 等尾零或字母紧邻不误判）、`零`（排除 `非零`）、`无`（排除 `有无`）、`没有`（排除 `不是没有`），可跨可选量词（`项/个/条/次/例/件/test(s)/case(s)/check(s)`），支持 `0 失败`、`零个失败`、`0 tests failed`、`no tests failed`、`无失败`。
   - 后缀：`失败0项`、`失败 0 项`、`失败数为0`、`失败项数: 0`、`failed: 0`、`failures = 0`、`failure count is 0`、`fail 0`，并用 `(?![\d]|\.\d)` 排除 `10`/`01` 与小数 `0.5`。
3. **否定识别**：`不是/并非/非/未/不算/不构成/不视为/未出现/未发生` 及英文词边界 `not/never/without`（如 `不是失败`、`并非失败`、`not a failure`、`not failed`）。**`未通过`、`不通过` 本身仍是失败 token**，不被当作否定；`非零失败`、`非零失败 2 项`、`10 失败`、`2 failed`、`3 failures` 均保持 `explicit-failure`。
4. **分类归属**：
   - 真实失败数 `realCount > 0` → `explicit-failure`（`hits = realCount`），同条 `Web 0失败，导出测试失败` 仍为 `explicit-failure`。
   - 无真实失败但命中 `EV_MISSING_RE` → 仍为 `missing-evidence`（同报告缺证不丢，如 `Web 0失败，导出模块缺少验收证据`）。
   - 无真实失败/缺证/未完成项，但命中 `EV_CLAIM_RE` 或为**零失败自述**（`hasZeroClaim`）→ `completion-claim`（未核实外部完成/通过声明，tier 2 `UNVERIFIED_CLAIM`，标签为 `外部声明未核实`，卡片理由为外部声明不等于独立验收证据，绝不自动 VERIFIED）。纯否定句（无声明词）落到 `unclassified`。
5. **窗口锚点一致**：`windowForClass` 与 `fitMaterialWindow` 优先取 `firstExplicitFailureAnchor`（第一个真实失败位置），无真实失败时再走原回退正则链。长混合文本窗口截断后仍保留真失败锚点，`materialEvidenceSuggestionLabel` 生成的标签经 `nextEvidenceOrder → classifyMaterialTextEvidence` 二次分类仍为 `explicit-failure`（T02 覆盖）。

修复后同一反例顺序：`proposal.next` 依次为 C2（B02 失败）未匹配失败材料卡（tier1/sub0/entry0，含 `B02 导出模块测试失败`）→ B02 任务明确失败核对项 → C1 零失败材料外部声明卡（tier2）→ A01 任务外部声明核对项。`proposal.next[0]` 与 Host 首卡 href 一致指向 B02 失败来源，不含 A01；A01 任务建议为 `外部完成声明未核实`，无 `明确失败检查`。

## 4. RED → GREEN（同一测试文件字节）

测试文件 SHA-256 在 RED 与 GREEN 中**完全相同**：`39e3a3a67551a0e2aea136b62ed8abbe1d0af77129404d68b63c7467fbcab46d`。

| 阶段 | 产品源码状态 | 命令 | 退出码 | tests / pass / fail / skip | 证据 |
|---|---|---|---|---|---|
| 初次 RED（固化反例后、改产品前） | 基线 `e6343396`，`packages/`/`apps/` diff = 0 字节 | `node --test --test-reporter=tap tests/v220/nodes/R81/D02C/zero-failure.test.mjs` | 1 | 8 / 1 / 7 / 0 | 与配对 RED 同结果（T01–T07 全部因产品误判失败，T08 安全守护基线即 PASS） |
| 权威配对 RED（定稿测试字节对基线产品） | 临时以基线 `material-brief.ts` 覆盖并在 `trap` 中恢复；覆盖后 `git diff --quiet` 通过 | 同上 | 1 | **8 / 1 / 7 / 0** | `evidence/pre/zero-failure-red-baseline.tap`（基线检查 `evidence/pre/red-pair-baseline-check.txt`） |
| 权威配对 GREEN | 修复后工作树（后与提交 blob 一致） | 同上 | 0 | **8 / 8 / 0 / 0** | `evidence/post/zero-failure-green-pair.tap` |
| SOURCE 提交后净树复跑 | 干净 `HEAD=6ceebcb49a2263fa3a2aec42054e98ba31f3acf1`（`git status --porcelain` 为空） | `node --test ... D02C/*.test.mjs` | 0 | D02C 全目录 **14 / 14 / 0 / 0**（含新文件 8/8 与原文件 6/6） | `evidence/post/d02c-all.tap` |

说明（诚实记录一次测试侧中间迭代）：产品首次修好后首跑 7 pass / 1 fail，唯一失败是 T06 中一处测试断言把字符串常量 `ALL_CHECKED_LABEL_TEXT` 传给要求 RegExp 的 `assert.doesNotMatch`（抛 `ERR_INVALID_ARG_TYPE`；该断言之前所有 T06 产品断言均已通过）。仅修正该测试断言写法、产品代码未变后，重新用**同一份最终测试字节**跑出了上表的权威 RED（基线 7 fail）与 GREEN（8/8）。该中间记录同时保留在 `results.json` 的 `historicalFailures` 与 `experience.jsonl` 中。

8 个新测试及修前 RED / 修后 GREEN 覆盖点：

1. `D02C-ZF-T01`：34 种中英文零失败/零计数表达 → `completion-claim`；修前首条即判为 `explicit-failure` 而 RED。
2. `D02C-ZF-T02`：非零（`10 失败`、`非零失败`、`3 failures`、`non-zero failures`）、`未通过/不通过`、同句混合（`Web 0失败，导出测试失败` 等）保持 `explicit-failure`；`不是失败` 等非失败；`Web 0失败，导出模块缺少验收证据` 为 `missing-evidence`；>160 字符同段混合长文窗口/标签锚点仍为 tier1 失败。修前因复数 `3 failures` 返回 `unclassified` 而 RED。
3. `D02C-ZF-T03`：精确 D00 `SCOPE/ANCHOR/inScopeTask` + 样例 sourceId 场景（5 组中英文零失败正文），`proposal.next[0]` 指向 B02 失败而非 A01、A01 无 `明确失败检查`、B02 排在 A01 前、Host 首卡与 proposal 首项一致、倒序 Snapshot suggestions 恢复同一 Host 卡片序列。修前 RED 于 `next[0]` 为 A01 零失败材料。
4. `D02C-ZF-T04`：`tasks=[]` 时 `导出模块缺少验收证据` 与真失败全部排在 4 条零失败材料之前，`next[0]` 与 Host 首卡均非零失败。修前 RED 于 `proposal.next[0]` 为 `Web 171/171 通过，0 失败`。
5. `D02C-ZF-T05`：交换 sourceId 与内容归属、反转 `observations`/`tasks` 输入顺序与 4 组 shuffle seed，验证内容驱动优先级与字节级确定性。修前 RED。
6. `D02C-ZF-T06`：真实 SQLite Store + `createContinuityService`（fake github 只读端口，无网络）preview/apply + `createContinuityNextService`（含 `listObservations`）+ 关闭重开 SQLite 全新 sessions/service/next 恢复：`Snapshot` 逐字段一致、`cardId` 序列与首卡 href/target 前后完全一致、首卡与持久化 `Snapshot.suggestions[0]` 一致指向失败且非就绪/不可执行/不派发。修前 RED 于 Host `preview` `next[0]` 为 A01 零失败材料。
7. `D02C-ZF-T07`：原始 W02 SDK 原包缺口反例（有无无关 A01 两种任务集，`proposal.next[0]` 与 Host 首卡均定位 W02 缺口）+ 跨项目隔离（外项目零失败/失败材料全部 `SOURCE_OUT_OF_SCOPE` 跳过、不混入 `next`/`candidates`/Host `listObservations` 卡片，范围内真实缺证优先）。修前 RED 于范围内缺证被零失败挤后（跨项目断言本身在修前已通过）。
8. `D02C-ZF-T08`（基线与修后均 PASS 的安全守护）：`SUCCEEDED` `taskIndex` + 部分独立 PASS 回执 + 零失败自述仍不 `VERIFIED`，不推进水位，`candidates` 不可执行，Host `readOnly/dispatched/executed` 正确，所有卡片 `executable=false/autoApplicable=false`。

## 5. 受影响范围测试与四包 typecheck 汇总（均在干净 SOURCE 提交上实跑）

运行环境：Windows x64，Node `v24.21.0`（`node --test --test-reporter=tap`），工作树 `HEAD=6ceebcb49a2263fa3a2aec42054e98ba31f3acf1` 且 `git status --porcelain` 为空。

| 套件 | 结果 | 退出码 | 证据文件 |
|---|---|---|---|
| D02C 全目录（原 6 + 新 8）`node --test --test-reporter=tap tests/v220/nodes/R81/D02C/*.test.mjs` | **14/14 PASS**，0 fail，0 skip | 0 | `evidence/post/d02c-all.tap` |
| D00 D02 反例（含 W02 原反例，单文件避免带 D01 文件） | **8/8 PASS**，0 fail，0 skip | 0 | `evidence/post/d00-d02-counterexample.tap` |
| D02A 全目录 | **7/7 PASS**，0 fail，0 skip | 0 | `evidence/post/d02a.tap` |
| 共用 C03 `reconcile-matching` + `evidence-progress` | **21/21 PASS** | 0 | `evidence/post/shared-c03-reconcile-evidence-progress.tap` |
| 共用 C07 `next-service` | **7/7 PASS** | 0 | `evidence/post/shared-c07-next-service.tap` |
| 共用 `scope-priority-and-coverage.test.mjs` | **4/4 PASS** | 0 | `evidence/post/shared-scope-priority-coverage.tap` |
| 四包 tsc（contracts / business / host / web）`--noEmit` | 4 包全部 exit 0，输出 0 字节 | 0 × 4 | `evidence/post/tsc-*.log` |
| `git diff --check` / 工作区 `task-check.sh` | `git diff --check` exit 0；`task-check` exit 0（根 `lint/typecheck/test` 脚本未定义按设计跳过） | 0 | `evidence/post/task-check.log` |

上述 6 组 node 测试套件合计 **61 pass / 0 fail / 0 skip**（不含单独新文件配对 GREEN 的 8 次重复计数）。各套件完整命令见 `results.json`。

## 6. 明确 NOT_RUN 项（不冒充 PASS）

以下项目按任务边界未执行，已在 `results.json` 以 `status: "NOT_RUN"` 单列（最终 `results` 中 `PASS=14, FAIL=0, NOT_RUN=4, ENV_BLOCKED=0`；另 `historicalFailures` 2 条为已闭合的历史 RED/中间记录，均标 `finalStatus: PASS`）：

- `D01` / `D02B` / `D03` 测试套件：**NOT_RUN**（任务明确禁止重跑；它们已被上轮独立验收接受，本轮未改其源码或测试）。D00 目录也只运行了 `d02-material-gap-priority.test.mjs` 单文件，避免误跑同目录 D01 测试。
- 完整 Chrome / 浏览器旅程、stage 安装旅程、历史无预置 A/B/C 实验：**NOT_RUN**（禁止/未要求）。
- 真实模型调用、付费 API 调用、任务派发：**0 次**（禁止；测试与复现全部本地确定性执行）。
- Linux 远端复跑、Web `npm test` / 生产 `npm build`：**NOT_RUN**（本轮要求为相关 node 测试与四包 typecheck，含 `tsc-web` 已通过）。

## 7. Git 父链、GitHub API 回读与历史证据完整性

### 7.1 SOURCE 提交回读（已核实）

- 提交：`6ceebcb49a2263fa3a2aec42054e98ba31f3acf1`
- 提交 tree：`8c0de0402a9294365aed6bbfe7cb32c4d7005bb7`（与本地 `git rev-parse HEAD^{tree}` 一致）
- 父提交：`e6343396ad44bc48dbea2366fb761d776255b39f`（唯一父提交，线性接在要求的起始 HEAD 上，未 rebase/amend 历史提交）
- GitHub API `repos/kaicreator-mm/tally/git/commits/6ceebcb49a2263fa3a2aec42054e98ba31f3acf1` 与 `.../commits/6ceebcb49a2263fa3a2aec42054e98ba31f3acf1` 回读 SHA/tree/parents 完全一致；分支引用 `refs/heads/task/tally-v220-r81-continuity` 在 SOURCE 推送后指向 `6ceebcb49a2263fa3a2aec42054e98ba31f3acf1`。推送输出为普通快进 `e6343396..6ceebcb4`，非强推。
- 详见 `evidence/git/source-github-readback.json`。

- **证据提交链说明（线性非 amend 追加）**：首个证据提交 `0c05edfbc38faf93a0ab8de58c978da70b20fcbc` 因仓库 `.gitignore` 忽略 `*.log` 规则，`git add <dir>` 静默漏加 13 个 `.log` 证据文件（提交内仅 20/33 个证据文件）。按禁止 amend/强推约束，在其上追加一个线性提交用 `git add -f` 补齐这 13 个 `.log` 文件，并同步更新本说明与 `results.json`/`experience.jsonl`/`OUTPUT_LEDGER` 对应说明。最终树包含全部 33 个证据文件（32 个被哈希文件 + `SHA256SUMS`），`SHA256SUMS` 仍为 32 条自排除记录且 32/32 OK，`results.json` 全部 `evidencePaths` 均在最终树中存在。

### 7.2 历史证据与原 99 项完整未动

- `docs/validation/r8.1` 全目录（含原 **99 项** `results.json`）：`git diff BASE..SOURCE` 为空，原目录 `sha256sum -c SHA256SUMS` 实测 **219/219 OK**（exit 0）。
- 原 delta 根目录文件（`docs/validation/r8.1-delta/REPORT.md`、`results.json`、`SHA256SUMS`、`experience.jsonl`、`evidence/`、`screenshots/`）：`git diff` 为空，原 `sha256sum -c SHA256SUMS` 实测 **338/338 OK**（exit 0）。本轮全部新证据只写入独立子目录 `docs/validation/r8.1-delta/zero-failure/`。
- 新子目录 `.gitattributes` 为 `* -text`（保留字节不做 EOL 归一化），`SHA256SUMS` **自排除**（不含 `SHA256SUMS` 自身一行，包含 `.gitattributes`、`REPORT.md`、`results.json`、`experience.jsonl` 和全部 `evidence/` 文件），可在本目录用 `sha256sum -c SHA256SUMS` 复核。

## 8. 脱敏与边界安全

- 归档前对全部证据文件执行敏感扫描：GitHub token 前缀、私钥块、`sk-` 密钥、凭据赋值字段、Bearer 凭据、本机用户主目录路径、`/home/` 用户目录、内网 `192.168.*` 地址均为 **0 命中**；结果存 `evidence/integrity/sensitive-scan.json`。
- 未归档任何 SQLite 数据库文件、`.tgz`、环境变量文件或含凭据请求体；`evidence/git/` 只保存精简后的公开 commit/tree/ref SHA 读回字段。
- 全程 0 真实模型调用、0 付费 API、0 派发、0 浏览器启动、0 Issue 评论、0 PR 合并、0 发布、0 部署、0 强推、0 amend。
