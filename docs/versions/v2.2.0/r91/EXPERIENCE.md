# R9.1 · 本地验证经验记录

本文件保留实际失败与修正，不把后续成功回写成一次通过。

## 环境、安装与 SDK

1. **SDK SQLite smoke 两次解析失败。** 第一次从当前目录导入不存在的 `better-sqlite3`，第二次即使从安装目录 createRequire 也证明包名错误。读取固定包 manifest 后改用实际依赖 `@photostructure/sqlite`，两个安装位置均返回 3.53.4。经验：先读锁定依赖，不把命令解析错误写成原生模块故障。
2. **Python 3.12 全局 pip 被 PEP 668 拒绝。** uv 管理解释器不允许 `pip --user` 修改，改用任务 `_tmp` 下的隔离 venv 安装 Playwright，并把 venv Scripts 放到 PATH，确保 Host worker 也使用同一 Python 3.12。
3. **pnpm 默认链接布局导致 staged `ALIAS`。** `stage.mjs` 明确拒绝符号链接。Host 改用 `pnpm install --node-linker=hoisted` 后安装版通过；生成的 pnpm lock 最终删除，npm lock 仍是唯一权威。
4. **Web 171 项最初只有 127 执行、44 跳过。** 原因是隔离布局无法解析 esbuild，不是依赖缺失的合法跳过。Web 同样 hoisted 后变为 175/175（含新增 4 项），此前失败的 Web 类型检查和 `--ci` 也随之通过。经验：测试命令退出 0 仍必须检查 skip 数。

## Executor、SSH 与 Drive

5. **`LAN200` 首次 SSH 解析失败。** 本机没有该 Host 别名；按工作区主机约定建立独立 `DE_SSH_CONFIG`，映射到 `cc@192.168.100.200` 后真实连接成功。没有把 alias 失败当成远端 Executor 失败。
6. **设备脚本的取消用例先后出现启动时间过短、状态名写错、AbortSignal 提前创建。** 60/250 ms 可能在 Node 打印 PID 前终止，且数组提前创建的 cancel signal 在 timeout 用例期间已触发。改为 1 秒、PID 文件和循环内创建 signal 后，实际 timeout/cancel 及子进程清理通过。这些均为验证脚本修正，未放宽产品断言。
7. **Drive 初次测试被清理错误掩盖。** 在传输尚未创建目录时 deletefile/purge 返回 directory not found，覆盖了首个 `OUT_OF_SCOPE`。调整为清理不覆盖主错误后，定位到验证脚本给 remote 添加了尾部 `/`，而固定契约要求 `alias:base/path`。去掉尾部斜杠后，实际 Drive 中文/空格往返及 UUID 目录清理通过。

## 真实 Agent

8. **桌面 `ZCode.exe --version` 不是 CLI 探针。** 它输出桌面日志并可能启动 GUI，不能据此判定 CLI 可用。实际 CLI 为 `resources/glm/zcode.cjs`，`node ... version` 返回 0.18.4；Host 仅支持 `zcode.exe --version` 的假设因此修复并加回归。
9. **Codex 真实任务未通过。** 用户配置的 `gpt-6.3-astra`、隔离默认 `gpt-5.5`、目录中的 `gpt-5.3-codex` 和 `gpt-5.4-mini` 均返回 `model_not_found / model_not_in_accessible_catalog`。`codex login status` 虽为 ChatGPT 已登录，也不等于有可用模型。保留 BLOCKED，未把启动过程记成成功任务。
10. **ZCode canary 在适配器环境失败、在交互环境成功。** 精确复现后得到缺少 `zcode-builtin.json`。桌面父环境提供的路径被 allowlist 清除，适配器只重建两个必需的安装/用户配置路径后，真实写入、受管取消和 reconcile 通过。配置文件内容可能敏感，构建器只传路径，不读取或记录内容；25/25 单元回归同时证明没有继承任意 `ZCODE_*` 或 API key。
11. **Agent 验证脚本自身也有两轮修复。** 修正 scripts/v220 到仓库根的 `../../` 导入，并给 reconcile 请求补 `providerId:'zcode'`。成功记录只来自最终实际进程和 Git readback，不来自脚本状态名。
12. **外部进程保护按实例 ID 检查。** 只终止适配器自己启动的 PID；取消前后既有 Codex/ZCode 实例外部分别保持 `managed:false` 且实例未消失。没有用全局 taskkill 或按进程名清理。

## 跨项目与浏览器

13. **后续项目单元测试通过不代表真实接线正确。** 安装版首次执行依次发现工程读使用 `project/version`、工程写也未转换为 Host 要求的 `projectId/versionId`。修正两处映射后，完整流程和真实重复创建去重通过。经验：多请求恢复必须同时在真实 Host 验证参数形状和读回语义。
14. **T06 Chat 失败是测试与异步 UI 的竞态。** 脚本在会话打开前点击了任务详情上的同名“交接材料”，进入 workbench 而非 `view=chat`。等待 `.c08-chat-view` 后，原只读、非默认分支和零非 GET 断言全部通过，没有删除旧覆盖。
15. **窄屏 Escape 暴露真实焦点缺陷。** `visibility 0.2s` 使布局副作用执行时链接仍不可聚焦。改为 visibility 立即生效后，首个导航链接聚焦和 Escape 关闭均通过；共享 R82 browser_j10 也完成同步修复。
16. **R81/R82 全组 TIMEOUT 不是 FAIL。** 分组实测 R81 C06 约 85 秒、C12 约 123 秒，总量远超统一 180 秒。16 组 R81 401/401、R82 140/140 最终通过。后续应让统一入口分组或提高预算，不能通过减少测试规避。
17. **M01 失败来自旧迁移构造。** `verifier-runs/1` 已不在末尾；`slice(0,-1)` 和删除中间项会制造不合法历史。按目标 ID 截断到其之前后，9 个聚焦安装/迁移测试和完整 M01 19/19 通过。
18. **旧 W01 browser/check.mjs 仍断言 R9 已移除的全局 ScopePicker。** 实测 7 PASS/3 FAIL 后脚本又在空选择器处 ERROR；当前 R9 production 与 R82 生产旅程通过。该旧脚本需单独按 R9 路由重写，不把其旧 UI 期望当成产品 P0，也不伪报 PASS。
19. **提交后审查继续发现边界问题。** 初版修复仍允许桌面 ZCode.exe、Node 探针同步阻塞、慢 canary 时取消脚本清理不足、空外部快照可形成假阳性，且 provider 配置注释不准确。分别改为 Windows 仅接受真实 cjs、异步 Host 探针、AbortController 兜底、空快照 NOT_VERIFIED 和敏感文件只传路径；真实 ZCode 全链路再次通过。经验：绿色主门禁不替代边界审查，审查发现也必须重新经验化。

## 最终本地真实验证（PR #782 c55498ab 基线）

20. **Windows 原生模块不能靠重试删除。** 安装版 CLI 检查的功能断言已打印 PASS，随后清理仍 EPERM；把重试从 5 增至 50 无效。残留只有 staged SQLite `.node`，因为加载它的测试进程尚未退出。改为子进程执行 init/open 检查、父进程在子进程退出后删除，最终 PASS。经验：先区分功能失败与加载中 DLL 的清理边界。
21. **可信 CLI 应使用原生可执行文件。** `.cmd` 直接传给 Node `shell:false` 时 Codex 用例被归为 FAIL；改用安装包内固定绝对路径的 `codex.exe` 后，CLI 发现及模型请求正常发起。账号随后对目录中的 gpt-5.3-codex、gpt-5.5、gpt-5.4 均明确返回 `model_not_in_accessible_catalog`。`codex debug models` 的通用目录不等于 ChatGPT 账号实际执行权限，停止继续枚举，Codex 保持 BLOCKED；ZCode 真实写入、取消、reconcile 和外部进程保护通过。
22. **安装版可信 workflows 的 TASK 接线存在真实缺口。** 首次真实派发前依次发现：安装版把外部 workflows 的 TASK 强制 NOTES_ONLY；解除后仍按 blocked/APPROVAL 等待；TASK targetRevision 错取版本记录修订而非 DAG 修订。三处分别最小修复，第二个版本不再因数值巧合通过，任务最终成为 REQUESTED/READY。既有本地无 workflows 的 NOTES_ONLY 行为保留。
23. **生产取消不是暂停的别名。** 原代码只有 pause/resume，没有 Host 取消。新增 executor CANCEL_REQUESTED/CANCELLED、broker cancel、runCli cancel、dispatcher.cancelOne、受信 workflow 绑定、POST /cancel 和独立 Web 按钮。信号前先持久化，取得完整空树和退出证据后才 CANCELLED；进程列表暂时为空但 close 未到时保持 CANCEL_REQUESTED，不记 UNKNOWN，更不记成功。E01/E03/H10 回归与两次真实安装版全链路通过。
24. **ZCode 不能伪造 Codex 参数。** 实测 `zcode -p -` 把 `-` 当成字面提示词，且 CLI 没有 `--model` 启动参数。通用适配器改为 Codex 仍要求一个模型占位符，ZCode 允许零占位符并依赖固定配置摘要；受管 broker 将固定的 stdin 无 shell 地转换为 `-p <内容>`。新增正反回归，真实文件写入通过。
25. **真实 Attempt 归档揭示生产边界遗漏。** Host 初次拒绝孤儿日志后，补上生产 workflow 显式开启的 Attempt 开始/结束登记，并向 observe 注入同一 Host archive。workspace 使用路径摘要 ID，不写本机绝对路径；取消完成也关闭 Attempt。直接适配器旧夹具保持兼容，安装版最终至少两个 finished Attempt 和相关日志可读。
26. **验证驱动自身的错误不记成产品缺陷。** 真实流程中修正了相对导入、子进程参数数、implementation 所需能力/上游摘要、带目录 writeSet、独立审核权限与审批人冻结、HTTP TaskKey 形状、requestId/attemptId 映射、Python exit 回调形状及 staged 清理。每处均先读实际拒绝码或持久化现场，最终未放宽产品校验。详细逐项记录见 FINAL_LOCAL_VALIDATION.md。
27. **真实模型有启动和完成时间波动。** 一次首个任务在 120 秒轮询结束仍 RUNNING，没有产生 FAIL 或成果；将轮询与 Permit 的 300 秒预算对齐为 240 秒后，同一真实流程 PASS。进程启动时 WMI 短暂返回空树也按 UNRESOLVED/RUNNING 继续观察，不当作终止。经验：外部模型超时应与授权预算一致，暂态不可观察不能升级为伪终态。
28. **Windows 统一入口预算必须按完整组实测。** R81 首轮 401/401 后因与正在编辑源码并发的 typecheck 返回 2，稳定后 401/401、exitCode 0、683 秒。R82 的 900 秒入口仍 TIMEOUT，按此前完整分组耗时调整为 1800 秒，不用减少测试或并发编辑规避；最终结果以 FINAL_LOCAL_VALIDATION.md 的实际报告为准。


29. **审查继续发现取消边界，不以真实主路径 PASS 免除修复。** 取消信号失败后原状态无法重试、超时会把 CANCELLED 改成 TIMEOUT_PENDING、TIMEOUT_PENDING 等活进程状态没有取消入口。另发现空 workflow 被误解为可执行、旧 observe/旧 Attempt 断链、退出码越界及取消投影成 SUCCEEDED。分别补取消重试、超时终态、全 in-flight 取消、实际 workflow 判定、显式 cliArchive、补登记、退出码归一化和 cancelled 投影。61 项反例与真实安装版全链路再次通过。经验：真实正向链路不能替代失败注入、升级兼容和任务列表投影审查。


30. **二次复核发现归档幂等和客户端状态缺口。** reconcile 无条件补记初始 Attempt 会对 finished 记录抛 ATTEMPT_FINISHED，并可能阻止取消信号；改为先读状态、已完成只读、缺失时待 executor 确认后补登记。Web W03/workbench/continuity/详情同步接受 CANCELLED，Attempt 契约要求 cancelled 必须已结束。重复 reconcile、完成取消、Web 行读取与真实全链路均复验通过。经验：补登记也必须幂等，新增服务端状态必须同时检查所有客户端投影。


31. **R82 最后一轮同时验证网络与验证纪律。** 无代理完整组 133/140，配置本机代理后 138/140；其中一项是运行中编辑源码触发 worktree 一致性反例，不能当产品缺陷，另一项是间歇网络不可达。提交并冻结全部源码后，R82 140/140、1221 秒通过，R81 401/401、730 秒通过。最终审查另补 Attempt 超过 200 条的分页和 finished 竞态处理，跨页反例通过。经验：外部环境配置、干净 worktree 与完整失败台账都是结果可信度的一部分。


## 工程原则

- 每个 RED 都保留原因；只有修复后的实际命令和计数进入最终 PASS。
- 没有用删除测试、降低断言、改固定摘要或模拟外部成功来消除失败。
- 真实训练、Ollama、部署均未启动；LoRA 只验证 11 阶段配方与授权默认值。

## 取消失败后重试

持久化的取消意图应在观测中断后保留。每次发出控制信号前重新验证当前进程树，旧树只供对账。回归同时覆盖拒绝重试和恢复观测后的正常取消。见[增量审核](FINAL_DELTA_REVIEW.md)。

Windows 定向复验进一步确认证据必须分层：`managed-agent.mjs` 证明真实安装版 Host 的正常派发、写入、取消、重开对账、外部进程保护和 Attempt 归档；E01 的测试 broker 证明首次丢信号、不完整或漂移观测拒绝重发以及恢复后的安全重试。不能把故障注入 PASS 写成真实 Windows 信号丢失事件，也不能用真实主链路 PASS 替代反例。最终结果见[取消增量定向验证](CANCEL_DELTA_VALIDATION.md)。
