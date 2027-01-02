# R11-B01 Host `tsc` Hotfix 证据（合并后类型修复，不触碰 G01）

> 本文件只记录 B01 合入 `version/v2.2.0` 后的 Host `tsc` 三错热修复证据。R4 轮次的 `REPORT.md`、`results.json`、`PRIVATE_RECONCILIATION.md` 与 `review-history/`（r1/r2/r3）保持原样不改；R1–R4 全部历史审查 FAIL 原文与快照字节级完整保留。

## 1. 背景、基线与 G01 边界

- B01 PR #806（HEAD `dd080908f594b1db070cc13f1206f6a516155127`，其上 Woodpecker #1198 PASS）于 **2027-01-02T06:52:37Z 被外部合并**进 `version/v2.2.0`（merge commit `aa7f520c732c053df4729938b01bc323e0d81b29`；非本实施代理合并）。
- 热修复基线：`origin/version/v2.2.0` = `aa7f520c732c053df4729938b01bc323e0d81b29`。本热修复分支：`task/tally-i789-r11-b01-tsc-fix-k3`。
- **为什么 `aa7f520c` 单独跑 Host `tsc` 是 0 错，而合并后出现三错**：
  - `apps/tally-host/tsconfig.json` 只包含 `src/**/*.ts`（继承根 `tsconfig.base.json`：`strict`、`noUncheckedIndexedAccess: true`、`exactOptionalPropertyTypes: true`）。在 `aa7f520c` 上，Host `src` 的路由尚未 import `packages/tally-data-business/src/r11/intake.ts`，因此单跑 `tsc -p apps/tally-host/tsconfig.json` 不会编译 `intake.ts`（实测 exit 0）。
  - OPEN 的 G01 PR #807（分支 `task/tally-i794-r11-g01-k3`，提交 `171d051313ed0aef6f197186d8c6659239d82ab6`，任务 #794）新增 `apps/tally-host/src/routes/r11/index.ts` 并引用 `importR11Intake`/`parseIntakeManifest`。当 G01 与 `aa7f520c`（含 B01）合并时，Host `tsc` 拉入 `intake.ts` 并在 `noUncheckedIndexedAccess` + `exactOptionalPropertyTypes` 下报出恰好 3 个错误。
- **G01 边界核验（未触碰 G01）**：用 `git merge-tree --write-tree aa7f520c 171d0513` 在只读内存生成合并树 `27b6b2255235b0d3ec0a407955bf6f8b6c4414cc`（干净合并、零冲突），并在仓库外临时目录解包运行（仅复制 B01 `intake.ts` 修复文件进入该临时解包目录复测），**未 checkout、未修改、未推送 G01 分支或 PR #807 的任何文件**，也未改 Host 路由文件（G01 写集）或任何 `package.json`/`tsconfig*.json`/`scripts/v220/targets.json`/`pnpm-lock.yaml`。本分支相对 `aa7f520c` 的全部改动仅在：
  - `packages/tally-data-business/src/r11/intake.ts`
  - `tests/v220/nodes/R11/B01/tsc-hotfix.test.mjs`
  - `docs/versions/v2.2.0/r11/evidence/B01/`（本证据提交内）

## 2. 精确 RED（未改动代码上实测）

### 2.1 编译 RED 一：G01+B01 合并树上的完整 Host `tsc` 命令

- 环境：上述合并树 `27b6b225` 在仓库外临时目录解包，按规范仅用 pnpm（`--lockfile=false --ignore-workspace`）在 `apps/tally-host` 与 `packages/tally-engineering-business` 安装依赖（含固定 SDK tarball sha256 `5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3`，1,412,226 bytes；不运行 `npm install`、不改锁文件）。
- 命令：`node apps/tally-host/node_modules/typescript/bin/tsc --noEmit --incremental false -p apps/tally-host/tsconfig.json`
- 结果：**exit = 2，恰好 3 个错误**（原文见 `hotfix-tsc/red-host-tsc-mt.log.txt`）：
  1. `packages/tally-data-business/src/r11/intake.ts(385,42): error TS18048: 'pf' is possibly 'undefined'.`
  2. `packages/tally-data-business/src/r11/intake.ts(385,66): error TS18048: 'pf' is possibly 'undefined'.`
  3. `packages/tally-data-business/src/r11/intake.ts(656,11): error TS2322`：`shaVerified: boolean | undefined` 在 `exactOptionalPropertyTypes: true` 下不能赋给 `shaVerified?: boolean`（`Type 'undefined' is not assignable to type 'boolean'`）。

### 2.2 编译 RED 二：本 hotfix 分支自身的 `tsc` + `tsconfig.base.json` 两个严格 flag

- 不依赖 G01 也能在本分支直接复现同样 3 错（用于本分支独立编译门禁）：
  `node apps/tally-host/node_modules/typescript/bin/tsc --noEmit --strict --noUncheckedIndexedAccess --exactOptionalPropertyTypes --target ES2022 --module NodeNext --moduleResolution NodeNext --allowImportingTsExtensions --verbatimModuleSyntax --skipLibCheck --typeRoots <apps/tally-host/node_modules/@types> --types node packages/tally-data-business/src/r11/intake.ts packages/tally-data-business/src/r11/index.ts`
- 未改基线结果：**exit = 2，完全相同的 3 个错误**（385 列 42 与 66 两处 TS18048、656 TS2322；原文见 `hotfix-tsc/red-flags-tsc.log.txt`）。

### 2.3 测试 RED：新增反例文件 `tests/v220/nodes/R11/B01/tsc-hotfix.test.mjs`

- 未改动 `intake.ts` 上运行 `node --experimental-strip-types --test tests/v220/nodes/R11/B01/tsc-hotfix.test.mjs`：
  - 结果：**4 discovered / 2 pass / 2 fail / 0 skip，exit 1**（日志 `hotfix-test-red.log`）。
  - 2 个失败为精确静态守卫测试：旧代码含 `shaVerified: pf.shaVerified` 裸可选透传（`exactOptionalPropertyTypes` 下失败且 `undefined` 会在 JSON 序列化丢键），以及 `Boolean(pf) &&` 非窄化守卫（`noUncheckedIndexedAccess` 下 TS 不把 `Boolean(...)` 当类型谓词窄化）。
  - 2 个原已通过的测试为运行时 fail-closed 篡改反例（说明旧代码运行时本就拒绝篡改，本次是纯类型层最小修复不改变 fail-closed 语义）。

## 3. 根因与最小修复（`intake.ts` 仅 `+4 -3`）

| 位置 | 根因 | 最小修复 |
|---|---|---|
| `intake.ts:385` 两处 `TS18048 'pf' is possibly 'undefined'` | `expectedPoolFiles[i]` 在 `noUncheckedIndexedAccess` 下类型为 `PublishedFileEntry \| undefined`；`Boolean(pf)` 返回普通 `boolean` 而非类型谓词，TS 不会用它窄化后续 `&&` 右侧的 `pf.file` 和 `pf.sha256` | 在 `shards.every` 回调里改为 `if (!pf) return false` 显式提前返回并窄化，随后 `vmShardByKey.set(...)` 与 `return s.file === pf.file && ...` 直接使用已窄化的 `pf`（去掉 `Boolean(pf) &&`）。对数组元素而言 `!pf` 与 `Boolean(pf)` 假值语义完全一致，运行时行为零变化 |
| `intake.ts:656` `TS2322`（`exactOptionalPropertyTypes` 下 `shaVerified`） | `core.publishedFiles` 类型为 `PublishedFileEntry[]`（`shaVerified?: boolean` 可选），map 时写 `shaVerified: pf.shaVerified` 使属性值类型为 `boolean \| undefined`，不能赋给精确可选属性 `shaVerified?: boolean` | 改为 `shaVerified: pf.shaVerified ?? false`：类型上收敛为 `boolean`，且缺值时 fail-closed 为 `false`。`core.py` 实际始终在 1339/1344 行写入布尔 `shaVerified`（`bool(...)` 或 `False`），故真实运行值 100% 不变、JSON 不丢键 |

## 4. GREEN 与回归实测汇总

| 检查 | 命令 / 范围 | 结果 |
|---|---|---|
| 用户指定 Host 全量 `tsc`（本 hotfix 工位） | `node apps/tally-host/node_modules/typescript/bin/tsc --noEmit --incremental false -p apps/tally-host/tsconfig.json` | **exit 0，0 error** |
| `tsc` + `noUncheckedIndexedAccess` + `exactOptionalPropertyTypes` 单文件检查 | 第 2.2 节命令作用于 `intake.ts` + `index.ts` | **exit 0，0 error**（RED 3 错全消） |
| G01+B01 合并树 Host `tsc`（含本修复 `intake.ts`） | 合并树 `27b6b225` 临时解包中仅替换 `intake.ts` 为本修复版后跑同一 `-p apps/tally-host/tsconfig.json` 命令 | **exit 0，0 error**（证明 G01 合并后的三错已根除） |
| G01 专项测试（同一合并树、含本修复 `intake.ts`） | `node --experimental-strip-types --test "tests/v220/nodes/R11/G01/*.test.mjs"` | **11/11 pass / 0 fail / 0 skip**（证明未破坏 G01 接线） |
| B01 专项全量 glob | `node --experimental-strip-types --test "tests/v220/nodes/R11/B01/*.test.mjs"` | **71/71 pass / 0 fail / 0 skip**（TAP 22 + 28 + 8 + 9 + 4 = 71；新增 4 个反例/守卫测试） |
| 私有真实多角色 MR1 Windows 驱动（本 hotfix 代码） | 对真实两 FIT 池 + 真实 DEV `mobile-dev` 只读导入+重导+回读（独立 hotfix 输出路径） | `trainingAuthorized=true`、训练 **4,378**、DEV 0 进训练、重导 `addedRows=0`、Jaccard 评估 **130,351**（精确暴力对 **5,132,000**）、零截断、无 blockers |
| `private-measure.mjs` MR1 env（串行单跑） | `TALLY_R11_PRIVATE_MANIFEST=<MR1 hotfix 清单>` | **1/1 pass / 0 fail / 0 skip**（回执 `hotfix-tsc/private-mr1-node.json`） |
| `private-measure.mjs` P1 env | `TALLY_R11_PRIVATE_MANIFEST=<P1 真实清单>` | **1/1 pass / 0 fail / 0 skip**（回执 `hotfix-tsc/private-p1-node.json`） |
| `private-measure.mjs` 无 env | 不带 `TALLY_R11_PRIVATE_MANIFEST` | **exit 1，`ENV_BLOCKED`**（预期拒绝，不计通过） |
| C01 worker 套件（串行单跑对照） | `node --experimental-strip-types --test "tests/v220/nodes/R11/C01/*.test.mjs"` | **16/16 pass / 0 fail / 0 skip**（本 hotfix 未改 C01 任何文件） |

依赖安装全部仅 pnpm（`--lockfile=false --ignore-workspace`，未改任何 `package.json` 或锁文件）；SDK tarball 固定 sha `5ea2a438…`。测试与证据文件零盘符绝对路径、零 `/tmp` 字面量、零凭据。

## 5. 透明披露（测试脚本与并发环境事项，均非产品问题）

1. **测试 1 静态正则首轮词边界笔误**：首轮 71 测试全量跑出现一次 `70 pass / 1 fail`，因测试 1 正则写成 `shaVerified:\s*pf\.shaVerified\b`（`\b` 在 `d` 后空格处同样成立，误伤了修复后的 `pf.shaVerified ?? false`）。将正则收紧为 `shaVerified:\s*pf\.shaVerified\s*[,}]`（仅匹配裸赋值后紧跟 `,` 或 `}` 的未处理写法，已用 Python 验证旧串命中、新串不命中），重跑 B01 glob **71/71 PASS**（产品代码未因此改动）。
2. **C01 进程树杀树测试并发互扰**：在本地 Windows 曾把 C01 套件与 MR1 Python 隔离计算放在两个并行命令里同时跑，出现 C01 `C01-14` / `C01-13` 超时或孤儿检测断言失败，以及 MR1 `private-measure` 的 Python 子进程被杀（`exit=1`、stderr 为空）。C01 测试目录与源码相对 `aa7f520c` **零差异**，且 C01 不引用 B01 `intake`（`git grep` 零命中）。改为严格串行单跑后：MR1 `private-measure` **1/1 PASS**、C01 套件 **16/16 PASS**。因此这些并发失败是本地并行跑 OS 进程树测试的环境互扰，与本 hotfix 无关，如实记录而不隐瞒。
3. **临时解包合并树验证而非合并 G01 分支**：为证明不触碰 G01，G01+B01 组合验证全部在仓库外临时目录解包 `git merge-tree` 结果中进行；本分支 Git 历史父链严格为 `e2a40eb6 -> aa7f520c`，不包含 G01 分支提交。

## 6. 结论与剩余门禁

- B01 合并后导致 G01 Host 接线 `tsc` 失败的 3 个类型错误已在 B01 自有文件 `packages/tally-data-business/src/r11/intake.ts` 内以最小改动修复，未触碰 G01 写集（路由、`index.ts`、安装清单等均未动）。
- 剩余门禁：本 Draft PR 的 Woodpecker CI 与本热修复的独立复审；实施者不合并且不自签 `review`/`concern`。
