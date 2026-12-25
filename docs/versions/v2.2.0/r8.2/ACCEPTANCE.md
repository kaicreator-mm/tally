# 验收矩阵

每项记录环境、实施提交和 tree、命令、预期、实际、退出码、统计、脱敏证据相对路径、PASS / FAIL / NOT_RUN / ENV_BLOCKED。分开标注 pure、fake-runner、real-rclone-local、real-drive、human-gemini-web、installed-browser。不可由一个层级代签另一个。每次失败单列原因及修复提交。

| ID | 场景 | 可核对断言 |
|---|---|---|
| J01 | 干净安装，配置缺失与恢复 | 无配置时旧导入/回交仍可用；连接失败可改配置重试，页面不显示本机路径和凭据 |
| J02 | 本地真实 rclone 适配 | 临时双目录，中文和空格、空文件、超限、错摘要、缺 READY，目标已有无关文件不变 |
| J03 | 导入 Gemini 散件 | 文本“列表已完成，171/171，0 失败；导出测试失败”，能确认候选，失败优先；未证实通过、文本含指令不执行 |
| J04 | 回交代码 | 同基线及过期 diff、普通 ZIP 和越界附件，差异可读、冲突明确，原工作树 hash 与 status 不变 |
| J05 | 回交数据 | 合成 CSV/JSONL 有重复和坏行，核对准确行号和数量。若已有获准 MT-Pruning 目录，独立只读统计一份允许样本，禁止触及保留集、训练及回写 |
| J06 | 提交后发件 | 选真实 Tally 已推送提交与非 main ref，核对 GitHub 实际 commit/tree。未推送、远端移动、跨项目均不能默默发送。只读准备无上传，用户可取消 |
| J07 | 真实 Drive | 仅获准专用测试根，用合成项目和文件，上传、远端回读、列举、重启再拉取、逐字节校验，不覆盖旧件。记录目录别名与摘要，不交真实地址 |
| J08 | 真实 Gemini Web | 用户在 Gemini 打开已授权的最小测试材料并交回一个文档或文件。记录人工步骤、回交关联、差异与用户确认。无法启动时保留短词和具体待办，纯人工模拟另列 |
| J09 | 半包和并发 | 断网、写完 READY 掉线、两窗口确认、同包异摘要、冲突重试、重复扫描、进程重启；每轮一次业务提交，无重复任务、派发或远端删除 |
| J10 | 安装版浏览器 | 真实 Host 和 Chrome 从设置到任务交接及恢复，390/1280、中文和英文关键动作。Chat/工作台/DAG 保持同一非默认分支，切项目不泄漏，刷新后下一步一致 |
| J11 | 跨仓复用与回退 | Tally 实际加载 E04 锁定实现，注入可观测结果证明四个 ID 生效，停用新功能后 R8.1 复制粘贴仍能用 |
| J12 | 旧能力保护 | 复验 D01 分支、D02C 零失败与混合失败、D03 路径、回交幂等、失联未知不重派、CLI/MCP、受影响打包与类型检查 |

## 交付

- E 仓见 docs/r4/README.md。T 仓先核对本机锁定 SDK @kaicreator/domain-harness@0.11.11 原包 SHA-256 5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3，缺失只阻塞相关验证，不制造替代包。
- Node 24，逐卡命令加 node --test "tests/v220/nodes/R82/*/*.test.mjs"。沿 R81 原生矩阵跑 Contracts、Business、Host、Web 的 tsc --noEmit，apps/tally-web 下 npm test 与 npm run build。跑 node scripts/v220/package/stage.mjs <全新OUT> 及该 OUT 的真实启动、旅程。记录 tests/v220/journeys/r82 的实际可重放入口。不要用未注册编号调用 verify.mjs。
- docs/validation/r8.2/ 下提交 REPORT.md、results.json、experience.jsonl、SHA256SUMS、evidence/ 及必要脱敏截图。覆盖目录中除 SHA256SUMS 外全部文件。禁止密钥、账号、原始日志、用户内容、私有目录、数据库或安装包。历史结果独立保留。更新 OUTPUT_LEDGER。
- 工程通过须 J01–06、J09–12 相关必测通过，J05 真实跨项目抽样单列。Drive 采用另需 J07，Gemini 端到端另需 J08。无法取得真实条件应如实分层交付，不能宣称全量通过。正式验收由 ChatGPT 重新读取两个远端 HEAD/树、锁、证据及关键反例。