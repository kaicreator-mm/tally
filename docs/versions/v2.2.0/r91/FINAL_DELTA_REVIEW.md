# R9.1 独立增量复核与取消重试整改

[本地验证](FINAL_LOCAL_VALIDATION.md) 的输入为 c55498ab256d4bbdd3d0a25a8db44bd06d2a3aeb。PR #782 回拉提交 cc13553a27e702e309dea5bd7077cc00db5be845，树 b1024606f6795a453620078bfed0e850ba69178b。与实测源码 32db6d93bcfe693417c6df2f17867c6f52f8848b（树 b06d6a0a6685597d81852c60b48ad8d5633f6f45）相比仅增加或更新文档和回执。

## 证据裁决

- L01 接受 DeepSeek 真实模型与安装版交接回执，GitHub 为合成数据。
- L02 接受 ZCode 任务和双 CLI 发现。Codex 真实执行缺少账号可用模型，仍为 BLOCKED。
- L03 接受 Windows 真实 ZCode 经安装版 Host 派发、文件差异、取消、重开对账与外部进程保护。验证所用 broker 来自测试组合根。未证明管理员原生隔离、整机重启或 Windows 实机暂停。
- L04 接受 Windows R81 401/401 与 R82 140/140 的入口回执。上述结论绑定到 32db6d9，不转签后续源码。
- L05 原回执为 NOT_TRIGGERED。任务分支不匹配当前 Woodpecker push/PR 过滤条件，未将本地检查计为远端 CI。

## P1 取消重试

首次信号丢失后，执行器持久化 CANCEL_REQUESTED。观测失败时保留的旧树可用于继续对账，但原控制逻辑会用它再次调用 broker.signal。新增 E01 测试在 cc13553 上复现 Missing expected exception。未观察到真实误杀。

整改源码 [eee873d](https://github.com/kaicreator-mm/tally/commit/eee873d17430826a1f48d3bd09e65e563fd1b85e)，树 4e3fee8de24cd43dbe374f972eb04f80b3a83a0b。控制前必须取得当前有效的进程树。缺少完整性、隔离失效、身份不匹配、根进程出生标识变化时拒绝重发。恢复有效观测后可以重试，保留原任务绑定。

## 复验与交接

- Linux Node 24.24.0，A03、E01–03、H07、H10、H11、R91 原提交 148 通过，整改后 149 通过，均 0 失败、1 个 Windows 专项跳过。新增用例位于 tests/v220/nodes/E01/isolation.test.mjs。
- 补充 Linux 实进程探针，在测试 broker 中注入首次丢信号及重开后的不完整观测，确认未重发。恢复观测后对自建子进程发送 SIGTERM，回读 CANCELLED，另一独立进程存活。该探针为一次性验证，未启动外部模型。
- R91 完整入口 6/6、Web 178/178、Host 与 Engineering 类型检查、Web 生产构建、runtime gate 通过，Vite 大分块提示保留。源码 CI 246 通过，39 项按策略未运行。各组有交集。
- 保留既有工程范围验收。新修补由本次审核会话实现和回归，待独立复核及 Windows 定向复验。完整版本 HOLD，保持草稿，不合并、不发布。
