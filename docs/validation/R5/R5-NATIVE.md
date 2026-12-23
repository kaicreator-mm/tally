# Tally v2.2.0 R5 · 独立原生验收报告

2026-12-23 · **PASS_WITH_LIMITATIONS**

## 1. 结论

R5 包一致性、Windows 全量原生回归、安装验证、fixture 完整证据重放、真实裸 Git/固定 Docker 双模块验证，以及 ZCode 内置浏览器 Host 工程闭环均通过。未发现需要云端修复的产品 FAIL。

真实供应商 pilot 为 **NOT_RUN**：没有获得 R5 独立的模型、准确路由、预期返回标识、批准计划摘要和新预算授权。R4 授权未沿用，本机旧 DeepSeek 密钥未使用，未创建 live 计划、未发起供应商调用。Ablation、formal 和 repair 同样为 NOT_RUN，不能给出真实模型质量或效率结论。

本轮未修改产品源码、评分、断言或锁文件；未提交、推送、合并、发布或部署，未运行原 Task DAG 的 apply/resume，未安装或使用 Playwright。

## 2. 一致性与环境

| 项目 | 结果 |
| --- | --- |
| 包 SHA256 | 18 / 18 全部匹配 |
| R3 基线 | `d8e3fb4a0ddaa16d9a0735c1681437533e65f1d0` |
| R4 中间树 | `6e857ca0551d62e616e047e7517476b83be8868b` |
| R5 最终树 | `e6b5d69aeb076bb2cbfdd1c29ae57f750570bbe5` |
| R5 增量 | 13 文件，+1044 / −6；与 R4 合计 21 个 staged 文件 |
| Node / SDK | Node 24.21.0 / SDK 0.11.11 |
| SDK 包 SHA-256 | `5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3` |
| 制品 | 826 文件，pin `72b2082c33c77bc0b3777013895636e1b3809b2fd20305090c7fcf8ff685d698` |
| Docker | 本机 npipe Linux 引擎，非远程上下文 |
| 固定镜像 | `sha256:e78155017c96eb5e3427cde6346b0a739c792f1a689a8fdfb0f8a7661f2dd2c4` |
| 浏览器 | 仅 ZCode 内置浏览器 |

按 R4 已验证方式恢复原锁 hoisted 依赖布局，Web `esbuild` 可见，Host 生产闭包无 pnpm 链接。未通过改产品、测试或打包门处理环境问题。

## 3. Windows 原生回归与安装

| 检查 | 结果 |
| --- | --- |
| Host、Business、Contracts、Web 类型检查 | **PASS**，4 组 |
| Business | **PASS**，196 / 196 |
| Web | **PASS**，167 / 167 |
| 全部节点 | **PASS**，1091 / 1091，0 失败、0 跳过 |
| J01–J08 | **PASS**，8 个旅程、46 条记录 |
| 安装恢复与漂移 | **PASS**，恢复成功、漂移拒绝 |
| 冷重开 | **PASS**，R1 FAILED 与 R2 RESERVED run 重放均被拒绝 |
| 图书借阅 HTTP 探针 | **PASS** |
| Windows 汇总 | `WINDOWS_REGRESSION_OK` |

## 4. Fixture、Git 与完整证据重放

冻结计划摘要：`8f4ef636115377af4752fd58d674632e5238374a652ddcb1abd5fbd877116867`。

- **24 条轨迹、64 次受控响应、96 个唯一验证 run**全部完成，`REPLAY_OK fixture 96`。
- 报告状态严格为 **NOT_LIVE**；A/F 最终成功率均为 12/12，F−A 差值 0、12 个平局。
- A 使用 26 次受控响应，F 使用 38 次；这些次数只验证编排，不是供应商调用。
- fixture 的输入/输出用量 0 表示未请求供应商，低耗时没有真实模型含义。
- `Assess.mjs` 复算状态、统计、对比和唯一 run 一致；正式资格仍为 `REQUIRES_REVIEW`，任务家族和共享模块限制已保留。
- 所有实验 Git 对象来自新建无远端裸仓库，候选范围、父提交、文件集合、run 和输出摘要均通过重放。

Fixture 参考实现与故障实现的预检不能独立证明规则本身正确，也不能与真实模型结果合并统计。

## 5. Docker 隔离与双模块 Agent

R4 预检返回 `DOCKER_GIT_ORACLE_OK`。另对 R5 pilot 全部 12 题执行真实裸 Git + Docker 双模块 oracle：

- 每题分别提交初始故障文件集合和参考文件集合，读取准确 Git 对象后运行。
- 参考实现全部通过，初始故障实现全部被检出。
- 共 **24 个独立验证 run**，仓库均无远端。
- `candidate/src/policy.mjs` 与 `candidate/src/service.mjs` 的文件范围、候选摘要、tree 和输出摘要一致。

容器使用无网络、只读根目录、非 root、无宿主目录挂载、capability 移除、no-new-privileges 和资源上限；模型代码不在宿主直接执行。

## 6. ZCode Host 工程闭环与独立 QA

本项使用**受控模型 + 真实裸 Git + 真实 Docker**，不是 live 模型结果。

1. `business-0` 的 D1 首稿为初始故障双模块，首次 IT 为 `FAILED / VERIFICATION_FAILED`，`dev-0` 至 `dev-3` 均失败。
2. 第二次 D1 请求明确携带旧构建和失败事实；新旧 `inputDigest` 不同，旧候选保留。这里是 failure repair，不是格式 correction，因此 `correctionUsed=false` 符合协议。
3. 修复后的 IT、Q2、Q3 均为 `CHANGED`，四个验证 run 全部唯一。
4. 成功 IT/Q2/Q3 的 candidate、`buildInputDigest`、Git tree 和文件集合摘要一致；`taskInputDigest` 按任务不同。
5. `evidenceVersion=2` 已逐条验证。`buildInputDigest` 绑定 D1 输入，`taskInputDigest` 绑定当前任务，`candidateDigest` 绑定批准候选。
6. Host `candidateDigest` 是提案摘要；`summary.revision.candidateDigest` 是双文件集合摘要，两层不同且分别核对。外层 `verificationOutputDigest` 已按规范化收据重新计算。
7. Q2/Q3 是开发检查的两个子集，不是新增独立覆盖。
8. 构建者自审逐字 ACCEPT 被拒绝为 `QA_REQUIRED`；独立 reviewer 放行后为 `CHANGED`。最终八个任务均为 `CHANGED` 且 `reason=null`。
9. 首次失败及三次成功的准确 Git 字节均再次经 Docker 重放，suite、输出摘要、失败项和违规项一致。

成功候选与树：

- candidate：`429c3c85409ccc71c711dffab6691094a62cf26b411e629b9b8a3f66aad30fb6`
- buildInputDigest：`9682b1e5bb9b6fec945bc801b8366f72e9a5bb562108ba1b68603b0da19f5b12`
- Git tree：`7c6c24e5d26e98cda2a3331ef90c2c0bf1991c66`
- 文件集合 candidateDigest：`e156b5eeb7db723ce0cb126579c179663afc7e735d81f7ee885c3753967afec0`
- IT/Q2/Q3 run：`e72968ee-…`、`50604496-…`、`d1ab6365-…`

## 7. 真实供应商 pilot

状态：**NOT_RUN**。

缺少以下 R5 独立条件：新模型及准确路由、预期实际返回标识、冻结计划的批准摘要，以及本轮明确预算授权。旧 R4 调用额度和旧密钥均未使用。

- live 计划：未创建。
- 供应商调用：0。
- 现金费用：`UNKNOWN`，未猜测。
- Ablation、formal、repair：均为 NOT_RUN。
- 后续必须先由云端复核 pilot 计划和额度，再单独批准 `TALLY_R5_APPROVED_PLAN`；不得直接进入大规模正式实验。

## 8. 清理与脱敏交付

临时 Host 已停止，4195 无监听，writer lock 不存在，未留下 `tally-*` Docker 容器。最终 `git write-tree` 仍为 `e6b5d69aeb076bb2cbfdd1c29ae57f750570bbe5`，`git diff --exit-code=0`，只有包内 staged 文件。实验 Git 对象、完整事件和原始凭据留在本地。

交付文件：

- `R5-NATIVE.md`、`R5-NATIVE.json`：原生验收报告。
- `R5-FIXTURE-SUMMARY.json`：冻结 fixture 计划、逐轨迹脱敏结果与统计。
- `R5-FIXTURE-ASSESS.json`：独立 Assess 复算和敏感性情景。
- `R5-DOCKER-PREFLIGHT.json`：12 题、24 run 双模块 Docker oracle。
- `R5-HOST-EVIDENCE.json`：D1 修复、四类摘要、独立 QA 和四次重放证据。
- `R5-REPLAY.json`：fixture、Docker oracle、Host 和 live pilot 的分层重放汇总。
- `R5-PILOT.json`：真实 pilot 的 NOT_RUN 原因与后续授权边界。

外部 CI、真实用户项目、任意代码仓库自动规划、发布、运维和生产部署均为 NOT_RUN。真实模型质量和 Token 效率不能由 fixture 或 Host 受控结果推断。
