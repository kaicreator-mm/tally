# R9.1 · Windows 取消增量最终定向验证

OUTPUT_LABEL=TALLY_V220_R91_CANCEL_DELTA_FINAL_VALIDATION

本记录针对 PR #782 的取消重试增量进行 Windows 定向复验，输入为[独立增量复核](FINAL_DELTA_REVIEW.md)。正常真实进程链路与故障注入分别记录；不把测试 broker 的故障注入写成真实 Windows 信号丢失事件，也不以真实主链路通过替代反例覆盖。

## 验证源码与环境

| 项目 | 值 |
|---|---|
| PR / 分支 | #782 / `task/tally-v220-r91-engineering` |
| VALIDATED_SOURCE_HEAD | `2adde8ac717ce6753e2dccc721056544c5afb410` |
| VALIDATED_SOURCE_TREE | `1a680d4d0bfcd666620d695196ae73611af2ed5c` |
| 重点审核提交 | `eee873d17430826a1f48d3bd09e65e563fd1b85e` |
| OS / Node | Windows 11，10.0.26300 x64 / Node.js 24.21.0 |
| ZCode | 0.18.4，复用上一轮可信 CLI `C:/Program Files/ZCode/resources/glm/zcode.cjs` |
| 证据日期 | 2026-12-30 |

拉取后本地 HEAD 与 TREE 均和指定值一致。`eee873d` 将控制前观测与普通对账分开：持久化的 `CANCEL_REQUESTED` 可以保留旧树用于对账，但观测失败时不能据此再次发送控制信号；恢复完整、 confined、身份一致且根进程出生标识不变的当前观测后，才允许重试取消。

## 定向回归

| 命令 | 通过 | 失败 | 跳过 | 结果 |
|---|---:|---:|---:|---|
| `node --test tests/v220/nodes/E01/isolation.test.mjs` | 8 | 0 | 0 | PASS |
| `node --test tests/v220/nodes/E03/adapter.test.mjs` | 24 | 0 | 0 | PASS |
| `node --test tests/v220/nodes/H10/dispatch.test.mjs` | 18 | 0 | 0 | PASS |
| `node scripts/v220/verify.mjs --task R91` | 6 / 6 checks | 0 | 0 | PASS |

三个 Node 测试文件合计 50/50。R91 完整入口另确认 Host 与 Engineering 类型检查、Web 178/178、生产构建和 node:test 均通过，退出码为 0，原因为 `SOURCE_CHECKS_PASSED`。React 既有测试警告与 Vite 大分块提示保留，没有作为通过条件被隐藏。

## 真实 Windows 安装版 Host

执行：

```sh
TALLY_TEST_ZCODE_CLI='C:/Program Files/ZCode/resources/glm/zcode.cjs' \
TALLY_HOST_EVIDENCE='<任务临时目录>/managed-agent-receipt.json' \
node tests/v220/nodes/R91/managed-agent.mjs
```

实际输出 `R91_INSTALLED_MANAGED_AGENT_PASS`，回执如下：

| 检查 | 实际结果 |
|---|---|
| CLI 发现 | `PASS` |
| 真实 HTTP 派发 | `PASS_REAL_HTTP_DISPATCH` |
| 真实文件与 diff | `PASS_REAL_FILE_AND_DIFF` |
| 取消与实际进程树退出 | `PASS_REAL_HOST_CANCEL_AND_TREE_EXIT` |
| Host 重开对账且不重复启动 | `PASS_HOST_REOPEN_RECONCILE_NO_RESTART` |
| 外部进程保护 | `PASS_EXTERNAL_PROCESS_UNAFFECTED` |
| Attempt 与资源账本 | `PASS_ATTEMPT_AND_RESOURCE_LEDGER` |
| 受管启动总数 | `2` |
| Windows 实机暂停 | `REFERENCE_ONLY_E01`，本轮未执行 |

真实流程创建 staged 安装包、独立 SQLite 数据和两个隔离 Git 工作区，经生产 HTTP 完成计划、审核、冻结、READY 和 dispatch。第一项任务实际写入 `src/result.txt`，内容仅为 `HOST_R91_OK`；第二项任务进入 RUNNING 后收到 `/cancel`，先持久化 `CANCEL_REQUESTED`，随后取得进程树退出证据。Host stop/open 后对账为 `CANCELLED`，第一项保持 `CHANGED`，没有第三次启动。无关 Node canary 仍存活，至少两个 Attempt 均已完成归档且包含取消终态。

本节只证明上述正常真实进程取消链路。首次信号丢失及不可信观测拒绝重发由下一节的故障注入证明，未冒充真实 ZCode 发生的故障。

## 取消重试故障注入

E01 新增用例 `cancel retry needs a fresh confined tree even with a durable pending request` 实际通过，覆盖：

1. 第一次 `broker.signal` 抛出 `signal lost`，取消意图保留；重开 Host 后任务仍为原 Attempt。
2. 分别注入 `complete:false`、`confined:false`、builder identity 变化和根进程 birth 变化。每次取消都以 `NOT_CONFIRMED` 拒绝，对账保持 `CANCEL_REQUESTED`，信号计数不增加。
3. 恢复可信观测后再次取消成功，信号计数由 1 增至 2；启动计数始终为 1，没有重复创建进程树。
4. 旧树只用于对账，不能授权重发；恢复观测后的重试仍绑定原任务和 Permit。

该组是测试 broker 的状态机/故障注入证据，不是 Windows 原生进程信号丢失实录。它与上面的真实安装版正常取消链路互补，二者不相互替代。

## 缺陷与边界

- 本轮未发现实际产品缺陷，没有修改产品源码或测试断言，也不需要最小修复。
- 新增 P0 / P1 / P2：0 / 0 / 0。既有 Vite 大分块提示和 React 测试警告未升级为本次取消增量缺陷。
- 未重复 R81/R82 或 DeepSeek 全量验证；未改 CI 分支规则，未扩大产品功能范围。
- Codex 未重新执行，沿用既有账号模型权限 `BLOCKED`，不把 ZCode PASS 转移给 Codex。
- 本增量不证明管理员原生隔离、整机重启或 Windows 实机暂停；远端 CI 未在本次定向验证中转签。完整版本仍保持既有 HOLD，不合并、不发布。

## 结论

指定源码上的 Windows 定向回归、真实安装版 Host 正常取消链路和取消重试故障注入均通过。首次丢信号后的安全重试、不可信观测拒绝重发、恢复观测后取消、无重复启动、外部进程保护及 Attempt 终态一致性均有对应证据；证据类型和剩余边界如上，不作完整版本独立验收或发布结论。
