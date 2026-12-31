# Tally v2.2.0 R10.1–R10.4 · Windows 本地联合验证

[实施边界](FOUNDATION.md) · [机器摘要](evidence/regression-summary.json) · [失败与处置](evidence/attempts.json) · Issue #783 / Draft PR #784

## 1. 身份、范围与结论

本报告绑定初始候选 **`2c6f8f91a4626bb82e15642f760b7e601cd5d0b8`**，树 **`a7e1b990e01bbe22d198038201a4e298da5df0b4`**。实现提交 `074d156b3120a3d23480e766a634f26e2c60a623` 是其祖先；PR #784 远端分支与初始 HEAD 一致。后续提交只包含本报告、证据和测试驱动/测试编码修复，最终身份以推送后的 Git 回读为准。

- 仅验证 R10.1–R10.4；未启动 R10.5 及后续业务实施，未训练模型、未占用 V100。
- R9.2 `dbb394b657009e29d714e0f9835e8d099d4af5a5` 不是当前分支祖先，不能用 ancestry 冒充对齐。当前 HEAD 相对 R9.2 的 `apps/packages/scripts/tests` 增量为 21 个文件，均属于 R10 注册、合同、Host/Web、测试和迁移范围；另一个非 R10 目录差异是既有 `docs/research/v2/OUTPUT_LEDGER.md` 台账。
- 在独立干净工位 `tally-i783-k3` 验证，未改动常驻 `tally/main` 的已有未跟踪文件，未覆盖真实用户数据库。
- **产品发现：P0=0，P1=0，P2=0。没有生产源码修复。** `tests/v220/journeys/r92/interaction.py` 只补充 UTF-8 输入编码；新增 R10 Windows 与迁移驱动只用于验证。
- 本地 PASS 不是独立评审、Release Qualification、合并、发布或部署授权。

## 2. SDK 与 Elements

### 私有 SDK：BLOCKED，未放宽摘要

指定完整归档 `dh-sdk-0.11.11-r4-exact.tar.gz` 在本机未找到；`npm run verify:sdk` 实际以 **exit 2 / `SDK_CHECK_FAILED ENOENT`** fail closed。因此：

- 原始完整归档 SHA-256 `c3607b166123ffd32afa25377b418a3af0c77978e98b5f936760ec72a6bf0e81` 未能验证。
- 两个独立目录安装、重装及 `TALLY_SDK_ARCHIVE/TALLY_SDK_INSTALL/TALLY_SDK_REINSTALL` 的完整发行证明均为 **BLOCKED**。
- 本机只找到内层 core tarball；实测大小 1,412,226 字节，SHA-256 均为 `5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3`。它仅作为未提交的同版本本地测试依赖，**没有冒充完整发行包**，也没有替换版本或修改摘要。
- R10 测试实际经公开根入口导入 SDK，`runtime-gate` 为零发现；这证明当前消费形态，不证明双目录发行安装。

### Domain Elements：PASS

精确提交 `cdf1600dc529ee9020012e63a7abf5098d9a718f` 被导出到独立临时目录，Node 24 下 `npm ci --offline --ignore-scripts --no-audit --no-fund` 成功。实际执行：

```text
node packages/cli/de.mjs contract ui.progress.mountProgress   exit 0
node scripts/v220/r10-elements.mjs                           exit 0
```

合同版本 `0.1.0-alpha.12`，Tally 校验摘要 `54e3b46bec33c629f129b8f77079991641df3436bd992114e3abeb1a2b75cd72`。Web/Host 固定 Elements 摘要由 R10 `infrastructure.test.mjs` 实际复核通过。合同信封仅作静态适配，不执行描述符字符串。

证据：[SDK 阻塞](evidence/sdk-verify-blocked.log) · [Progress 合同](evidence/elements-progress-contract.json) · [Tally 审计](evidence/elements-progress-audit.json)。

## 3. 正式回归

所有命令使用 Windows 原生 Node **24.21.0** / npm **11.19.0**。各组有交集，不相加成独立用例总数。

| 范围 | 实际结果 | 退出码 |
|---|---:|---:|
| `node scripts/v220/verify.mjs --task R10` | discovered 7，pass 7，fail 0，skip 0；Host/Contracts typecheck 均过 | 0 |
| R91、H10、K03、E01 与 R81/C06 migrations | **62/62**，fail 0，skip 0 | 0 |
| R10 `ext/verify.test.mjs` + `design.test.mjs` | **29/29**，fail 0，skip 0 | 0 |
| `npm --prefix apps/tally-web test` | **183/183**，fail 0，skip 0 | 0 |
| Web TypeScript 补充检查 | 无错误 | 0 |
| `npm --prefix apps/tally-web run build -- --manifest` | 173 modules；主包 692.22 kB，gzip 238.64 kB；保留既有体积提示 | 0 |
| `node scripts/v220/runtime-gate.mjs --web-dist apps/tally-web/dist` | `{"ok":true,"findings":[]}` | 0 |
| `python tests/v220/nodes/R10/browser.py` | 390/1280 挂载、迟到预览、确认、缺能力、未知视图与重挂载通过 | 0 |
| `python tests/v220/journeys/r92/interaction.py` | 初次因 Windows 编码失败；修复后 390/1280 × 中英文/明暗四组通过 | 0 |
| `node tests/v220/cutover/smoke.mjs` | 948 文件；恢复成功、篡改拒绝；pin `bdd08ea77e73736ebc16fd52d78dd14c2b90ad63ad6f6ba6610a7c08a65b1e5c` | 0 |
| H05 真实进程与恢复 | **10/10**，fail 0，skip 0 | 0 |

R9.2 首次失败是测试驱动的 locale 编码问题，不是产品断言失败。补充 `encoding='utf-8'` 后四组全过，失败原文和修复后日志均保留。

## 4. Windows 安装版 Host/Web：30 项检查 PASS

新增 [windows.py](../../../../tests/v220/nodes/R10/windows.py) 通过真实 `stage.mjs` 和 `start-local.ps1` 生成并启动安装包，使用独立临时目录、合成账户和合成数据。最终轮 **30/30 检查通过、exit 0**，证据为 [windows-receipt.json](evidence/windows-receipt.json) 与 [windows-commands.json](evidence/windows-commands.json)。

覆盖：

1. 中文、空格安装/数据路径；安装目录真实 ACL 只读仍可启动；数据目录拒绝写入时启动失败，恢复 ACL 后可重开。
2. 真实安装版浏览器创建 Data 与 Model 项目及版本，独立 owner/reviewer 登录；第二账户只在 Host 停止后由测试夹具植入，保持单写者。
3. 六类型 `engineering.general`、`software.development`、`data.dataset`、`model.finetune`、`model.evaluate`、`research.study` 逐一 UI 预览；Engineering 常驻。非模型类型完成 UI 确认/解锁，模型类型明确显示缺 `training`，确认按钮禁用。
4. 辅助域组合、预览零持久写入、包版本与 planDigest 锁定、历史追加、解除和恢复；重启后摘要与配置不漂移。
5. 两个独立浏览器窗口以相同 revision 提交，实际结果为 **一个 200、一个 409**；重复点击确认只产生一次修订提交。
6. 390 px 无横向溢出、1280 px 宽屏、中英文界面、键盘 Space 切换辅助域、组件卸载/重挂载、快速项目切换；过期预览防陈旧行为另由组件测试覆盖。
7. 未验收成果、错误 kind/用途、未知类型、非法 facet 和未知领域拒绝；缺训练能力时即使直接 POST `produce` 仍为 409，不能绕过 Host。
8. 旧项目在后续项目建立后仍可读、可操作；撤销源项目真实 accountId 的 grant 后，源读取和消费者预览均为 403。

[390 px 安装版截图](evidence/narrow-390-requirements.png) · [R9.2 四组交互截图](evidence/interaction-390-zh-CN-light.png)。

### 实际系统缩放：BLOCKED

尝试通过 Windows“设置 → 系统 → 屏幕 → 缩放”选择 100% 时，UIAutomation 报 `DISPLAY_SCALE_COMBOBOX_NOT_FOUND`。重开设置并延长等待后仍只能读取窗口框；原生窗口截图为全黑。没有改变系统缩放，也没有把 Playwright viewport 或 `deviceScaleFactor` 模拟结果写成系统缩放 PASS。100%/125%/150% 三档因此均为 **BLOCKED**，保留 [失败日志](evidence/windows-scale-blocked.log) 和 [黑屏证据](evidence/settings-black.png)。

## 5. 真实 R9.2 数据升级、备份与回退：8 项检查 PASS

从精确 R9.2 `dbb394b6` 导出源码、安装锁定依赖并生成真实旧安装包；通过旧包 HTTP 创建项目、版本、配置、成果及验收，保留一个完整 TaskKey。原始 `DATA` 与 `DATA.continuity` 先成对备份，所有升级/回退只操作复制件。

直接用 R10 pin 打开 R9.2 数据时首先得到 **FENCED**，证明不能绕过代次身份。随后使用既有 [cutover-helper.mjs](../../../../tests/v220/nodes/R10/cutover-helper.mjs) 执行 **fixture-only** 的 17 项 drain、`switchGeneration` 与 `confirm`；该夹具只验证迁移机制，不是生产切换资格。

[migration.py](../../../../tests/v220/nodes/R10/migration.py) 最终 **8/8 检查通过、exit 0**：

- `schema_migrations` 恰好追加 `extensions/1`，顺序不变且冷开不重复；`domain_plans/domain_lessons/domain_attempts` 建立。
- 原项目、版本、配置、成果字节/摘要和完整 TaskKey 保留。
- 同一升级数据的第二写者被拒绝；没有删除锁或重新初始化绕过。
- R9.2 旧包拒绝直接打开含 `extensions/1` 的已迁移复制件。
- 实际回退从升级前成对备份建立新复制件，再由 R9.2 包成功打开并读回原数据。
- 原始数据、连续性见证和配对备份最终 SHA-256 文件集合保持不变。

证据：[迁移回执](evidence/migration-receipt.json) · [命令](evidence/migration-commands.json) · [初始 FENCED 反例](evidence/r10-migration-initial-fenced.log)。

## 6. 专业数据、经验与 Worker 恢复

安装版实际完成：

- 无效 FIT 输入返回 409 后，同一项目恢复正常；有效合成中缅 FIT 生成候选、验收为数据集；重复 produce 不生成第二份同名成果。
- Model 项目在数据未验收时绑定返回 409；验收后固定来源项目、版本、dataset、recipe、内容 SHA 与复核信息，错误 kind 仍拒绝。
- Model preview 明确 `missing=['training']`，锁定后 `produce recipe` 仍 409，未发生训练。
- owner 提交一条成功经验和一条失败反例；作者自审 403，另一独立登录 reviewer 审核成功。新预览摘要只消费已审核经验，旧冻结 planDigest 不变；未审核反例在正式知识上下文为 `MISS`。
- H05 真实无害子进程覆盖丢响应、观察期间中断、原 ID 对账、只提交一次、资源互斥与缺失/回滚状态隔离。R10 基础设施测试另覆盖过期租约、错误 checkpoint、身份不完整、取消拒绝及 `_UNKNOWN` 只观察不重复启动。

**限制：** 当前短时专业 Worker 没有持久进程观察能力。本轮取得真实 FIT 成功终态，但不声称完成该短进程的持久中途取消/终态观察；没有删除锁、伪造终态或重复派发绕过。

## 7. CI、未运行项与证据索引

初始 HEAD `2c6f8f91…` 回读结果：Woodpecker 精确 SHA 流水线 0，GitHub statuses 0、check-runs 0，记为 **NOT_TRIGGERED**。未修改 CI 分支过滤。推送后的新 SHA 必须重新回读，不能把该初始状态或本地 PASS 转签为远端 CI PASS。

- **BLOCKED：** 完整私有 SDK 原始归档验证及双目录安装/重装。
- **BLOCKED：** Windows 实际系统缩放 100%/125%/150%，原因是系统设置内容黑屏。
- **NOT_RUN：** 真实模型训练、GPU checkpoint、生产切换、独立 exact-source 审核、Release Qualification。
- 本轮没有 Woodpecker 错误流水线，因此没有需要读取的 Google Drive 失败日志。

入库证据位于 [`evidence/`](evidence/)：真实退出码日志、机器摘要、安装/迁移回执、脱敏命令、截图和反例。文本已移除本机用户名、宿主名和绝对路径；没有 SDK、凭据、数据库、依赖目录或真实用户数据。完整性见 [`SHA256SUMS`](evidence/SHA256SUMS)。
