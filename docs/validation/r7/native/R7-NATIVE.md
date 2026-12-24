# Tally v2.2.0 R7 独立 Windows 原生验收

日期：2026-12-24
结论：**PASS（全部免费验收完成）**。本结论不构成真实供应商质量、生产发布或付费实验资格认定。

## 1. 边界与基线

- 原生环境：Windows `10.0.26300 x64`、Node `24.21.0`、domain-harness SDK `0.11.11`。
- R7 候选 ZIP SHA256：`c8638172d74f389ce9a50ece8ca1ec3e426789e89a0164f07ba572e71055de2b`，匹配。
- 包内 `SHA256SUMS` 共 17 项，全部匹配；SDK 压缩包 SHA256 为 `5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3`。
- 新工位基于 R6.1 第一笔源码提交 `0865551b23be560c736daafdcf7f8cba96f80f19`，不是证据提交。
- 基线树 `0942e64ff180010eaf390b9397ab0e742462943b`；应用 16 文件、+1013/-4 的暂存补丁后，`git write-tree` 为 `4775db25eda199bbb4304576701fbb8d7302355c`，与要求一致。
- 最终 HEAD 仍为基线提交；R7 未提交、未推送、未合并、未发布、未部署。除候选暂存补丁外无额外未暂存源码修改。
- R6.1 独立分支 `task/tally-i724-native-r6-1-k3` 已核实指向证据提交 `91a75b1375589aed997c168a798624c11b29b866`；源码提交和证据提交分开，未创建 PR。

## 2. 类型检查与 Windows 回归

| 检查 | 结果 |
|---|---:|
| Host / Business / Contracts / Web 四包 typecheck | 全部通过 |
| Business | 196 / 196 |
| Web | 167 / 167 |
| 节点测试 | 1112 / 1112，0 失败，0 跳过 |
| J01–J08 | 8 个 journey、46 条记录全通过；live acceptance 未运行 |
| R7、双修复、安装聚焦测试 | 31 / 31 |
| SDK consumer | `SDK_CONSUMER_CHECKED 0.11.11` |

云端特有的唯一用例为 Linux 树暂停/恢复测试；Windows `localOnly=[]`，本机没有跳过项。安装制品 pin 为 `ec333b37e4b8d0adff9599fc1c614cdbbc8c3172fff616ddd78a1020ce9e008d`，共 828 个文件；恢复、漂移拒绝、冷重开、安装后图书借阅探针、R6 compact 与 R7 semantic 入口及错误配置拒绝均通过。

## 3. 免费双矩阵与重放

| 阶段 | arms | 轨迹 | 受控响应 | 唯一 run | 重放 |
|---|---|---:|---:|---:|---|
| pilot | A / G / H | 48 | 108 | 192 | `REPLAY_OK fixture 192` |
| ablation | G / B / H | 48 | 108 | 192 | `REPLAY_OK fixture 192` |

两套均为 `NOT_LIVE`，真实供应商调用为 0。重复 run 和未重放导出均被拒绝。开发证据、任务摘要、澄清、失败反馈、候选锁与盲测隔离均按设计执行；盲测反馈未反向进入提示。

云端计划使用 Node `24.24.0`，本机使用 `24.21.0`，因此冻结计划摘要不同；去除 `node`、`source`、`endpoint` 后计划一致。UUID、Git 对象和耗时会随重跑变化，不能比较整份 summary 哈希。夹具是预置行为，不用于比较模型质量或实际修复成功率。

## 4. 实际安装 Host 与 ZCode 内置浏览器

使用真实 `startInstalled`、同一安装 pin、临时 SQLite 数据库和隔离内存 fetch；未提供 profiles、workflows、directFetch 或 rehearsal 端口。所有记录的首页均为 HTTP 200。模型响应由受控夹具生成，未连接真实供应商。浏览器操作全部通过 ZCode 内置浏览器完成，未安装或运行 Playwright。

最终候选：

- candidate：`a2ba932ba1ef49d8c90ef3490829980c5f481a1cd8ea90997fde650855a5e789`
- buildInputDigest：`b83400e14cd62fafa18a3a1c1cc68e21bf7fcadcade09e64487aa8bacc50c0ff`
- 最终 Git tree：`d911ea3a6afc2a96f3c0a40e0170784d0b7367a3`
- revisionCandidateDigest：`41c6de2fc3b81576435ba8c17c99bebdb748421b1c0bc061b3fc684e87f44de8`

执行链：

1. 初始 D1 返回 policy 与 service，`semantic.mode=boundaries`；首次 IT 返回 policy 反例并为 `FAILED`。
2. 第二次 D1 仅写 policy，`semantic.mode=diagnose`，带 `EXTRA_RESTRICTION` 诊断；service 字节不变。第二次 IT 返回 service 反例并为 `FAILED`。
3. 第三次 D1 仅写 service；已修复 policy 字节不变。第三次 IT 为 `CHANGED`。
4. Q1、Q2、Q3 均为 `CHANGED`。Q2/Q3 是开发子集，不是外部盲测。
5. 构建者在自由输入逐字提交正确 `ACCEPT <candidate>`，结果为 `FAILED / QA_REQUIRED`。
6. 独立 reviewer 对同一候选提交相同指令，结果为 `CHANGED / reason=null`，测试阶段 4/4 完成。

三次 IT、Q2、Q3 共五个唯一 run。已从五个真实 bare Git 仓库的精确提交重新读取文件字节，并在隔离 Docker 中重放；suite、通过/失败集合、scope、development evidence 和外层 verificationOutputDigest 全部匹配。buildInput、taskInput、candidate、revisionCandidate 等摘要层级分别核对，未混用。

早期失败项目、UNKNOWN/CONCURRENT 保护、外部夹具修正、浏览器重试及初版资源探针采样失败均保留在本机；未修改账本或断言绕过保护。普通项目原协议及需求与可信绑定不一致时的拒绝由聚焦安装/工程回归覆盖。

## 5. Docker 隔离与免费预检

实际启动并 inspect 的容器满足：

- 固定镜像 `sha256:e78155017c96eb5e3427cde6346b0a739c792f1a689a8fdfb0f8a7661f2dd2c4`，`--pull=never`；
- network `none`、只读根文件系统、drop `ALL` capabilities、`no-new-privileges`；
- UID/GID `65534:65534`，无宿主 mount/bind；
- 内存 128 MiB、1 CPU、32 PIDs；检查后容器已删除。

冻结 pilot 计划摘要：`112260dac5b7819ce52c78b31c8b330f5e7702bc7464f21ec4ba8f59edc11d4a`。预算为 48 轨迹、288 请求、2,304,000 输入 Token、589,824 输出 Token；每轨迹 6 请求、48,000 输入、12,288 输出、12 checks、900,000 ms。参考与错误实现预检结果为 `PREFLIGHT_OK 8`。

未设置批准变量，未注入真实凭据，未沿用 R6 授权；未执行 live run 或付费消融，现金费用为 `UNKNOWN`。

## 6. R6 历史 Token 复算

使用 R7 `metrics.mjs` 对原始 R6 行级摘要复算，与随包 `R6-ACCOUNTING.json` 完全一致。

| 组别 | 澄清 | 首次生成 | 语义修复 | 格式纠正 | 合计 |
|---|---:|---:|---:|---:|---:|
| A | 966 | 6507 | 2471 | 0 | 9944 |
| G | 807 | 5353 | 2558 | 0 | 8718 |

每组请求只归入一个互斥类别。此前 G 的 3198 是两道澄清题的整轨迹消耗，不是 clarification-only 消耗；总 Token 与评分不变。两组总计 18,662。

## 7. 独立复核、限制与清理

规则隔离、严格 JSON、冲突零派发、SDK WorkflowElement、修复范围、缓存失效、盲测隔离、事件链与公平性见 `R7-CODE-REVIEW.md`，独立结论为 `PASS_WITH_LIMITATIONS`，阻断项为 0。额外资源探针通过六位整数、分支/比较上限、4096 表上限、两类上下文上限和 malformed witness 派发前 fail-closed 检查；题库外十进制 `n >= 2.5` 也以 `NEEDS_RULE_REVIEW` 拒绝，未发生静默截断。

本验收不证明一般自然语言规则归纳、任意仓库修复能力、真实 DeepSeek 质量或生产资格。代码层非阻断限制、两项低严重性健壮性注意和诊断改进项保留在独立复核报告中。

Host 已停止，4198 无监听，Tally 容器为 0，空 writer lock 已删除；三个受控项目的假 API 密钥文件均已删除。项目、账本、Git 对象及全部历史失败现场仍保留在本机。交付 ZIP 仅含脱敏报告和摘要，不含数据库、原始提示/响应、密钥、私有绝对路径、实验 Git 对象或原始日志。
