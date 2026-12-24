# Tally v2.2.0 R6.1 · 安装入口修复独立原生验收

2026-12-24 · **PASS_WITH_LIMITATIONS**

## 1. 结论

R6.1 包一致性、Windows 全量回归、实际重新打包、真实 `startInstalled` 双端口注入、ZCode 内置浏览器双局部修复、独立 QA、Git/Docker 重放和 R6 Pilot 计划核对均完成。R6 的 **`INVALID_PORTS` 阻断已消除**，没有使用直接路由或其他旁路。

真实模型仍为 **NOT_RUN**：未沿用 R5 授权，未注入真实密钥、未发起供应商请求。未修改产品源码、评分、测试断言或锁文件，未提交、推送、创建 PR、合并、发布或部署。

## 2. 源码与回归

| 项目 | 结果 |
| --- | --- |
| ZIP SHA-256 | `70e300d91e1495870d86e7e0da98095341ac6acaf3173161228b61f02f168753`，匹配 |
| 包内 SHA256SUMS | 20 个校验对象全部匹配 |
| R5 产品基线 | `1c6aa44aa81e8624c93e4027a603316f3958ccb9` |
| R6 中间树 | `c7d407333ffa5051553b1fa7e41b1a5328bde15b` |
| R6.1 最终树 | `0942e64ff180010eaf390b9397ab0e742462943b` |
| R6.1 相对 R6 增量 | 2 文件，+56 / −0 |
| Node / SDK | 24.21.0 / 0.11.11 |
| 制品 | 827 文件，pin `4ebdafc361e230cc5374135cd244a325a300f00efea7e5a32170937a2cf765a1` |
| 固定 Docker 镜像 | `sha256:e78155017c96eb5e3427cde6346b0a739c792f1a689a8fdfb0f8a7661f2dd2c4` |

- 四包类型检查通过；Business **196/196**、Web **167/167**、节点 **1099/1099**、J01–J08 共 46 条记录。
- 与云端 1100 项的差异由 `Verify-Local` 明确列出：`cloudOnly` 为一个 Linux 专用调度用例，`localOnly=[]`，不是漏测。
- 安装恢复、内容漂移拒绝、冷重开去重和图书 HTTP 探针均通过。
- M01 的 relocated installation 与 I01 的 R6 compact D1 均实际执行；R6.1 专项及工程修复共 **25/25**。
- R5 历史复算与冻结 `r5-diagnosis.json` 完全一致，旧评分未改。

## 3. Fixture 与 Docker

- R6 fixture 为 **NOT_LIVE**：24 条轨迹、51 次受控响应、94 个唯一 run，`REPLAY_OK fixture 94`。
- regression-1 的 G 组仍为开发通过、盲测 7 项失败，未将盲测答案回流。
- A/G 的受控故障注入不同，不能对比受控成功率。
- Docker 使用本机 npipe Linux 引擎和原固定镜像，保持无网络、只读根目录、非 root、无宿主挂载及资源限制。
- R4 预检返回 `DOCKER_GIT_ORACLE_OK`，R6 live 计划预检为 `PREFLIGHT_OK 12`。

## 4. 真实安装路径与 INVALID_PORTS 消除

本次重新 stage 得到新 pin `4ebdafc361e230cc5374135cd244a325a300f00efea7e5a32170937a2cf765a1`，没有复用旧 pin 或旧数据库。

1. `init` 创建全新数据库、项目和版本，首页 HTTP 200，未注入 compactAgent。
2. 停服并释放 writer lock。
3. 以同一 pin 和数据目录 `open`，将 `compactAgent` 与 `verifyEngineering` 一并传给 `startInstalled`，首页 HTTP 200。
4. `rehearsal=false`，未传 profiles、workflows 或 directFetch。受控模型只通过宿主进程内存 fetch 应答，未知请求和真实凭据均被阻断，仅接受假密钥。

这证明原 `INVALID_PORTS` 已在实际安装组合根消除，而不是仅在直接路由测试中被掩盖。

## 5. 浏览器双局部修复与独立 QA

| 步骤 | 结果与证据 |
| --- | --- |
| D1 初稿 | policy 与 service 两个初始源码字符串，单层 JSON |
| 首次 IT | `FAILED / VERIFICATION_FAILED`，policy 反例包含实际行、期望 true、观察 false |
| policy 局部修复 | 只返回 policy，service 字节保持不变 |
| 第二次 IT | 再次 `FAILED / VERIFICATION_FAILED`，service 聚合反例明确 |
| service 局部修复 | 只返回 service，已修复 policy 字节保持不变 |
| 第三次 IT | `CHANGED`，开发与候选绑定一致 |
| Q2、Q3 | 均为 `CHANGED`，开发检查子集，run 各自唯一 |
| 构建者自审 | `FAILED / QA_REQUIRED` |
| 独立 reviewer | 逐字 ACCEPT 后 `CHANGED`，最终八个任务均为 `CHANGED` 且 `reason=null` |

五个验证 run 全部唯一。成功 IT/Q2/Q3 的 candidate、`buildInputDigest`、Git tree 和文件集合摘要一致，`taskInputDigest` 按任务区分。外层 `verificationOutputDigest` 已按包含 development 的规范化收据重新计算。

关键标识：

- candidate：`82ae27f81c2c51f0836054081718ce52d200beb64a4b9b3a3fb07b05d2c31707`
- buildInputDigest：`bcb6f4ef2eb8ea478588c41f3e23639d3b1e55249c39c6114afc0f3f6f063f77`
- Git tree：`7c6c24e5d26e98cda2a3331ef90c2c0bf1991c66`
- 文件集合 candidateDigest：`e156b5eeb7db723ce0cb126579c179663afc7e735d81f7ee885c3753967afec0`
- 成功 IT/Q2/Q3 run：`8b5104cd-…`、`4bb25647-…`、`f3258608-…`

五个准确 Git 提交均再次经 Docker 重放，suite、输出摘要、失败项、违规项以及 policy/service 反例一致。未授权模块字节和旧候选均保留。非 JSON、重复问题、越权字段和重复树拒绝由 R6 专项测试覆盖；CLI 全轨迹重复树与 Host 最近失败树口径保持区分。

## 6. R6 Pilot 计划核对

| 项目 | 结果 |
| --- | --- |
| 请求模型 / 预期实际模型 | `deepseek-chat` / `deepseek-flash` |
| 路由 | `https://api.deepseek.com/chat/completions` |
| seed | `tally-6` |
| 原计划摘要 | `d02818c155a5e754970b80718ff23405b3afd5e986fd54e726275dff67964709` |
| 本次实际摘要 | **完全一致** |
| 任务 / 轨迹 | 12 / 24 |
| 最大请求 | 144 |
| 最大累计输入 / 输出 Token | 1,152,000 / 294,912 |
| 每轨迹上限 | 6 请求、48,000 输入、12,288 输出、12 次开发验证、15 分钟 |
| 预检 | `PREFLIGHT_OK 12` |
| 执行状态 | **NOT_RUN**，未获 R6 独立付费授权 |

Node 版本参与摘要；本机仍为 24.21.0，因此与原计划一致。未设置 `TALLY_R6_APPROVED_PLAN`，未注入真实密钥，现金费用为 UNKNOWN。

## 7. 清理与脱敏交付

临时 Host 已停止，4197 无监听，writer lock 不存在，未留下 `tally-*` Docker 容器。最终 `git write-tree` 与目标一致，`git diff --exit-code=0`。R6 原 BLOCKED 工位、R5 实验现场、实验 Git 对象和证据均保留。

交付文件：

- `R6-1-NATIVE.md`、`R6-1-NATIVE.json`：原生验收与计划结果。
- `R6-1-HOST-EVIDENCE.json`：启动、双局部修复、QA、摘要绑定及五次重放。
- `R6-1-FIXTURE-SUMMARY.json`：原运行器脱敏 fixture 导出。
- `R6-1-REPLAY.json`：fixture、R5 历史、Host 和计划核对。
- `R6-1-PILOT-PLAN.json`：冻结计划、预算和预检结果。

真实模型、外部 CI、任意仓库规划、发布和生产部署均为 NOT_RUN。
