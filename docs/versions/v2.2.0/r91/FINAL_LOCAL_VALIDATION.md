# Tally v2.2.0 R9.1 · 最终本地真实环境验证

OUTPUT_LABEL=TALLY_V220_R91_FINAL_LOCAL_VALIDATION

本记录属于实现方的本地真实验证，不是 V01/Z01 独立终验，不改变 [工程范围收官](CLOSEOUT.md)。PR #782 保持 Draft，不合并、不发布。所有模型、CLI、安装版 Host 和进程结果均来自实际执行；没有用模拟结果替代真实 PASS。

## 源码与环境

| 项目 | 值 |
|---|---|
| 基线 HEAD / TREE | `c55498ab256d4bbdd3d0a25a8db44bd06d2a3aeb` / `71946c7056a5abcdd089835ab763f5b841c43555` |
| 验证源码 HEAD / TREE | `32db6d93bcfe693417c6df2f17867c6f52f8848b` / `b06d6a0a6685597d81852c60b48ad8d5633f6f45` |
| OS / Node | Windows 11 Pro 26H2，10.0.26300 x64 / Node.js 24.21.0 |
| Python / 浏览器 | 任务隔离 Python 3.12.13 + Playwright 1.66.1 / Chrome 159.0.8154.113 |
| Codex / ZCode | 0.143.0 / 0.18.4，均使用可信绝对路径 |
| 证据日期 | 2026-12-30 |

验证源码提交只包含产品修复、自动化回归和验证脚本；本文件及脱敏回执在后续文档提交中加入。

## 总结

| 项目 | 状态 | 真实证据边界 |
|---|---|---|
| L01 外部 LLM Task Chat | **PASS** | `chat.mjs --live` 与实际 staged 安装版均使用 DeepSeek `deepseek-flash`。缺 HEAD 追问、修订、确认、继续原任务、后续消息、刷新恢复，revision 1/2/3 与 confirmed 已核对。GitHub 为合成数据。 |
| L02 Codex / ZCode | **PARTIAL / BLOCKED（Codex）** | 安装版 init/open CLI 发现通过；ZCode 真实写入、取消、进程回收、新实例对账和外部进程保护通过。Codex 已登录，但服务端对所选模型返回账号不可用，保持 BLOCKED。 |
| L03 安装版 Host 受管 Agent | **PASS（真实 Host 全链路）** | 实际安装包、生产 HTTP、可信 workflows、dispatch.cli、Permit、真实 broker/CLI、写入/diff、取消、Host 重开对账、Attempt 归档、外部进程保护通过，受管启动总数为 2。暂停只引用 E01 状态机回归，标 REFERENCE_ONLY，不冒充 Windows 实机暂停。 |
| L04 Windows 回归 | **PASS** | R81 401/401、730 秒，R82 140/140、1221 秒，均 0 failed、0 skipped、exitCode 0。H11 13/13、M01 local-launcher 6/6、M01 全组 19/19、Web 178/178、R91 6/6、审查聚焦 61/61 均通过。 |
| L05 远端 CI | **NOT_TRIGGERED** | 基线 check-runs 与 commit statuses 均为 0；Woodpecker push/PR 只匹配 main 或 version/*。未修改分支规则制造 PASS。 |

P0：无未关闭项。P1：本轮发现的可信 TASK 接线、Host 取消及观察归档缺口已修复并实测关闭。P2：Windows staged 原生模块清理和 R82 入口预算已修复；Codex 账号模型访问仍 BLOCKED，真实 Windows 暂停未单独执行，既有 Vite 大分块警告保留。Codex/暂停/CI 均不改写为 FAIL 或 PASS。

## L01 · 真实外部 LLM

先调用 DeepSeek `/models`，账号目录实测为 `deepseek-flash`、`deepseek-v4-pro`，本轮选择前者。未记录 API Key、认证文件或 Token。

1. `npm --prefix apps/tally-web run build -- --manifest` 通过，只有既有大分块警告。
2. `node tests/v220/nodes/R91/chat.mjs --live` 返回 `R91_CHAT_PASS LIVE_MODEL FIXTURE_GITHUB`。
3. 新增 `node tests/v220/nodes/R91/installed-chat.mjs`， staged 安装包 init/open、生产 Web/Host、真实模型和 Chromium 完整执行，返回 `R91_INSTALLED_LIVE_CHAT_PASS`。
4. 两次均覆盖缺失 HEAD 的追问、修订交接、确认继续、后续消息和刷新恢复。安装版另从 SQLite 核对 `[1,false]、[2,false]、[3,true]`，第三次 issues 为空且绑定原 T1。

证据：[源码 live 回执](evidence/final-local/L01-live-chat.json) · [安装版回执](evidence/final-local/L01-installed-chat.json)。

## L02 · 真实 CLI 与 Provider

`installed-cli.mjs` 在安装版 init/open 均识别 Codex 0.143.0 和 ZCode 0.18.4；未认证 401、忽略不可信查询路径、实例接口及 Windows 清理通过。

`r91-agent.mjs` 最终回执：ZCode `PASS_REAL_SIMPLE_TASK`、`PASS_MANAGED_CANCEL_AND_PROCESS_ISOLATION`、`PASS_NEW_PROVIDER_RECONCILE`、`PASS_EXTERNAL_UNCHANGED`。Codex 的真实登录状态为 ChatGPT 已登录。`codex debug models` 返回通用目录 gpt-5.5、gpt-5.4、gpt-5.4-mini、gpt-5.3-codex、gpt-5.2、codex-auto-review；实际执行仍由服务端裁决：

- gpt-5.3-codex：`model_not_found / model_not_in_accessible_catalog`；
- gpt-5.5：明确提示 ChatGPT 账号不支持；
- gpt-5.4：同样明确提示 ChatGPT 账号不支持。

没有继续盲目枚举，没有把启动或目录输出记成任务成功。证据：[CLI 发现](evidence/final-local/L02-installed-cli.json) · [真实 Agent 回执](evidence/final-local/L02-agent.json)。

## L03 · 安装版生产 Host 全链路

`tests/v220/nodes/R91/managed-agent.mjs` 在独立临时目录创建 staged 安装包、SQLite 数据、同一隔离项目的两个版本及独立 Git worktree。可信 workflows 提供实际计划、独立 reviewer/approver、冻结、任务检查点、Permit 和 dispatch.cli；broker 只按 commandPin 启动真实 ZCode，无 shell，观察实际 PID 树。这里的 broker 是验证组合根中的真实进程实现，不是管理员安装的原生 `tally-scope-v1`；本项证明 Host 授权、账本和生命周期，不额外声称 OS 网络隔离或原生 broker 认证。

实际顺序：创建项目/版本 → 两个 implementation D1 任务会话完成 → READY → 真实 HTTP 派发 → 第一项 `src/result.txt` 内容 `HOST_R91_OK` 与 diff/tree 检查 → 第二项 RUNNING → `/cancel` → CANCEL_REQUESTED → Host stop/open → observe → CANCELLED → 第一项仍为 CHANGED。启动计数严格为 2，无重复 start；两个 Attempt 均完成登记；无关 Node canary 的 PID 保持存活。

最终输出 `R91_INSTALLED_MANAGED_AGENT_PASS`，[脱敏回执](evidence/final-local/L03-managed-agent.json)。Provider 直接调用证据来自 L02，CLI 发现来自安装版 inventory，三者没有相互替代。暂停仅有 E01 `PAUSE_REQUESTED/PAUSED/RESUME_REQUESTED` 状态机证据，标 `REFERENCE_ONLY_E01`。

### 本轮产品修复

- Executor/dispatcher/runCli 增加真实取消状态与最终授权复核；Host 增加 `/cancel`，Web 使用独立“取消运行”动作，暂停路径不变。
- 安装版可信 workflows 的 TASK 不再被强制 NOTES_ONLY/APPROVAL，targetRevision 读取当前 DAG；无 workflows 的本地只读行为不变。
- Host workflow 显式登记 Attempt 开始/结束，观察分支注入同一 archive；workspace 只写路径摘要 ID。
- ZCode 使用零模型 argv 占位符和固定配置摘要；Codex 仍要求一个模型占位符。受管 broker 将已固定 stdin 安全转换为 ZCode `-p` 内容。
- E01/E03/H10 增加取消、瞬时树、模型参数及不重复启动回归；审查再补取消重试、超时取消、空 workflow、旧 Attempt、退出码和 task-index 反例，最终聚焦 61/61。
- 取消信号失败可重试，TIMEOUT_PENDING/UNKNOWN/UNRESOLVED 保留取消入口；CANCELLED 不被 TIMEOUT_PENDING 覆盖，Attempt 与 task-index 均保留 cancelled 状态。
- `cliArchive` 显式区分新 managed 路径与旧一参 observe；升级前无 Attempt 的运行先补登记再归档，旧 provider 不被迫提前登记。

## L04 · Windows 回归

| 命令/组 | discovered | passed | failed | skipped | exitCode | 实际耗时 |
|---|---:|---:|---:|---:|---:|---:|
| `verify.mjs --task R81` | 401 | 401 | 0 | 0 | 0 | 730 秒 |
| `verify.mjs --task R82` | 140 | 140 | 0 | 0 | 0 | 1221 秒 |
| H11（含 Windows Node ZCode 探针） | 13 | 13 | 0 | 0 | 0 | 2.19 秒 |
| M01 local-launcher（含 PowerShell 生命周期） | 6 | 6 | 0 | 0 | 0 | 25.32 秒 |
| M01 全组（含上行 local-launcher，重叠不累计） | 19 | 19 | 0 | 0 | 0 | 98.07 秒 |
| Web | 178 | 178 | 0 | 0 | 0 | 2.08 秒 |
| R91 门禁 | 6 | 6 | 0 | 0 | 0 | 通过，含 Host/Engineering 类型检查、Web 和构建 |
| E01/E03/H07/H10/R91-access 审查聚焦 | 61 | 61 | 0 | 0 | 0 | 5.66 秒 |
| R9/H01 + I01 工程授权兼容 | 20 | 20 | 0 | 0 | 0 | 64.80 秒 |

R81/R82 的完整全组 PASS 在 `e8bef4ba37a58921aca6f3a79ed3f189edca8df5` 冻结 worktree 后取得。最终 `32db6d93bcfe693417c6df2f17867c6f52f8848b` 仅增加 Attempt 分页/竞态处理及 E03 反例，之后复跑 61 项聚焦和真实 L03；没有为这一小增量无意义地再跑两轮全量。

R82 首轮 900 秒预算实际 TIMEOUT，未产生通过报告；只把入口预算改为 1800 秒，未删减用例。最终 R82 在冻结 worktree 与本机代理下 140/140、exitCode 0、1221 秒通过。runtime-gate 为 0 findings，生产构建只有既有大分块警告。源码 `verify --ci` 另通过 246 项、39 项按私有 SDK 策略 NOT_RUN，不代表远端流水线。[聚焦计数](evidence/final-local/L04-focused.json) · [R81 耗时](evidence/final-local/L04-R81-elapsed.json) · [R82 耗时](evidence/final-local/L04-R82-elapsed.json)。

## L05 · CI

`gh pr checks 782` 返回 no checks；基线提交 `check-runs total_count=0`，commit `statuses=[]`。`.woodpecker/ci.yaml` 的 push/pull_request 分支过滤为 main、version/*，当前 task 分支不符合，记 **NOT_TRIGGERED**。未出现 Woodpecker 失败日志，不需要从 Drive 拉取失败日志，也未改 CI 规则。

## 失败尝试、根因与重跑

以下均发生在 Windows、Node 24、上述基线到验证源码的同一工作过程中。驱动错误与产品缺陷分开记录；只有最终实际重跑结果进入 PASS。

| 尝试 | 失败现象 | 根因 | 修复及重跑 |
|---|---|---|---|
| Codex `.cmd` | r91-agent 归 FAIL | Windows `shell:false` 不应以 `.cmd` 作为受管子进程 | 改用包内原生 `codex.exe`；随后得到真实模型目录拒绝，分类恢复为 BLOCKED |
| Codex 三种模型 | 服务端 400 catalog unavailable | 通用目录不等于账号执行权限 | 不继续枚举；Codex 保持 BLOCKED，ZCode 全链路通过 |
| installed-cli 两次清理 | 功能 PASS 后 EPERM；增加重试仍失败 | 当前进程加载 staged SQLite `.node` | 子进程执行、父进程退出后清理，最终 INVENTORY_PASS |
| 子进程参数校验 | 两个新脚本首次 Unsupported test option | argv 数量少算 node/script 后参数 | 修正驱动参数检查，最终通过 |
| managed-agent 导入 | ERR_MODULE_NOT_FOUND | 验证脚本相对层级错误 | 修正导入后进入真实 staged 流程 |
| 初版计划 | INVALID_GOAL/CAPABILITY | 错用无 writeSet 的 requirements/architecture | 改用 implementation D1 与合法能力，IT 不冒充 Agent |
| implementation 节点 | BAD_TASK D1 | writeSet 裸文件名违反必须含目录的合约 | 改 `src/result.txt` / `src/cancel.txt`，未放宽校验 |
| 计划保存 | INVALID_INPUT/SCOPE | facts.upstream 未绑定已验证 architecture 摘要 | 绑定实际上游 digest 后计划通过 |
| review/freeze | INVALID_INPUT | trusted facts 权限不足；冻结者不是审批者 | 补真实权限声明，由 approver 冻结，独立 reviewer 不变 |
| 任务完成 | NOTES_ONLY、WAITING/APPROVAL、第二版本 CONFLICT | 安装版可信 TASK 接线缺口及 targetRevision 错源 | 三处最小产品修复；两个版本均 REQUESTED/READY |
| 首次 dispatch | 409 CONFLICT | 驱动展开 TaskKey，而生产 API 要求 `key` 对象 | 修正 HTTP 形状；预览 READY 后真实派发 |
| 首次 runCli | UNKNOWN/FORBIDDEN | 将 attemptId 当 requestId 新建 Permit | 同一 Permit 按 request/attempt 绑定，严格校验通过 |
| Attempt 登记 | INVALID_INPUT workspace | 把绝对路径写入 opaque workspace ID | 改路径摘要 ID，实际执行目录不变 |
| 结果观察 | UNKNOWN，archive undefined | observe 未注入 Host Attempts | 生产 workflow 注入 archive；真实 CHANGED 与日志归档通过 |
| 首次取消 | UNKNOWN/UNRESOLVED | taskkill 后 close 未到，暂时无完整树 | 保持 CANCEL_REQUESTED，重开后取得退出证据 CANCELLED |
| 一次真实任务 | 120 秒轮询仍 RUNNING | 外部模型时间波动，窗口短于 Permit 预算 | 观察窗口改 240 秒；无伪 FAIL，最终全链路 PASS |
| installed-chat 首轮 | 浏览器结束但断言 undefined !== 0 | 把 child exit 回调的数字当数组 | 修正驱动回调，安装版 LIVE_CHAT_PASS |
| R81 首轮 | 测试 401/401，typecheck exit 2 | 与正在修改的源码并发执行 | 源码稳定后串行复验 401/401、exitCode 0 |
| 只读审查反例 | 取消重试、超时终态、空 workflow、旧 Attempt、退出码与取消投影缺陷 | 正向全链路未覆盖失败注入、升级兼容和列表投影 | 修复后 60 项反例通过，真实安装版全链路再次 PASS；不作独立验收结论 |
| 二次复核 | finished Attempt 重复补记失败、Web 拒绝 CANCELLED | reconcile 未区分 finished/缺失；客户端仍按四态校验 | 已完成只读、确认 executor 后补登记；Web 全链路接受 CANCELLED，60 项聚焦与 Web 178 项通过 |
| Attempt 分页复核 | 超过 200 条时可能误补记并触发 ATTEMPT_FINISHED | 只读第一页，且 finished 与补登记存在竞态 | 遍历 nextCursor、限制页数，finished 竞态只读；跨页/竞态反例与真实全链路通过，聚焦 61/61 |
| R82 首轮 | 900 秒 TIMEOUT、无报告 | Windows 全组超过预算 | 预算改 1800 秒；最终结果见上表，未减少测试 |
| R82 无代理全组 | 133/140，7 项失败；耗时 1190 秒 | `api.github.com` 直连 ECONNRESET，真实上下文预览无法生成 | 使用工作区既有 127.0.0.1:10808 代理和 Node 24 `NODE_USE_ENV_PROXY=1`；不改产品网络契约 |
| R82 首次代理全组 | 138/140，2 项失败；耗时 1267 秒 | 一项为运行中编辑源码触发 T08 worktree 一致性反例，另一项为 W03 间歇网络不可达 | 提交并冻结源码后重跑；失败记录不写成网络全通过 |
| R82 后台重启前的一次尝试 | 0 字节日志、无耗时回执、无对应进程，NOT_RUN | 后台任务未形成可核验执行记录，空日志不能证明产品失败或超时 | 不猜根因、不记 PASS/FAIL；以提交源码重新启动，采用最终完整报告 |

可复用经验同步写入 [EXPERIENCE.md](EXPERIENCE.md)。关键原则是：真实拒绝码优先于猜测；功能 PASS 与清理 PASS 分开；CLI 目录不等于账号权限；暂停、取消、重启对账和 Provider 直调不可互相替代。

## 复验入口

```sh
npm --prefix apps/tally-web run build -- --manifest
node tests/v220/nodes/R91/chat.mjs --live
node tests/v220/nodes/R91/installed-chat.mjs
node tests/v220/nodes/R91/installed-cli.mjs
node scripts/v220/r91-agent.mjs
node tests/v220/nodes/R91/managed-agent.mjs
node scripts/v220/verify.mjs --task R81
node scripts/v220/verify.mjs --task R82
node scripts/v220/verify.mjs --task R91
```

真实验证需要本机已有凭据、可信 CLI 绝对路径、Python Playwright 和 Chromium。`TALLY_HOST_EVIDENCE`、`TALLY_CHAT_EVIDENCE`、`TALLY_AGENT_EVIDENCE` 只写仓库外临时目录。本文及 `evidence/final-local/` 不含密钥、Token 或认证文件。

## 证据位置

- 仓库脱敏回执：`docs/versions/v2.2.0/r91/evidence/final-local/`
- 本地完整命令日志：`D:\xDev\_tmp\tally-i782-r91-k3\final-local\`
- 失败现场只用于诊断的临时 staged 目录不作为成功证据；最终 managed-agent 与 installed-chat 均由父进程清理临时目录。

最终结论仅覆盖上述本地真实环境及验证源码。Codex 模型任务仍 BLOCKED，Windows 实机暂停为 REFERENCE_ONLY，远端 CI 为 NOT_TRIGGERED；不据此签署完整版本独立验收。
