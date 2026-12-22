# Tally v2.2.0 云端接续与候选复核 R1

2026-12-21 · [#670 交接决定](https://github.com/kaicreator-mm/tally/issues/670#issuecomment-7912575256) · [执行准入](https://github.com/kaicreator-mm/tally/issues/670#issuecomment-7884794117) · [工程质量补充](https://github.com/kaicreator-mm/tally/blob/c2d8a9a07faf3858c1a13f5676f6f793811dc21f/docs/versions/v2.2.0/HARNESS_R1.md) · [任务合同](./teams-l3/TASKS.md)

**本轮由云端接续。** 保留已有 15 个待审候选。新增 9 个草案 PR，6 个达到待审，3 个宿主候选仍在实施。全图共 21 个待审、4 个实施中、23 个计划中、0 个正式验收。独审、合并、发布及部署均未执行。各 PR 以版本分支为目标，叠置历史重叠。检查单项时用下表的比较链接，不可把 9 个 PR 的总行数相加或一起直接合并。

## 可以复核的范围

产品基线 `version/v2.2.0@52e99678ed3decef8ea6cee3f49da9beaa8549a3`。从 [#743 候选](https://github.com/kaicreator-mm/tally/commit/f160f6f174c4f4dd0669728a93c8efef3d2d42d6) 延续，保留上游写集。每一项已核对 Claim、前置候选与依赖、写入路径、远端内容、PR 和最新提交状态。2026-12-21 13:29 UTC 再次读取全部 48 个 Issue 的两组原生端点，blocked_by 与 blocking 各有 120 条，缺失、多余和重复各 0，方向一致。未改动原生依赖。

| 任务 | 草案 | 当前提交与本项差异 | 节点用例 | 完整命令退出码 | Woodpecker |
|---|---|---|---:|---|---|
| [B04 #694](https://github.com/kaicreator-mm/tally/issues/694) 任务编排与交接 | [#744](https://github.com/kaicreator-mm/tally/pull/744) | [df378c9ef4b6be3fe0a9b164df9071be2f990034](https://github.com/kaicreator-mm/tally/compare/f160f6f174c4f4dd0669728a93c8efef3d2d42d6...df378c9ef4b6be3fe0a9b164df9071be2f990034) | 6/6 | 0 | [成功](https://ci.kaicreator.com/repos/12/pipeline/1086/1) |
| [B05 #703](https://github.com/kaicreator-mm/tally/issues/703) 经验与 DM1 边界 | [#745](https://github.com/kaicreator-mm/tally/pull/745) | [28fb97687e015ff726f10a0f5e886c9f8ec0f559](https://github.com/kaicreator-mm/tally/compare/df378c9ef4b6be3fe0a9b164df9071be2f990034...28fb97687e015ff726f10a0f5e886c9f8ec0f559) | 4/4 | 0 | [成功](https://ci.kaicreator.com/repos/12/pipeline/1087/1) |
| [W03 #704](https://github.com/kaicreator-mm/tally/issues/704) 全项目 Task 工作台 | [#746](https://github.com/kaicreator-mm/tally/pull/746) | [22e88fb74593fc53ba1d4457bb38c7643ee1422b](https://github.com/kaicreator-mm/tally/compare/df378c9ef4b6be3fe0a9b164df9071be2f990034...22e88fb74593fc53ba1d4457bb38c7643ee1422b) | 3/3 | 0 | [成功](https://ci.kaicreator.com/repos/12/pipeline/1088/1) |
| [B07 #702](https://github.com/kaicreator-mm/tally/issues/702) DAG 变更与失效传播 | [#747](https://github.com/kaicreator-mm/tally/pull/747) | [19d1f0fb9fc9d18344cb4d3d60dfcf73e7815943](https://github.com/kaicreator-mm/tally/compare/28fb97687e015ff726f10a0f5e886c9f8ec0f559...19d1f0fb9fc9d18344cb4d3d60dfcf73e7815943) | 9/9 | 0 | [成功](https://ci.kaicreator.com/repos/12/pipeline/1089/1) |
| [H12 #701](https://github.com/kaicreator-mm/tally/issues/701) 组件目录和版本锁定 | [#748](https://github.com/kaicreator-mm/tally/pull/748) | [3e7d28376ffc476cb7d005ae769f45a925ce47d5](https://github.com/kaicreator-mm/tally/compare/22e88fb74593fc53ba1d4457bb38c7643ee1422b...3e7d28376ffc476cb7d005ae769f45a925ce47d5) | 5/5 | 2 · 缺 SDK | [成功](https://ci.kaicreator.com/repos/12/pipeline/1096/1) |
| [B08 #707](https://github.com/kaicreator-mm/tally/issues/707) 五流程计划与执行策略 | [#749](https://github.com/kaicreator-mm/tally/pull/749) | [371acad00f06ae11ebac9a8a04233d55d2c7f3ba](https://github.com/kaicreator-mm/tally/compare/19d1f0fb9fc9d18344cb4d3d60dfcf73e7815943...371acad00f06ae11ebac9a8a04233d55d2c7f3ba) | 5/5 | 0 | [成功](https://ci.kaicreator.com/repos/12/pipeline/1091/1) |
| [H11 #700](https://github.com/kaicreator-mm/tally/issues/700) 账户与集成配置 | [#750](https://github.com/kaicreator-mm/tally/pull/750) | [f37f72c8ccde04657cbb61a3c7a9ba2b55e7f75e](https://github.com/kaicreator-mm/tally/compare/22e88fb74593fc53ba1d4457bb38c7643ee1422b...f37f72c8ccde04657cbb61a3c7a9ba2b55e7f75e) | 6/6 | 2 · 缺 SDK | [成功](https://ci.kaicreator.com/repos/12/pipeline/1097/1) |
| [B09 #708](https://github.com/kaicreator-mm/tally/issues/708) 可选蓝图与工厂任务 | [#751](https://github.com/kaicreator-mm/tally/pull/751) | [3b850c12a3a47c0e1ea88ec8a34f2bb6b4f6fbf4](https://github.com/kaicreator-mm/tally/compare/371acad00f06ae11ebac9a8a04233d55d2c7f3ba...3b850c12a3a47c0e1ea88ec8a34f2bb6b4f6fbf4) | 4/4 | 0 | [成功](https://ci.kaicreator.com/repos/12/pipeline/1093/1) |
| [H05 #698](https://github.com/kaicreator-mm/tally/issues/698) 持久动作与故障恢复 | [#752](https://github.com/kaicreator-mm/tally/pull/752) | [acac260d0b1a01e02e6e12fc7713923276900912](https://github.com/kaicreator-mm/tally/compare/22e88fb74593fc53ba1d4457bb38c7643ee1422b...acac260d0b1a01e02e6e12fc7713923276900912) | 4/4 | 2 · 缺 SDK | [成功](https://ci.kaicreator.com/repos/12/pipeline/1095/1) |

复验命令为 `node scripts/v220/verify.mjs --task <ID>`，Linux Node 24.24.0、npm 11.19.0。完整命令通过表示该卡的调度器和所配置的脚本通过。业务、Web 依赖按锁文件恢复本轮检查需要的公开部分。未使用替身填补私有 SDK。宿主三项的节点用例共 15 项通过，随后 `apps/tally-host test` 因无法导入 `@kaicreator/domain-harness` 退出 1，调度器报告 `PACKAGE_FAILED` 并退出 2。应用全量类型检查及完整私有依赖安装未获证实。

另用临时检出合并测试所需的文件，未生成集成提交。共 24 个新增文件、2108 行。九组节点联合执行 46 通过、0 失败、0 跳过。工程业务包回归 196/196。常规 `--ci` 执行 A01、A02、A03、W01、W03 共 169 个用例，另外 19 个节点按规则记作 `NEEDS_PRIVATE_SDK`。以上数字有交集，不能相加。W03 另用 Linux Chromium 131、React 与受控 HTTP 验证七列、筛选、返回定位、旧响应和离线恢复。真实外部系统和全产品连通性需要单独验证。

## 修改与复核

以下是实施者的反例检查和修复记录。未作独立审核签字。

| 级别与范围 | 原行为或风险 | 复核结果 |
|---|---|---|
| P1 · B04 | 另一候选的诊断可能被复用，工程规则只影响说明文字 | 按仓库、提交和树绑定诊断。用 B01 判据和 B02 结果切换写入事实，验证不适用方案退出。派发时比对约束和输入。真实 H10、E03 传输仍待验证 |
| P1 · B07、B08 | 发布漏切换步骤，引用不相干材料跳过架构，写集回退到首项 | 增补失败反例，区分脚本和发布，限制跳过依据和目标。新旧图并集计算影响，保留无关成果和复核记录 |
| P1 · [H05 修订](https://github.com/kaicreator-mm/tally/compare/429a5fd0eee55fe4d515ad66a52057dd9076226c...acac260d0b1a01e02e6e12fc7713923276900912) | 中断后 SDK 根可停在 RUNNING，旧测试只模拟 UNKNOWN。旧策略在已确认原操作时仍拒绝恢复 | 复现 UNSAFE_RESUME。按原 ID 读取外部回执，异步期间再核对身份、作用域和修订。UNKNOWN 保持隔离。SDK 对旧进程、原 Slot 和封存记录的强制检查尚待 U1 实测 |
| P1 · [H11 修订](https://github.com/kaicreator-mm/tally/compare/0241742712949ac359b301feb66248f8f285a72d...f37f72c8ccde04657cbb61a3c7a9ba2b55e7f75e) | 设备轮询返回时配置已变仍保留会话，撤销错误可能带出内部句柄 | 以模拟端口先复现，再验证重新核对、失效清除和错误脱敏。SQLite 测试覆盖密码轮换与会话清除。真实 git、gh 仅测固定版本参数，实际连接器身份未核 |
| P1 · [H12 修订](https://github.com/kaicreator-mm/tally/compare/1d1a36e2356769ebe8d06e52144f9847a669656e...3e7d28376ffc476cb7d005ae769f45a925ce47d5) | 锁变更只在预览中显示影响对象，重启后无法重建当时的决定 | 影响快照和锁同一事务提交，按项目、版本、修订读回。强制插入失败时两者一起回滚，旧锁可读。仍需 SDK 下验证 |
| P2 · W03、B05、B09 | 工作台数据串项目、历史失败被覆盖、蓝图修改造成无关批准失效 | 使用 H07 和隔离数据源核对跨项目键及分页。经验按尝试去重并保留失败，DM1 保持关闭。DKE → SAP → DIS/ECP 多文件选择按传递来源绑定。外部工厂未启动 |

**工程质量目标仍有未完成部分。** 已将三项 P1 约束附到 13 张任务卡，保留冻结合同和图。B04、B08 已验证判据进入计划的路径。H10/E03/E04/H08 仍需串起真实派发、首次可观察输出、首次送验与最终候选。E02/B03/D01 要区分零用例、缺证、环境问题和真实失败，并以新证据驱动修复。I01/I02/V01/Z01 需验证全程和独立结果。实际模型增益 UNKNOWN，不能以代码用例通过代替。

## 当前阻塞与下一步

直接前置尚未满足准入的最前一批为 E04 等 H09，E01 和 H06 等 H05，W10 等 H12。H11 还制约 E03 等后继。其他计划任务均有仍在计划中的前置。只要一个分支满足条件，云端即可优先接续该分支。

- [H09 #697](https://github.com/kaicreator-mm/tally/issues/697#issuecomment-7911236908) 已由本地领取，尚无公开候选 PR。保留原现场。需要已有提交或差异以及原写者已停的确认。没有本地改动时交回领取状态。禁止双写。
- H12 先补真实 SDK 的完整命令及锁、影响证据。H05 还需 [U1](./teams-l3/PRE_FREEZE.md) 的原进程停止、发送前、提交后未应答、恢复中断、外部计数、错版拒绝、精确确认及下一操作。H11 还需获准的受控连接、身份与撤销读回。没有这些结果时相关能力保持停用。
- 余下开发、修复和分支证据由云端负责。最后将受本机约束的验证集中处理。V01、Z01 仍由独立主体核验。没有 Owner 批准不得合并或发布。

## 本地仅复验环境和交回已有工作

优先在开发端复用 [上游归档说明](https://github.com/kaicreator-mm/domain-harness/blob/5406e32195e79971100d77eb7d1e1fdfdfe8c7d8/consumer-kit/distribution/README.md) 指定的私有原件。如开发端仍无归档，才由本地执行以下步骤。不需要另开开发任务。

1. 查看 [#670](https://github.com/kaicreator-mm/tally/issues/670) 的最新指令。只核实 H09 已有进程、工作树、分支与未交差异，保留本地内容。若原写者仍活动，报告并等待交接。不要中断工作进程、重新领取或切换分支。
2. 用临时空目录取本文同提交下的 [verify-host-r1.mjs](./verify-host-r1.mjs)，按 Git 原字节保存。SHA-256 为 `ce38d1cbb06e905728fbdbdeaeac197014cf169cc70f02a957ddcfd36d96e2c2`。Node 24 和配套 npm 11.19.0。先执行 `node verify-host-r1.mjs --self-test`。自检仅验证脚本的反例，不下载、不验收。
3. 执行一次 `node verify-host-r1.mjs "归档的绝对路径"`。不传参数时优先读取 TALLY_SDK_ARCHIVE，否则使用已配置的 rclone gdrive 远端取原件。需要 git 只读访问仓库和 npm 公开锁文件依赖。脚本在临时空目录读取三个 PR 的精确提交和父提交，验证归档、清单和核心包，按各自锁文件安装并运行类型检查、任务完整校验。测试子进程不继承 GitHub 令牌，不发布、不写远端。
4. 回传退出码、脱敏的 report.json 和首条有效错误以及 H09 交接状态。外层命令的退出码不能替代 Node 退出码。0 且 HOST_CHECK_ONLY 3/3 只表明指定三项宿主检查通过。脚本不会执行 U1、设备授权或独审。归档、密钥、原始凭据与含私有路径的日志不得提交到 GitHub。
5. 如 PR 移动、摘要不匹配或检查失败，保留日志并交云端修正。禁止重跑原生依赖写入、代签、关闭 Issue、合并、部署或领取新任务。当前脚本的语法、自检、损坏输入退出 2 已在云端验证，真实归档正例待执行。
