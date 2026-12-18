# Tally v2.2.0 · Task DAG 与逐任务 L3

设计快照 · **PROPOSED_NOT_ACTIVE** · 目标 version/v2.2.0。任务合约见 [JSON](TASK_DAG.json)。本表用于审阅，冻结后以 GitHub 原生依赖及实时审核状态判定是否可领取。依赖项均为直接前置，输入包括 [L3 共享合同](L3_CONTRACTS.md)、本卡对应的 Product 验收、关联的 [工作流](L2_ENGINEERING_WORKFLOWS.md)、[知识转换](L2_KNOWLEDGE_CONVERSION.md) 和前置任务已集成输出。每个任务写集以仓库根为准，末尾斜杠代表目录。单仓只允许一个写者修改同一文件。目录与文件相交、相同工作区或真实副作用冲突时串行。

## 读法

- [冻结前验证](PRE_FREEZE.md) 在本图之外。下表层级只表示最早可能并行的位置，实际须核对当前基线、已接纳的输入、真实依赖、写集及 Claim。初始版本目标不得误用为将来实际执行 SHA。
- 所有节点独立审查 required。M 表示可交低成本模型，H 表示低成本模型在给定约束内单节点实现，权限、恢复、证据与切换判断由独立复核人核实。V01、Z01 只派给与实现隔离的验证者。所有分支采用 task/v2.2.0/ID，从获准集成基线建立，回到 version/v2.2.0。禁止 Builder 自行合并、发布或给自己签字。
- **先写能区分错误的测试，再改接口与实现。** 每个节点在 tests/v220/nodes/ID/ 提交可执行的 *.test.mjs，绑定前置合同及正反例。使用 node --test 加该目录的实际测试文件运行，记录反例先失败、修正后通过的证据。禁止修改前置节点的通过标准。所有卡保留按提交、树、目标、测试数量、真实回执和风险整理的验证记录。
- 下列 verify.mjs 为 A01 要建设的验证入口，目前尚不存在。A01 首先用 node --test tests/v220/nodes/A01/*.test.mjs 验证命令行、未知任务拒绝、空发现失败，再运行自身入口。入口读取当前任务清单、执行实际测试和受影响包的 lint、typecheck、build、test，缺项明确失败或报告阻塞，不能当成功。W 系列在任务测试目录临时装配真实模块，增加真实浏览器交互与原有 Web 回归，生产路由和注册统一由 I01 完成，E 系列和 M01 需要两平台证据。非终端节点只负责局部回执，完整安装与效果对照由 V01 集成负责。
- 各包直接拥有自己的依赖锁。根脚本负责调度，不以根管理器覆盖既有 Web 锁。A01 在 scripts/v220/ 建立受控 SDK 输入校验、共享 TS 构建及测试调度。H01/K01 创建各自包级依赖注册及测试命令。接口变更超出写集时向对应所有者提交差异，不私改共享代码。初始安装从核对过的本地分发包进入，不能假定公共注册表已发布。

## 拓扑

27 个节点，49 条直接边，15 个最早执行层。固定 U1–U4 的验证输入与实际批准回执后才可进入 A01。

| 层 | ID | 工作 | 直接前置 | 风险 |
|---|---|---|---|---|
| 1 | A01 | 构建与 SDK 基线 | 无图内前置 | H |
| 2 | A02 | 共享运行时契约 | A01 | H |
| 3 | H01 | 宿主会话与项目接入 | A02 | H |
| 3 | K01 | 知识来源导入 | A02 | M |
| 3 | W01 | C2 应用外壳 | A02 | M |
| 4 | H02 | 本地存储和迁移 | H01 | H |
| 4 | K02 | 有界检索与反例 | K01 | M |
| 5 | H03 | 模型档位和项目策略 | H01, H02 | H |
| 5 | H04 | 任务领取与原生依赖 | H01, H02 | H |
| 5 | B01 | 目标与行为判据 | K02 | M |
| 5 | B03 | 证据裁决与故障定位 | K02 | H |
| 6 | H05 | 持久动作与故障恢复 | H02, H04 | H |
| 6 | B02 | 方案与最小抽象 | B01 | H |
| 7 | B04 | 任务编排与交接 | B01, B02, B03, H04 | H |
| 8 | H06 | 版本规划与任务发布 | H05, B04 | H |
| 8 | E01 | 本地执行隔离 | H03, H05, B04 | H |
| 8 | B05 | 经验与 DM1 边界 | B03, B04 | M |
| 9 | E02 | 独立验证及候选发布 | E01, B03 | H |
| 9 | W02 | 项目和模型设置 | W01, H03, H06 | M |
| 9 | W03 | 工作台、需求与设计 | W01, B02, H06 | M |
| 9 | W04 | 任务图与运行队列 | W01, E01, H06 | M |
| 10 | B06 | 制品、交付与维护 | E02, B05 | H |
| 11 | W05 | 质量、交付与治理 | W01, B05, B06 | M |
| 12 | I01 | 真实端到端接线 | W02, W03, W04, W05 | H |
| 13 | M01 | 旧链退出和可逆切换 | I01 | H |
| 14 | V01 | 安装验收与效果对照 | M01 | H |
| 15 | Z01 | 版本交接复核 | V01 | H |

## 旧行为责任

L2 §5 的 17 组按实际归属继承。1–2 由 H04/B04 负责，14–15 由 H06/W04 负责。3 由 E01 负责。4–6 由 E02 负责。7、16、17 由 B01/H06/W03/I01 负责。8 由 H01 负责。9–11、13 由 B06 负责。12 由 B05 负责。M01 验证全部对照，W01–05 将操作投影到 C2。未覆盖的批准、授权、读回或回退不能由页面状态补证。

## 逐任务实施卡

### A01 · 构建与 SDK 基线

- 输入为 已批准的规划和 SDK 来源，面向 AC01、AC10。执行角色为 builder。
- 允许修改 `package.json`, `package-lock.json`, `tsconfig.base.json`, `scripts/v220/`, `.woodpecker/v220.yml`, `tests/v220/nodes/A01/`。
- 正向验收要求为空目录可从锁安装，公共导入版本为 0.11.11，Web 无 Node SDK。
- 反向验收要求为错误 tarball 摘要、深层导入、旧 Kernel 或 Go 混入时构建失败。
- 实现范围为无根包时核对 workspace 与已有各包锁，建立 Node 24 校验入口，固定 SDK 来源与旧依赖隔离扫描。
- 验证命令为 `node scripts/v220/verify.mjs --task A01`。必须带回全新安装清单、构建日志与依赖扫描。

### A02 · 共享运行时契约

- 输入为 A01，面向 AC01、AC02、AC06、AC07。执行角色为 builder。
- 允许修改 `packages/tally-contracts/`, `tests/v220/nodes/A02/`。
- 正向验收要求为覆盖无项目首次建项、全局模型、可见集合查询及未排期需求，已存在对象往返保持身份。
- 反向验收要求为拒绝 GLOBAL 越权写项目、集合写入、短 SHA 和伪造通过。
- 实现范围为以 L3 §2–3 建立 parseScope、parseCommand、parseProfile、Receipt、EvidenceKey、Problem 与各端点类型，导出最小测试夹具。
- 验证命令为 `node scripts/v220/verify.mjs --task A02`。必须带回契约快照与正反例。

### H01 · 宿主会话与项目接入

- 输入为 A02，面向 AC01、AC07。执行角色为 builder。
- 允许修改 `apps/tally-host/package.json`, `apps/tally-host/package-lock.json`, `apps/tally-host/tsconfig.json`, `apps/tally-host/src/session/`, `apps/tally-host/src/projects/`, `apps/tally-host/src/entry.ts`, `tests/v220/nodes/H01/`。
- 正向验收要求为两仓库同名版本同号任务按稳定 ID 隔离，断连只影响单一来源。
- 反向验收要求为不可访问项不泄露计数，旧目标或撤权拒绝写。
- 实现范围为建立同源会话、来源和防伪校验、导入及版本目录。启动时按显式依赖注册路由，无配置可进设置。
- 验证命令为 `node scripts/v220/verify.mjs --task H01`。必须带回两项目请求与脱敏日志。

### H02 · 本地存储和迁移

- 输入为 H01，面向 AC01、AC06、AC10。执行角色为 builder。
- 允许修改 `apps/tally-host/src/storage/`, `tests/v220/nodes/H02/`。
- 正向验收要求为首建、正常重开及数据修订一致。业务事务不包围网络调用。
- 反向验收要求为旧副本、丢库、错误身份、并发旧修订均不得重建或续权。
- 实现范围为按 U1 及 L2 §3.1 建立业务表迁移、SDK 存储开关和外部连续性凭证。进程重开只允许 open-known。
- 验证命令为 `node scripts/v220/verify.mjs --task H02`。必须带回存储身份与恢复日志。

### H03 · 模型档位和项目策略

- 输入为 H01, H02，面向 AC01、AC07、AC08。执行角色为 builder。
- 允许修改 `apps/tally-host/src/models/`, `tests/v220/nodes/H03/`。
- 正向验收要求为首启 OFF，授权 PIN、INHERIT、OFF 各自生效，r2 运行可追溯旧端口。
- 反向验收要求为失效探针、重定向、未批准档位和旧修订无效，日志无密钥。
- 实现范围为实现 resolveProfile、checkProfile、saveProfile 和 bindPolicy。校验档位、凭据引用、超时和模型能力，生成不可变执行摘要。
- 验证命令为 `node scripts/v220/verify.mjs --task H03`。必须带回脱敏检查回执与策略快照。

### H04 · 任务领取与原生依赖

- 输入为 H01, H02，面向 AC02、AC06。执行角色为 builder。
- 允许修改 `apps/tally-host/src/claims/`, `apps/tally-host/src/adapters/github/`, `tests/v220/nodes/H04/`。
- 正向验收要求为同一资源两个进程仅一个成功。只读无需写 Claim，原生项目按实时依赖执行。
- 反向验收要求为同分支换用户或版本、漏页、循环、路径别名及另一进程存活均不可绕行。
- 实现范围为实现读取完整依赖、任务资格、写集排他和资源主键。已有任务先查，允许时无 Issue 目标建立本地领取。
- 验证命令为 `node scripts/v220/verify.mjs --task H04`。必须带回双进程竞争和原生依赖两端读回。

### H05 · 持久动作与故障恢复

- 输入为 H02, H04，面向 AC06、AC10。执行角色为 builder。
- 允许修改 `apps/tally-host/src/operations/`, `tests/v220/nodes/H05/`。
- 正向验收要求为响应丢失后只生效一次，精确确认后能继续下一行动。
- 反向验收要求为错误修订、旧存储、效果未知、重复命令异参均不重放。
- 实现范围为封装 start、resume、observeOperation、readResult 和 acknowledgeResult。按动作绑定独立 Slot、目标和可信读回。
- 验证命令为 `node scripts/v220/verify.mjs --task H05`。必须带回故障窗口、外部计数及后续操作。

### K01 · 知识来源导入

- 输入为 A02，面向 AC03。执行角色为 builder。
- 允许修改 `packages/tally-engineering-business/package.json`, `packages/tally-engineering-business/package-lock.json`, `packages/tally-engineering-business/tsconfig.json`, `packages/tally-engineering-business/src/knowledge/import/`, `tests/v220/nodes/K01/`。
- 正向验收要求为807 个独立处置，271 三元组、106 待审、67 键、86 导航与源对上。
- 反向验收要求为消失端点、同名错并、待审主张升级或来源漂移必须报缺口。
- 实现范围为按知识转换 §1 读固定图与五表、八份章节，保存原始索引、键、谓词、条件和资格。建立反向使用索引。
- 验证命令为 `node scripts/v220/verify.mjs --task K01`。必须带回逐项差异、资格统计和源指纹。

### K02 · 有界检索与反例

- 输入为 K01，面向 AC03、AC04。执行角色为 builder。
- 允许修改 `packages/tally-engineering-business/src/knowledge/query/`, `tests/v220/nodes/K02/`。
- 正向验收要求为11 域均有回源样例，正确方向的一跳符合条件并保留依据。
- 反向验收要求为359 项访问上限不许声称看完 360 项，删减反证不得提高可信度。
- 实现范围为实现 searchEvidence，使用 BoundedQueryElement、GraphQueryElement 与原文定位。返回限定范围、完整性及反证。
- 验证命令为 `node scripts/v220/verify.mjs --task K02`。必须带回11 组回源与截断测试。

### B01 · 目标与行为判据

- 输入为 K02，面向 AC02、AC04。执行角色为 builder。
- 允许修改 `packages/tally-engineering-business/src/requirements/`, `tests/v220/nodes/B01/`。
- 正向验收要求为订单导出仅询问原快照或最新范围，文案修正不启动持久性分析。
- 反向验收要求为无合同不能凭生成结果设定预期，旧版本决定失效。
- 实现范围为从意图、失败或维护来源生成行为、非目标、独立判据及待决分歧。W01–03，项目规则先行。
- 验证命令为 `node scripts/v220/verify.mjs --task B01`。必须带回行为对照与需求修订链。

### B02 · 方案与最小抽象

- 输入为 B01，面向 AC04。执行角色为 builder。
- 允许修改 `packages/tally-engineering-business/src/decision/`, `tests/v220/nodes/B02/`。
- 正向验收要求为真实源码候选能追踪到 K01/K02/K03/K05 和可执行反例。
- 反向验收要求为删 ERROR_SET 不提升，两个无差异成本的选项不能冒充权衡。
- 实现范围为W04–07 依据四域事实比较保留、局部、公开方案。读写授权不可合并，列维护与兼容两类成本及反证。
- 验证命令为 `node scripts/v220/verify.mjs --task B02`。必须带回候选差异、证据链和 #565 回放。

### B03 · 证据裁决与故障定位

- 输入为 K02，面向 AC05。执行角色为 builder。
- 允许修改 `packages/tally-engineering-business/src/quality/`, `tests/v220/nodes/B03/`。
- 正向验收要求为冲突和独立失败并列，STALE 与 UNKNOWN 分开，正例可达 PASS。
- 反向验收要求为不同运行误合并、零测试、请求漏项或自报通过均不能误验收。
- 实现范围为W08–09、W14–16 实现 classifyEvidence 和 planRecheck，使用独立义务全集、作用域交集与原始观察。
- 验证命令为 `node scripts/v220/verify.mjs --task B03`。必须带回PRE_FREEZE 全部向量和覆盖矩阵。

### B04 · 任务编排与交接

- 输入为 B01, B02, B03, H04，面向 AC02、AC06。执行角色为 builder。
- 允许修改 `packages/tally-engineering-business/src/tasks/`, `packages/tally-engineering-business/src/workflows/`, `tests/v220/nodes/B04/`。
- 正向验收要求为简修单任务，复杂变更按真实产物拆分。依赖缺口可解释，保留被推翻假设。
- 反向验收要求为知识边不能生成硬依赖。无新增事实停止空转，审查者不能自审。
- 实现范围为以 StandardWorkflowSession 按需组合 W01–W20 的领域决策，W10–13 管依赖、交接与返工。外部动作仅产出请求。
- 验证命令为 `node scripts/v220/verify.mjs --task B04`。必须带回四种目标分支轨迹和失败返回。

### H06 · 版本规划与任务发布

- 输入为 H05, B04，面向 AC02、AC06、AC07。执行角色为 builder。
- 允许修改 `apps/tally-host/src/planning/`, `apps/tally-host/src/adapters/task-publication/`, `tests/v220/nodes/H06/`。
- 正向验收要求为真实隔离目标建立版本和任务，A02 blocked-by A01 两端读回，区分冻结与实时差异。
- 反向验收要求为反向边、成环、无授权、旧批准、只读回一端及部分成功均不能放行，响应丢失不重复发。
- 实现范围为实现版本创建、草案修订、独审和精确批准、冻结图、原生发布及差异查询，逐节点和逐条边使用独立操作。只由授权的发布者调用。
- 验证命令为 `node scripts/v220/verify.mjs --task H06`。必须带回实际任务映射、审批和原生边回执。

### E01 · 本地执行隔离

- 输入为 H03, H05, B04，面向 AC06、AC07。执行角色为 builder。
- 允许修改 `apps/tally-host/src/executor/`, `tests/v220/nodes/E01/`。
- 正向验收要求为Windows 和 Linux 实际执行各自工作区可写，暂停 A 不停 B，恢复重核条件。
- 反向验收要求为宿主退出子进程仍活跃不得重启，Builder 不能读取私有材料或写受保护路径。
- 实现范围为按 U2 实现独立 OS 身份、工作区、最小凭据、模型能力校验及启动快照。跟踪后代进程，按资源暂停恢复。
- 验证命令为 `node scripts/v220/verify.mjs --task E01`。必须带回两 OS 身份、进程树、拒绝和恢复回执。

### E02 · 独立验证及候选发布

- 输入为 E01, B03，面向 AC04、AC05、AC06。执行角色为 builder。
- 允许修改 `apps/tally-host/src/verifier/`, `apps/tally-host/src/adapters/candidate/`, `tests/v220/nodes/E02/`。
- 正向验收要求为真实授权样例经过失败、整改和复验，首次报告保留，单候选与联合候选皆可审。
- 反向验收要求为旧 SHA 授权、自审、混合不兼容候选、未知推送效果均禁止继续。
- 实现范围为独立身份固定候选与树，布置验证材料。分开推送、草稿 PR、审核和已审发布，逐次读回。
- 验证命令为 `node scripts/v220/verify.mjs --task E02`。必须带回精确 PR、树、独审与独立回执。

### B05 · 经验与 DM1 边界

- 输入为 B03, B04，面向 AC08。执行角色为 builder。
- 允许修改 `packages/tally-engineering-business/src/experience/`, `tests/v220/nodes/B05/`。
- 正向验收要求为补充检查排序独立评价或提交可核实样本不足裁决，退回后必检相同。
- 反向验收要求为删必检、重复项、拒答、泄漏、错版本和无提升都不采用。
- 实现范围为记录每次尝试及负结果，独立采用。DM0 固定可选顺序和必检，DM1 默认关闭，仅接受获准同集排列。
- 验证命令为 `node scripts/v220/verify.mjs --task B05`。必须带回配对评价或样本盘点及回退轨迹。

### B06 · 制品、交付与维护

- 输入为 E02, B05，面向 AC09、AC10。执行角色为 builder。
- 允许修改 `packages/tally-engineering-business/src/delivery/`, `apps/tally-host/src/adapters/delivery/`, `tests/v220/nodes/B06/`。
- 正向验收要求为同一制品质量通过但未授权仍为未发布。允许维护反馈进入下一版本。
- 反向验收要求为目标漂移、旧加载包、授权失效或发布回执丢失不得误报。
- 实现范围为W17–20 核对安装、资格、许可、实际效果与恢复。维护草案保留原缺陷及版本，单独批准建单。
- 验证命令为 `node scripts/v220/verify.mjs --task B06`。必须带回制品摘要、维护链与授权拒绝。

### W01 · C2 应用外壳

- 输入为 A02，面向 AC01、AC07。执行角色为 builder。
- 允许修改 `apps/tally-web/src/shell/`, `apps/tally-web/src/client/`, `apps/tally-web/package.json`, `apps/tally-web/package-lock.json`, `apps/tally-web/src/i18n/v220/`, `apps/tally-web/src/app/main.tsx`, `apps/tally-web/index.html`, `tests/v220/nodes/W01/`, `apps/tally-web/src/i18n/v220/W01/`。
- 正向验收要求为同号任务切项目不串用，保留无项目、离线与权限受限视图。
- 反向验收要求为旧页面响应、未提交确认和跨项目授权均不能复用。
- 实现范围为复用原 React 应用，九入口和统一范围，脱敏客户端、取消旧响应、焦点恢复、双语和错误边界。
- 验证命令为 `node scripts/v220/verify.mjs --task W01`。必须带回两项目、两版本、桌面窄屏及键盘检查。

### W02 · 项目和模型设置

- 输入为 W01, H03, H06，面向 AC01、AC07。执行角色为 builder。
- 允许修改 `apps/tally-web/src/features/v220/settings/`, `apps/tally-web/src/features/v220/projects/`, `tests/v220/nodes/W02/`, `apps/tally-web/src/i18n/v220/W02/`。
- 正向验收要求为配置变更必须重新检查，端口和凭据类别可溯，返回保留用户选择并重确认。
- 反向验收要求为禁用不自动执行，跨项目失败不改选中对象，浏览器无凭据值。
- 实现范围为支持创建版本、接入真实模型和配置检查，项目绑定只引用批准档位，首启可入，禁用恢复后返回原对象。在本卡测试目录临时挂载真实宿主模块，不改生产注册表。
- 验证命令为 `node scripts/v220/verify.mjs --task W02`。必须带回离线原型对照与宿主集成测试。

### W03 · 工作台、需求与设计

- 输入为 W01, B02, H06，面向 AC02、AC04、AC07。执行角色为 builder。
- 允许修改 `apps/tally-web/src/features/v220/inbox/`, `apps/tally-web/src/features/v220/intent/`, `apps/tally-web/src/features/v220/design/`, `tests/v220/nodes/W03/`, `apps/tally-web/src/i18n/v220/W03/`。
- 正向验收要求为快照与最新数据两条路径分别形成行为判据。审批返回原目标。
- 反向验收要求为同根因不同授权不可合并，切版本后旧审批失效。
- 实现范围为聚合本人待办，保留自由输入和未排期需求，方案对照、反证、独审、终审和冻结分开。在本卡测试目录临时挂载真实服务，生产路由留给 I01。
- 验证命令为 `node scripts/v220/verify.mjs --task W03`。必须带回交互回归与真实对象读回。

### W04 · 任务图与运行队列

- 输入为 W01, E01, H06，面向 AC02、AC06、AC07。执行角色为 builder。
- 允许修改 `apps/tally-web/src/features/v220/tasks/`, `tests/v220/nodes/W04/`, `apps/tally-web/src/i18n/v220/W04/`。
- 正向验收要求为从全部项目进入单项目图后可回原监控和所选项，尝试不重复计数。
- 反向验收要求为部分建边失败必须展示缺口，依赖未清不能越过，暂停请求不可冒充进程已停。
- 实现范围为任务拆分与发布、冻结与原生边的差异、任务列表、DAG 与等价列表、全部项目监控、调度和尝试详情。展示实际状态及已解析启动配置。
- 验证命令为 `node scripts/v220/verify.mjs --task W04`。必须带回并行视图与重连测试。

### W05 · 质量、交付与治理

- 输入为 W01, B05, B06，面向 AC03、AC05、AC07、AC08、AC09。执行角色为 builder。
- 允许修改 `apps/tally-web/src/features/v220/quality/`, `apps/tally-web/src/features/v220/delivery/`, `apps/tally-web/src/features/v220/governance/`, `tests/v220/nodes/W05/`, `apps/tally-web/src/i18n/v220/W05/`。
- 正向验收要求为首次失败与二次通过均可查，尚未生成候选只显示基线。
- 反向验收要求为质量手改、自报、旧许可、证据冲突均不能触发发布。
- 实现范围为测试计划、用例、缺陷、维护、验收、证据矩阵、差异和历史，治理查引用和采用。交付回到指定检查及执行。
- 验证命令为 `node scripts/v220/verify.mjs --task W05`。必须带回失败到复验及未授权交付的交互证据。

### I01 · 真实端到端接线

- 输入为 W02, W03, W04, W05，面向 AC01、AC02、AC03、AC04、AC05、AC06、AC07、AC08、AC09。执行角色为 builder。
- 允许修改 `apps/tally-host/src/routes/`, `apps/tally-host/src/entry.ts`, `apps/tally-host/package.json`, `apps/tally-host/package-lock.json`, `packages/tally-engineering-business/src/index.ts`, `apps/tally-web/src/shell/registry.ts`, `tests/v220/journeys/`, `tests/v220/nodes/I01/`。
- 正向验收要求为用实际隔离仓库各走功能、修复、重构、维护路径。无 ADS 本地领取与原生任务项目均验证，核对任务发布、边读回与有意制造的差异。
- 反向验收要求为未授权跨项目、无模型首启、预检代替执行和冻结前写入均有防护。
- 实现范围为从生产入口启动，不使用 W 系列测试挂载。按 L3 §2 逐路由接真实服务与视图，完成应用注册和静态资源交付。移除样例状态、计时成功和假回执。
- 验证命令为 `node scripts/v220/verify.mjs --task I01`。必须带回实际独立验证、日志与候选链接。

### M01 · 旧链退出和可逆切换

- 输入为 I01，面向 AC01、AC10。执行角色为 builder。
- 允许修改 `apps/tally-host/src/cutover/`, `scripts/v220/package/`, `tests/v220/cutover/`, `packages/tally-engineering-business/package.json`, `packages/tally-engineering-business/package-lock.json`, `apps/tally-web/package.json`, `apps/tally-web/package-lock.json`, `tests/v220/nodes/M01/`。
- 正向验收要求为安装后启动、读写、恢复和发布路径无旧运行依赖，回退状态可核验。
- 反向验收要求为遗留未结、双写、旧权限、遗漏入口或无法回退时保持只读。
- 实现范围为依据 L2 §5 逐项替换 17 个入口。打新制品，排空旧写者、切换、故障注入与回退。
- 验证命令为 `node scripts/v220/verify.mjs --task M01`。必须带回17 行对照、制品扫描、切换与回退结果。

### V01 · 安装验收与效果对照

- 输入为 M01，面向 AC01、AC02、AC03、AC04、AC05、AC06、AC07、AC08、AC09、AC10。执行角色为 independent-validator。
- 允许修改 `tests/v220/acceptance/`, `docs/versions/v2.2.0/evidence/V01/`, `tests/v220/nodes/V01/`。
- 正向验收要求为按预选全集报告首次与最终通过、回归、实际时间、用户时间及返工，列共同通过配对和全部投入。
- 反向验收要求为零用例、漏失败、删必检、跨臂泄漏或样本不足不得推断提效。
- 实现范围为独立验证安装版、正式旅程、平台、模型回退与同任务效果对照。保持 R4 人工路径并按 R5 增设同一模型路径。试验前锁定任务全集、允许差异、指标与分母，每组记录具体工程证据如何改变决定，保留无收益案例。有效配对不足仅报告观察。
- 验证命令为 `node scripts/v220/verify.mjs --task V01`。必须带回预注册对照清单、工程证据对选择的影响、独立验收矩阵、Woodpecker 精确提交、全部负结果。

### Z01 · 版本交接复核

- 输入为 V01，面向 AC01、AC02、AC03、AC04、AC05、AC06、AC07、AC08、AC09、AC10。执行角色为 independent-validator。
- 允许修改 `docs/versions/v2.2.0/evidence/Z01/`, `tests/v220/nodes/Z01/`。
- 正向验收要求为所有门槛可定位实际回执，未给发布许可保持未发布。
- 反向验收要求为未合并、CI 错提交、未知或未结项不得判定发布资格。
- 实现范围为独立核对原生任务与依赖、合并基线、制品、验证和遗留。生成版本关闭与发布资格两份报告。
- 验证命令为 `node scripts/v220/verify.mjs --task Z01`。必须带回完整索引、风险与回退说明，不执行发布。

