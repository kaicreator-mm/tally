# R9.1 补充验证 · PR #782

[最终本地真实验证](FINAL_LOCAL_VALIDATION.md) 更新 L01–L05 状态；下文保留对应阶段的待办与复验命令。

## 最终 Windows 真实验证状态

验证源码为 `32db6d93bcfe693417c6df2f17867c6f52f8848b`（树 `b06d6a0a6685597d81852c60b48ad8d5633f6f45`）。L01 真实 DeepSeek 源码/安装版均 PASS；L02 安装版发现与 ZCode PASS、Codex 因账号模型目录 BLOCKED；L03 真实 Host 派发、写入、取消、重启对账和外部进程保护 PASS，Windows 实机暂停仅 REFERENCE_ONLY；L04 R81 401/401（730 秒）与 R82 140/140（1221 秒）均 PASS；L05 NOT_TRIGGERED。详见最终报告，不把本状态用于独立终验。

基于 03a04cd48efda38530339ac3974384dea7e038cf，仅调整测试与记录。保留 [V01 / Z01 工程范围裁决](CLOSEOUT.md)。下表更新旧清单的验证状态。完整版本仍为 HOLD。

## 本轮执行

Linux，Node 24.24.0，Chromium 131。各组有交集，不累计。

| 检查 | 实测 | 证据边界 |
|---|---|---|
| W01 | 49/49 | R9 页面内选择器、深链接、过期响应、会话、键盘和 390/1440 布局 |
| Task Chat | R91_CHAT_PASS | 真实 Web、Host HTTP、SQLite。缺 SHA 追问、修订、确认三次落库，返回 T1 后发送消息并刷新回读。模型和 GitHub 使用测试响应 |
| 软件项目 | R91_SOFTWARE_UI_PASS | 预置账号、项目和版本。分角色用浏览器操作需求录入、草案、复核、批准、冻结、PRD/ARCH/D1/IT/Q1/Q2/Q3/QA、成果验收及创建 UI-Ops。通过阶段链接导航。模型、校验器和外部服务使用测试实现，未实际部署 |
| 安装版 CLI | R91_INSTALLED_CLI_INVENTORY_PASS | 实际安装包 init、open 均识别 Codex 0.172.0-alpha.2。未登录 401，查询参数不能替换路径，实例接口可读取。未执行模型任务 |
| Linux 本机执行器 | PASS_IO_CWD_ERROR_LIMIT_TIMEOUT_CANCEL_CLEANUP | 含真实子进程退出检查。SSH、Drive 本轮未运行 |
| E01–03、H10、R9/H01、W01 | 155 通过，0 失败 | 包含受控进程和重启恢复测试 |
| Codex、ZCode provider 与 H11 | 66 通过，1 Windows 专项跳过 | 适配器回归 |
| 源码 CI | 246 通过，39 个目标按策略未运行 | 本地 verify --ci，不代表远端流水线 |
| Web 类型检查、生产构建、runtime 和 dist 检查 | 通过 | Vite 大分块提示仍在 |

旧 W01 依赖全局选择器，按页面作用域更新后发现窄屏菜单实际为 flex，修订断言后复跑通过。任务只有一个时直接进入该任务，刷新后从会话历史恢复。软件流程返回同一阶段前需先退出当前会话。

## 复验

在仓库根目录使用已安装的项目依赖、Python Playwright 和 Chromium。可用 R91_PYTHON、CHROMIUM_PATH 和 W01_BROWSER 指定程序。安装版检查需设置 TALLY_TEST_CODEX 或 TALLY_TEST_ZCODE_CLI 为可信绝对路径。

```sh
npm --prefix apps/tally-web run build -- --manifest
node tests/v220/nodes/W01/browser/check.mjs --out "${TMPDIR:-/tmp}/w01-r91"
node tests/v220/nodes/R91/chat.mjs
node tests/v220/nodes/R91/chat.mjs --software
node tests/v220/nodes/R91/installed-cli.mjs
node scripts/v220/r91-device.mjs
node --test --test-concurrency=3 'tests/v220/nodes/{E01,E02,E03,H10,R9/H01,W01}/*.test.mjs'
node --test 'packages/tally-provider-{codex,zcode}/test/*.test.mjs' 'tests/v220/nodes/H11/*.test.mjs'
node scripts/v220/verify.mjs --ci
npm run verify:runtime
node scripts/v220/runtime-gate.mjs --web-dist apps/tally-web/dist
```

仅跑本机执行器时取消 DE_SSH_TARGET 和 DE_RCLONE_REMOTE_ROOT。W01 输出使用可写临时目录。

## 尚未关闭

- 真实模型。安全注入 DEEPSEEK_API_KEY 并以 TALLY_TEST_MODEL 指定可用模型，执行 `node tests/v220/nodes/R91/chat.mjs --live`。只向 DeepSeek 发送合成交接样例，GitHub 仍为测试响应。已验证无密钥时拒绝运行。该项不能替代安装版外部交接验证。
- 真实 Agent。Windows 使用有效的 TALLY_CODEX_MODEL 与两个 CLI 路径运行 `node scripts/v220/r91-agent.mjs`。另需在安装版通过可信 workflows 和 dispatch.cli 完成真实任务、取消、重启对账并验证无关进程未受影响。仅配置 cli 只支持发现。保留此前模型目录不可用及 Linux 初始化受限记录。
- Windows 复跑 `node scripts/v220/verify.mjs --task R81` 和 `node scripts/v220/verify.mjs --task R82`，验证调整后的入口预算。
- 远端 CI。当前任务分支和 PR 目标不匹配 Woodpecker 的 main 或 version/* 过滤规则。未取得远端通过记录，不改触发规则。
