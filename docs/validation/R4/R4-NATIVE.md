# Tally v2.2.0 R4 · 独立原生验收与真实模型配对实验

2026-12-23 · **PASS_WITH_LIMITATIONS**

## 1. 结论

R4 目标树的 Windows 全量回归、Docker/Git 预检、六对受控演练及 24 个候选提交重放、真实 Direct/Tally 配对实验、真实候选 Docker 重放和 ZCode 内置浏览器 Host 闭环均完成。最终没有遗留的受验 FAIL 或 BLOCKED。

真实实验只有六对单文件先导样本，两组首轮和最终均为 6/6，**首轮配对差值 0，没有观察到质量收益**。Tally 的输入、输出 Token 和耗时更高；由于没有首轮失败，本实验也无法估计修复反馈带来的收益。结果不能外推到完整 PRD、多文件工程或普遍编码质量。

本轮未修改产品源码、测试断言、评分标准或锁文件；未提交、推送、合并、发布或部署，未运行原 Task DAG 的 apply/resume，未使用 Playwright runner。

## 2. 受验基线与执行环境

| 项目 | 值 |
| --- | --- |
| 基线提交 | `d8e3fb4a0ddaa16d9a0735c1681437533e65f1d0` |
| R4 目标树 | `6e857ca0551d62e616e047e7517476b83be8868b` |
| 补丁 | 9 文件，+504 / −4；最终 `git diff --exit-code=0` |
| Node / SDK | Node 24.21.0 / SDK 0.11.11 |
| SDK 包 SHA-256 | `5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3` |
| 制品 | 824 文件，pin `8a4d23c490a0d42d5498647af0a4811eb2a334fc71c76c33e96865e0e421dd87` |
| Docker | 本机 `npipe` Linux 引擎，非远程上下文 |
| 固定镜像 | `sha256:e78155017c96eb5e3427cde6346b0a739c792f1a689a8fdfb0f8a7661f2dd2c4` |
| 浏览器 | 仅 ZCode 内置浏览器 |

容器执行使用无网络、只读根目录、非 root 用户、无宿主目录挂载、全部 capability 移除、no-new-privileges，以及内存、CPU 和 PID 上限。模型代码不在宿主直接执行。

## 3. Windows 全量原生回归

| 检查 | 最终结果 |
| --- | --- |
| Host、Business、Contracts、Web 类型检查 | **PASS**，4 组 |
| Business | **PASS**，196 / 196 |
| Web | **PASS**，167 / 167 |
| 全部节点 | **PASS**，1085 / 1085，0 失败、0 跳过 |
| J01–J08 | **PASS**，8 个旅程、46 条记录；liveAcceptance 单独实验 |
| 安装恢复与内容漂移 | **PASS**，恢复成功、漂移拒绝 |
| M01 安装专项 | **PASS**，5 / 5，含移位安装、隔离和并发打包 |
| 冷重开去重 | **PASS**，R1 FAILED 与 R2 RESERVED 重放均被拒绝 |
| 安装后的图书借阅 HTTP 探针 | **PASS** |

### 环境失败与修复

首次 `Verify-Local.mjs` 在测试前停止：`pnpm import` 产生的三个临时 `pnpm-lock.yaml` 违反受验树无未跟踪文件要求；只删除这些可再生文件，原 `package-lock.json` 未改。

随后 Web 类型检查因默认 pnpm 隔离布局未提升测试直接导入的 `esbuild` 而停止。按原锁离线重建提升布局后通过。

首次完整节点运行有 5 个 M01 失败，均为打包安全门拒绝 pnpm 符号链接 `ALIAS`，不是业务断言失败。使用 pnpm hoisted/node-linker 布局重建 Host 生产闭包后，M01 单项复测 5/5，通过最终全量复跑。没有为消除失败修改产品、测试或打包门。

## 4. 免费受控演练与 Docker/Git 预检

- 本机固定镜像预检返回 **`DOCKER_GIT_ORACLE_OK`**：starter 失败、正确实现成功，IT/Q2/Q3 三个 run 不同且 Git tree 相同。
- 六对 fixture 共 **24 个候选提交**，`verify.mjs --replay` 全部通过，仓库均无远端。
- fixture 两组均按预设首轮 0/6、最终 6/6，配对差值 0。它是已知结果演练，**不与真实模型结果合并统计**。

## 5. 真实 Direct/Tally 配对实验

只运行了一次 live 实验，未补跑、未挑选结果。预算上限为 24 次请求和每次 2,048 输出 Token；两组均在首轮通过，因此实际只有 **12 次请求**，实际请求输出 Token 上限合计 24,576，而非预算上限 49,152。

请求模型为 `deepseek-chat`，供应商所有响应一致返回 **`deepseek-flash`**。该别名/路由现象如实保留，没有混用模型。seed 为 0，A/B 首发顺序交替。

### 5.1 逐对结果

所有单元格均来自实际候选提交与 Docker 判定；Token 为输入/输出，耗时包含模型、提交和执行。

| 案例 | 顺序 | Direct 首轮/最终 | Tally 首轮/最终 | Direct Token | Tally Token | Direct ms | Tally ms |
| --- | --- | --- | --- | --- | --- | ---: | ---: |
| loans | D→T | 通过 / 通过 | 通过 / 通过 | 188 / 153 | 1237 / 472 | 2553 | 4096 |
| stock | T→D | 通过 / 通过 | 通过 / 通过 | 168 / 104 | 1188 / 375 | 2093 | 3889 |
| billing | D→T | 通过 / 通过 | 通过 / 通过 | 181 / 96 | 1219 / 430 | 2074 | 4349 |
| exports | T→D | 通过 / 通过 | 通过 / 通过 | 190 / 125 | 1242 / 493 | 2251 | 4921 |
| schedule | D→T | 通过 / 通过 | 通过 / 通过 | 176 / 252 | 1165 / 571 | 3000 | 5213 |
| release | T→D | 通过 / 通过 | 通过 / 通过 | 181 / 564 | 1219 / 927 | 3990 | 6374 |

六对均为首轮和最终通过，返工均为 0；Tally 独赢 0、Direct 独赢 0、平局 6，**首轮配对差值 0**。

### 5.2 汇总、缺陷与成本

| 指标 | Direct | Tally |
| --- | ---: | ---: |
| 首轮通过率 | 100%（6/6） | 100%（6/6） |
| 最终通过率 | 100%（6/6） | 100%（6/6） |
| 未产生可执行首稿 | 0 | 0 |
| 初次可执行稿失败检查数 | 0 | 0 |
| 平均返工次数 | 0 | 0 |
| 总输入 Token | 1,084 | 7,270 |
| 总输出 Token | 1,294 | 3,268 |
| 平均输入 Token | 180.667 | 1,211.667 |
| 平均输出 Token | 215.667 | 544.667 |
| 平均耗时 | 2,660.167 ms | 4,807 ms |

Tally/Direct 输入 Token 比为 **6.707×**，输出 Token 比为 **2.526×**，平均耗时比为 **1.807×**。两组总输入 8,354、总输出 4,562 Token。

供应商账单和原始计费单价不可用，因此货币费用为 **UNKNOWN**。没有用公开价格或人工零值估算现金成本。

### 5.3 独立重放与源码审查

- `verify.mjs --replay` 对 **6 对、12 个真实候选提交**全部通过；事件哈希链、配对、父提交、文件范围、run 和输出摘要一致，所有仓库无远端。
- 人工逐一阅读 12 份候选，未发现按公开或隐藏输入硬编码。
- exports 只输出 `id` 和 `name`，没有携带隐私字段；billing 使用逐行整数 halfway-up 舍入后再求和；release 显式拒绝缺失依赖和环。
- 这些检查覆盖本次样本，但不能证明任意代码安全，也不能替代更大独立任务集。

## 6. ZCode Host 工程闭环

此项使用**受控模型 + 真实 Git + 真实 Docker**，独立于真实供应商 A/B 结果。

1. D1 首稿为 starter，首次 IT 读取真实提交字节，在隔离容器中得到 `FAILED / VERIFICATION_FAILED`；两个公开检查和四个独立检查均失败。
2. D1 修复读取上一次构建和归档 IT 失败事实，生成新候选。这里是 failure repair，不是格式 correction，因此 `correctionUsed=false` 符合协议；新旧 `inputDigest` 不同，失败候选保持不变。
3. 新 IT 为 `CHANGED`。IT/Q2/Q3 的 candidate、`inputDigest`、Git tree 和输出摘要完全一致，但 run 各自不同。
4. Owner 自审逐字 ACCEPT 被拒绝为 `QA_REQUIRED`；独立 reviewer 审核后为 `CHANGED`，最终八个任务均为 `CHANGED` 且 `reason=null`。
5. 四个验证仓库均无远端，只含 `candidate/patch`。再次读取提交对象准确字节进行 Docker 重放，首次失败及三次成功的失败项和输出摘要全部一致。

成功候选：

- candidate：`a4a1b8455f8b9661723a8adea2ce4bf47d2532ea9968a1a005dbb1d9b7e29a27`
- inputDigest：`c49629bbcb54251c46399eb51ae9b2b68c93bea18ccb10c18b787857c621a3f4`
- 共同 Git tree：`ec605e721e685da514375e2dd62c6120a888ae4b`
- IT/Q2/Q3 run：`cdf9fc20-…`、`336df43f-…`、`84210569-…`

三次成功验证使用同一套确定性检查，只增加可复现性，**不构成三套独立测试覆盖**。

## 7. 清理、证据与限制

临时 Host 已停止，4194 无监听，writer lock 不存在，未留下 `tally-*` Docker 容器；真实密钥未保留在父进程环境。最终目标树仍为 `6e857ca0551d62e616e047e7517476b83be8868b`，只有 R4 包的 9 个 staged 文件，没有 unstaged 或未跟踪源码变化。实验仓库和本地证据保留供云端复验。

脱敏交付：

- `R4-NATIVE.json`：机器可读验收状态。
- `R4-AB.json`：逐对结果、Token、耗时、提交/响应摘要、预算与费用状态。
- `R4-HOST-EVIDENCE.json`：D1 修复、IT/Q2/Q3、独立 QA 与四次重放证据。
- `R4-REPLAY.json`：fixture 24、live 12、Host 4 个提交的独立重放汇总。

外部 CI、通用多文件编辑、真实用户项目、发布、运维和生产部署均为 **NOT_RUN**。六对全胜不能作为发布凭证，也不能证明 Tally 在更复杂任务上有效；下一轮应扩大独立任务和重复样本，并重点检查工程包的 Token 冗余。
