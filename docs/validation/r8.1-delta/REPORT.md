# R8.1 delta 验收修复与 D05 证据归档报告（实施方自测证据，非独立最终验收签字）

> 本报告位于独立目录 `docs/validation/r8.1-delta/`，**不修改** `docs/validation/r8.1/` 下任何文件与原始 99 项结果。原始目录 `SHA256SUMS` 复核 `219/219 OK`，`git diff` 对 `docs/validation/r8.1` 为空。

## 0. 来源定位与精确版本锚点

- 工作 Issue：[#780](https://github.com/kaicreator-mm/tally/issues/780)；独立验收 HOLD / delta 要求依据：[comment 8062871937](https://github.com/kaicreator-mm/tally/issues/780#issuecomment-8062871937)（原文归档 `evidence/github/comment-8062871937.md`）；前次实施交付回执：[comment 8062421721](https://github.com/kaicreator-mm/tally/issues/780#issuecomment-8062421721)。
- 实施分支：`task/tally-v220-r81-continuity`；工位：`D:/xDev/tally/tally-i780-k3`。
- **原始交付 BASE（原始 HEAD）**：`4cabf9fda82335a6975c26412619b8d4f9ddc430`；**原始 Tree**：`d374d970aeae015fba16c672c6d3252415b0baf8`。（其祖先链含 C12 源码 `9974942630f7569a92a6703b6081de46f3a8b91f` → 证据 `920a6a56dcade2478968a9e3e35972476b241e72` → 台账基线 `4cabf9fd...`。）
- 前序功能验证候选源码（D05 前候选）：`7b5ca13f38c1880b91b5f1d9edeaaf8ea45c8be7`（tree `1346eeb400ac2b018f0ed3153169aa268eef4bf9`）。完整 run-all（allPass=true）、local-matrix 44/44、无预置 A/B/C、delta 68/68、D01 浏览器、D03 Windows/Linux、Linux 28/28 均在该提交上实跑通过。
- **最终 SOURCE_SHA**：`34f0885edfcc3da43772f66d6b258ba9bfe46ca3`；**最终 SOURCE_TREE**：`e9c82045932a671c907dc174b233603b906a555f`；父提交（parent）：`7b5ca13f38c1880b91b5f1d9edeaaf8ea45c8be7`。
- SOURCE 相对前序候选差异：仅新增 1 个测试文件 `tests/v220/nodes/R81/D00/d02-material-gap-priority.test.mjs`（+331/-0 行），其提交前后字节 SHA-256 均为 `01ee41861b211bb205aff3ee25f598442a43bd234182d28d846ed0a5992e74ce`（提交内 blob 实测 sha256 一致）。`git diff 7b5ca13f..34f0885e -- apps packages scripts` 为空，**产品源码字节与 7b5ca13f 完全一致**，故 7b5ca13f 上的完整重套件结果对产品代码同样适用；同时在 `34f0885e` 本体上重新执行了 D00 全部（34/34）、D02C（6/6）及合并（40/40）测试，全部退出码 0。
- **EVIDENCE_SHA / EVIDENCE_TREE 与最终 REMOTE_HEAD 的写法约定**：与 C12 惯例一致，证据提交自身的 SHA/TREE 不写入 `SHA256SUMS` 覆盖范围内的自身文件（避免自引用哈希不可能问题）。证据目录以 `docs(r81): record delta acceptance evidence`（带 `Refs:#780`）单独提交推送；随后按 AGENTS 仅在 `docs/research/v2/OUTPUT_LEDGER.md` 追加一行指向该已推送证据提交与 GitHub 链接（单独 docs 提交，不改动产品/测试源码）。精确 `EVIDENCE_SHA/TREE` 与最终 `REMOTE_HEAD` 在 OUTPUT_LEDGER 行和协调者交付回复中给出。
- 环境：Windows 原生 win32 x64，Node `v24.21.0`；真实 Chrome `159.0.8154.113`（`C:/Program Files/Google/Chrome/Application/chrome.exe`，Playwright 驱动）；Python `3.14`；Linux 主机 `cc@192.168.100.200`（Ubuntu，x86_64），Node `v24.24.0`（`$HOME/are-acceptance/node/bin/node`，仅执行其二进制，`$HOME/are-acceptance` 目录 mtime 前后不变）。
- 实际打包：未修改的 `node scripts/v220/package/stage.mjs <全新OUT>` 退出码 0；最终 stage pin `19edb971cf97627f4c2f876413a8e84e353d4c51e2b81fb43c05cb18138cba6a`、文件数 **866**；5 个生产依赖（`@kaicreator/domain-harness`、`@photostructure/sqlite`、`node-addon-api`、`node-gyp-build`、`yaml`）均为 REAL_DIRECTORY（非符号链接）。所有安装 Host、浏览器、CLI/MCP 旅程均使用该真实 OUT。
- 安全与交付边界：**真实模型调用 = 0**，付费 API 调用 = 0，**外部派发 = 0**，**远端业务写入 = 无**（GitHub 接管全程 GET-only 只读，Host 对 GitHub 非 GET 写请求 = 0；GitHub 上的任务分支源码/测试/证据 `git push` 属于交付动作而非 Tally 运行时业务写入）。D05 未发送任何 Issue 回执或评论（留给主协调者审查后发出），无 PR、无合并、无发布、无部署、无强推、无 amend、未关闭 Issue。

## 1. 状态汇总（PASS / FAIL / NOT_RUN / ENV_BLOCKED 四列分开；历史失败单列）

### 1.1 最终有效结果（results.json `results` 数组，共 152 项）

|状态|项数|编号列表（或说明）|
|---|---:|---|
|PASS|150|见 results.json `byStatus.PASS`（含 local-matrix 44 行、run-all J 主矩阵 15 + extra 4 + seeded A 21/B 13 各检查项、无预置 A01–A10/B01–B11/C01–C05 等逐项行）|
|FAIL|0|（无；`byStatus.FAIL = []`）|
|NOT_RUN|2|`NOT-RUN-linux-full-unseeded-browser-abc-and-runall`、`NOT-RUN-linux-standalone-d02a-d02b-d02c-full-test-files`（均为明确的 Linux 浏览器/独立文件未执行范围边界记录，见第 10 节）|
|ENV_BLOCKED|0|（无；`byStatus.ENV_BLOCKED = []`）|

- 校验关系：`byStatus.PASS.length=150`、`FAIL=0`、`NOT_RUN=2`、`ENV_BLOCKED=0`，与 `statusSummary` 一致。
- 每一条 `results` 均含且已验证非空/合法的字段：`id`、`environment`、`sourceCategory`、`inputSummary`、`expected`、`observed`、`commands`、`exitCodes`、`passFailSkip`、`evidencePaths`、`status`；所有 `evidencePaths`（及历史项 `reverifyEvidencePaths`）均经脚本断言在目录内真实存在且为文件。

### 1.2 历史修前 RED 与中间失败（results.json `historicalFailures` 单列，共 19 组，绝不算入最终结果，也绝不隐藏）

- 这些条目 `status="FAIL"`、`finalStatus="PASS"`，覆盖修前反例 RED（8 组）、开发期中间编译/迭代失败（2 组）、测试脚本/浏览器驱动迭代问题（3 组）、累计回归/旅程/run-all 中间失败（4 组）、外部编排脚本前置目录/谓词脚本自身问题（2 组）。原始日志字节全部保留在 `evidence/pre/` 与 `evidence/intermediate/`，完整明细见第 9 节。
- 原始 99 项结果：`docs/validation/r8.1/results.json`（99 项 PASS）完全未改、未重跑覆盖；本目录 `results.json` 是 delta 专属结果文件。

## 2. D00–D05 节点结果、实际源码提交与 diff 范围

### 2.1 各节点结果与提交总表

|节点|范围/职责|前提（基线）|实际提交（含 tree）|修前结果|修后/最终结果|
|---|---|---|---|---|---|
|D00|预修复反例复现与最小变更面分析（不改产品源码、不提交源码）|BASE 4cabf9fd|节点内 0 提交；反例测试文件随后续节点入库（D01 测试 3 文件在 3f1a6e4d、D02 静态数据在 a15d3773、D02 反例测试本体在 D05 34f0885e）|D01 26 项 TAP 7 pass/19 fail；D02 8 项 2 pass/6 fail（合并 34 项 9/25）；D03 Linux 15 项 14/1；相关基线回归对照 37/37 PASS|作为所有修复的 RED 基线；D00 全部测试在最终 SOURCE 34/34 PASS|
|D01 (P1)|非 main 斜杠分支在导入确认后 repoId/ref 丢失、下游回落 main|4cabf9fda82335a6975c26412619b8d4f9ddc430|3f1a6e4ddfcb722cc81c401bf0f6fde4901ae74e (tree ab84b97fff61363d01876e60d4d64ca05ab10082)|D01 测试 26 项：pass 7 / fail 19（18 个独立叶子 RED）；真实 Chrome 修前基线即存在确认后回落 main（见 d01 红测）|D01 26/26 PASS；真实 Chrome 10/10 用例、70/70 检查（1280/390 中英文）；C12 main next 兼容 43/43 与 W01 97/97 回归通过|
|D03 (P2)|Linux 下反斜杠路径包含性断言失败（跨平台路径语义）|3f1a6e4ddfcb722cc81c401bf0f6fde4901ae74e|74bc261cb84debd1c3a768ba438f31d7b0f32470 (tree 5206aacc7f42a1b832ab0f24566dddbece7887c8)|Windows 15/15 PASS（未触发缺陷）；Linux 15 项 pass 14 / fail 1（host-scope.test.mjs:207 Missing expected exception）|Windows 15/15 + D03 3/3（C01 全 35/35、C01+D03 38/38）；Linux 同组 15/15 + 3/3；最终链 Linux 28/28、Windows C01 定向 15/15|
|D02A|空项目未匹配材料区分、上游有界 excerpt、材料 brief 与 review-candidates 建议通道|74bc261cb84debd1c3a768ba438f31d7b0f32470|a15d377300d857ff3d5e12aa0d9f32d523d86060 (tree 008c4e6efef5c935d05f8d150716c7af9794141a)|D02A 独立测试 7 项：pass 0 / fail 7（exit 1）|D02A 7/7 PASS；D00 D02 转为 4 pass / 4 fail（A 两项转绿，B/C/E 留 D02C）；回归组 A 148/148、B 102/102、extra 19/19|
|D02B|导入/接管页人工确认候选、编辑/排除/改绑持久化与需求上下文|a15d377300d857ff3d5e12aa0d9f32d523d86060|8edad7dbbffcd3717283c1894714d5473dbe4ebe (tree 327eb3a96b1ae6510ef596f7f89892513d53c6e5)|D02B 独立测试 10 项：pass 0 / fail 10（INVALID_INPUT / includeCandidates 422 / 候选缺失）|D02B 10/10 PASS（含 T06 真实 Chrome 159 跨 Host+SQLite 重启双浏览器上下文）；回归组 A 259/259，浏览器组 9/9；D00 B/C/E 按计划仍 4 fail 留 D02C|
|D02C|基于材料内容证据优先的确定性 next 排序（SDK 缺口/失败材料不被无关任务抢占）|8edad7dbbffcd3717283c1894714d5473dbe4ebe|50b4c4ad2177fe78648d2f4b01294f9611d17bdd (tree 8d007374542c90768b9c43b8457d53eb5571a5b8)|D00 D02 目标 8 项：pass 4 / fail 4（B、C reconcile、C next、E 4 项 RED）|D00 D02 8/8（A2 B1 C2 D1 E1 guard1）、D02C 独立 6/6、D00 全目录 34/34、D02A 7/7、D02B 10/10、D01 26/26；提交后 D00+D02A 41/41|
|D04|无预置 A/B/C 真实浏览器交接旅程、累计回归与暴露问题修复、Linux 与原始证据完整性|50b4c4ad2177fe78648d2f4b01294f9611d17bdd|10 个提交（3334aae1 → 7b5ca13f38c1880b91b5f1d9edeaaf8ea45c8be7，tree 1346eeb400ac2b018f0ed3153169aa268eef4bf9）|50b4c4ad 干净修前 RED：A 9/10（A02 链接丢 scope）、B 11/11（基线即过）、C 4/5（C03 残留 review-pending 卡）；后续累计暴露 H04 边界、M01 文件锁、J05/J08 决定投影、J09 历史 coverage 污染与 A-W02 M 范围优先级问题（全部见历史失败节）|run-all allPass=true（A 21/21、B 13/13、J 15/15 + extra 4 PASS）、local-matrix 44/44、C01–C12 330/330、无预置 A 10/10 B 11/11 C 5/5、delta+回归 68/68、D01 浏览器 10/10 (70/70)、D03 Win C01 15/15、Linux 28/28|
|D05|提交字节未改的 D00 D02 反例测试使工作树干净、作为最终 SOURCE，归档 delta 证据与 OUTPUT_LEDGER 行并做 GitHub 核验|7b5ca13f38c1880b91b5f1d9edeaaf8ea45c8be7|测试提交 34f0885edfcc3da43772f66d6b258ba9bfe46ca3 (tree e9c82045932a671c907dc174b233603b906a555f)；随后单独证据提交与 OUTPUT_LEDGER 追加行提交|7b5ca13f 工作树仅剩 1 个未跟踪反例测试文件（sha256 01ee4186...）|D00 34/34、D02C 6/6、合并 40/40 在 SOURCE 34f0885e 实测 PASS；已 push 并经 GitHub API 核验（34f0885e 阶段）；证据提交与台账行推送后由外部回执给出 EVIDENCE_SHA/TREE 与 REMOTE_HEAD|

### 2.2 BASE..SOURCE 完整提交链（共 16 个提交，全部线性快进、带 `Refs:` 尾注）

|序号|Commit SHA|Tree|父提交|标题|文件数|
|---:|---|---|---|---|---:|
|1|`3f1a6e4ddfcb722cc81c401bf0f6fde4901ae74e`|`ab84b97fff61363d01876e60d4d64ca05ab10082`|`4cabf9fda82335a6975c26412619b8d4f9ddc430`|fix(r81): preserve repository and branch continuity across web routes|14|
|2|`74bc261cb84debd1c3a768ba438f31d7b0f32470`|`5206aacc7f42a1b832ab0f24566dddbece7887c8`|`3f1a6e4ddfcb722cc81c401bf0f6fde4901ae74e`|fix(r81): normalize cross-platform workspace path handling|2|
|3|`a15d377300d857ff3d5e12aa0d9f32d523d86060`|`008c4e6efef5c935d05f8d150716c7af9794141a`|`74bc261cb84debd1c3a768ba438f31d7b0f32470`|fix(r81): distinguish unresolved evidence from reconciled work|14|
|4|`8edad7dbbffcd3717283c1894714d5473dbe4ebe`|`327eb3a96b1ae6510ef596f7f89892513d53c6e5`|`a15d377300d857ff3d5e12aa0d9f32d523d86060`|feat(r81): support manual confirmation of imported work candidates|17|
|5|`50b4c4ad2177fe78648d2f4b01294f9611d17bdd`|`8d007374542c90768b9c43b8457d53eb5571a5b8`|`8edad7dbbffcd3717283c1894714d5473dbe4ebe`|fix(r81): prioritize actionable evidence gaps in next suggestions|7|
|6|`3334aae19bcc29cf51e16927d40cea74723c27c7`|`671d276374abe528b564b3b50005592993713ca9`|`50b4c4ad2177fe78648d2f4b01294f9611d17bdd`|fix(r81): preserve card link scope and receipt candidate confirmation|2|
|7|`44ec8ef85bbe7f1eaa1ed717827cd480008bd0c8`|`074a38eee3c406542026f871663c2d65ef0b9a68`|`3334aae19bcc29cf51e16927d40cea74723c27c7`|test(r81): verify unseeded project takeover and external handoff|3|
|8|`4e702866536b25963f3aed87d26d0e4175c73e84`|`5bd3b46c808fe4337545a1483d67aa81a9502936`|`44ec8ef85bbe7f1eaa1ed717827cd480008bd0c8`|fix(r81): keep github excerpt helper inside adapter boundary|2|
|9|`3a797a219918c051182b59be9cc17e9a9c8d6985`|`f1b1ae09aa657ae796a720fade93ddc95ce86d5f`|`4e702866536b25963f3aed87d26d0e4175c73e84`|fix(r81): retry transient supervisor state renames on Windows|1|
|10|`ae541c402972d57295828443c0138633c9362fe5`|`a34742827d4c7adcb1b6a838279e228f4cdcc03f`|`3a797a219918c051182b59be9cc17e9a9c8d6985`|test(r81): verify supervisor metadata resilience under file locks|1|
|11|`116f8b6511c7139f480d23b5bed994ad0b8a7124`|`3dc7a1eeddad97e14e07b5938f7aaadf3558ace5`|`ae541c402972d57295828443c0138633c9362fe5`|fix(r81): bind decision-projected preview identity and known sources|1|
|12|`feb29ecadbdb0657e055a1db80e9ff9e274a6b1e`|`01f4eb8814edca4339e642187f7aa8fbc33b0cb8`|`116f8b6511c7139f480d23b5bed994ad0b8a7124`|test(r81): verify preview decision idempotence and staged isolation|1|
|13|`0f3cc1720c83b1cec9e4e74b33482a97457d5f0c`|`3e28e79a49abb1b1b1171e3830c78af4677aba04`|`feb29ecadbdb0657e055a1db80e9ff9e274a6b1e`|fix(r81): rank task review above unlinked material and lead focused task next|2|
|14|`b93ddc121b472c23b827b146ea6566911b5f71cb`|`a534b224fab3afdab65b1624300416cbdd08d5ed`|`0f3cc1720c83b1cec9e4e74b33482a97457d5f0c`|fix(r81): isolate current read coverage from historical observation stamps|1|
|15|`7b5ca13f38c1880b91b5f1d9edeaaf8ea45c8be7`|`1346eeb400ac2b018f0ed3153169aa268eef4bf9`|`b93ddc121b472c23b827b146ea6566911b5f71cb`|test(r81): cover scope next priority and historical coverage isolation|1|
|16|`34f0885edfcc3da43772f66d6b258ba9bfe46ca3`|`e9c82045932a671c907dc174b233603b906a555f`|`7b5ca13f38c1880b91b5f1d9edeaaf8ea45c8be7`|test(r81): add D00 material gap priority counterexample|1|

各提交归属：
- D01：`3f1a6e4d`（11 个 Web 产品文件 + 3 个 D00/D01 测试文件）。
- D03：`74bc261c`（`scope.ts` + 新 `D03/workspace-path.test.mjs`）。
- D02A：`a15d3773`（D02A 产品/端口/brief 修改 + `D02A/unmatched-evidence.test.mjs` + 静态材料数据 `d02-r8-materials.mjs`）。
- D02B：`8edad7db`（D02B 候选确认服务/投影/Web 组件 + `D02B/manual-confirmation.test.mjs` 等）。
- D02C：`50b4c4ad`（证据分类/优先级/截断窗口相关 6 个产品文件 + `D02C/evidence-priority.test.mjs`）。
- D04（10 个提交，按序）：`3334aae1`（修 A02 链接 scope + C03 回执候选投影）、`44ec8ef8`（无预置 A/B/C 测试与驱动）、`4e702866`（修 H04 adapter 边界）、`3a797a21`（修 supervisor 状态文件锁重试）、`ae541c40`（supervisor 锁回归测试）、`116f8b65`（修决定投影 previewId/sourceDigest 与 knownSources）、`feb29eca`（preview 决定幂等测试）、`0f3cc172`（普通任务核对优先于无关联未分类材料、聚焦任务 next 平局优先）、`b93ddc12`（当前读取 coverage 与历史 observation 时间戳覆盖隔离）、`7b5ca13f`（上述优先级与 coverage 隔离回归测试）。
- D05 源码测试提交：`34f0885e`（只新增 `tests/v220/nodes/R81/D00/d02-material-gap-priority.test.mjs`，字节与 D00 原文件完全一致，零产品源码改动）。其后的证据提交与 OUTPUT_LEDGER 行提交只改文档/台账，不改源码。

### 2.3 实际 diff 范围

- 总范围 `BASE (4cabf9fda82335a6975c26412619b8d4f9ddc430)..SOURCE (34f0885edfcc3da43772f66d6b258ba9bfe46ca3)`：**48 个文件，+10154/-164 行**。
  - 产品/构建脚本文件（非 `tests/`）：**31 个文件，+2796/-164 行**（位于 `apps/tally-host`、`apps/tally-web`、`packages/tally-engineering-business`、`scripts/v220/package/local-host.mjs`）。
  - 测试文件（`tests/`）：**17 个文件，+7358/-0 行**（`tests/v220/nodes/R81/{D00,D02A,D02B,D02C,D03}` 与 `tests/v220/journeys/r81-delta/`）。
- 原始验收脚本与历史文件保护：`tests/v220/journeys/r81/acceptance-a.mjs`、`run-all.mjs`（含原 `runJ09`）、`local-matrix.mjs`、C01 `host-scope.test.mjs`、D00 反例测试文件均**未改断言/分母**；`docs/validation/r8.1` 与 `docs/research/v2/OUTPUT_LEDGER.md` 在 BASE..SOURCE 的 diff 文件数均为 **0**。

分阶段 diff 统计：

|阶段区间|文件数|插入/删除|
|---|---:|---:|
|`D01`（`4cabf9fd..3f1a6e4d`）|14|+1322/-60|
|`D03`（`3f1a6e4d..74bc261c`）|2|+60/-3|
|`D02A`（`74bc261c..a15d3773`）|14|+1567/-21|
|`D02B`（`a15d3773..8edad7db`）|17|+2626/-60|
|`D02C`（`8edad7db..50b4c4ad`）|7|+1005/-89|
|`D04`（`50b4c4ad..7b5ca13f`）|13|+3328/-16|
|`D05-test-commit`（`7b5ca13f..34f0885e`）|1|+331/-0|
|`TOTAL-BASE-to-SOURCE`（`4cabf9fd..34f0885e`）|48|+10154/-164|

BASE..SOURCE 全部变更文件清单（逐文件 numstat）：

|文件路径|+行|-行|类别|
|---|---:|---:|---|
|`apps/tally-host/src/adapters/github/body-excerpt.ts`|78|0|产品/打包脚本|
|`apps/tally-host/src/adapters/github/ports.ts`|4|1|产品/打包脚本|
|`apps/tally-host/src/adapters/github/read.ts`|8|1|产品/打包脚本|
|`apps/tally-host/src/continuity/delta.ts`|8|2|产品/打包脚本|
|`apps/tally-host/src/continuity/next.ts`|133|9|产品/打包脚本|
|`apps/tally-host/src/continuity/routes.ts`|4|0|产品/打包脚本|
|`apps/tally-host/src/continuity/scope.ts`|6|3|产品/打包脚本|
|`apps/tally-host/src/continuity/service.ts`|195|9|产品/打包脚本|
|`apps/tally-host/src/continuity/sources/github.ts`|7|2|产品/打包脚本|
|`apps/tally-host/src/continuity/store.ts`|49|3|产品/打包脚本|
|`apps/tally-host/src/routes/index.ts`|3|1|产品/打包脚本|
|`apps/tally-web/src/features/v220/continuity/Actions.tsx`|3|1|产品/打包脚本|
|`apps/tally-web/src/features/v220/continuity/Import.tsx`|65|3|产品/打包脚本|
|`apps/tally-web/src/features/v220/continuity/Preview.tsx`|131|15|产品/打包脚本|
|`apps/tally-web/src/features/v220/continuity/RequirementContext.tsx`|50|0|产品/打包脚本|
|`apps/tally-web/src/features/v220/continuity/Resume.tsx`|118|34|产品/打包脚本|
|`apps/tally-web/src/features/v220/continuity/client.ts`|144|6|产品/打包脚本|
|`apps/tally-web/src/features/v220/conversations/ConversationPage.tsx`|7|2|产品/打包脚本|
|`apps/tally-web/src/features/v220/projects/import.ts`|2|2|产品/打包脚本|
|`apps/tally-web/src/features/v220/workbench/index.ts`|8|2|产品/打包脚本|
|`apps/tally-web/src/shell/controller.ts`|14|3|产品/打包脚本|
|`apps/tally-web/src/shell/registry.ts`|40|14|产品/打包脚本|
|`apps/tally-web/src/shell/route-port.ts`|14|4|产品/打包脚本|
|`apps/tally-web/src/shell/views/AppShell.tsx`|9|3|产品/打包脚本|
|`packages/tally-engineering-business/src/continuity/candidate-confirmation.ts`|614|0|产品/打包脚本|
|`packages/tally-engineering-business/src/continuity/inventory.ts`|30|4|产品/打包脚本|
|`packages/tally-engineering-business/src/continuity/material-brief.ts`|770|0|产品/打包脚本|
|`packages/tally-engineering-business/src/continuity/reconcile.ts`|237|29|产品/打包脚本|
|`packages/tally-engineering-business/src/continuity/report.ts`|9|7|产品/打包脚本|
|`packages/tally-engineering-business/src/index.ts`|17|0|产品/打包脚本|
|`scripts/v220/package/local-host.mjs`|19|4|产品/打包脚本|
|`tests/v220/journeys/r81-delta/browser-d04.py`|1700|0|测试|
|`tests/v220/journeys/r81-delta/d04-lib.mjs`|322|0|测试|
|`tests/v220/journeys/r81-delta/preview-decision-idempotence.test.mjs`|96|0|测试|
|`tests/v220/journeys/r81-delta/scope-priority-and-coverage.test.mjs`|290|0|测试|
|`tests/v220/journeys/r81-delta/supervisor-metadata-resilience.test.mjs`|104|0|测试|
|`tests/v220/journeys/r81-delta/unseeded-a-b-c.test.mjs`|662|0|测试|
|`tests/v220/nodes/R81/D00/d01-harness.mjs`|324|0|测试|
|`tests/v220/nodes/R81/D00/d01-import-scope-routing.test.mjs`|646|0|测试|
|`tests/v220/nodes/R81/D00/d01-world.mjs`|186|0|测试|
|`tests/v220/nodes/R81/D00/d02-material-gap-priority.test.mjs`|331|0|测试|
|`tests/v220/nodes/R81/D00/d02-r8-materials.mjs`|92|0|测试|
|`tests/v220/nodes/R81/D02A/unmatched-evidence.test.mjs`|684|0|测试|
|`tests/v220/nodes/R81/D02B/browser.py`|221|0|测试|
|`tests/v220/nodes/R81/D02B/manual-confirmation.test.mjs`|1124|0|测试|
|`tests/v220/nodes/R81/D02B/runner-bundle.mjs`|113|0|测试|
|`tests/v220/nodes/R81/D02C/evidence-priority.test.mjs`|409|0|测试|
|`tests/v220/nodes/R81/D03/workspace-path.test.mjs`|54|0|测试|

## 3. 2P1 + 1P2 与后续暴露问题的根因、修前失败与修后通过

### 3.1 D01（P1）：非 main 分支确认后丢失 repoId/ref
- **验收意见**：Import 确认只回传项目与版本，registry 重建 URL 丢 ref，Resume 回落 main；任务入口写死 main。
- **根因链**（D00 反例逐 seam 证实）：
  1. `Import.tsx` `ports.done` 只回传 `(projectId, versionId)`，`registry.ts` 重建 `#/projects?projectId=...&versionId=...` 不含 `repoId/ref`。
  2. `route-port.ts` 的 `Route/Location` 只建模 `projectId/versionId`，`opaque()` 禁止 `/` 导致带斜杠分支 ref 无法经普通 query 规则透传；`controller.ts`（`settleLocation`/`navigate`/`selectVersion`/`selectProject`）与 `AppShell.tsx` 在路由改写时丢 scope，`sameRoute` 忽略 `repoId/ref`。
  3. 任务详情 `registry.ts` 写死 `ref:"main"`；Chat 的 `Resume` scope 与 `ConversationPage` `ProjectActions` 未带分支 scope；`Resume.tsx` 任务表格/阻塞/DAG 卡片链接与 `client.stage` 查询未拼 `repoId/ref`，DAG 混入其他 ref 任务。
  4. `import.ts` `selectImportProject`、`Resume` 项目下拉与 `registry` 闭包在项目切换时沿用旧项目的 `ref`/`repoId`，造成跨项目串用。
  5. 兼容约束：C12 `acceptance-fixes.test.mjs` 锁定 `client.next` 对 `ref=main` 省略 `ref/repoId` 的 body 形状（cardId 与 C08 一致），修复必须保持 main 默认行为不变。
- **最小修复**（`3f1a6e4d`，11 个 Web 产品文件）：`Import.tsx` done 携带确认 selection 的 `repoId/ref`；`client.ts` 导出复用 `parseContinuityHashScope` 的 ref 安全校验 `appendScopeParams`（允许 ref 含 `/`，禁 `://`/空白/控制符/超长）并让 `client.stage` 支持可选 `repoId/ref`；`route-port.ts`、`controller.ts`、`AppShell.tsx` 在同项目内保留 scope、切项目时丢弃旧 scope；`Resume.tsx`、`registry.ts`、`workbench/index.ts`、`ConversationPage.tsx`、`Actions.tsx`、`projects/import.ts` 让任务/Chat/DAG/工作台链接带 scope、任务入口不再写死 main、项目切换重置为默认 main 再按目标绑定核对。
- **修前失败 → 修后通过**：D00 D01 测试在 BASE 修前 TAP 26 项 **7 pass / 19 fail**（顶层 18 中 12 fail，含真实导入旅程父测试下 7 个子测试 RED；去父包装叶子检查共 25 项：7 pass、18 个独立 RED 失败；`evidence/pre/d01-red.tap`）。修复后 **26/26 PASS**（`d01-after-2.tap`，并在最终 SOURCE 34f0885e 的 D00 34/34 中再次通过）。C01/C08/C12/C07 相关回归 43/43、W01 shell 97/97、四包 tsc exit 0、Web npm test 171/171、Web build、C08 浏览器与 C12 staged-install-journey 均通过。

### 3.2 P1 D02：空任务首次接管“任务证据当前已核对”、无法定位 SDK 缺口、无关任务抢占
D02 拆分为 D02A（未匹配材料与通道）→ D02B（人工确认与持久化）→ D02C（证据优先排序）三个最小增量，随后 D04 暴露并修复了 A02 链接与下一轮优先级细节。

**(a) D02A（提交 `a15d3773`）**
- 根因：① 生产 `sources/github.ts` 只把 issue/comment 正文存为 `bodyDigest/bodyLength` 摘要（不传正文摘录），即使上游传 `body`，`delta.ts` `cleanFactValue` 每字符串 600 字符截断会把评论 `8043808827` 第 666 字符处的“仅 W02 SDK 原包摘要测试因缺少原始 0.11.11 tgz 失败”直接截掉；② `reconcile.ts` 在 `unmatched.length=4` 时仍发出 rank-3 `open-workbench` “任务证据当前已核对；执行仍请走既有 claim/dispatch 入口”；③ `UnmatchedCandidate.title` 退化为原始 stableId，无来源摘要/可操作确认通道；④ Host `next.ts` 对陈旧 Snapshot 中的 all-checked 建议仍生成 `ready:true` 卡。
- 修复：`ports.ts`/`read.ts` 增加可选有界 `excerpt`（`smartBodyExcerpt` 先脱敏再保留头部与缺口/失败关键词窗口，硬上限 ≤560 字符 < 600 截断上限，原始全文不越端口，C02 `!body` 断言保持绿）；纯模块 `material-brief.ts` 产出可复用 `brief`（非 opaque `title`、有界 `summary`、内部 `sourceHref`、严格 https github.com `externalUrl`、`possibleTaskIds/possibleTaskKeys` 只读线索不改变 match 分区、`reasonCode`）；通过既有 `Snapshot.suggestions`（不迁移 schema）发 `review-candidates` 建议（`next.ts` 映射为 `kind=unmatched-material`、`ready=false`、`executable=false`、`autoApplicable=false`、具体 `href` 含 `sourceId`）；`all-checked` 仅在 `rankedNext` 为空且 `unmatched=0` 且无来源读取缺口时发出；Store 增加只读 `listObservations/listAppliedDecisions` 支撑增量同步携带未决定材料，Web `Resume` 增加 `resume-unmatched-materials` 区块与只读预览归类入口。
- 修前 → 修后：`D02A/unmatched-evidence.test.mjs` 7 项 **0 pass / 7 fail → 7/7 PASS**；D00 D02 由 6 fail 降为 4 fail（A 组 2 项转绿）；C02/C03/C05/C06/C08/C12 等回归全过。

**(b) D02B（提交 `8edad7db`）**
- 根因：原预览/apply 决策通道不支持 `taskKeys=[]` 的“人工确认材料本身”语义（报 422 `INVALID_INPUT` 或 `includeCandidates` 422），README 未勾选项未作为候选进入审查流，也没有候选标题/说明编辑、改绑历史与无正式任务时的下一项上下文。
- 修复：新增 `candidate-confirmation.ts`（纯投影 `projectCandidateConfirmation`）；opt-in `includeCandidates=true` 预览从受信 `approvedRoots` 工作区盘点提取 README 未完成项（`- [ ]`、`* [ ]`、编号项及 TODO/FIXME/未完成行，排除 `- [x]`，秘密脱敏）为 `readme-item`，稳定 candidateId；`CLASSIFY taskKeys=[]` 表示确认材料本身（不伪造 taskKey、Snapshot.tasks 不增虚构任务），生成 `candidate-requirements` 建议（href 指向 `#/requirements?...&sourceId=...`）并在 Web `RequirementContext` 显示只读候选上下文与正式计划流程说明；`CLASSIFY/INCLUDE/REMAP` 带 taskKeys 仅允许范围内既有任务（跨项目/跨版本/未知目标/未知 sourceId 全部 4xx 且零写入）；改绑追加 `continuity_decisions` append-only 行（最新 `seq` 生效，原历史保留），`previousTaskKeys` 取最近历史；`decisionId` 内容哈希去重保证同决定重复 apply 幂等；apply 复用既有 `POST /continuity/apply` CAS/TTL/绑定/sourceDigest 复核并在同一 Store 短事务落库；`GET /api/v1/continuity/preview` 详情严格校验 session/项目/版本/scope；`RequirementContext` prop 使用 `branchRef`（避开 React 保留 prop `ref` 崩溃）；无 Web localStorage 第二任务库，Cancel 零写库。
- 修前 → 修后：D02B 10 项 **0 pass / 10 fail → 10/10 PASS**（T06 为真实 `registerRoutes`+`serveWeb` HTTP Host、真实 scrypt cookie+CSRF、真实 Chrome 159 两个独立浏览器上下文跨完整 Host HTTP 关闭与 SQLite `openKnown` 重启验证编辑持久化/EXCLUDED 分类/`#/requirements` 跳转，0 pageError、0 外部浏览器请求、0 派发/plan/handoff 非法写入；测试目录的临时截图按 C06 惯例在用例通过后清理，浏览器指标记录在 `d02b-final.tap` TAP 诊断行）。D00 B/C/E 排序项在本节点按约定仍保留 4 fail 交 D02C。

**(c) D02C（提交 `50b4c4ad`）**
- 根因：① `delta.ts` 600 字符盲截断仍影响直接 `makeObs(body)` 的 D00 反例输入；② `Proposal.next` 只有通用 `待核对材料 · <title>` 与固定 `核对任务证据与验收条件` 标签、`#/workbench` 泛化 href，按 sourceId 或 `compareTaskKeys` 字典序排序（A01 排在 W02 前），50 条 `UNMATCHED_NEXT_LIMIT` 截断在证据排序之前执行；③ `next.ts` 直接按 Snapshot.suggestions 原顺序出卡并在有 `listObservations` 时改写标题导致裸/富化卡标题不一致；④ `projectCandidateConfirmation` 丢弃 `base.next` 顺序按 sourceId 重建通用候选，`projectDecisions` 不清理 EXCLUDE 来源的旧 `review-candidates` 导致已排除来源“复活”。
- 修复：`material-brief.ts` 实现通用内容证据分类 `classifyMaterialTextEvidence`/`materialEvidenceFor`（explicit-failure / missing-evidence / completion-claim / partial-work / 线索等正则类，锚点与分句感知窗口提取，先脱敏，`fitMaterialWindow` 保证不丢锚点、不切断 ASCII 标识符），零硬编码 W02/#779/SHA/SDK 文件名；六层全序比较器 `nextEvidenceOrder`/`sortNextSuggestionsByEvidence` 在 reconcile 与 next 间逐字共用（tier0 来源协调/冲突/未知执行 → tier1 显式失败/缺证 → tier2 未验证声明 → tier3 部分/未完成 → tier4 其他候选/待人工线索（含最终调整） → tier5 普通未核对；全字符串元组 codepoint 比较兜底，taskId 只在完全同级平局最后使用）；非正式线索标签明确标“线索未确认关联”；任务级 review-evidence href 指向具体阶段任务路由并附 `sourceId`；`next.ts` 对恢复快照 suggestions 先排序再 `uniqueCards` 保证乱序/重启 cardId 稳定、仅改写遗留 `#/workbench` 泛化 href（保留 C12 cardId 兼容）；`delta.ts` 在 `cleanFactValue` 截断前对长 `body`/`text` 抽取有界证据窗口；`projectCandidateConfirmation` 与 `service.projectDecisions` 保留存活建议顺序/标签/href 并剔除已决定来源引用项。
- 修前 → 修后：D00 D02 在 `8edad7db` 修前为 **4 pass / 4 fail**（B、C reconcile、C next、E），修后 **8/8 PASS**（A 2/2、B 1/1、C 2/2、D 1/1、E 1/1、guardrails 1/1）；D02C 独立测试 **6/6 PASS**；D00 全目录 **34/34 PASS**；在最终 SOURCE `34f0885e` 上实测 D00 34/34、D02C 6/6、合并 **40/40 PASS**，在 7b5ca13f 上 delta+回归合计 **68/68 PASS**。

**(d) D02 关联的后续浏览器/旅程修正**
- D04 A02 暴露：`Resume.tsx` `scopedHref` 在显式 `repoId/ref` 存在时传 `{}` 给 `appendScopeParams`，而 `appendScopeParams` 会先删 base 上既有 `repoId/ref` 再追加参数 → 卡片 DOM href 丢分支 ref，点击后 state GET 用 `ref=main`。修复（`3334aae1`）改为传 `explicit.repoId || linkScope.repoId` 与 `explicit.ref || linkScope.ref`，A02 修前 RED → 修后 10/10 通过。
- D04 run-all 暴露 M 范围普通未分类材料抢首卡：`0f3cc172` 将无任何任务 hint 的未分类材料置于 tier 5 subRank 1（普通任务核对项 subRank 0 之后），带 taskId hint 的候选保留 tier 4，并对 `Scope.taskKey` 聚焦预览在 (tier, subRank) 平局时让聚焦任务项在前；不硬编码 W02，不改 `acceptance-a.mjs` 断言。最终 run-all A **21/21**（含原 `A-W02-FIRST-SUGGESTION-DIRECTLY-LOCATES-CHECK`）PASS。

### 3.3 P2 D03：Linux 路径包含性测试失败
- 根因：`assertWorkspaceContainment`（`apps/tally-host/src/continuity/scope.ts`）直接用平台 `node:path` 的 `isAbsolute/resolve` 处理输入，无统一分隔符约定与 Windows 盘符检查。POSIX 把 `` 当普通文件名字符：`..\..\outside.txt` 解析为工作区内一个字面含反斜杠的文件名（词法 `insideRoot` 误判通过），`C:\Windows` 也被当作根内相对路径。
- 最小修复（`74bc261c`）：仅在 `assertWorkspaceContainment` 内先要求字符串输入，将 U+005C 全部替换为 `/` 得到 `rel`，再拒绝空串、`/` 开头（含规范化后 UNC/扩展路径）、`/^[A-Za-z]:/`（盘符绝对与盘符相对前缀）、`://`、控制字符，然后 `resolve(real, rel)` 并保留原 `insideRoot`（win32 大小写不敏感边界不变）与 `existsSync`+`realpathSync.native` symlink 逃逸拒绝；`PATH_OUT_OF_SCOPE` 422 契约不变。**原测试 `host-scope.test.mjs`（sha256 `1805da62...`，L202–209）与 `inventory.test.mjs` 字节未改**。新增 `tests/v220/nodes/R81/D03/workspace-path.test.mjs`（3 项正反例含真实 symlink/junction）。
- 修前 → 修后：修前 Windows host-scope+inventory **15/15 PASS**，Linux **14/15（1 fail：L207 Missing expected exception）**。修后 Windows host-scope 9/9 + inventory 6/6 = **15/15**，D03 新测试 **3/3**，C01 全目录 **35/35**、C01+D03 **38/38**，提交后复跑 38/38 与 host tsc 0；Linux 新隔离 `/tmp` 目录实跑 **15/15 + 3/3**，本地与远端 5 个关键文件 sha256 完全一致，`$HOME/are-acceptance` mtime 前后不变。最终链 Linux **28/28**（含 C03 evidence-progress 10/10）。

## 4. Windows 与 Linux 验证汇总

### 4.1 Windows 原生（win32 x64，Node v24.21.0）最终链结果

|套件/检查|结果|退出码|证据路径|
|---|---|---|---|
|完整 run-all（run-all.mjs，共享序列，7b5ca13f）|**allPass=true**：seeded A 21/21、B 13/13、JMain 15/15（J01–J15 全过，含 J09 1/1）、extra 4/4|0（`EXIT=0`）|`evidence/run-all/run-all-summary.json`、`evidence/run-all/run-all.stdout.log`|
|local-matrix（local-matrix.mjs）|**44/44 行 PASS**，failRows=[]|0|`evidence/local-matrix/local-matrix-summary.json`、`local-matrix.json`|
|C01–C12 局部合计|**330/330**（逐节点见 5.2）|0|`evidence/local-matrix/logs/local-C01..C12.stdout.log`|
|无预置 A/B/C（unseeded-a-b-c.test.mjs 单次 node --test）|TAP **3/3**；浏览器 A **10/10**、B **11/11**、C **5/5**|0|`evidence/unseeded/*.json`、`evidence/post-fix/d04-postfix-unseeded-a-b-c.stdout.log`|
|delta 测试 + 相关回归 9 文件|D00 d01(26)+d02(8)=34、D02A 7、D02B 10、D02C 6、D03 3、supervisor 2、preview-decision 2、scope/coverage 4 = **68/68 PASS**|0|`evidence/post-fix/d04-postfix-delta-suites-and-regressions.stdout.log`|
|SOURCE 34f0885e 上 D00 全部 / D02C / 合并|D00 **34/34**、D02C **6/6**、合并 **40/40 PASS**|0|`evidence/d05/source-34f0885e-*.tap`、`d00-d02c-postcommit.tap`|
|D03 Windows C01 host-scope+inventory|host-scope 9 + inventory 6 = **15/15 PASS**|0|`evidence/final-verification/d03-win-c01-15.entry.json`、`evidence/post-fix/d04-postfix-d03-win-c01-15.stdout.log`|
|D01 真实浏览器（run-NK6CNa，stage pin 19edb971）|**10/10 用例、70/70 检查**；pageErrors=0、externalRequests=0、浏览器 continuity/apply POST=0、dispatch/claims=0|0|`evidence/browser-guards-summary.json`、`evidence/post-fix/d04-postfix-d01-real-browser.stdout.log`|
|四包 tsc --noEmit / Web npm test / Web build|4 包 exit 0；Web **171/171**；Web 生产构建 exit 0|0|`evidence/local-matrix/logs/tsc-*.log`、`web-npm-*.log`|
|8 个浏览器脚本与 cutover smoke|8/8 浏览器脚本 PASS；cutover smoke 真实 stage 与 --browser 均 PASS|0|`evidence/local-matrix/local-matrix.json`|
|静态与卫生守护|`git diff --check` 区间与工作树 exit 0；`docs/validation/r8.1` diff 空且 sha256sum 219/219；check-trailers exit 0；task-check exit 0（`全绿`，根脚本未定义项按设计跳过）|0|`evidence/d05/d05-git-verify.json`、`evidence/post-fix/d04-reg-r8.1-sha256sums.stdout.log`|

### 4.2 Linux 远端（cc@192.168.100.200，Node v24.24.0）
- 方法：仅用 `git archive <commit> <files>` 流式解包到全新 `mktemp -d /tmp/tally-r81-d04-linux-XXXXXXXX` 目录（最终目录 `/tmp/tally-r81-d04-linux-sPfqYnDZ`），不做网络 clone，**不触碰** `$HOME/are-acceptance` 应用目录（仅执行其 node 二进制，mtime before == after 已验证）。
- 字节一致性：5 个关键输入文件（scope.ts、host-scope.test.mjs、inventory.test.mjs、workspace-path.test.mjs、evidence-progress.test.mjs）远端与本地 commit blob SHA-256 **全部一致**（`sha256Identical=true`）。

|Linux 套件|通过/总数|失败/跳过|远端退出码|
|---|---:|---:|---:|
|`tests/v220/nodes/R81/C01/host-scope.test.mjs`|9/9|0/0|0|
|`tests/v220/nodes/R81/C01/inventory.test.mjs`|6/6|0/0|0|
|`tests/v220/nodes/R81/D03/workspace-path.test.mjs`|3/3|0/0|0|
|`tests/v220/nodes/R81/C03/evidence-progress.test.mjs`|10/10|0/0|0|
|**合计**|28/28|0/0|驱动 exit 0，allPass=true|
- Linux 未执行项（诚实列为 NOT_RUN，不冒充通过）：完整 stage.mjs 安装 + 真实 Chrome 的 A/B/C、D01、run-all 浏览器旅程未在 Linux 跑（Linux 上无本轮完整 Chrome E2E 执行）；D02A/D02B/D02C 三个完整测试文件未在 Linux 作为独立文件运行（各节点经验文件明确记录 Linux NOT_RUN；Linux 上的 C03 evidence-progress 10/10 覆盖了共享 reconcile 核心逻辑的一部分，Windows 上三文件 7/10/6 全过）。对应 results.json 中两条 `NOT_RUN` 记录。

## 5. 完整 run-all、local-matrix、C01–C12 与 delta 统计明细

### 5.1 run-all 完整结果（allPass=true）
- 执行命令：`cd D:/xDev/tally/tally-i780-k3 && node tests/v220/journeys/r81/run-all.mjs --work D:/xDev/_tmp/tally-i780-r81-delta/d04/postfix-runall-7b5ca13f/work --evidence D:/xDev/_tmp/tally-i780-r81-delta/d04/postfix-runall-7b5ca13f/evidence`（HEAD=7b5ca13f38c1880b91b5f1d9edeaaf8ea45c8be7，sourceTree=1346eeb400ac2b018f0ed3153169aa268eef4bf9，stage pin=19edb971cf97627f4c2f876413a8e84e353d4c51e2b81fb43c05cb18138cba6a，866 文件，exit-code.txt 记录 EXIT=0）。
- 汇总：`allPass: true`；seeded A `status=PASS`（PASS 21 / FAIL 0 / ENV_BLOCKED 0 / NOT_RUN 0，passFailSkip 21/0/0）；seeded B `PASS`（13/0/0）；J 主编号 **15/15 PASS**；额外审计行 4/4 PASS（J01-SHELL-IMPORT-ROUTE、J13-DEFAULT-FEEDBACK-RESTART、J13-STORE-WIRED-FEEDBACK、C12-CROSS-USER-ISOLATION）。

|J 编号|状态|pass/fail/skip|来源类别（原始 sourceCategory）|
|---|---|---|---|
|J01|PASS|13/0/0|staged-http + real-local-git + real-browser (UI preview loopback simulated GitHub transport)|
|J02|PASS|2/0/0|real-local-git (dirty temp worktree) + staged-http|
|J03|PASS|3/0/0|模拟传输 (loopback HTTP fake GitHub) + staged Host HTTP + staged SQLite Store|
|J04|PASS|3/0/0|模拟传输 (loopback HTTP fake GitHub) + staged Host HTTP + staged SQLite|
|J05|PASS|3/0/0|staged-http + staged Store + unit-domain (staged business reconcile)|
|J06|PASS|5/0/0|staged-http + staged Store (no special external client; real HTTP receipts)|
|J07|PASS|3/0/0|staged-http + staged Store + loopback canary HTTP server (canary only)|
|J08|PASS|5/0/0|staged-http + real TCP socket drop + staged start.mjs CLI child processes + staged SQLite|
|J09|PASS|1/0/0|real-local-git (真实提交与 git diff 路径) + staged-http|
|J10|PASS|5/0/0|real-browser (Chrome 1280) + staged production Web build + staged Host HTTP|
|J11|PASS|6/0/0|真实 staged start.mjs CLI 子进程 Host + 真实 cli.mjs 子进程 + 真实 mcp.mjs stdio 子进程（JSON-RPC over stdio, HTTP to Host）|
|J12|PASS|2/0/0|staged-http (default next) + staged Store native sqlite & staged schedule/resources modules (real claims leases)|
|J13|PASS|4/0/0|staged-http default registerRoutes feedback routes (real HTTP, session, CSRF) + staged SQLite|
|J14|PASS|9/0/0|real-browser (Chrome 390 & 1280) + staged production Web build from actual stage.mjs + staged Host start.mjs startInstalled + real Host restart on new port|
|J15|PASS|3/0/0|cross-record comparison (A: real-github; B: real-local-git)|
|J01-SHELL-IMPORT-ROUTE（补充）|PASS|1/0/0|real-browser + staged-production|
|J13-DEFAULT-FEEDBACK-RESTART（补充）|PASS|1/0/0|staged-http default registerRoutes feedback routes + real staged Host restart|
|J13-STORE-WIRED-FEEDBACK（补充）|PASS|1/0/0|staged-store-wired feedback service (explicit Store port) on staged modules|
|C12-CROSS-USER-ISOLATION（补充）|PASS|3/0/0|staged-http real scrypt account sessions (alice/bob/eve) + project grants|

- 说明：J 的 `sourceCategory` 原样来自 `journeys-results.json`（其中 J03/J04 等部分旅程按其设计使用 loopback 模拟 GitHub 传输验证分页/限流/force-push/删除分支等，而 J08/J11/J14 等使用真实子进程/CLI/MCP/浏览器/真实 SQLite；J15 为 A/B 跨记录对照）。表中不将模拟传输旅程夸大为真实 GitHub 传输。

### 5.2 local-matrix 44 行与 C01–C12 330/330
|local-matrix id|状态|pass/fail/skip|
|---|---|---|
|tsc-contracts|PASS|1/0/0|
|tsc-business|PASS|1/0/0|
|tsc-host|PASS|1/0/0|
|tsc-web|PASS|1/0/0|
|web-npm-test|PASS|171/0/0|
|web-npm-build|PASS|1/0/0|
|verify-W01|PASS|97/0/0|
|verify-W02|PASS|15/0/0|
|verify-W04|PASS|4/0/0|
|verify-W06|PASS|5/0/0|
|verify-W10|PASS|3/0/0|
|verify-R8-unregistered-contract|PASS|1/0/0|
|verify-C12-unregistered-contract|PASS|1/0/0|
|local-C01|PASS|35/0/0|
|local-C02|PASS|33/0/0|
|local-C03|PASS|35/0/0|
|local-C04|PASS|30/0/0|
|local-C05|PASS|25/0/0|
|local-C06|PASS|30/0/0|
|local-C07|PASS|19/0/0|
|local-C08|PASS|23/0/0|
|local-C09|PASS|20/0/0|
|local-C10|PASS|23/0/0|
|local-C11|PASS|29/0/0|
|local-C12|PASS|28/0/0|
|R8-node-tests|PASS|5/0/0|
|R8-W01-W02-W04-W06-W10-node-sum|PASS|129/0/0|
|reg-A02|PASS|38/0/0|
|reg-A01|PASS|39/0/0|
|reg-H04|PASS|68/0/0|
|reg-K03|PASS|12/0/0|
|reg-M01|PASS|15/0/0|
|reg-business-unit|PASS|196/0/0|
|cutover-smoke-real-stage|PASS|1/0/0|
|cutover-smoke-browser-real-stage|PASS|1/0/0|
|browser-W02-browser|PASS|1/0/0|
|browser-W02-project-create-browser|PASS|1/0/0|
|browser-W02-settings-preferences-browser|PASS|1/0/0|
|browser-W04-browser|PASS|1/0/0|
|browser-W06-browser|PASS|1/0/0|
|browser-W10-browser|PASS|1/0/0|
|browser-R8-browser|PASS|1/0/0|
|browser-R8-production|PASS|1/0/0|
|stage-mjs-final|PASS|1/0/0|
- C01–C12 局部通过合计：**330/330**（C01 35 + C02 33 + C03 35 + C04 30 + C05 25 + C06 30 + C07 19 + C08 23 + C09 20 + C10 23 + C11 29 + C12 28 = 330）。
- `verify-R8-unregistered-contract` 与 `verify-C12-unregistered-contract` 两行状态为 PASS 但 `exitCodes` 为 `[2]`：这是负向契约断言的预期退出码——R8 与 C01–C12 未注册于 `scripts/v220/targets.json`，实测 `verify.mjs --task R8` / `--task C12` 返回退出码 2、`UNKNOWN_TASK`，测试断言该拒绝行为成立即 PASS（不冒充旧注册任务 ID）。local-matrix 44 行 `status` 全为 `PASS` 且每行 `passFailSkip.fail === 0`。

### 5.3 delta 测试与节点统计
- 最终 `delta-suites-and-regressions`（7b5ca13f）**68/68 PASS**（0 fail / 0 skipped / 0 cancelled），构成：`D01 d01` 26 + `D00 D02 反例` 8（当次为 sha256 锁定未跟踪文件，现已原字节提交）+ `D02A` 7 + `D02B` 10 + `D02C` 6 + `D03` 3 + `supervisor-metadata-resilience` 2 + `preview-decision-idempotence` 2 + `scope-priority-and-coverage` 4 = 68。
- 其中纯 delta 节点套件（D00 34 + D02A 7 + D02B 10 + D02C 6 + D03 3）在 D04 pass 1 单独累计运行记录为 **60/60 PASS**；定向组合 `D00/d02-material-gap-priority.test.mjs`（8）+ `D02C/evidence-priority.test.mjs`（6）合计 **14/14 PASS**（`evidence/post-fix/d00-d02c-target-14.entry.json`）。TAP 计数口径说明：D00 目录两文件合并 TAP 计数 `# tests 34`（D01 文件含父测试与子测试共 26 条 TAP 记录 + D02 文件 8 条），D02C 文件 TAP 计数 `# tests 6`，合并后 `# tests 40`；顶层测试数与子测试展开后的 TAP 计数口径不同，本报告统一以各原始 TAP 日志末尾 `# tests / # pass` 汇总值为准并标明文件构成。

## 6. A/B/C 浏览器交接旅程与真实 vs 模拟来源

### 6.1 无预置 A/B/C（D04，fresh isolated DB + 真实 stage.mjs OUT pin 19edb971 + 真实 staged start.mjs Host + 真实 Chrome + 真实 SQLite）

#### 场景 A：真实 GitHub 材料首次接管（10/10 PASS，run dir `d04-a-flWFqh`，zh 1280 + en 390）
- 预置边界：仅做正常仓库登记与 approved_roots 工作区别名登记（验收允许的正常项目/仓库登记），再经正常 HTTP 创建项目/版本、Web Import 绑定带斜杠分支；**不预置任务图（planEvents=0）、不预置 taskKey-Issue 映射、不预置 W02 优先级、不预置预期结论**；`provide` 不含 `workflows`、不含 `continuityEvidence`；`verifyEngineering` 为计数抛错守护（`aVerifyEngCalls=0`，证明零工程验证派发/零模型执行）。
- 输入材料锚点：分支 `task/tally-i779-r8-web-element-adoption` 现场头 `eb927157f02a098b7281db537686a9ba7b5769fc`（tree b8661bdbb08e9394187d4a6c3a4d0857c9b8d275），main 头 `52e99678ed3decef8ea6cee3f49da9beaa8549a3`（分支与 main 内容不同），分支自证据提交后未移动；Host 不修改本地 checkout HEAD（`localCheckoutHeadUnchangedByHost=true`）。
- GitHub 传输：Host 注入 `createFetchTransport`（baseUrl `https://api.github.com`，gh token 仅在内存不落盘）真实 GET-only 传输，记录 **91 次请求，非 GET 0 次，非 2xx 0 次**（HTTP 200×91），全部 host=`api.github.com`，路径 100% 在 `/repos/kaicreator-mm/tally/` 下（branch ref 14、commits 52、issue #779 13、issue comments 12），URL userinfo=0、token query=0。A 内 GitHub 模拟传输使用 = 无（Host GitHub 端口直接是真实传输）。
- 用例结果：A01 Web 导入预览取消不绑定再确认且斜杠 ref 全程保留（中文 1280）PASS；A02 真实 GitHub 材料同步零任务首项直达 W02 SDK 缺口与来源、历史声明不判 VERIFIED PASS（修前 RED 点）；A03 无正式任务在 Web 手工编辑→取消（零 apply）→确认候选持久化、Snapshot 不伪造任务、可进需求上下文 PASS；A04 加入排序靠前无关任务反例后首项仍为 SDK 缺口不被抢占且不预置 DAG PASS；A05 追加真实 W02 隔离复验回执后证据与快照演进、原快照/原回执/来源全保留（`GET /continuity/apply?requestId` 原样可查）PASS；A06 重复同步与同 requestId 回放幂等、异文 409、无新增重复稳定来源行或外部动作 PASS；A07 单次网络失败注入后错误框→Retry 恢复原分支同步 PASS；A08 Host 停止重开与浏览器刷新后 Snapshot/next/历史完全一致 PASS；A09 项目切换无串用且 390 英文从链接导入斜杠分支刷新保持 ref PASS；A10 零 JS 异常、零外部浏览器直连、Host 零派发、零预置 DAG 守护 PASS。
- W02 隔离复验与 DB 终态：隔离检出 R8 源码 `468e0eca`（tree `aed4b5fd...`）放入原包实跑 `settings.test.mjs` **3/3 PASS**（原包 sha256 前后均为 `5ea2a438...`）。终态 DB：Snapshot 修订 1..8 共 8 个全部保留，`decisionCount=1`，`planEvents=0`、`attempts=0`、`dispatches=0`、`claims=0`、`handoffs=0`。浏览器 guard：pageErrors=0、外部浏览器请求=0（仅 1 次 A07 主动注入的 loopback 故障），本地测试库内人工确认/回执 apply POST 共 10 次（本地 Snapshot 演进，非远端写），dispatch/claims 非 GET 请求 = 0。

#### 场景 B：无 ADS 项目 Web 候选确认、正式计划生成、外部交接与回执闭环（11/11 PASS，run dir `d04-b-JHgAP6`）
- 输入与预置边界：全新临时 git 目录（路径及受跟踪内容无 Tally 标识），无 `.dev-standard`/ADS、无 git remote、无 Issue 来源；含 2 个已完成特性（`- [x]` 真实测试通过）、1 个部分特性与 1 个未完成要求（`- [ ]` README 候选）与基础测试。**不预置 DAG、不预置 workflows 测试端口、不预置证据台账**（B 用 Host 内建 projectWorkflows 组合端口；`continuityEvidence` 仅作官方 verifier 台账只读端口）。
- 11 个浏览器步骤：B01 无预置前置检查 PASS；B02 Web 导入盘点区分完成与未完成候选、取消再确认 PASS；B03 Web 编辑确认候选持久化、不伪造正式任务、点击进入需求上下文 PASS；B04 正常 `#/requirements` Web 表单 → Generate draft → 独立 reviewer Chrome 审核/批准/冻结形成正式计划（`plan_events` seq 1..4，纯 HTTP planner 端点、零 SQL 预置）PASS；B05 经任务页正常入口导出交接提示词，仅 `exported:true`，未 sent/未 dispatched，1280 与 390 均验证 PASS；B06 外部纯文本声明“全部完成”不判 VERIFIED、预览不自动生效（英文 Web）PASS；B07 第二隔离 clone 目录真实 Commit+部分测试经 Web 提交回执得 `PARTIAL`（`PARTIAL_CURRENT_VERIFIER_PASS`）PASS；B08 真实回归测试失败（`node --test` 子进程 exit 1）回执覆盖通过为 `IMPLEMENTED`（`RECEIPT_FAILURE_OVERRIDES`），阻断 VERIFIED PASS；B09 修复后真实全量测试 exit 0 回执得 `VERIFIED/CURRENT` 且下一项推荐变化 PASS；B10 重复幂等与 Host 重启恢复全部快照历史决策与交接可追踪 PASS；B11 全程零真实模型、零工程验证派发、零外部浏览器请求守护 PASS。
- 终态证据：Snapshot 修订 `[1,2,3,4,5,6]`（previous 链 1→2→3→4→5 完整）、`planEventCount=4`、`decisionCount=1`、`handoffCount=1`（本地导出的 handoffId），`attempts=0`、`dispatches=0`、`claims=0`、`verifyEngCalls=0`；外部第二 clone 干净；验证台账证据全部来自真实 `node --test` 子进程 TAP（3 次真实 verifier 运行，TAP 日志归档 `evidence/unseeded/b-verifier-tap-logs/`）。seeded B（run-all 内 13/13）同样用真实临时 Git + 真实 TAP 子进程（`acceptance-b-runs/` 全部原始 TAP 日志归档），`simulatedTransport.used=false`、`realGitHub.used=false`。

#### 场景 C：ChatGPT 纯文本粘贴、人工候选确认与安全下一项导出（5/5 PASS，run dir `d04-c-DgqL4r`）
- 输入：向真实 Web `ContinuityReceipt` 粘贴非 JSON 的 ChatGPT 风格纯文本（声称列表/分页/搜索已完成、自述导出未实现、只跑了列表测试、含真实临时 commit SHA，并嵌入 shell `touch` 标记文件命令与 loopback HTTP canary URL）。这是纯文本输入模拟外部模型回复，**未调用任何模型**；C 内真实 GitHub 调用 = 0。
- 用例结果：C01 普通 Web 导入本地仓库且 README 未完成导出项列为候选 PASS；C02 粘贴文本进入待核查/未验证（`PENDING_CLASSIFICATION` / `PENDING_VERIFICATION` 线索，verifierProof=false），不通过不判 VERIFIED PASS；C03 手工编辑标题并确认未关联候选（`CLASSIFY taskKeys=[]`），持久化后旧通用 `review-pending` 待办卡消除（修前 RED 点，由 `3334aae1` 修复），给出具体 `candidate-requirements` 下一项上下文且可点进 `RequirementContext` PASS；C04 经正常 planner 任务与 Web `generate_handoff` 导出下一项交接提示词，且文本中的 shell/URL 命令全程不执行不访问 PASS；C05 零 JS 异常、零外部浏览器请求、零派发且文本命令金丝雀零命中 PASS。
- 安全与 DB 终态：loopback canary 最终 hits=0、marker 文件存在=undefined、仓库 HEAD 不变（`repoHeadUnchanged=true`）、`verifyEngCalls=0`；DB 仅 1 个 Snapshot（tasks=0）、1 条人工 decision，`attempts=0`、`dispatches=0`、`claims=0`。

### 6.2 真实 vs 模拟来源总表（不混淆）

|来源类别|用于哪些验证|具体形态与计数/边界|
|---|---|---|
|真实 GitHub（只读直连）|预置 A（run-all `acceptance-a`）、无预置 A（D04）|Host 内 `createFetchTransport` 直连 `https://api.github.com`，仅 GET：预置 A 338 次 GET（200×338，非 repo 路径 0）；无预置 A 91 次 GET（200×91，nonGet=0，non2xx=0）。URL 无凭据参数。|
|真实临时 Git / 真实本地 checkout（real-local-git）|预置 B、无预置 B/C、D01 浏览器、J01/J02/J08/J09 等|真实 `git init`/commit/分支/独立第二 clone；B 的外部提交（partial、regression、fix）均为真实 git 对象，进度与验证回执来自真实 `node --test` 子进程 TAP，不手写 PASS 回执。|
|真实浏览器与真实 Host/SQLite|run-all J 浏览器项、预置 A 浏览器、D01 浏览器、D02B T06、无预置 A/B/C|真实 `stage.mjs` OUT（pin 19edb971，866 文件）+ staged `start.mjs` `startInstalled` + 真实 Chrome 159 + 真实 SQLite Store（含跨重启 `openKnown`）。|
|模拟/受控传输（loopback HTTP fake GitHub 或注入 transport）|J03/J04 等按 `sourceCategory` 标注的旅程、D01 浏览器 UI preview 的 GitHub transport、D00/D02A/D02B 部分单测的 `serveGithubHttp` loopback 服务|明确属于模拟传输：例如 D01 浏览器 UI preview 使用 loopback-only GitHub transport（种子 preview 为 `github:false` 仅本地 git），不将其声称为真实 GitHub；D00 反例本身使用合成 scope + 真实材料文本静态夹具，测试期间网络调用为 0。|
|静态真实材料 + 合成夹具（fixture）|D00 `d02-material-gap-priority` / `d01-import-scope-routing`、D02A/C 部分测试|正文/提交元数据取自真实公开 GitHub #779、评论 8043808827（W02 SDK 提及在 char 666）、R8 源码提交 `468e0eca` 与证据提交 `eb927157`（D00 时用 gh 只读拉取一次存为静态数据，测试时 `networkUsedDuringTests=false`），scope/task 行为用 C03 `makeObs/spec` 合成。|
|外部文本粘贴模拟（无模型调用）|无预置 C（以及 B06 纯文本声明）|人工粘贴的纯文本声称/ChatGPT 格式文本，仅作输入数据；真实模型调用恒为 0。|

## 7. SDK 原包 SHA-256 与实际打包核验
- 锁定 SDK：`@kaicreator/domain-harness@0.11.11`，npm lock `integrity`：`sha512-mr+zV53uoW/1//2s9bC000YUph9nHrrsZ1wQsHK+0OJ6LRtISC3IFbb13LZOdPQ0Y7Sw9GS5k8lkCT/+ThOX9w==`。
- **vendored SDK 原包（内层 tgz）SHA-256**：`5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3`（文件名 `kaicreator-domain-harness-0.11.11.tgz`，实测大小 1,412,226 字节）。D05 直接在磁盘上对该 tgz 文件执行 `sha256sum` 复核，结果为 `5ea2a438...`，与 `sdk-digest.mjs` `PINNED.core`、W02 `settings.test.mjs` 断言及 `acceptance-a` 隔离 clone 放入原包前后的 `shaBefore`/`shaAfter` 完全一致。
- 外层发行包与内层原包摘要区分：`scripts/v220/sdk-digest.mjs` 另钉 `PINNED.archive` = `c3607b166123ffd32afa25377b418a3af0c77978e98b5f936760ec72a6bf0e81`（1,521,910 字节的外层发行压缩包），与内层 vendored core tgz 的 `5ea2a438...` 不是同一文件，报告两者以免混淆。
- W02 原包隔离复验：在新隔离 detached checkout `468e0ecafc231b1ffad8394626d525250949fdb8`（tree `aed4b5fd9d3db08c8a48b59ef537df94ce6efa91`）放入原包，前后核对 sha256 均为 `5ea2a438...`、lockfile 与 R8 一致，运行未修改的 `node --test tests/v220/nodes/W02/settings.test.mjs` **3 pass / 0 fail / 0 skipped**（日志 `evidence/run-all/w02-isolated-settings.log`、`evidence/unseeded/w02-isolated-verifier.tap.log`）。该单项回执仅证明 W02 SDK 检查缺口已满足，不据此推断 R8 整体验收或重写 Web。
- 按禁令，本证据目录**不包含任何 `.tgz`、`.sqlite`/DB 文件、`node_modules` 或私有环境文件**；原包以精确 SHA-256 与可重算来源引用。

## 8. 远端业务写入与交付写入边界
- **远端业务写入 = 无**：Tally Host 对 GitHub 的全部接管请求均为 `GET`（无 POST/PATCH/PUT/DELETE 到 GitHub），URL 不含 token；没有创建/修改远端 Issue、PR、Review、Release、Label、Branch，也没有触发远端 workflow 或任务派发。DB 中 `attempts`、`dispatch_requests`/`dispatches`、`claims` 在 A/B/C 终态均为 0（B 唯一的 `handoffs=1` 是本地 `POST /continuity/handoff` 生成的提示词导出记录，`sent/accepted/executed/dispatched` 均 false，未发送到任何外部执行器）。
- **浏览器非 GET 去向**：仅发往本机 loopback 的临时测试 Host（`127.0.0.1`）：登录 `/api/v1/session`、只读 RPC（inventory/preview/next）、正常 `bindProject` 绑定、测试要求的人工确认/回执 `apply`（写临时测试 SQLite Snapshot，D01 浏览器 apply POST 为 0，A/B/C 分别为 10/7/1 次本地测试库 apply）、B/C 正常 planner 草案生成 `/api/v1/plan`（走内建 planner，非模型/非外部派发，`verifyEngCalls=0`）与 `handoff` 导出。四个最终浏览器会话的 `externalBrowserRequests` 全为 **0**、JS `pageErrors` 全为 **0**、`/dispatch`/`/claims`/`/attempts` 非 GET 请求全为 **0**。上述汇总在 `evidence/browser-guards-summary.json`（只保留 method+精确 path 计数，不含任何请求 body/cookie/token）。
- **属于交付的 GitHub 写入**：仅向任务分支 `task/tally-v220-r81-continuity` 执行普通 `git push`（fast-forward、无强推、无 amend）推送源码/测试提交与证据提交；D05 未发任何 Issue 评论或回执，无 PR、无合并、无发布、无部署。

## 9. 历史失败与中间失败完整记录（不隐藏，且不作为最终结果）

共 19 组历史失败/非最终迭代记录在 `results.json` 的 `historicalFailures` 数组（含完整 11 字段 + `phase`、`rootCause`、`fixOrResolution`、`resolvedByCommits`、`reverifyEvidencePaths`）。下表逐组列明现象与证据（原始 RED/失败日志字节原样归档）：

|编号|阶段/类型|目标提交/位置|修前或中间失败现象（含退出码）|根因（摘要）|修复/处置|最终复验证据|
|---|---|---|---|---|---|---|
|`HIST-D00-D01-PREFIX-RED`|PRE_FIX_RED（PRODUCT_FIX）|`4cabf9fda82335a6975c26412619b8d4f9ddc430`|{"commandExitCode":1,"tap":{"tests":26,"pass":7,"fail":19},"breakdown":"6 top-level pass controls + 1 journey precondition pass = 7 pass; 12 top-level failed (11 standalone RED + journey parent wrapper) with 7 journey subtests RED -> 18 distinct leaf RED checks, 7 pass","failingSeams":["Import.tsx done callback","registry import done URL","projects Continue Resume scope & state requests","workbench scope/anchor and navigation URL","task entry hardcoded main + task link drops scope","Chat scope","DAG context","registry URL initialization & stale scope closures","project switch cross-use in pure import & Resume"]}（exitCodes=[1]）|Import done returned only (projectId, versionId); registry rebuilt URL without repoId/ref; route-port/controller/AppShell rewrites only modeled opaque projectId/versionId (opaque() rejects "/"); task detail registry hardcoded ref:"main"; Chat/ConversationPage/Resume links/client.stage omitted scope; project switch closures carried stale repoId/ref.|Minimal 11 product files in D01 (Import done passes scope, appendScopeParams/parseContinuityHashScope ref-safe validation, route-port/controller/AppShell preserve scope within same project, task/Chat/DAG links scoped, project switch resets/revalidates repoId/r…（commits=3f1a6e4d）|`evidence/post-fix/d01-after-2.tap`<br>`evidence/d05/source-34f0885e-d00-all.tap`|
|`HIST-D00-D02-PREFIX-RED`|PRE_FIX_RED（PRODUCT_FIX）|`4cabf9fda82335a6975c26412619b8d4f9ddc430`|{"exitCode":1,"tap":{"tests":8,"pass":2,"fail":6},"failingCases":"A_reconcile, A_nextService, B (W02 SDK gap not specific / generic review), C_reconcile (A01 first), C_nextService (A01 card first), E_otherProjectFailureMaterial; D shuffle and guardrails passed on baseline","observedA":"tasks=[], taskIndex=[]: 4 observations all in scope (skippedSources=[]), proposal.unmatched.length=4, matches=[], conflicts=0; proposal.next=[{action:\"open-workbench\",label:\"任务证据当前已核对；执行仍请走既有 claim/dispatch 入口\",href:\"#/workbench\"}]; candidates=4 sorted by sourceId (comment candidate title is raw stableId github:comment:...:8043808827); gaps=[\"ADS_NOT_PRESENT\"]"}（exitCodes=[1]）|reconcile.ts rankedNext emitted rank-3 open-workbench "任务证据当前已核对" even when unmatched.length=4; unmatched sorted by sourceId and generic per-task review sorted alphabetically by compareTaskKeys (A01 before W02); github facts omitted excerpt/body text and delta.ts truncated strings at 600 chars (comment W02 at char 666 cut off); next.ts uniqueCards preserved …|Fixed across D02A (bounded excerpt + material briefs + review-candidates channel + all-checked guard) and D02C (generic content classification + six-tier nextEvidenceOrder shared comparator + source-excerpt windows in delta.ts/next.ts/candidate confirmation), …（commits=a15d3773,50b4c4ad）|`evidence/post-fix/d02c-final-d00-d02-target.tap`<br>`evidence/d05/source-34f0885e-d00-all.tap`|
|`HIST-D00-COMBINED-PREFIX-RED`|PRE_FIX_RED（PRODUCT_FIX）|`4cabf9fda82335a6975c26412619b8d4f9ddc430`|{"exitCode":1,"tap":{"tests":34,"pass":9,"fail":25},"baselineRelatedRegressionsControl":{"exitCode":0,"tests":37,"pass":37,"fail":0,"log":"evidence/pre/baseline-related-regression.tap"}}（exitCodes=[1]）|Same D01 routing scope loss and D02 unmatched/material priority root causes as HIST-D00-D01 and HIST-D00-D02.|D01 + D02A/B/C fixes; final D00 all = 34/34 PASS on SOURCE 34f0885e.（commits=3f1a6e4d,a15d3773,8edad7db,50b4c4ad）|`evidence/d05/source-34f0885e-d00-all.tap`|
|`HIST-D00-D03-LINUX-PREFIX-RED`|PRE_FIX_RED（PRODUCT_FIX）|`4cabf9fda82335a6975c26412619b8d4f9ddc430`|{"exitCode":1,"tap":{"tests":15,"pass":14,"fail":1},"failingTest":"assertWorkspaceContainment blocks traversal outside the verified workspace root (Missing expected exception.)","supplementalProbe":{"../outside.txt":"THROW PATH_OUT_OF_SCOPE","..\\..\\outside.txt":"NO_THROW (POSIX literal backslash filename)","C:\\Windows":"NO_THROW (POSIX isAbsolute=false)"}}（exitCodes=[1]）|assertWorkspaceContainment used platform node:path isAbsolute/resolve on raw input without backslash canonicalization or Windows drive-prefix check; on POSIX backslash is an ordinary character.|D03 scope.ts canonicalizes U+005C to "/" before lexical checks/resolve and refuses /^[A-Za-z]:/ prefixes; original host-scope.test.mjs sha256 1805da62... unchanged.（commits=74bc261c）|`evidence/post-fix/d03-fix-linux-combined.tap`<br>`evidence/linux/linux-summary.json`|
|`HIST-D02A-PREFIX-RED-7OF7`|PRE_FIX_RED（PRODUCT_FIX）|`74bc261cb84debd1c3a768ba438f31d7b0f32470`|{"exitCode":1,"tapSummary":{"tests":7,"pass":0,"fail":7},"cases":{"D02A-T01":"FAIL: 0 tasks + 4 unmatched emitted open-workbench 任务证据当前已核对","D02A-T02":"FAIL: comment UnmatchedCandidate.title was raw stableId github:comment:...:8043808827; no brief fields","D02A-T03":"FAIL: github.ts comment/issue facts had no excerpt field (upstream port dropped body to digest/length only)","D02A-T04":"FAIL: tasks all unmatched next had no review-candidates actionable material suggestion channel","D02A-T05":"FAIL: VERIFIED task + 2 unmatched stray materials had no candidate briefs / actionable channel","D02A-T06":"FAIL: stale Snapshot with open-workbench 任务证据当前已核对 and partial coverage produced all-checked ca…（完整见 results.json）（exitCodes=[1]）|Empty tasks + 4 unmatched produced open-workbench all-checked card; candidate title was raw stableId without brief fields; github port dropped body excerpt; next had no review-candidates actionable channel; stale partial-coverage Snapshot produced all-checked.|D02A implementation in commit a15d3773.（commits=a15d3773）|`evidence/post-fix/d02a-final-precommit.tap`|
|`HIST-D02B-PREFIX-RED-10OF10`|PRE_FIX_RED（PRODUCT_FIX）|`a15d377300d857ff3d5e12aa0d9f32d523d86060`|{"exitCode":1,"tapSummary":{"tests":10,"pass":0,"fail":10,"skipped":0},"redFailureReasons":{"D02B-T01":"'INVALID_INPUT'","D02B-T02":"'unchecked - [ ] item extracted: '","D02B-T03":"'INVALID_INPUT'","D02B-T04":"'INVALID_INPUT'","D02B-T05":"'INVALID_INPUT'","D02B-T06":"'inventory candidate found for 浏览器候选甲'","D02B-T07":"'INVALID_INPUT'","D02B-T08":"'INVALID_INPUT'","D02B-T09":"'INVALID_INPUT'","D02B-T10":"{\"error\":{\"code\":\"INVALID_INPUT\",\"traceId\":\"324cd5b8-0b78-43b8-9829-220fa27e917a\",\"retryable\":false,\"actions\":[],\"path\":\"includeCandidates\"}}\n\n422 !== 200\n\n  code: 'ERR_ASSERTION'"}}（exitCodes=[1]）|PreviewDecision path rejected unlinked CLASSIFY taskKeys=[] (422 INVALID_INPUT / path includeCandidates 422), unchecked README items not extracted as candidates, inventory preview candidates not in review set, candidate edit/diff/candidate-requirements context absent.|D02B implementation in commit 8edad7db (candidate-confirmation.ts, opt-in includeCandidates, readme-item extraction, preview detail, projectCandidateConfirmation, RequirementContext).（commits=8edad7db）|`evidence/post-fix/d02b-final.tap`|
|`HIST-D02C-PREFIX-RED-4OF8`|PRE_FIX_RED（PRODUCT_FIX）|`8edad7dbbffcd3717283c1894714d5473dbe4ebe`|{"exitCode":1,"summary":{"tests":8,"pass":4,"fail":4},"failing":["D02-B explicit W02 SDK gap first","D02-C unrelated A01 displacement reconcile","D02-C next card displacement","D02-E failure material priority"],"passing":["D02-A reconcile","D02-A next service","D02-D shuffle","D02 guardrails"]}（exitCodes=[1]）|Blind 600-char truncation in Host delta.ts cleanFactValue: D00 makeObs passes raw comment body (737 chars) with W02 SDK gap at char 666+, so changeSummary facts.body loses the explicit failure window before reconcile/next ever see it (unlike production github.ts which adds facts.excerpt via D02A). \| reconcile.ts suggestion builder emitted only generic title…|D02C implementation in commit 50b4c4ad (materialEvidenceFor classification, six-tier nextEvidenceOrder shared comparator, delta.ts smart excerpt window, next.ts deterministic sort, candidate-confirmation order preservation).（commits=50b4c4ad）|`evidence/post-fix/d02c-final-d00-d02-target.tap`<br>`evidence/d05/source-34f0885e-d00-all.tap`|
|`HIST-D02B-INTERMEDIATE-ITERATIONS`|INTERMEDIATE_DEV_ITERATION（PRODUCT_FIX）|`8edad7db (pre-commit working tree)`|["candidate-confirmation.ts imported type UnmatchedCandidate from reconcile.ts which pulled experience/recheck/teams into Web noUnusedLocals program; replaced with local structural UnmatchedCandidateBrief type -> web tsc exit 0.","projectCandidateConfirmation sourceDigest/previewId initially omitted expectedRevision/anchor core so repeated identical decision preview after apply collided with prior previewId in putPreviewIfAbsent (stale staged body -> 409 REVISION_CONFLICT); added expectedRevision + anchor fields to sourceDigest hash (mirroring C05 finalizeProjectedView).","previousTaskKeys now computed from second-to-latest applied decision row per source (or base matches when only one prior…（完整见 results.json）（exitCodes=[1]）|1) cross-layer type import pulled server modules into web noUnusedLocals tsc; 2) previewId hash omitted expectedRevision/anchor -> putPreviewIfAbsent collision -> 409 REVISION_CONFLICT on fresh preview after apply; 3) previousTaskKeys history selection needed second-to-latest row; 4) T06 harness omitted loopback githubTransport on registerRoutes -> default e…|All 5 fixed in code/test harness before commit 8edad7db (structural local type, expectedRevision+anchor in sourceDigest, second-to-latest previousTaskKeys, wired loopback serveGithubHttp transport in T06, renamed prop branchRef).（commits=8edad7db）|`evidence/post-fix/d02b-final.tap`|
|`HIST-D01-INTERMEDIATE-JSX-RESUME`|INTERMEDIATE_DEV_ITERATION（PRODUCT_FIX）|`D01 pre-commit working tree on 4cabf9f`|{"failure":"esbuild JSX error in Resume.tsx:775 — replacement of running DataTable rowKey block accidentally closed resume-running section before its two <p> hints"}（exitCodes=[1]）|Manual edit bracket/JSX block closure mistake during first edit pass (product edit typo, caught immediately by build).|Restored exact original <p> hints inside section and re-applied only rowKey scope args; final committed Resume.tsx is the corrected version.（commits=3f1a6e4d）|`evidence/post-fix/d01-after-2.tap`|
|`HIST-D01-BROWSER-HARNESS-RUNS-1-4`|BROWSER_HARNESS_SCRIPT_ITERATION（TEST_SCRIPT_FIX）|`D01 pre-commit product tree (stage pin d`|{"run1":"pyExit != 0: gevent handler called r.request on Request object -> listener cross-greenlet error; fixed to post_json(r) with guarded listeners","run2":"pyExit = 2: wait_for_function arg must be keyword arg=; fixed positional args","run3":"pyExit = 2: Response object has no attribute method; fixed to r.request.method","run4":{"runDir":"run-BZ93DW","totals":{"cases":10,"pass":8,"fail":2,"checks":57,"checksPass":57,"checksFail":0},"failures":["T08 script clicked Task chat from workbench DAG where chat button is absent -> script clicks scoped DAG node into task detail first","T09 test expected C08 headMoved chip label but C08 chip requires anchor.baseSha truthy (initial Snapshot baseSha …（完整见 results.json）（exitCodes=[1,2]）|External test driver Python/Playwright API misuse and flow/label assumptions; product files unchanged across runs 1-4 (identical stage pin da5d1d7058137daf...).|Test script fixes only; run 5 (run-lPbPUn) reached 10/10 70/70; appendScopeParams polish -> run 6 (run-ZBtbZ7) 10/10 70/70; final chain run run-NK6CNa also 10/10 70/70.（commits=脚本侧修正）|`evidence/post-fix/d01-real-browser-final.log`<br>`evidence/browser-guards-summary.json`|
|`HIST-D04-HARNESS-ATTEMPTS-1-3-AND-NONGIT-BASELINE`|HARNESS_SCRIPT_ITERATION（TEST_SCRIPT_FIX）|`50b4c4ad2177fe78648d2f4b01294f9611d17bdd`|{"attempt1":"A controller.stop() ran before browser without restart on same DB -> browser ERR_CONNECTION_REFUSED (non-product; controller fixed to keep Host running)","run2":{"tapFile":"d04-red-pre-fix.tap","issues":"A05 r8Tree key typo, A06 asserted append-only continuity_observations COUNT(*) instead of distinct stable_id/current projection, A04 checked c[body].state on thread view instead of chat_checkpoint/chat_outbox and missed projectMode, B missingGoal form hidden until project row opened + handoffId key cascade, C SimpleHttp resp.get instead of resp.headers.get"},"run3":"d04-clean-red-pre-fix.tap on unmodified product: harness items fixed; additionally falsified hypothesis registry.t…（完整见 results.json）（exitCodes=[1]）|External test driver assertions/setup mistakes plus plain non-git directory used for a git-clone comparison; product tracked diff before authoritative Run 4 RED was verified empty (productTrackedDiffBeforeRed="").|Harness scripts corrected (no product edit for B04 falsified hypothesis); baseline run repeated on real detached git checkout.（commits=44ec8ef8）|`evidence/pre/d04-final-red-pre-fix.tap`<br>`evidence/post-fix/d04-postfix-unseeded-a-b-c.stdout.log`|
|`HIST-D04-CLEAN-PREFIX-RED-ON-50B4C4AD`|PRE_FIX_RED（PRODUCT_FIX）|`50b4c4ad2177fe78648d2f4b01294f9611d17bdd`|{"nodeExitCode":1,"A":{"browserTotals":{"total":10,"pass":9,"fail":1},"failedCase":"A02_真实GitHub材料同步零任务首项直达W02-SDK缺口及来源且历史声明不判VERIFIED","error":"link click lost scope (card href had ref/repoId) hrefBefore=#/workbench?projectId=9233f15f-d839-4325-b484-f837e07b6d76&versionId=c3d026a3-23e5-4ef2-9263-4008f455bb58&sourceId=github%3Acomment%3Akaicreator-mm%2Ftally%3A8043808827 hashAfter=#/workbench?projectId=9233f15f-d839-4325-b484-f837e07b6d76&versionId=c3d026a3-23e5-4ef2-9263-4008f455bb58&sourceId=github%3Acomment%3Akaicreator-mm%2Ftally%3A8043808827","bugId":"D04-BUG-A"},"B":{"browserTotals":{"total":11,"pass":11,"fail":0},"overallPass":true,"note":"Scenario B passed 11/11 pre-fix (real planner…（完整见 results.json）（exitCodes=[1]）|D04-BUG-A: Resume.tsx scopedHref spread {} for repoId/ref when explicit.repoId/ref truthy, then appendScopeParams unconditionally removed existing base repoId/ref and appended nothing -> specific material card DOM href lost ref/repoId and subsequent state GET used ref=main. D04-BUG-C: receipt preview staged kind="receipt" candidateMode undefined -> service.a…|Minimal 2 product files (+7/-4 lines total) in 3334aae1: Resume.tsx passes scopedRepoId/scopedRef (explicit.repoId \|\| linkScope.repoId) to appendScopeParams; service.ts candidateDecisionProjection extends to (staged.kind === "receipt" && merged.length > 0) k…（commits=3334aae1,44ec8ef8）|`evidence/post-fix/d04-A-post-fix-green2.tap`<br>`evidence/post-fix/d04-postfix-unseeded-a-b-c.stdout.log`<br>`evidence/unseeded/A-summary.json`|
|`HIST-D04-POSTFIX-A02-BROWSER-TIMING-ITERATIONS`|BROWSER_TEST_TIMING_ITERATION（TEST_SCRIPT_FIX）|`3334aae1 pre-commit (stage pin 75e5b41d.`|[{"log":"d04-A-post-fix-green.tap","result":"A02 failed (A 9/10)"},{"log":"d04-post-fix-green-run1.tap","result":"A02 error: \"primary next action reconcile-sources\" (mount autoLoad UNINITIALIZED next card still rendered while refresh in flight; SQLite Snapshot r1 suggestions[0] already review-candidates)","tap":{"tests":3,"pass":2,"fail":1}},{"log":"d04-post-fix-green-run2.tap","result":"A02 error: \"Timeout 60000ms exceeded while waiting for event response\"","tap":{"tests":3,"pass":2,"fail":1}}]（exitCodes=[1,1,1]）|Test-side DOM/wait race during initial mount autoLoad refresh and response wait predicate (not a product data regression: persisted Snapshot r1 suggestion[0] was already review-candidates).|Test fixed to wait for current cards and use deterministic HTTP next anchor assertion; subsequent runs d04-A-post-fix-green2.tap and all full A/B/C runs pass A 10/10.（commits=44ec8ef8）|`evidence/post-fix/d04-A-post-fix-green2.tap`<br>`evidence/unseeded/A-summary.json`|
|`HIST-D04-PASS1-REG-H04-BOUNDARY`|CUMULATIVE_REGRESSION_FAIL（PRODUCT_FIX）|`44ec8ef85bbe7f1eaa1ed717827cd480008bd0c8`|{"localMatrixPassRows":43,"totalRows":44,"failingRow":{"id":"reg-H04","pass":67,"fail":1},"standalonePreFix":{"exitCode":1,"tests":6,"pass":5,"fail":1}}（exitCodes=[1]）|Layering regression introduced by D02A commit a15d3773 (unchanged through 50b4c4ad): apps/tally-host/src/adapters/github/read.ts imported smartBodyExcerpt from packages/tally-engineering-business/src/continuity/material-brief.ts, violating H04 mayImport allowlist for adapters (own files, src/ports, src/storage, public contracts, node:crypto, DH only). D02A/B…|New adapter-local zero-import file apps/tally-host/src/adapters/github/body-excerpt.ts with identical smartBodyExcerpt logic (verified byte-identical parity on R8 bodies/secrets/windows 300/520/560); read.ts import changed to ./body-excerpt.ts; material-brief.…（commits=4e702866）|`evidence/post-fix/d04-h04fix-tests.tap`<br>`evidence/local-matrix/local-matrix-summary.json`|
|`HIST-D04-PASS1-RUNALL-ORCHESTRATOR-PRECONDITION-ENOENT`|ORCHESTRATOR_PRECONDITION_FAIL（ORCHESTRATOR_SCRIPT_FIX）|`44ec8ef85bbe7f1eaa1ed717827cd480008bd0c8`|{"exitCode":1,"durationMs":834,"summaryError":"ENOENT: no such file or directory, open .../regression-work/run-all-ev/run-all-summary.json","stageError":"realpathSync.native(dirname(out)) ENOENT because run-all-work parent dir did not exist"}（exitCodes=[1]）|External orchestrator script failed to pre-create run-all-work/run-all-ev parent directories before invoking stage.mjs (non-product precondition failure; duration 834ms, no tests executed).|External orchestrator fixed to mkdirSync run-all-work and run-all-ev recursively (no product change, no bypass). Subsequent run-all executions reached full test execution.（commits=脚本侧修正）|`evidence/run-all/run-all-summary.json`<br>`evidence/run-all/exit-code.txt`|
|`HIST-D04-PASS2-REG-M01-SUPERVISOR-LOCK`|CUMULATIVE_REGRESSION_FAIL（PRODUCT_FIX）|`4e702866536b25963f3aed87d26d0e4175c73e84`|{"localMatrixPassRows":43,"totalRows":44,"failingRow":{"id":"reg-M01","pass":14,"fail":1,"expected":"state.failed","actual":"state.starting","supervisorExitCode":1},"standaloneRecheckOnSameCommit":"15/15 PASS (intermittent under load)","deterministicRedTest":"supervisor-metadata-resilience.test.mjs on pristine local-host.mjs copy: 0 pass / 2 fail (d04-supervisor-clean-red.tap, also d04-supervisor-pre-fix.tap 0/2)"}（exitCodes=[1]）|Product metadata write robustness bug under transient Windows FileShare.None locks: local-host.mjs saveState writes .tmp-<pid> then renameSync; startup-failure branches wrap saveState in bare try{...}catch{} then immediately exit(1); Windows AV/indexer/handle exclusive lock caused renameSync EPERM swallowed -> supervisor exited 1 leaving state.json at "start…|local-host.mjs (+19/-4): saveState bounded retry (4000ms deadline) on EPERM/EBUSY/EACCES with 50ms Atomics.wait backoff, unique .tmp-<pid>-<seq> names with unlink cleanup on failed attempt; main().catch when starting writes best-effort state:failed SUPERVISOR_…（commits=3a797a21,ae541c40）|`evidence/post-fix/d04-supervisor-post-fix-r1.tap`<br>`evidence/post-fix/d04-supervisor-post-fix-r2.tap`<br>`evidence/post-fix/d04-supervisor-post-fix-r3.tap`|
|`HIST-D04-J05-J08-DECISION-PREVIEW-AND-PREDICTION-COLLISION`|CUMULATIVE_JOURNEY_FAIL（PRODUCT_FIX）|`4e702866 (run-all) / ae541c40 (isolated `|{"runAll4e702866":{"JMainPass":12,"JMainFail":3,"failingJ":["J05 (2/3, fail 1)","J08 (4/5, fail 1)","J09 (0/1, separate historical coverage cause documented in HIST-D04-J09-AND-A-W02)"],"seededA":"20 PASS / 1 FAIL"},"isolatedJAtAe541c40":{"stagePin":"549cab734094329f7410ef38c5b5b21dfd6017e5db4911ce2a9940c36352468e","J05ObservedError":"manual_decisions_traceable_dedup_and_no_spoof_decidedBy ok=false error=\"duplicate decision row inserted on repeat apply!\" (misleading message; DB had 1 row)","J08ObservedError":"two_concurrent_sessions_compare_and_swap ok=false statuses [422,422] DECISION_SOURCE_UNKNOWN"},"cleanRedTestBeforeFix":{"file":"preview-decision-idempotence.test.mjs","log":"d04-previ…（完整见 results.json）（exitCodes=[1]）|J05: after first INCLUDE apply watermark advanced so incremental local-git skipped already-seen commit; carriedObservations skipped decidedSourceIds; non-candidate preview known set omitted prior applied decision sourceIds -> identical repeat decision preview rejected 422 DECISION_SOURCE_UNKNOWN (second apply never ran; continuity_decisions stayed 1 row and …|service.ts minimal fix in 116f8b65: projectDecisions computes content-bound sourceDigest over base.sourceDigest + expectedRevision + full anchor (incl anchor.revision) + matches/unmatched/conflicts/next + decision content keys, previewId derived from it; previ…（commits=116f8b65,feb29eca）|`evidence/post-fix/d04-preview-decision-post-fix2.tap`<br>`evidence/post-fix/d04-decfix2-d02bc.tap`<br>`evidence/post-fix/d04-j-isolated-decfix.log`|
|`HIST-D04-FEB29ECA-RUNALL-J09-AND-SEEDED-A-W02`|CUMULATIVE_RUN_ALL_FAIL（PRODUCT_FIX）|`feb29ecadbdb0657e055a1db80e9ff9e274a6b1e`|{"feb29ecaRunAll":{"exitCode":1,"allPass":false,"A":{"PASS":20,"FAIL":1},"B":{"pass":13,"fail":0},"JMain":{"pass":14,"fail":1,"failing":[{"id":"J09","pass":0,"fail":1}]},"localMatrixSameCommit":"44/44 PASS","deltaPlusSupervisorSameCommit":"64/64 PASS","isolatedRequiredJSubset":"all PASS (J09 isolated PASS 1/1)"},"aW02Observed":{"mScopeFirstCard":{"action":"review-candidates","title":"核对未匹配材料 · docs: accept final bounded knowledge construction phase (#669)"},"mSnapshotFirstSuggestion":{"action":"review-candidates","label":"待核对材料 · docs: accept final bounded knowledge construction phase (#669) · 需人工归类"},"w02FocusedProposalNext0":{"action":"review-candidates","taskKey":null,"note":"label named …（完整见 results.json）（exitCodes=[1,1]）|J09 cross-test historical coverage pollution: J03 simulated 429 aggregated coverage RATE_LIMITED stamped onto emitted observations; persisted INSERT OR IGNORE bodies kept o.coverage forever; later local-only (github:false) preview merged carried o.coverage into CURRENT coverage -> coverageComplete=false -> T_A_ONLY PARTIAL/INCOMPLETE despite evidenceIds. See…|Two minimal product fixes + new regression test: 0f3cc172 puts unlinked unclassified material in tier 5 subRank 1 below task review (hint-bearing candidates stay tier 4) and breaks focused Scope.taskKey ties toward focused task; b93ddc12 makes reconcileContinu…（commits=0f3cc172,b93ddc12,7b5ca13f）|`evidence/post-fix/d04-green-scope-prio-coverage.stdout.log`<br>`evidence/run-all/run-all-summary.json`<br>`evidence/run-all/run-all.stdout.log`|
|`HIST-D04-POSTFIX-ORCHESTRATOR-FAILROWS-PREDICATE-BUG`|ORCHESTRATOR_SCRIPT_PREDICATE_BUG（ORCHESTRATOR_SCRIPT_FIX）|`7b5ca13f38c1880b91b5f1d9edeaaf8ea45c8be7`|{"orchestratorProcessExit":1,"orchestratorStdoutTail":"ORCH_EXIT=1 and [postfix-final] DONE allPass= false localMatrix= 44 unseeded={exitCode:0,tap:{tests:3,pass:3,fail:0}} delta={exitCode:0,tap:{tests:68,pass:68,fail:0}} linux= true","postfixFinalSummaryJsonAllPass":true,"postfixFinalSummaryJsonMtime":"2026-12-25 23:03:09 (updated ~29s after orchestrator process exit at 23:02:40)","runAllSeparateExitCodeFile":"EXIT=0","runAllSeparateAllPass":true,"subSuiteEntryExitCodes":{"d01-real-browser":0,"d03-win-c01-15":0,"delta-suites-and-regressions":0,"linux-d03-and-affected":0,"local-matrix":0,"unseeded-a-b-c":0},"localMatrixFailRowsValue":[],"localMatrixFailRowsLength":0,"localMatrixFailedIds":[]…（完整见 results.json）（exitCodes=[1]）|Bug in external orchestrator script predicate (not product code): script computed summary.localMatrix.failRows = sum.failRows (an array [], per local-matrix-summary.json) and tested `summary.localMatrix.failRows === 0`. In JavaScript `[] === 0` is false even when array is empty, so summary.allPass computed false at 23:02:40 and orchestrator exited 1 despite …|No product or test assertion change. postfix-final-summary.json allPass field set to true afterwards (23:03:09); D05 preserved verbatim orchestrator.stdout.log (ORCH_EXIT=1) here and independently re-evaluated all 15 underlying predicate conditions using failR…（commits=脚本侧修正）|`evidence/local-matrix/local-matrix.json`<br>`evidence/final-verification/local-matrix.entry.json`<br>`evidence/final-verification/unseeded-a-b-c.entry.json`|

### 9.1 特别说明：postfix 外部编排脚本 `ORCH_EXIT=1`（绝未隐藏）
- 事实原样：`evidence/final-verification/orchestrator.stdout.log` 末尾打印 `[postfix-final] DONE allPass= false ...` 且 `ORCH_EXIT=1`，进程在 `23:02:40` 退出码 1；`postfix-final-summary.json` 文件在 `23:03:09`（约 29 秒后）被更新为 `"allPass": true`。本报告保留两份原始文件字节并明确披露这一时序，不把脚本包装成“编排器退出 0”。
- 原因精确定位（已用 Node 逐条求值验证）：外部脚本 `run-postfix-verification.mjs` 汇总 `localMatrix` 时写入 `failRows: sum.failRows`（`local-matrix-summary.json` 中 `failRows` 是**数组** `[]`），但最终布尔表达式写成了 `summary.localMatrix.failRows === 0`。JS 中 `[] === 0` 为 `false`，导致 `summary.allPass` 在 23:02:40 被错误算成 `false`。
- 独立复核底层事实：D05 对该表达式其余全部条件（runAll.allPass、runAll.exitCode===0、localMatrix.passRows===44、unseeded exit 0 且 pass 3 fail 0、delta exit 0 且 fail 0、d03WinC01 exit 0 且 pass 15、d01RealBrowser exit 0 且 overallPass、linux allPass 且 commit===headSha、`diff --check` range exit 0、taskCheck exit 0、trailers exit 0、原始 r8.1 sha256Sums okCount===219、`docsR81Diff` 为空，外加 `failRows.length===0` 与 `failedIds.length===0`）逐条求值，**15/15 全部为 true**。各子套件 `.entry.json` 的 `exitCode` 全部为 **0**，`local-matrix.json` 44 行全部 `status="PASS"` 且 `passFailSkip.fail=0`，`postfix-runall-7b5ca13f/exit-code.txt` 为 `EXIT=0`。故最终结果判定为产品测试全部 PASS，而脚本自身的 `ORCH_EXIT=1` 作为脚本谓词 bug 记录于本节与 `HIST-D04-POSTFIX-ORCHESTRATOR-FAILROWS-PREDICATE-BUG`。

## 10. 未解决问题 / 环境限制 / 非目标边界

1. **独立最终验收尚未签字**：本报告与证据为实施方修复自测与 D05 归档证据，**不代签独立验收**，不关闭 Issue #780，未发最终 Issue 回执（由主协调者审查后决定）。最终独立验收者需从 GitHub 重新读取 SOURCE/EVIDENCE/REMOTE_HEAD 与父链、独立执行 `sha256sum -c SHA256SUMS` 并抽查。
2. **独立验收方环境限制（引用 comment 8062871937）**：验收方当时记录“未获得锁定 SDK 原包，按需检出也缺少部分入口，未独立重跑整套安装 Host、浏览器或 R8 W02”。这属于验收方当时的环境限制；实施方侧已持有 `5ea2a438...` 原包并在隔离 checkout 跑通 W02 3/3、在真实 stage.mjs OUT 上跑通安装 Host/浏览器/CLI/MCP/J/run-all。独立验收方若要在其环境复现整套安装与 W02 原包验证，仍需自备原始 tgz（`5ea2a438...`）及匹配的 Chrome/Playwright 与 Node 24 环境。
3. **Linux 覆盖非全量浏览器 E2E**：Linux 验证了 D03 路径相关 18 项与受影响 C03 evidence-progress 10 项共 28/28（Node v24.24.0 物理 Linux 内核环境）；未在 Linux 跑完整 stage.mjs 安装 + Chrome 的 A/B/C/D01/run-all 浏览器旅程，也未在 Linux 单独运行完整 D02A/D02B/D02C 三个测试文件（已作为 `NOT_RUN` 列入 results.json，不冒充 PASS）。远端 `/tmp` 验证目录与本地 `_tmp` 属于临时目录（可能被定期清理），持久证据以本 Git 目录内归档副本为准。
4. **C08 `headMoved` 标签 chip 的既有显示条件**：`Resume` 中 `headMoved` 文案 chip 需要 `model.external.baseSha` 非空；初始 Snapshot `anchor.baseSha` 为 null 时该 chip 不渲染。产品 UI 未为此改条件；D01 已验证 HTTP preview `anchor.headSha` 等于新移动提交、预览 review 面板显示未应用提示、基线保留，以及二次移动后真实 apply 返回 `409 HEAD_MOVED` 且存储锚点不变。
5. **`#/project-import` 页面标题键字面量（外观小项）**：部分导入页截图（如 `screenshots/d04-a/a01-inventory-preview-1280-zh.png`）中面包屑/大标题显示 `nav.project-import` 原始键名，而表单标题“导入已有项目仓库”与全部功能正常。属既有 shell 页面标签文案映射的非阻断外观现象，不在本次 P1/P2 修复范围内，按“不扩大改动范围”未改产品源码。
6. **大仓库默认全量 GitHub 读取的分页/依赖上限（沿用 C12 边界，本轮未改）**：对 `kaicreator-mm/tally` 做默认全量 `includeLists/includeDependencies` 读取会命中分页/依赖上限产生 `coverage.partial`（`PAGINATION_INCOMPLETE`/`DEPENDENCY_SCOPE_TRUNCATED`）并令 `canAdvanceWatermark=false`（不越过水位）；显式小范围 `sources` 读取则 `coverage.complete`。C12 历史记录全量读取约 146s 为当时观测值，本轮未重测该耗时数字。
7. **`verify.mjs` 与 `task-check.sh` 入口口径**：`scripts/v220/verify.mjs` 只接受 `targets.json` 已注册 ID（W01/W02/W04/W06/W10 等）；R8 与 C01–C12 未注册，返回 exit 2 `UNKNOWN_TASK`（已由 local-matrix 两条负向契约行验证 PASS）。根 `package.json` 只定义 `verify*` 脚本，未定义 `lint/typecheck/test`，故 `tools/task-check.sh` 按脚本设计输出三项“跳过”并给 `task-check: 全绿`（exit 0）；真实质量门禁由 local-matrix 的 4 包 tsc、Web 171/171、生产构建与 node --test/浏览器测试显式承担。
8. **截图与原始浏览器请求记录的取舍**：为遵守“禁止密钥/token/cookie/env/隐私/含凭据请求”，未归档原始浏览器 `nonGetRequests[].body`（D01 原始 browser-results.json 在登录请求 body 中含测试口令字符串），只归档去 body 的 method+path 汇总；未归档任何 SQLite DB（含测试库与 `continuity_observations` 原始行）、任何 `.tgz` 或含 token 的 env。`A-summary.json`/`B-summary.json`/`C-summary.json` 保留各场景的节点侧校验计数与 DB 汇总（无凭据字段，已通过敏感扫描）。

### 10.9 E2 证据修正说明（审查后路径脱敏规范化，线性追加提交，不 amend）

- 审查反馈指出若干文件含远端用户家目录字面路径 `远端 `cc` 家目录绝对路径前缀`（linuxHome 隐私模式）。本 E2 按主协调者指示在 `docs/validation/r8.1-delta/` 内将该字面前缀统一替换为可复现的 `$HOME`（如 `$HOME/are-acceptance/node/bin/node`），共涉及 6 个已有文件、40 处替换，另新增本说明与审计记录 `evidence/d05/e2-sanitization-record.json`。
- 语义与复现不变：所有远端命令仍通过 `ssh cc@192.168.100.200` 以用户 `cc` 身份执行；在 shell 双引号/变量语境下 `$HOME` 即用户 `cc` 的家目录；Node 路径字符串语境中的 `$HOME` 表示同一位置的路径占位（执行者将 `$HOME` 展开为远端 `cc` 家目录即可原样运行）。测试计数、退出码、commit SHA、根因与结论全部不变；历史中间日志的事实含义未被改写。
- 本修正在 E1（`d8d93b71f43fbc1ca18459163c9d0cfacbd1c4c9`）之后的**新证据修正提交 E2** 中提交（不 amend E1），E1 保留在父链上；随后用一个**新的台账提交**把此前追加的 delta 台账行的链接与 EVIDENCE 值更新为 E2 及其 commit tree，最终 `EVIDENCE_SHA/TREE` 以 E2 为准、`REMOTE_HEAD` 以新台账提交为准。

## 11. 证据完整性校验与复核方法

- `.gitattributes` 内容：`* -text`（禁止 git 在任何 OS 上对本目录做 EOL 转换），确保归档日志/JSON/PNG 字节跨平台逐字节一致。
- `SHA256SUMS` 采用 GNU sha256sum 兼容格式（`<64位小写sha256>  <POSIX相对路径>`，按 C locale 码位排序、UTF-8/LF 编码），覆盖 `docs/validation/r8.1-delta/` 目录内**除 `SHA256SUMS` 自身外**的全部文件（本 E2 版本共 338 个条目；含 `.gitattributes`、`REPORT.md`、`results.json`、`experience.jsonl`、`evidence/**`、`screenshots/**`）。
- `evidence/manifest.json` 覆盖除 `evidence/manifest.json` 自身与 `SHA256SUMS` 外的全部 337 个文件，并区分：`bytePreservedOriginal=true`（与源文件逐字节相同的原始复制件，当前 **324** 个）、`sanitizedFromOriginalByteCopy=true`（E1 为逐字节复制件、E2 按审查要求将远端 `cc` 家目录绝对路径前缀统一替换为 `$HOME` 的 3 个 Linux 证据文件：`d03-node-linux-env-before.txt`、`d03-node-linux-env-after.txt`、`linux-summary.json`）与根目录生成文档中的 `homePrefixSanitizedInE2=true`（`REPORT.md`、`results.json`、`experience.jsonl` 3 个文件同步替换）。除 E2 明确记录的这一家目录路径前缀规范化外，其余归档日志/回执/TAP 文件均保持原始字节，未做换行或内容重写。
- 敏感扫描：使用 13 类敏感正则规则（GitHub token/PAT、私钥块、Bearer 长 token、JWT、AWS AccessKey、sk- 长 key、JSON 明文字段 password/secret/token/cookie/authorization、转义 JSON 内嵌密码/token、password 键等号赋值（排除等号后直接跟斜杠的字段列表分隔写法）、URL token/api_key 查询参数、敏感 env 赋值、Cookie/Set-Cookie 头、URL userinfo 内嵌账密）加禁止扩展名（`.sqlite/.db/.tgz/.zip/.gz/.env`）与 `node_modules` 路径检查，并额外扫描确认全目录不含远端家目录字面前缀（`$HOME` 规范化的目标）。扫描脚本只输出文件路径/规则名/行号，**从不输出任何秘密值**；本目录最终扫描 0 命中。唯一被初筛提示的片段为 D02A 经验原文中的字段列表散文“token=/password=/ghp_ secrets are redacted”（已验证是字段名列表而非赋值秘密），确认无真实凭据。
- 复核命令（Windows Git Bash 与 Linux 通用）：

```bash
cd docs/validation/r8.1-delta
sha256sum -c SHA256SUMS
cd ../r8.1
sha256sum -c SHA256SUMS   # 原始 99 项目录仍 219/219 OK
```

- 截图清单：见 `screenshots/manifest.json`（含每张 PNG 的 sha256、像素宽高、语言、所属场景与用例编号）。本轮选取关键截图共 **28 张**：1280 桌面端（含 zh 与 en）与 390 移动端（含 zh 与 en）兼备，覆盖 D01 导入确认/分支锚点/工作台 DAG/任务/Chat/刷新/取消/英文/移动窄屏/不存在分支不回落 main，以及无预置 A/B/C 的导入盘点、候选确认持久化、需求上下文、W02 回执预览未自动生效、390 英文刷新保持分支、交接导出、英文纯文本声明未判 VERIFIED、ChatGPT 文本待核查与手工确认差异面板。
