# R8.2 Web Delta W01–W03 分离验证证据

- 标签：`TALLY_V220_R82_WEB_DELTA_DELIVERY`；这是实施方自测与独立归档证据，**不是 ChatGPT 独立最终验收签名**。
- BASE：`8cffa48719a742e080cab74915b98164ae8b0928`；最终 SOURCE：`4551fedb18aae799f5cc5bfdd5c703554aa3494b`，tree `80702485b45a5451d7e74467d61cfb10d23dd61b`。
- 修复提交：W01 `c80e5bfe`、W02 `caa450fb`、W03 `c861115a`；安装版测试提交 `4551fedb18aae799f5cc5bfdd5c703554aa3494b` 只新增/调整测试，不改变此前生产源码。
- 真实安装版 stage pin：`6da480e9ccd25fb88c582388ce3379338bd462f262062b98ffea6fc7be46b796`，909 文件；每次 `startInstalled` 均执行完整性校验。

## 结论

| 项目 | RED（已保留） | 修复 | GREEN |
|---|---|---|---|
| W01 收件接管 | 对话框只有暂存数量，无材料预览；重复文本预览 409 | 共用对话框列出名称/来源/大小，装配 MaterialPreview，支持改类、取消、确认、Snapshot 与下一步；重复预览 requestId 独立 | 文本/CSV/补丁均通过真实页面；取消确认写入 0，三项各确认一次，刷新及安装版 Host 重启后三项一致 |
| W02 发件选择与旧授权 | 仅下载自动填附件；清空附件并改备注后发送仍启用 | 暂存与发件选择分离，附件默认空；附件/备注/目标/上下文指纹变化立即使旧预览失效，迟到响应丢弃 | 仅下载、主动选择、移除、备注/映射变化、重开均通过；实发空附件包与显式选择包并审计 manifest |
| W03 分支上下文 | P/V 共用一个存储键；Host 接受跨 ref send 与 A 暂存用于 B | 主体/P/V/repo/规范 ref 隔离 UI、操作、暂存和映射；Host 全面核对操作及材料范围 | A→B→A、直接刷新、DAG 共享、延迟响应通过；B 不显示/发送 A 包，A/B 本地 rclone 分别 READY |

最终相关测试：W01–W03 **9/9**；安装版联合测试 **1/1（三案例）**；T03 **22/22**、T05 **19/19**、T06 **10/10**；Web 单测 **171/171**；Web/Host typecheck exit 0；生产构建 exit 0。所有失败、夹具修正和复验见 `experience.jsonl` 与 `evidence/logs/`，历史 R8.2/R8.1 证据未修改。

## 安装版实际观测

- W01：`confirmRequests=3`、取消路径 `cancelConfirmRequests=0`；真实停止/重开 Host 后 `confirmedAfterReload=3`，分支保持 `task/tally-v220-r82-exchange`，重复确认被阻止。
- W02：仅下载 `autoAttachment=""`，修改后 `sendEnabledAfterChanges=false`。manifest 审计：
  - `pkg-04a4d2d9aeaffd514938`：`START-HERE.md`、`attachments.json`、`context.md`、`expected-output.md`、`prompt.md`、`references/01-notes.txt`、`task.json`；显式包含 notes.txt。
  - `pkg-71e158ab0e1dab4e22db`：`START-HERE.md`、`attachments.json`、`context.md`、`expected-output.md`、`prompt.md`、`task.json`；不含 notes.txt。
- W03：A `pkg-709df493902d6525aca2` / B `pkg-1913fe7d0bfba8db2003`；`bSawPackageA=false`、`bSawStagingA=false`，`lateResponseDiscarded=true`，发送 ref 分别为 `task/tally-v220-r82-exchange` 与 `main`。
- 真实 Chrome 截图共 13 张，覆盖 1280×900 与 390×844；页面操作只使用 goto/click/fill/select/reload 等，不用直接 HTTP 代替用户操作。CDP 仅改变网络延迟，不修改响应或页面状态。

## 普通安装操作者的受信 provider 配置

批准根不能通过 Web/HTTP 传入。操作者或受信安装嵌入层必须在 **init 和每次 open** 都向 `startInstalled` 的 `provide` 返回同一组 Host-only 配置：

```text
exchange.executable      = Host 批准的 rclone 绝对路径（不得是脚本）
exchange.configPath     = 隔离 rclone 配置；homeDir/tempDir 也隔离
exchange.roots          = remoteKey/rootKey ↔ 获准 alias:，明确 readonly/readwrite
exchange.staging        = Host 本机上传暂存绝对根
exchange.stagingRoot    = Host 本机主体私有回读暂存绝对根
githubAuthorization    = 可选，仅 Host GitHub GET transport 使用；不进入页面或证据
```

Web 只接触 `mappingId`、`remoteKey`、`rootKey`、`ref`，不接触 executable、主机路径、runner 或授权。普通操作者应先验证本地 alias/probe，再绑定映射；恢复重启时重复提供相同 provider。详见 `evidence/provider-boundaries.json`。

## 边界与复验

- 真实 rclone 仅使用隔离本地 alias；真实 Drive **NOT_RUN**，调用 0。Gemini Web/模型 API **NOT_RUN/0**。GitHub 只读 GET，无外部写入。
- 未重新开发 Domain Elements R4，未修改 Domain Harness 核心，未合并、发布或部署。
- 复验命令：
  - `node --test "tests/v220/nodes/R82/W01/*.test.mjs" "tests/v220/nodes/R82/W02/*.test.mjs" "tests/v220/nodes/R82/W03/*.test.mjs"`
  - `node --test "tests/v220/nodes/R82/WEB_DELTA/installed-browser.test.mjs"`
  - `cd docs/validation/r8.2-web-delta && sha256sum -c SHA256SUMS`
- 证据提交自身的 SHA/tree 由主会话推送后从 GitHub 回读，不在本文件内伪造预填。
