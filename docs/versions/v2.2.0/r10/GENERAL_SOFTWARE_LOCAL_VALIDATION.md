# Tally v2.2.0 R10.5–R10.6 · Windows 通用工程与软件工程联合验证

[机器摘要](evidence/general-software/validation-summary.json) · [完整性](evidence/general-software/SHA256SUMS) · Issue #783 / Draft PR #784

## 1. 身份、边界与结论

- 初始候选：`6333748f1f561d65f9cbf2f5f60ac8bdd9e47073`，tree `172e5890b991aca400408313b71e6877c08f7a29`；PR #784 回读的远端 HEAD 与其一致。
- 实际验证源码：`c7a95f9fc07db4c1638e3f1eb7a67996b7eccc1d`，tree `d86ac7e2ad0420e59e189e45c98587a2f70d67c6`。它包含本轮迁移修复与测试驱动，后续文档证据提交不改变这些源码。
- R10.4 基线 `3256db6b136dc088b94525c0906b3066b5587975`；R9.2 基线 `dbb394b657009e29d714e0f9835e8d099d4af5a5`。
- Windows 原生 Node 24.21.0 / npm 11.19.0。使用新的 `tally-i783-r105-r106-validation` 工位和临时中文空格安装/数据目录；原 `tally-i783-k3` 工位、常驻 `main`、真实用户数据库、锁和连续性证据均未修改。
- 最终仍开放的产品发现：**P0=0，P1=0，P2=0**。本轮修复了 1 个 P1 迁移缺陷；测试定位器和夹具问题单独记录，不计作产品 PASS 的替代证据。
- 未启动 R10.7+，未训练模型，未占用 V100，未合并、发布、关闭 PR 或执行生产切换。本地 PASS 不是独立评审或 Release Qualification。

## 2. 专项回归与浏览器旅程

| 命令或范围 | 实际结果 | 退出码 |
|---|---:|---:|
| `node scripts/v220/verify.mjs --task R10` | 11/11，fail/skip 0；Host、Contracts typecheck 通过 | 0 |
| R10、R91、H10、K03、E01、R81/C06 migrations | 73/73，fail/skip 0 | 0 |
| 新增恢复与旧锁测试 | 2/2，含独立分支、重开、固定引用和 Software 0.1.0 Host 回放 | 0 |
| `npm --prefix apps/tally-web test` | 183/183，fail/skip 0 | 0 |
| Web TypeScript | 无错误 | 0 |
| `npm --prefix apps/tally-web run build -- --manifest` | 173 modules；主包 694.31 kB，gzip 239.47 kB；保留既有体积提示 | 0 |
| `node scripts/v220/runtime-gate.mjs --web-dist apps/tally-web/dist` | `ok=true`，零发现 | 0 |
| `node tests/v220/cutover/smoke.mjs` | 950 文件；恢复成功、篡改拒绝；pin `388da732ee911971e01dea0037b9358c5d81713172f9a0bb50ddecfc647edc48` | 0 |
| 清除两个环境变量后的旧软件旅程 | 八任务、八个不同 TaskKey，IT=`implementation` | 0 |
| `TALLY_R106_PIN=1` 新锁软件旅程 | 八任务、八个不同 TaskKey，无通用工程重复节点 | 0 |
| `TALLY_R105_GENERAL=1` 通用工程旅程 | 双登录、十二步、候选审核和成果回读 | 0 |

证据：[R10](evidence/general-software/r10-verify-final.log) · [回归](evidence/general-software/regression-final.log) · [恢复](evidence/general-software/general-recovery-test-r7.log) · [Web](evidence/general-software/web-tests-final.log) · [构建](evidence/general-software/web-build-final.log) · [runtime gate](evidence/general-software/runtime-gate-final.log) · [cutover](evidence/general-software/cutover-smoke-final.log) · [旧软件](evidence/general-software/software-legacy-ui-final.log) · [新锁软件](evidence/general-software/software-pinned-ui-final.log) · [通用工程](evidence/general-software/general-ui-final.log)。

## 3. P1 缺陷与最小整改

### DIRECT_CURRENT_OPEN_MIGRATES_PRE_SWITCH_COPY_BEFORE_FENCE

- **复现：** R10.4 数据已有 `extensions/1`、没有 `extensions/2`。当前包直接打开未切换副本，进程以 `FENCED` 非零退出；但 `extensions/2` 已提交，`general_history` 已创建，store revision 从 8 到 9，SQLite 与 `.continuity` SHA-256 均改变。
- **原因：** `start.mjs` 只把 build-pin 检查挂在 `verifier-runs/1` 的 `apply` 上。R10.4 已应用该迁移，因此真正待执行的 `extensions/2` 在后续 `FENCED` 检查之前写入。
- **修复：** `scripts/v220/package/start.mjs` 对**每一个**待执行迁移都先核对 `generation_history` 的 ACTIVE build pin；不改变迁移内容、不删除锁、不降低 FENCED 断言。
- **反例保留：** [初始失败](evidence/general-software/migration-r104-initial-failure.log) 与 [初始回执](evidence/general-software/migration-r104-initial-failure-receipt.json) 证明“非零退出”本身不足以证明零副作用。
- **修复后：** 同一真实驱动先确认直开仍 exit 1/FENCED，同时数据库、continuity、迁移列表和 TaskKey 字节不变；随后完成 19/19 检查，最终进程 exit 0。[最终日志](evidence/general-software/migration-r104-r3.log) · [最终回执](evidence/general-software/migration-r104/migration-receipt.json) · [完整命令](evidence/general-software/migration-r104/migration-commands.json)。

测试驱动另有三类修正：安装版定位器不再假定配置面板是第一个 `<details>`，改用语言无关的 `details:has(select)`；重开 Host 后重建全部测试会话，避免旧 client 绑定已关闭 store；通用工程不使用 Software 八派发断言。初始失败与逐轮日志均保留，没有用删除反例换绿。

## 4. 通用工程十二步与恢复

真实 Chromium 以 owner/reviewer 两个独立登录完成目标澄清、项目分类、可行性与风险、方案比较、任务分解、资源检查、执行与监控、异常与恢复、变更影响、独立验证、交付清单、项目复盘。新增 API/持久层回归进一步证明：

1. 风险与方案只依赖项目分类，可先记录方案再记录风险；两者完成前任务分解不就绪。
2. 方案比较少于两个不同选项、空结论或空证据均拒绝。
3. 中途关闭并重开 Host 后，已保存分支、计划摘要与后续步骤可继续。
4. 执行者自验和无项目权限账号均为 403；有写权限的独立 reviewer 成功，journal actor 为 reviewer。
5. 修改上游方案后，下游任务分解至验证失效，未受影响的风险记录保留。
6. 失效候选验收为 409；失效状态下不能生成新交付。
7. 已验收报告的字节与审核记录在上游失效后仍可回读；报告 manifest 的文件 SHA 与成果一致。
8. 重新完成受影响步骤后，报告和里程碑均可生成、审核和读取。
9. 另一项目固定引用源项目 V1 的里程碑；源项目创建 V2 后引用仍指向 V1。
10. 解除并恢复原锁后十二步进度仍在；最终冷开保持计划摘要与 `general_history`。
11. 十二步记录前后 `dispatch_requests` 计数不变，记录动作没有隐式外部执行。
12. 通用 UI 的审核人切换通过独立会话和刷新完成；跨会话没有实时推送。候选提交等待真实响应，成果页回读已交付报告，未把旧页面当成保存成功。

证据：[浏览器十二步](evidence/general-software/general-ui-final.log) · [恢复与固定引用](evidence/general-software/general-recovery-test-r7.log)。

## 5. 软件工程三类计划与八任务

| 场景 | 实际验证 |
|---|---|
| 未锁定旧项目 | PRD、ARCH、D1、IT、Q1、Q2、Q3、QA 全部在真实 UI 执行；IT 使用 implementation；八个持久 TaskKey 不重复 |
| R10.4 / Software 0.1.0 历史锁 | 真实安装副本与 Host 回放均保持原计划摘要和 IT=testing；错误摘要或不确认的升级被拒绝，不能静默替换 |
| Software 0.2.0 新锁 | 显式确认后 IT=implementation；其余七节点与边保持；旧摘要留在 history；新锁 UI 再完成八任务 |

Q2、Q3 分别依赖 Q1 且互不依赖，QA 依赖 Q2、Q3。既有 R10/R91 回归继续覆盖不同候选、不同计划不得混合验收、QA 两份报告及独立审核人身份。软件交付后 UI 创建运维项目并保留软件成果引用。通用工程十二节点没有插入 Software 新锁，Data 知识没有 `software.*` 键。旧深链使用的四元组 TaskKey 形状和旧锁 IT 阶段保持，新计划只经显式确认改变。

证据：[旧软件 UI](evidence/general-software/software-legacy-ui-final.log) · [新锁 UI](evidence/general-software/software-pinned-ui-final.log) · [0.1.0 Host 回放](evidence/general-software/general-recovery-test-r7.log) · [R10.4 计划迁移](evidence/general-software/migration-r104/migration-receipt.json)。

## 6. 安装版、迁移与回退

### 当前安装包：30/30 PASS

真实 `stage.mjs` 与 `start-local.ps1` 在中文、空格路径完成启动、关闭、重启；覆盖安装目录只读、数据目录拒绝写入与恢复、双窗口同 revision 一个 200 一个 409、重复确认一次提交、六类型预览、原有项目操作、权限撤销、键盘、快速切换、卸载重挂载及旧项目计划稳定。[日志](evidence/general-software/windows-final.log) · [回执](evidence/general-software/windows/windows-receipt.json) · [命令](evidence/general-software/windows/windows-commands.json)。

### R9.2 → 当前：8/8 PASS

只操作配对副本。`extensions/1`、`extensions/2` 按序追加且冷开不重复；原项目、成果、审批、完整 D1 TaskKey 保留；第二写者拒绝；旧包拒绝新库；真正回退从升级前 `DATA + DATA.continuity` 配对备份建立新副本，并由 R9.2 包读回。原始与备份最终字节不变。[日志](evidence/general-software/migration-r92-final.log) · [回执](evidence/general-software/migration-r92/migration-receipt.json)。

### R10.4 → 当前：19/19 PASS

覆盖 `extensions/1` 已存在的真实安装副本、未切换直开零写入反例、受控 fixture-only 切换、`extensions/2` 与 `general_history`、冷开、第二写者、旧锁摘要、显式 unpin/pin 0.2.0、历史保留和 R10.4 配对备份回退。该夹具不构成生产切换资格。[日志](evidence/general-software/migration-r104-r3.log) · [回执](evidence/general-software/migration-r104/migration-receipt.json)。

## 7. UX、系统缩放、SDK 与 CI

- 390/1280 × 中文 light/英文 dark 四组生产组件交互通过；覆盖长文本、筛选、分页、错误提示、导出和快速版本切换。[日志](evidence/general-software/interaction.log) · [390 中文](evidence/general-software/interaction/interaction-390-zh-CN-light.png) · [390 英文暗色](evidence/general-software/interaction/interaction-390-en-dark.png) · [安装版窄屏](evidence/general-software/windows/narrow-390-requirements.png)。
- **WINDOWS_SCALE=BLOCKED。** 再次通过 Windows 设置 UIAutomation 尝试 100% 时得到 `DISPLAY_SCALE_COMBOBOX_NOT_FOUND`，因此 100%/125%/150% 均未执行，没有改变系统缩放。没有以 viewport 或浏览器 DPR 冒充。[日志](evidence/general-software/windows-scale.log) · [回执](evidence/general-software/windows-scale/windows-receipt.json)。
- **SDK_REINSTALL=BLOCKED。** 指定完整 `dh-sdk-0.11.11-r4-exact.tar.gz` 搜索为 0 个匹配，`verify:sdk` 实际 exit 2 / `SDK_ENV_BLOCKED`。本地只有已核对 SHA-256 `5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3` 的 core tarball，不能替代完整发行包和双目录安装。[搜索](evidence/general-software/sdk-archive-search.log) · [阻塞控制](evidence/general-software/sdk-verify-blocked.log)。
- 初始 HEAD 的 Woodpecker 精确 SHA 流水线为 0，GitHub statuses/check-runs 均为 0，记为 **NOT_TRIGGERED**，没有失败流水线需要读取 Google Drive 日志。最终提交后的状态必须重新回读，不能转签此初始状态。[机器回执](evidence/general-software/woodpecker-initial.json)。

## 8. 未运行项与证据完整性

- **BLOCKED：** 完整私有 SDK 原始归档验证与双目录安装/重装；Windows 实际系统缩放三档。
- **NOT_RUN：** R10.7+、真实模型训练、V100、生产切换、独立 exact-source 审核、Release Qualification、合并和发布。
- 证据只含合成账号、合成数据和脱敏日志/截图；不含 SDK、凭据、SQLite、锁文件、node_modules 或真实用户数据。JSON 全部重新解析通过，敏感路径与凭证模式扫描零命中。
- `SHA256SUMS` 覆盖本目录全部证据文件（自身除外），提交前执行完整校验。
