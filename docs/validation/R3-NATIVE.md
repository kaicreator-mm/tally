# Tally v2.2.0 Architecture R3 · Windows 原生验收

2026-12-23 · **PASS_WITH_LIMITATIONS**

## 1. 结论与边界

R3 目标树的自动回归、安装恢复、并发隔离、历史索引性能、ZCode 内置浏览器主流程、UNKNOWN 独立恢复及拒绝矩阵均通过。未发现本轮受验范围内的产品 FAIL 或 BLOCKED；首个未通过的受验命令为无。

真实模型供应商、外部 CI、模型质量对照、真实用户数据库迁移和生产部署仍为 **NOT_RUN**。验收阶段没有修改产品源码、断言、门禁或应用账本，没有运行原 Task DAG 的 apply/resume，也没有提交、推送、建 PR、合并、发布或部署。

| 项目 | 值 |
| --- | --- |
| 基线 | `4a68d2745409b152a7fccc18ce9dac111f5db232` |
| 补丁路径 | `from-R1.patch`，15 文件，+623 / −79 |
| 最终 `git write-tree` | `0a7ba4e8ac9e92e69f5c9c9918c3dec29c3f19b0` |
| 环境 | Windows x64、Node 24.21.0、PowerShell 5.1、SDK 0.11.11 |
| SDK 包 SHA-256 | `5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3` |
| 制品 | 824 文件 |
| 制品 pin | `64ba14839abb737eafb0f3f2c02fede654679df6a11df52c41d11a06ed224579` |
| 浏览器 | 仅 ZCode 内置浏览器；Playwright runner 未运行 |

## 2. 自动回归与安装

| 检查 | 结果 |
| --- | --- |
| Host、Business、Contracts、Web 类型检查 | **PASS**，4 组 |
| Business | **PASS**，196 / 196 |
| Web | **PASS**，167 / 167 |
| 全部节点 | **PASS**，1079 / 1079，0 失败、0 跳过 |
| J01–J08 | **PASS**，8 个旅程、46 条记录；liveAcceptance 为 NOT_RUN |
| I01 + M01 migrations 专项 | **PASS**，15 / 15，其中 I01 11 项 |
| M01 install 专项 | **PASS**，5 / 5 |
| 移位安装与恢复 | **PASS**，保留项目，拒绝修改字节 |
| 并发打包 | **PASS**，独立制品一致，私有临时包被清理 |
| 内容漂移、回滚副本与错误 pin | **PASS**，均拒绝 |
| 冷重开去重 | **PASS**，R1 FAILED 与 R2 RESERVED 的 run 重放均被拒绝 |
| 安装后的图书借阅 HTTP 探针 | **PASS** |

冲突与诊断专项复核结果：

- 两次 revision 冲突后仅重试账本登记并成功；连续四次冲突返回 `LEDGER_BUSY`。竞争连接不能占用同一 run，重试不重复模型、验证器或归档调用。
- 损坏历史只暴露 `HISTORY_INVALID`，未识别异常只暴露 `INPUT_REJECTED`；敏感标记和原始异常文本不进入 UI 或下一轮模型输入。
- R1/R2 历史编号在两次冷开后仍由索引占用；已有重复历史不会阻碍升级，也不会被自动撤销。

## 3. 内置浏览器主流程

项目 `LibraryLoans` 的主版本最终八个任务均为 `CHANGED`，最后原因均为 `null`。模型和验证器均为本地受控夹具，不构成真实供应商或外部 CI 回执。

| 任务 | 验证过程与结果 |
| --- | --- |
| PRD | 首次非 JSON 输出为 `FAILED / INVALID_PROPOSAL`；带证据 correction 后为 `CHANGED`，`correctionUsed=true` |
| ARCH、D1 | 均为 `CHANGED`，结构与覆盖校验通过 |
| IT 首次 | 验证器在任何外部操作前异常，形成 `UNKNOWN / ADAPTER_ERROR`，无 run、空输出 |
| IT 恢复 | 独立核实返回一次 `RECONCILED_NO_EFFECT`；原 UNKNOWN 留存审计，原派发转为 `FAILED / RECONCILED_NO_EFFECT`，不形成通过证据 |
| 恢复前已排队请求 | 页面阻断为 `NEW_CHECKPOINT_REQUIRED`，未直接重放 |
| IT 新检查点 | 新独立 run `it-recovered`，结果为 `CHANGED` |
| Q1 | `CHANGED` |
| Q2 | 复用 `it-recovered` 被拒绝为 `VERIFIER_RUN_REUSED`；新 run `q2-new` 后为 `CHANGED` |
| Q3 | 新 run `q3-new`，结果为 `CHANGED` |
| QA | 独立 reviewer 在自由输入中逐字 ACCEPT 后为 `CHANGED`，候选与 IT/Q2/Q3 一致，账本 `reason=null` |

主版本 UNKNOWN：

- request：`29d6929c-158c-4ce8-b8ca-fa9b29373968`
- attempt：`bea3dcc0fb6cc626fc4540bae37c5d9803f5da9a8b98b75f553fdc0843a422d3`
- 独立证据摘要：`4a3edbaf615329c62f04528d90b7a646714164f0c817545693183a6a0581b681`
- 最终候选：`de227177b8197b5ff37ce1f056ccfb91aa374716918c6438c913f77aeba91a36`

## 4. UNKNOWN 恢复拒绝矩阵

另建 v1.0.1，先形成新的 `UNKNOWN / ADAPTER_ERROR`。每次调用均通过可信 `startInstalled` 返回对象的 `reconcileVerifierNoEffect`，没有 HTTP 解锁、自签或手工改库。

request：`14f52314-635e-4d9d-873b-86dc863f86e9`
attempt：`ddcafbd0f97aa7536bb15189961b104115743af8bb2380650dbc15047ae54788`

| 用例 | 结果 | 记录核对 |
| --- | --- | --- |
| 错误 attemptId | `RECONCILIATION_REFUSED` | UNKNOWN 请求体摘要、状态和审计行数不变 |
| 错误 versionId | `RECONCILIATION_REFUSED` | 完全不变 |
| Owner 自审 | `RECONCILIATION_REFUSED` | 完全不变；单独覆盖 reviewer 身份校验 |
| 错误 evidenceDigest | `RECONCILIATION_REFUSED` | 完全不变 |
| 可信回调明确拒绝 | `RECONCILIATION_REFUSED` | 完全不变；其他输入保持精确匹配 |
| 独立 NO_EFFECT 核实 | `RECONCILED_NO_EFFECT` | 仅成功一次，审计行数 +1，原派发为 FAILED |
| 重复核销 | `RECONCILIATION_REFUSED` | 终态与审计行数不再变化 |

完整刷新后，v1.0.1 页面显示 `FAILED / RECONCILED_NO_EFFECT`，执行按钮禁用，并要求在任务会话重新完成检查点。恢复动作没有使测试阶段晋级。

## 5. 多代落后库错 pin

使用官方 storage API 创建缺少 `direct-llm/1` 与 `verifier-runs/1` 的临时旧库，并通过官方 `initialize` 写入旧 build 的 ACTIVE generation；未手工修改账本。随后用当前制品 pin 调用真实 `startInstalled(open)`：

- 返回 `FENCED`。
- `direct-llm/1` 未留下记录，`verifier-runs/1` 未应用。
- `direct_llm`、`dispatch_verifier_run`、`verifier_no_effect` 均未创建。
- revision、ACTIVE generation 与升级前完全一致，writer lock 已释放。

因此，只读审查提出的“中间迁移可能先落地”疑点被原生结果排除：所有缺失迁移在同一事务中，后续 fence 失败会回滚前面的迁移。

## 6. 性能

Windows、Node 24.21.0，每档预热后采样 31 轮；单位毫秒。

| 历史行数 | repeat p50 | repeat p95 | fresh p50 | fresh p95 | writes |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1,000 | 25.242 | 37.827 | 25.163 | 32.247 | 68 |
| 10,000 | 25.587 | 31.258 | 25.593 | 34.104 | 68 |
| 50,000 | 25.330 | 36.320 | 25.347 | 28.836 | 68 |

50,000 对 1,000 行的中位数比为 repeat **1.003×**、fresh **1.007×**，未出现随行数接近线性的增长；写次数保持 68。M01 的 EXPLAIN 与冷重开用例同时确认实际索引查找。

这些数字仅是本机合成账本数据，不是生产吞吐门槛；不含初次建索引、升级、备份或恢复时间，也不与 Linux 候选的绝对耗时直接比较。

## 7. 夹具修正与非产品问题

- 主版本先完成正向恢复。为避免观察控制文件提前触发影响负向步骤，另建 v1.0.1 执行拒绝矩阵；只调整夹具写控制文件的时机，没有修改产品或应用账本。
- v1.0.1 首次 IT 因夹具复用 `it-recovered` 被产品正确拒绝。受控 Host 冷重启仅重置夹具序号，新检查点随后形成预期 UNKNOWN。
- 多代检查的首个夹具在官方 `initialize` 前记录 revision，导致自身基线比较错误；改为在初始化后记录即通过。该修正不涉及产品。

## 8. 清理、证据与剩余限制

临时 Host 已停止，4192/4193 无监听，临时 writer lock 均不存在。最终 `git diff --exit-code` 为 0，`git status --short` 仅显示 R3 包的 15 个 staged 文件；工位和 R2 原暂存工位均保留。

脱敏证据：

- `R3-NATIVE.json`：机器可读逐项结果。
- `R3-BROWSER-EVIDENCE.json`：主流程、run 去重、QA、恢复及脱敏派发摘要。
- `R3-RECONCILE-MATRIX.json`：七次核销调用前后摘要和状态。
- `R3-MIGRATION-MULTIGEN.json`：多代 fence 与事务回滚读回。
- `R3-PERFORMANCE.json`：三档性能数据。

剩余限制是受信边界仍依赖宿主正确认证独立 reviewer 并核对精确的外部无效果观察。本轮没有真实外部执行记录，因此不能据此声明真实供应商、外部 CI、生成质量或生产部署已验收。
