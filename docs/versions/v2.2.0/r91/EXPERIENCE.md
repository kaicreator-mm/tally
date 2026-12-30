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

## 工程原则

- 每个 RED 都保留原因；只有修复后的实际命令和计数进入最终 PASS。
- 没有用删除测试、降低断言、改固定摘要或模拟外部成功来消除失败。
- 真实训练、Ollama、部署均未启动；LoRA 只验证 11 阶段配方与授权默认值。
