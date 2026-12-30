# Tally v2.2.0 R9.1 · Windows 本地实际验证

[最终本地真实验证](FINAL_LOCAL_VALIDATION.md) 记录 c55498ab 基线后的修复与复验；本文保留上一源码轮次的原始结论。

验证基线为 PR #782 `6431a481fbd0b06ee697ee96809c7d343b666ff0`，树 `37871286da7b52be654f449d18f7d4c0e97b64a8`。创建独立 worktree 时远端 HEAD 未前进，两项均精确匹配。实际修复与回归后的验证源码为 `ea45bee0480fac93f612879711ad7bdf4a68698f`，树 `f73a3df3e77245af51bbb2c091f3b801568481c7`；后续文档提交只增加本记录、截图和台账，不改动该验证源码。本文是本地实现者验证，不是 V01/Z01 独立审核或版本封板。

## 环境与固定来源

| 项目 | 实际值 |
|---|---|
| OS | Windows 11 Pro 26H2，10.0.26300.10253 x64 |
| Node / npm / pnpm | 24.21.0 / 11.19.0 / 10.34.5 |
| Python / Playwright | 3.12.13（任务隔离 venv）/ 1.66.1 |
| Chrome | 159.0.8154.113 |
| rclone | 1.75.1 |
| Git / gh | 2.52.0.windows.1 / 2.100.0 |
| Codex / ZCode | codex-cli 0.143.0 / ZCode CLI 0.18.4 |
| SDK archive | 1521910 字节，SHA-256 `c3607b166123ffd32afa25377b418a3af0c77978e98b5f936760ec72a6bf0e81` |
| SDK core tgz | 1412226 字节，SHA-256 `5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3` |
| SDK 安装锁 | `aec24a4120dc8bb1ffc41b9f7cef0948a9a323ab363b17795ab6543fe0529461` |
| 上游 | DH consumer-kit `7775242a…`，实际 SDK `sdkSourceHead=5d2cb7d4…`；DE `e5473932…`；xModel-Ext `b6284cb2…` |

逐 blob 比对确认：DE Executor/File 仅保留文档声明的 rclone 相对导入改写；xModel-Ext 复制闭包与固定提交一致。R4 SDK 源码与 R5 consumer-kit 提交的 `packages/domain-harness` 树相同，但不再把 R5 提交误写为实际 pack HEAD。

## 实际执行与结果

| 范围 | 命令/方式 | 结果 |
|---|---|---|
| A01 SDK | `sdk-extract.mjs`、`sdk-install.mjs`、`sdk-check.mjs`，两个独立绝对目录 | PASS；固定摘要、13 包 manifest、安装收据、npm lock、公共入口、49 leaf Skills 收据、独立重装均通过；两处 `@photostructure/sqlite` 原生模块均打开内存库并返回 SQLite 3.53.4 |
| A02 R91 门禁 | `node scripts/v220/verify.mjs --task R91` | PASS；4/4，Host/Engineering 类型检查、Web 175/175（0 skip）、生产构建均通过 |
| A02 安装版 | Python 3.12 `tests/v220/nodes/R91/installed.py`，真实 staged Host/Chrome/SQLite | PASS；普通临时目录及“中文 空格”路径均通过；冷启动、正常退出重开、FIT、成果下载、后续项目、配方、研究负结果和重启读回通过 |
| A02 cutover | `node tests/v220/cutover/smoke.mjs --browser` | PASS；944 文件安装包、浏览器、篡改拒绝通过 |
| A02 CI 源检查 | `node scripts/v220/verify.mjs --ci` | PASS；可运行项 246/246；私有 SDK 项按规则 NOT_RUN，不伪称远端流水线 |
| A03 R8 回放 | `r91-replay.mjs`，真实 SSH 配置和 rclone 1.75.1 | PASS；本地 File、错误摘要拒绝、local alias 中文/空格往返、真实 SSH check |
| A03 物理设备 | `r91-device.mjs` | PASS；本地 argv/stdin/stdout/stderr/cwd、非零退出、输出上限、超时、取消及直接子进程清理；LAN200 实际 SSH cwd/IO/exit 4；Google Drive 独立 UUID 目录中文/空格往返、回读 SHA 和清理 |
| A04 Agent | Host probe/observe + `r91-agent.mjs` | PARTIAL；Codex/ZCode 版本和外部进程识别通过；ZCode 实际写入、取消、外部进程保护、新实例 reconcile 通过；Codex 实际任务因模型目录 BLOCKED；安装版 Host 的真实受管派发和外部 LLM 多轮 Task Chat 未闭环 |
| A05 领域 | R91 Host/domain 测试、安装版 Data+Research、M01/R9 回归 | PARTIAL；Engineering/Data/Research 和 Software 默认组合、同层包、禁用后步骤、隔离、负结果通过；真实 Software 五阶段 QA 全 UI 旅程未单独重放，复用 M01/R9 相同路径回归 |
| A06 跨项目 | 数据集→模型实际浏览器、xModel worker、follow 单元与真实重复创建 | PARTIAL；FIT 筛选、下载、锁定成果、11 阶段 LoRA 配方、`training_authorized:false`、模型/评测反例、后续项目去重通过；model-ref 和软件运维后续项目在单元层验证，未形成完整模型部署/运维 UI 旅程 |
| A07 异常与依赖 | R91 Host/domain、follow 回归、安装版重启 | PASS；自依赖、两/三项目等待环、未完成上游、固定成果、错误 SHA、重复交付、输入变化失效、隔离、重复点击、重启恢复均有检查；未发现孤立或重复后续项目 |
| A08 Web UI | 真实 Chrome 安装版 + R82 生产旅程 | PASS（本轮覆盖范围）；1024×800、1280×800、1440×900、1920×1080 截图及整页横向溢出断言；中文长文本、五阶段、下载、后续项目、空态、按钮可达；另覆盖 390 窄屏、键盘和 Escape |
| A09 兼容 | R8/R81/R82/R9/M01 分组与生产路由 | PASS；R8 5/5、R81 401/401、R82 分组 140/140、R9 6/6、M01 19/19；R8/R9 production 路由通过（其 HTTP 为脚本模拟，不冒充真实 Host） |
| A09 Provider | `node --test packages/tally-provider-zcode/test/*.test.mjs` | PASS；25/25 |
| A09 Runtime | `runtime-gate.mjs --web-dist apps/tally-web/dist` | PASS，0 findings |
| Woodpecker | `gh pr checks 782` | NOT_RUN；Draft 分支无 checks，符合仅 main/tag 触发规则，无远端 PASS 声明 |

R82 T08 完整回放最终通过：J01–J06、J09–J12 PASS；J07/J08 保持外部条件 NOT_RUN，且证据脱敏通过。R81/R82 统一入口的 180 秒窗口不适合 Windows 全组，分组执行没有减少任何测试或断言。

## 截图与下载证据

`evidence/` 保存实际安装版输出：`requirements-1280.png`、四个宽度的 `recipe-*.png`、`research-negative-1280.png`、`restart-1280.png`、`fit-a.jsonl` 和 `receipt.json`。截图来自真实 Chrome，不只是 DOM 快照；人工查看确认长文本换行、按钮未遮挡、五阶段可达、研究负结果保留。配方始终标记“尚未训练”。

## 修复

1. 支持 Host 信任路径下的真实 `zcode.cjs` 版本/help 探测，不把桌面 GUI 误当 CLI；保持绝对路径、固定摘要、无 shell 和公共模块边界。
2. 隔离 ZCode Builder 环境仅重建安装自有的 builtin/personal provider 配置指针，解决真实 canary 无法定位 provider 配置的问题，不继承 API key 或桌面会话。
3. 后续项目改为稳定命令 ID＋逐步读回恢复，修复中断重试重复建项目及并发 configure/link 冲突。真实重复创建后项目总数保持 2。
4. 窄屏侧栏 `visibility` 立即生效，仅位移动画保留，修复菜单打开时首个链接无法聚焦、Escape 不冒泡的问题。
5. 旧浏览器脚本等待真实 Chat 视图，避免点击任务详情上的同名链接；旧迁移测试按目标迁移截断历史，覆盖 R9/R9.1 追加迁移后的合法升级。
6. Windows 仅接受真实 `zcode.cjs`，拒绝桌面 `ZCode.exe`；`cli-status` 对 Node CLI 使用异步探测和 15 秒冷启动预算，不再阻塞其他 Host 请求。
7. 真实 Agent 取消脚本覆盖完整 canary 预算并以 AbortController 清理；空外部进程快照记 NOT_VERIFIED，敏感 provider 配置仅传路径、不读取或记录内容。

## 结论

本轮产生了可复核的本地修复候选，但 **不具备全量独立验收条件**：Codex 实际模型任务仍 BLOCKED，安装版 Host 的真实 Agent 派发和外部 LLM Task Chat 未闭环，完整模型部署/运维与 Software 五阶段 UI 旅程未单独执行。未完成项见 [REMAINING.md](REMAINING.md)，所有失败尝试见 [EXPERIENCE.md](EXPERIENCE.md)。
