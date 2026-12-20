# v2.2.0 · F1 原生任务映射

[版本 #670](https://github.com/kaicreator-mm/tally/issues/670) · [冻结设计](https://github.com/kaicreator-mm/tally/tree/e104a286746a43708da0e66bfc8ea10c80a8d7e4/docs/versions/v2.2.0/teams-l3) · [控制端操作](CODEX_START.md) · [机器映射](ISSUES.json)

48 个真实 Issue 已在创建时核验正文、类型、风险、初态和独审要求。版本 Issue 未设 milestone。以 #670 作分组引用。此表仅指向冻结输入与 Issue 身份，实时拓扑仅取 GitHub 原生依赖，不能由本文声明。写入并回读前为 NATIVE_DAG_NOT_PROVEN，禁止派发。

依据 [ADS DAG 治理 §7](https://github.com/kaicreator-mm/ai-development-standard/blob/2c395c55569fe2edf3f4135f12d3d069e526d0b7/standards/TASK_DAG_GOVERNANCE_STANDARD.md) 与 [GitHub REST](https://docs.github.com/en/rest/issues/issue-dependencies)。在控制端使用 Node 24、已认证的 gh 和实际 Issue 写权限。默认 --check 只读。明确 --resume 或 --apply 才写，每条只 POST 到依赖方的 dependencies/blocked_by，issue_id 使用前置的数据库 ID。先核对全部已存在关系，核验两端分页、合同摘要和标签。拒绝未知边、漂移、冲突或工作已启动。每写一条都读回，末尾全图比对。中断先核清实际状态再续作，从不删除。脚本不领取、改状态、开 PR 或派发。

## 写后核对修订

旧版错误假设 POST 一定返回前置 Issue，原离线替身也返回前置。实际观察 A01 → A02 时响应是路径上的 A02。修订版对每次写尝试只认 A02 的 blocked_by 与 A01 的 blocking 两端读回，响应体不作凭证。短时 GET 故障最多重试四次，POST 永不自动重试。响应丢失时按 1.5、3、6 秒等待只读核对，仍未知则 HOLD。写入确认数包含 recovered，不能据此推断排他创建数。旧日志中的 1/120 是历史观察，当前数量须重新读取。

首选 --resume，前置步骤见 CODEX_START.md。--check 只读。--apply 仅保留为底层单次操作。--self-test 无网络，模拟依赖方回包、部分图续作、零重写、先写后超时、未写超时、读重试、方向、重复、身份漂移与互斥。夹具和设计快照均不证明 GitHub 实时状态。

| 任务提示词 | 原生 Issue | 交付 | 冻结前置 |
|---|---|---|---|
| [A01](prompts/A01.md) | [#681](https://github.com/kaicreator-mm/tally/issues/681) | 构建与 SDK 基线 | 无 |
| [A02](prompts/A02.md) | [#684](https://github.com/kaicreator-mm/tally/issues/684) | 共享运行时契约 | A01 |
| [A03](prompts/A03.md) | [#682](https://github.com/kaicreator-mm/tally/issues/682) | 流程与会话协议 | A02 |
| [K01](prompts/K01.md) | [#685](https://github.com/kaicreator-mm/tally/issues/685) | 知识来源导入 | A02 |
| [H01](prompts/H01.md) | [#683](https://github.com/kaicreator-mm/tally/issues/683) | 宿主会话与项目接入 | A02、A03 |
| [K02](prompts/K02.md) | [#686](https://github.com/kaicreator-mm/tally/issues/686) | 有界检索与反例 | K01 |
| [W01](prompts/W01.md) | [#687](https://github.com/kaicreator-mm/tally/issues/687) | 登录与五流程统一外壳 | A02、A03 |
| [B01](prompts/B01.md) | [#689](https://github.com/kaicreator-mm/tally/issues/689) | 目标与行为判据 | K02 |
| [B03](prompts/B03.md) | [#688](https://github.com/kaicreator-mm/tally/issues/688) | 证据裁决与故障定位 | K02 |
| [H02](prompts/H02.md) | [#690](https://github.com/kaicreator-mm/tally/issues/690) | 本地存储和迁移 | H01 |
| [B02](prompts/B02.md) | [#691](https://github.com/kaicreator-mm/tally/issues/691) | 方案与最小抽象 | B01 |
| [H03](prompts/H03.md) | [#692](https://github.com/kaicreator-mm/tally/issues/692) | 模型档位和项目策略 | H01、H02 |
| [H04](prompts/H04.md) | [#693](https://github.com/kaicreator-mm/tally/issues/693) | 任务领取与原生依赖 | H01、H02 |
| [H07](prompts/H07.md) | [#696](https://github.com/kaicreator-mm/tally/issues/696) | 版本任务索引与筛选 | H02、A03 |
| [H08](prompts/H08.md) | [#695](https://github.com/kaicreator-mm/tally/issues/695) | 任务尝试与证据归档 | H02、A03 |
| [H09](prompts/H09.md) | [#697](https://github.com/kaicreator-mm/tally/issues/697) | 持续会话及增量检查点 | H02、A03 |
| [B04](prompts/B04.md) | [#694](https://github.com/kaicreator-mm/tally/issues/694) | 任务编排与交接 | B01、B02、B03、H04、A03 |
| [E04](prompts/E04.md) | [#699](https://github.com/kaicreator-mm/tally/issues/699) | 对话模型与动态表单 | H03、H09、A03 |
| [H05](prompts/H05.md) | [#698](https://github.com/kaicreator-mm/tally/issues/698) | 持久动作与故障恢复 | H02、H04 |
| [H11](prompts/H11.md) | [#700](https://github.com/kaicreator-mm/tally/issues/700) | 账户与集成配置 | H03、H04 |
| [H12](prompts/H12.md) | [#701](https://github.com/kaicreator-mm/tally/issues/701) | 组件目录和版本锁定 | H02、H04 |
| [W03](prompts/W03.md) | [#704](https://github.com/kaicreator-mm/tally/issues/704) | 全项目 Task 工作台 | W01、H07 |
| [B05](prompts/B05.md) | [#703](https://github.com/kaicreator-mm/tally/issues/703) | 经验与 DM1 边界 | B03、B04 |
| [B07](prompts/B07.md) | [#702](https://github.com/kaicreator-mm/tally/issues/702) | DAG 变更与失效传播 | A03、B04 |
| [E01](prompts/E01.md) | [#705](https://github.com/kaicreator-mm/tally/issues/705) | 本地执行隔离 | H03、H05、B04 |
| [W10](prompts/W10.md) | [#706](https://github.com/kaicreator-mm/tally/issues/706) | 组件浏览与选择 | W01、H12 |
| [B08](prompts/B08.md) | [#707](https://github.com/kaicreator-mm/tally/issues/707) | 五流程计划与执行策略 | B07、K02 |
| [E03](prompts/E03.md) | [#709](https://github.com/kaicreator-mm/tally/issues/709) | CLI 执行与工具适配 | E01、H11、H08 |
| [B09](prompts/B09.md) | [#708](https://github.com/kaicreator-mm/tally/issues/708) | 可选蓝图与工厂任务 | B08 |
| [E02](prompts/E02.md) | [#710](https://github.com/kaicreator-mm/tally/issues/710) | 独立验证及候选发布 | E03、B03、H08 |
| [B06](prompts/B06.md) | [#711](https://github.com/kaicreator-mm/tally/issues/711) | 制品、交付与维护 | E02、B05 |
| [H06](prompts/H06.md) | [#713](https://github.com/kaicreator-mm/tally/issues/713) | 版本规划与任务发布 | H05、B04、B07、B09 |
| [D01](prompts/D01.md) | [#712](https://github.com/kaicreator-mm/tally/issues/712) | 测试方案、缺陷与验收 | B03、H08、H06、E02 |
| [H10](prompts/H10.md) | [#716](https://github.com/kaicreator-mm/tally/issues/716) | 完成请求与 DAG 调度衔接 | H06、H09、H08、B08、E03、H07、H12、E04 |
| [W02](prompts/W02.md) | [#714](https://github.com/kaicreator-mm/tally/issues/714) | 项目版本与配置分区 | W01、H03、H06、H11 |
| [D02](prompts/D02.md) | [#717](https://github.com/kaicreator-mm/tally/issues/717) | 预发布、切换与故障处置 | D01、B06、H11 |
| [E05](prompts/E05.md) | [#715](https://github.com/kaicreator-mm/tally/issues/715) | 工作区文件与补丁服务 | E03、H10 |
| [W04](prompts/W04.md) | [#718](https://github.com/kaicreator-mm/tally/issues/718) | 通用五流程 DAG 与列表 | W01、H06、H10 |
| [W06](prompts/W06.md) | [#720](https://github.com/kaicreator-mm/tally/issues/720) | 持续对话页面及历史检索 | W01、H09、E04、H10 |
| [W07](prompts/W07.md) | [#721](https://github.com/kaicreator-mm/tally/issues/721) | Task 详情和多次尝试 | W01、H08、H10、E05 |
| [W05](prompts/W05.md) | [#719](https://github.com/kaicreator-mm/tally/issues/719) | 质量、交付与治理 | W01、B05、B06、D01、D02、W07 |
| [W08](prompts/W08.md) | [#722](https://github.com/kaicreator-mm/tally/issues/722) | 代码编辑与修订 | W07、W06、E05 |
| [W09](prompts/W09.md) | [#725](https://github.com/kaicreator-mm/tally/issues/725) | 需求架构与蓝图浏览 | W01、B09、H06、W07 |
| [I01](prompts/I01.md) | [#724](https://github.com/kaicreator-mm/tally/issues/724) | 真实端到端接线 | W02、W03、W04、W05、W06、W07、W08、W09、W10 |
| [I02](prompts/I02.md) | [#723](https://github.com/kaicreator-mm/tally/issues/723) | 安装前跨流程回归 | I01 |
| [M01](prompts/M01.md) | [#727](https://github.com/kaicreator-mm/tally/issues/727) | 旧链退出和可逆切换 | I02 |
| [V01](prompts/V01.md) | [#726](https://github.com/kaicreator-mm/tally/issues/726) | 安装验收与效果对照 | M01 |
| [Z01](prompts/Z01.md) | [#728](https://github.com/kaicreator-mm/tally/issues/728) | 版本交接复核 | V01 |
