# Tally v2.2.0 · L2 总体架构与模块边界

[版本 #670](https://github.com/kaicreator-mm/tally/issues/670) · 2026-12-18 · **R2 评审稿**。整合 [#672 第一轮](https://github.com/kaicreator-mm/tally/blob/81517dfeebba2b501f04b2350f2c2db5092f1912/docs/versions/v2.2.0/L2_ARCHITECTURE.md) 的 SDK、宿主、切换与验证边界和 [R5 增量冻结](https://github.com/kaicreator-mm/tally/issues/670#issuecomment-7815635779)。配套 [专业工作流](L2_ENGINEERING_WORKFLOWS.md)、[知识转换](L2_KNOWLEDGE_CONVERSION.md)、[C2 模型设置原型](prototype-c2/README.md) 及 [L3](L3_CONTRACTS.md)。未冻结，未授予实施或发布许可。

## 1. 建议决定

采用一个 Git 单仓、一个本地 Node.js 24 宿主和一个嵌入其中的 TypeScript 领域应用。Web 负责人的操作，Tally 负责工程语义，DomainHarness 0.11.11 提供工作流和通用能力，宿主负责现实世界中的权限、进程及外部写入。核心常用路径不要求模型、远程执行器或独立数据库服务。保留独立验证进程和操作系统身份。

| 待决定事项 | 建议 | 对使用者的影响 |
|---|---|---|
| 运行形态 | 本地模块化单体，Web 与本地 API 同源。一个被授权的宿主控制受管工作区，独立子进程执行与验证 | 一处安装，跨项目切换不会撤销后台合法委派。无凭据仍可进入设置、草稿和本地确定性判断 |
| 状态和写入 | 宿主按项目策略读取工程事实。Tally 自身以 GitHub 为准，SDK 受控的持久流程保存操作意图与恢复位置，宿主掌握凭据并核验外部结果 | 网络中断后显示待核实，重开页面不重复启动任务、开 PR 或打标签 |
| 迁移 | 逐项替换旧入口，先让只读判断接受对照验证，再按目标独占切换写入 | 旧资料和失败记录可追溯，阻止新旧程序同时写同一目标 |

**原始基线，受 R5 §3 增量约束**　[已冻结的 Product/L1 第四稿](https://github.com/kaicreator-mm/tally/blob/5c1d3d338f8f0d8b5ad493b37cace50b92a7975b/docs/versions/v2.2.0/PRODUCT_L1.md) 和 [Owner 冻结回执](https://github.com/kaicreator-mm/tally/issues/670#issuecomment-7804957454) 是本版产品基线。精确提交 `5c1d3d338f8f0d8b5ad493b37cace50b92a7975b`，文档 blob `2f9111097c74512bce3ba4ba50c3f264e240fe93`。原文的“未冻结”是提审时状态，以上述回执为准。集成目标 `version/v2.2.0` 起点 `52e99678ed3decef8ea6cee3f49da9beaa8549a3`。#671 尚未合并，L2 以精确产品提交为父基线单独评审。

遵循 [ADS 4.18.0 Stage 2](https://github.com/kaicreator-mm/ai-development-standard/blob/2c395c55569fe2edf3f4135f12d3d069e526d0b7/standards/DEVELOPMENT_WORKFLOW.md)。[旧 L2](https://github.com/kaicreator-mm/tally/blob/5c1d3d338f8f0d8b5ad493b37cace50b92a7975b/docs/architecture/v2/TALLY_V2_DOMAIN_PACKAGE_SEMANTIC_L2_R0.md) 和 [Core MVP 修订](https://github.com/kaicreator-mm/tally/issues/65#issuecomment-6801468525) 提供工程语义与反例。[旧覆盖文件](https://github.com/kaicreator-mm/tally/blob/5c1d3d338f8f0d8b5ad493b37cace50b92a7975b/.dev-standard/PROJECT_OVERRIDES.md) 的适用分支仍写成 version/v2。新版本的 A1、Woodpecker、独立审核、提交规范和新版 SDK 边界须在执行准入前明确并验证。没有用旧版通过记录替代新版本检查。

## 2. 模块、依赖和部署

以下目录是候选归属，保留现有单仓内可用的模块。每个框表示责任边界，只有真实隔离需要才拆进程。九个页面入口共享同一套领域规则。

```mermaid
flowchart TD
    W["Web · C2"] --> H["本地宿主 · 授权与调度"]
    H --> B["工程领域 · 任务与判断"]
    B --> K["知识与决策"]
    K --> S["DomainHarness 0.11.11"]
    B --> S
    H --> S
    H --> P["受控适配器"]
    P --> G["GitHub 与 Woodpecker"]
    P --> A["隔离的 Builder"]
    P --> V["独立验证者"]
```

| 归属 | 负责 | 禁止依赖或越权 |
|---|---|---|
| `apps/tally-web` | 复用 React/TS 工程，按 C2 组织需求、设计、任务、质量和交付。只消费脱敏的查询、可用动作与回执 | 浏览器不保存写凭据，不导入 Node SDK，不生成许可或自行推进状态 |
| `apps/tally-host`（拟新增） | 取代 [旧启动与存储装配](https://github.com/kaicreator-mm/tally/blob/5c1d3d338f8f0d8b5ad493b37cace50b92a7975b/web/v2/serve.mjs)。同源会话、来源校验、目标权限、任务领取、写集、执行器选择、恢复、日志脱敏 | 不把缓存、按钮可见、模型意见或预检结果当授权。不创建第二个任务图 |
| `packages/tally-contracts`（拟新增） | Web 与宿主共用的最小请求、结果、版本标识和运行时输入校验 | 不放 SDK 实例、数据库、凭据、领域执行代码 |
| `packages/tally-engineering-business` | 重写旧 ABI 外壳。按需求设计、任务执行、质量、交付维护划分内部模块。定义目标、前置、反例、证据要求、候选动作与完成判据 | 只引用 SDK 公开入口和类型化能力。无网络凭据、无子进程控制、无深层导入 |
| 领域包内的知识与决策模块 | 消费有版本和资格的领域资产，返回带原文、反证和适用范围的判断。进化过程独立验证，线上只加载已批准版本 | 知识边不生成 GitHub 依赖，建议不改变强制检查。训练不进入运行进程 |
| 受控适配器 | 从 [GitHub 接入](https://github.com/kaicreator-mm/tally/blob/5c1d3d338f8f0d8b5ad493b37cace50b92a7975b/packages/tally-github-native-c/src/task-claim-github-publisher.mjs) 与 [Agent Provider](https://github.com/kaicreator-mm/tally/blob/5c1d3d338f8f0d8b5ad493b37cace50b92a7975b/packages/tally-agent-provider/src/index.mjs) 提取可用原生调用，剥离旧协议。分别承接 GitHub、CI 读回、本地进程与独立验证 | 宿主显式注入所需能力。Builder 不接触发布凭据、宿主特权会话或隐藏材料，不能直推、开 PR、合并或打标 |

**依赖方向**　Web 与宿主都可引用轻量合同。宿主静态装配领域包和适配器，领域包定义口径并消费受限接口，适配器不反向控制工作流。一个生命周期根使用 `KernelLifecycle` 管理初始化与退出，业务直接组合 SDK，不复刻旧 Kernel、动态 Loader 或私有 ABI。安装检查需要覆盖生产依赖图、实际启动、读取、写入、恢复与制品。旧版审计资料只能作为离线输入。

**选择依据**　[SDK 核心规范](https://github.com/kaicreator-mm/domain-harness/blob/be3cd443de36e57ad4586a35bc8c7200674e478b/docs/specs/domain-harness/core.md) 将身份、外部事务与调度交给宿主。拆出常驻图谱、推理和队列服务会给单机常用流程增加连接及恢复故障。把旧 Host 包在新 SDK 外面又会留下旧存储依赖。建议先复用现成 SDK 和本地进程边界，按观测到的真实负载决定是否再拆分。

## 2.1 用户项目与 Tally 自身开发

Tally 的实现遵循 #670 锁定的 ADS 4.18.0、GitHub 原生依赖及 Woodpecker 要求。使用 Tally 的项目可以采用不同方法。用户从意图、现存失败、重构或发布目标开始。按 W01–20 的触发事实组合方法，查明影响，优先取证。只有存在业务分歧、风险决策、授权缺口或明确项目要求时才请求人工决定。

读取只校验可见范围。写操作先检查已有任务和项目规则。目标已授权、项目允许本地领取且无预建 Issue 时，宿主按实际资源建立可追溯的本地身份和排他记录。要求 GitHub 原生对象、冻结图或独立批准的项目必须使用相应权威来源。缺授权、排他不明或记录不全时禁止受影响写入。下文 GitHub、审批、冻结与 DAG 的具体操作以此条件为前提。常规开发可以止于可验证候选。

## 2.2 模型与执行器

在设置中管理共享配置，项目只持有策略与获准引用。新安装默认关闭生成。演示已配置示例，与真实缺配置路径分开。支持已配置的本地 Codex CLI 档位、受信本机兼容服务与禁用。模型负责生成建议或候选。宿主验证是否具备隔离工具执行能力，单纯提供文本的服务不能冒充可写工作区的本地 Agent。

全局发布不可变修订。项目继承、固定批准版本或关闭，依照项目政策进一步收窄。绑定、连接及写操作由宿主重新核权。普通变更只影响后来尝试，显式撤销则停止受影响的新动作并核实既有进程。配置检查与生成请求分离。失败、超时、超出授权或成本不可接受时保留人工路径，禁止暗中升级或切换服务。DM0 不依赖模型。DM1 仅指经独立评价的补充检查排序，与通用 LLM 配置互不替代。

## 3. 一次操作如何穿过各层

**读与判断**　以“读取任务”和“领取任务”能否抽取公共接口为例。宿主先确认项目、版本、提交、访问范围和当前事实。领域根用 `StandardWorkflowSession` 组织证据检查与候选比较。先找实际消费者和变化，再分别检查抽象边界、最小复用方式、反例和测试覆盖。只读用户不得产生领取记录。若授权效果不同，只建议共享已证明相同的参数校验。缺失决定性事实时提出具体问题。普通建议均不触发写入。

**写与恢复**　以领取后启动本地任务并提交候选为例。

1. 由宿主签发可操作对象的标识与修订，页面回传选择。动作可用性只作提示。宿主复核会话、请求来源、防伪与适用的 GitHub 权限，重新读回当前身份、角色、仓库、适用版本、目标 SHA 和项目要求的冻结图与原生依赖，拒绝过期、越权、重叠和保护路径。受理领取时须独占并核实真实 Claim，启动时必须已有合法 Claim 和专属写集。
2. 关联稳定请求身份、具体操作和目标。领取、启动、发布候选分别有独立的操作身份。持久流程记录原始意图后，受限适配器才可执行。授权撤销或目标漂移立即阻止后续动作，严禁扩大原授权。
3. 在干净临时工作区启动单个本地 Builder。锁定候选提交和树后，受权发布者检查差异、写集和远端分支，确认草稿 PR。独立身份在冻结候选后布置隐藏验证，在自己的工作区验证。失败保留原发现并以新的尝试复验，旧结果不得覆盖新候选。
4. 网络断开、宿主退出或响应丢失时，先以原身份读回。已证实发生则绑定原结果，无法证明时保留 UNKNOWN 并隔离相应资源。只有已证明没有生效且重新满足授权与准入条件的操作才可重试。UI 重连、缓存刷新和改变调用人均不产生新的业务操作。
5. 质量按当前提交与树、运行及覆盖范围读取独立结果。交付另查版本资格、有效发布许可、实际合并与标签。发生不可逆外部变化后只允许显式补救，不能靠回滚本地文件撤销已发生的写入。

| 数据 | 权威与落点 | 故障行为 |
|---|---|---|
| 需求、冻结、任务、原生依赖、评审、交付 | 对应授权人的决定与项目认可的本地记录或 GitHub 原生对象、固定提交、评论或回执。Woodpecker 提供匹配提交的实际验证记录 | 版本变更或覆盖不全时展示过期或未知。不得把最近 100 条结果当成完整任务集 |
| 任务领取、写集和本地进程 | 本版提议同一资源只允许一个受托写入宿主。以受控、可核验的独占记录配合项目认可的当前 Claim 及真实进程、工作区核验 | 本地事务只约束该存储的参与者。不能证明跨实例唯一写入时禁止启动，不能假定 GitHub 评论具有原子互斥能力 |
| 持久工作流和外部操作 | `ClientWorkflowStoreElement`、`DurableRebindManifest`、`DurableWorkflowElement` 管理受控运行。只在已接纳的持久根内经 `executeDurableOperation` 和宿主提供的 `OperationAdapter` 操作 | 默认不自动重放。通过 `observeOperation` 核对原始效果，结果单独验证。创建运行、请求已接收、业务完成是不同状态 |
| 本地应用数据及只读索引 | `SQLiteDatabaseElement` 提供显式事务。草稿、受托写入的本地排他记录与可重建的 GitHub 读缓存隔离。SDK 自有存储只经其公开 API 使用 | 不跨网络持有本地事务，不声称两种存储与 GitHub 共享一次原子提交。不复制持久操作日志，不用缓存恢复授权 |
| 知识、模型与经验 | 来源固定到提交、文件和位置。适用范围、资格、版本和独立评测分别保存。task-meta 仅消费 GitHub 已发布材料 | 来源变化只使依赖结果待复核。遥测缺失不阻断。DM1 不可用时回落 DM0，保留负结果 |

**身份边界**　项目使用稳定仓库身份，版本及目标引用另存，按需关联 Issue、Claim、尝试、提交与树。一次用户意图跨重连保持同一身份，受托宿主为每个外部动作持久绑定原操作引用与资源。按冲突资源本身排他，不能靠换版本、换请求号或换用户绕开同一分支、路径或任务的写保护。恢复时先核实排他记录与原操作的关联，孤立记录保持阻塞。控制权转移前必须确认旧写入方已被隔离，在途动作逐项核清。

### 3.1 恢复必须同时验证结果与后续可用性

以下约束来自固定 0.11.11 包内的 `DurableWorkflowDefinition.operationRecovery`、`TrustedHostPolicy` 和 Workflow 使用说明。仅用于界定方案及反例，尚待 U1、U2 实测。

- **分开记录每个外部动作**　推送分支和创建草稿 PR 分别有操作标识、冲突资源、非秘密读回描述、回执及恢复位置，合并和打标签同样拆开。一个恢复阶段只允许一个持久根外部操作，定义在绑定时用 `operationRecovery` 声明原阶段、Slot 和专用恢复处理器。前一步完成后才可重核下一步资格，不得整体重跑包含多个动作的函数。
- **从结果不明恢复到可继续**　`observeOperation` 只观察，不推进执行。确认原操作在权威端的实际状态后，在同一受信宿主复核当前所有者、权限、修订、时限及剩余额度，通过 `resume(runId, expectedRevision)` 进入专用恢复处理器。处理器只以原始输入对同一 Slot 调用 `executeDurableOperation` 读回原效果，不重新发出请求。取得实际结果才可封存检查点或完成。以 `readResult` 核实已发布业务结果并完成交接后，按精确结果修订调用 `acknowledgeResult`，只释放对应已验证的 SDK 操作保护。重复确认不重跑，错版确认不能解锁。宿主另行核实真实工作区和进程的排他条件。未证实、恢复再次中断且无安全检查点、超出 SDK 可恢复边界时，隔离并请求人工核对。长期卡住不能计为恢复通过。
- **保护存储连续性**　首次明确建库才用 `create-new`。宿主在被保护数据库之外可信保存首次 `inspectIdentity` 取得的存储身份和后续已核准的连续性依据。重开只用 `open-known`，核实命名空间、路径、代次、清单及策略修订和摘要，并与独立的最新进度依据比对，避免同身份旧副本被当作当前库。不能用待验库自身为自己作证。缺库、回滚嫌疑、无法证明连续性或无法证明前任已停止时保留隔离，不自动重建或接管。可信保存与崩溃窗口能否闭合属于 U1。
- **区分流程暂停和真实进程停止**　`control` 接收请求后先显示请求中。按仓库、工作区、任务与尝试核对 Builder、后代进程和写权限，确认真实静止与安全检查点后才显示已暂停。若已先完成则如实展示已核实结果。宿主退出而子进程状态不明时保留写集，禁止再次启动。恢复控制只解除暂停，继续前重验身份、授权、检查点、Claim 与写集。跨项目调度不得终止无关进程。

## 4. 从 C2 入口到冻结验收

| 入口 | 用户可核实的路径 | 关联要求 |
|---|---|---|
| 工作台 | 合并同根因、同授权范围且只需一次决定的待办，说明原因、选择、风险、成本与下一步。常规自动修复不请求人点击。只读人员不会收到写操作 | AC02、AC07 |
| 项目 | 建立或导入仓库、配置本地目标、查看版本。缺连接能修复，缺模型仍可用。项目列表不重复实现研发页面 | AC01、AC07 |
| 需求 | 接收未排期目标，关联版本与验收项。缺陷可追溯到原交付并发起下一版，不改旧记录 | AC02、AC09 |
| 设计 | 对比 Product 与 L2 候选、独审、修订和冻结回执。批准只作用于原提交，改版必须重核 | AC02 |
| 任务 | 保留总览、列表、DAG、运行监控和执行记录。可默认进入跨项目监控。一个任务可有多次尝试，不能重复计入完成量 | AC02、AC06、AC07、AC10 |
| 质量 | 以独立验收义务为分母，核对来源、时效、提交、运行和覆盖范围。按 AC05 判冲突，保留其余独立失败，漏项不得升级 | AC04、AC05、AC06 |
| 交付 | 同一候选的质量证据只引用一次。缺项可直达原检查，未获发布授权时拒绝实际动作 | AC09、AC10 |
| 治理 | 11 个领域可回源。历史 807 个节点保留身份与资格，106 条待审主张不得自动转成规则或标签。DM1 只对已允许的补充检查排序，必检不减少 | AC03、AC04、AC08 |
| 设置 | 管理通用连接、凭据、本机执行器与模型。项目只引用获授权连接。恢复后再核实对象，页面不显示秘密 | AC01、AC06、AC07 |

切换上下文后取消未提交的确认与过期页面授权，隔离迟到响应，已获合法委派的后台工作继续。跨项目汇总先按可见性过滤再计数，明确覆盖和时间。多版本不得隐选最新版本执行操作。通过任务打开质量问题、查看修复再返回原筛选时，保持同一任务和尝试身份。详细交互仍遵守 Product §6 的键盘、窄屏、双语与恢复条件。

## 5. 旧运行时退出与切换

[业务入口](https://github.com/kaicreator-mm/tally/blob/5c1d3d338f8f0d8b5ad493b37cace50b92a7975b/packages/tally-engineering-business/src/index.mjs) 的公开数组、意图触发事件与对应效果定义已交叉核对。下列为旧标识清单，效果列统一省略 `effect:tally-` 前缀。保留指可观察行为，所有旧 ABI 路径均退出生产制品。总计 17 项，未提议取消。映射本身不证明新实现等价，也不代替新增产品旅程。

| 序 | 旧意图 | 旧效果后缀 | 新归属和迁移要求 |
|---|---|---|---|
| 1 | `inspectTaskReadiness` | `readiness-observation` | 任务 · 保留只读预检，返回缺项，不发执行许可 |
| 2 | `admitClaimedTask` | `claim-execution-admission` | 任务 · 替换领取准入，复核外部 Claim 与排他记录 |
| 3 | `runLocalCodexAttempt` | `local-codex-attempt` | 任务 · 替换启动，绑定隔离工作区和独立尝试 |
| 4 | `joinReviewedCandidates` | `reviewer-candidate-join` | 质量 · 保留多候选核对，输入不相容则拒绝，不要求多 Builder 并发 |
| 5 | `reviewSingleCandidate` | `single-candidate-review` | 质量 · 保留单候选独审，禁止自审 |
| 6 | `publishReviewedCandidate` | `reviewed-candidate-publication` | 任务 · 替换已审候选发布，核对原目标、推送和草稿 PR，禁止自动合并 |
| 7 | `freezeProductIntake` | `product-intake-freeze` | 设计 · 保留已批准的范围与精确冻结回执 |
| 8 | `admitProjectIntake` | `project-intake-admission` | 项目 · 保留接入，逐仓库核实权限和基线 |
| 9 | `persistMaintenanceDraft` | `maintenance-draft-persist` | 需求 · 保留维护草案与来源，不能自动发布 |
| 10 | `freezeReviewedMaintenanceCandidate` | `maintenance-candidate-freeze` | 需求 · 保留已审维护候选的版本绑定 |
| 11 | `publishMaintenanceIssue` | `maintenance-issue-publication` | 需求 · 替换维护 Issue 写入，回读后关联原缺陷 |
| 12 | `recordTaskLearningOutcome` | `task-learning-outcome` | 治理 · 保留有来源的经验，不自动提升为规则或训练标签 |
| 13 | `deliverQualifiedRelease` | `qualified-release-delivery` | 交付 · 替换发布操作，资格、授权、合并、标签逐项读回 |
| 14 | `addNativeTaskDependency` | `native-task-dependency-write` | 任务 · 替换原生依赖写入，防环并读回两端 |
| 15 | `freezeVersionTaskDag` | `version-task-dag-freeze` | 任务 · 保留不可变规划快照，另列实时原生依赖差异 |
| 16 | `persistProductDraft312` | `product-review-draft-persist` | 设计 · 保留草案与修订历史，迁出旧存储 |
| 17 | `freezeProductReview312` | `product-review-witness-freeze` | 设计 · 保留独立审核见证与 Owner 决定的区别 |

**重点改造**　旧 [Claim](https://github.com/kaicreator-mm/tally/blob/5c1d3d338f8f0d8b5ad493b37cace50b92a7975b/web/v2/project-claim-host.mjs)、[写集](https://github.com/kaicreator-mm/tally/blob/5c1d3d338f8f0d8b5ad493b37cace50b92a7975b/web/v2/project-writeset-host.mjs)、[候选发布](https://github.com/kaicreator-mm/tally/blob/5c1d3d338f8f0d8b5ad493b37cace50b92a7975b/web/v2/project-candidate-publisher.mjs) 有值得保留的核验步骤，同时存在旧存储或实验目录依赖。旧 [制品生成器](https://github.com/kaicreator-mm/tally/blob/5c1d3d338f8f0d8b5ad493b37cace50b92a7975b/experiments/v2/selected-business-build/producer.mjs) 不进入新启动链。候选草稿 PR、独立审查、已审候选发布、交付四者必须各有独立的许可和结果，不把表中第 6 项当作自动合并。

**切换与回退**　给每项建立输入、正反例、旧结果、新结果、目标、操作身份和迁移裁决。只读对照完成后，停旧写入并清点草稿、排队、运行中、待确认和终态记录。已提交的操作只导入经核实的结果与链接，旧操作不转成新请求。未结清项隔离并锁住相关资源。备份并验证原数据与权限，按仓库和共享资源核准唯一写入者后切换。任一对照出现重复效果、丢失或授权扩大，即停止该范围写入。回退先停新写入并核对远端及本地在途状态，证明可恢复且无双写后才允许恢复原环境。新程序不加载旧库。

## 6. 已知事实与尚待验证的架构问题

**依赖身份**　[0.11.11 分发清单](https://github.com/kaicreator-mm/domain-harness/blob/7775242a0f7fd9ddcd3a7f6b0b88f94b22b7ccd5/consumer-kit/distribution/manifest.json) 的 sdkSourceHead 为 `5d2cb7d4452f3478b8db54f1bf434184e7c795a8`，核心包 SHA-256 为 `5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3`。已核对本地归档摘要和清单 blob。锁定同一归档、依赖锁与安装回执，仅使用包根静态 ESM 导入。首选只装核心。可选同版扩展须证明实际用途。不假定 npm 注册表已发布。

**复用的只读观察**　Linux Node 24.24.0，按冻结提交比对 [知识消费目录](https://github.com/kaicreator-mm/tally/blob/5c1d3d338f8f0d8b5ad493b37cace50b92a7975b/docs/versions/v2.1.3/knowledge/consumption/semantic-reference-contract.md) 13 份 JSON、[预检](https://github.com/kaicreator-mm/tally/blob/5c1d3d338f8f0d8b5ad493b37cace50b92a7975b/web/v2/task-admission-read.mjs)、[读取任务草稿](https://github.com/kaicreator-mm/tally/blob/5c1d3d338f8f0d8b5ad493b37cace50b92a7975b/web/v2/task-draft-reader.mjs)、[交付观察](https://github.com/kaicreator-mm/tally/blob/5c1d3d338f8f0d8b5ad493b37cace50b92a7975b/packages/tally-engineering-business/src/release-readiness.mjs) 和业务入口的 Git blob。复跑现有隔离检查，未写入业务目标。可按以下条件复核。

| 观察 | 实测范围 | 不能据此认定 |
|---|---|---|
| 包根能力 | 确认 `KernelLifecycle`、两类工作流、持久存储、操作执行、SQLite、查询、证据、类型决策等 11 个运行导出可见，`openSqliteCasStore` 和 `buildV10App` 未导出。旧启动文件含 9 处旧 Host 包引用 | 旧状态可直接加载、恢复或外部写入已验证 |
| 有界知识查询 | `BoundedQueryElement` 核对 66 篇、360 个标题、67 个键，访问上限 359 返回不完整。`GraphQueryElement` 按每个键查一跳，目标与 86 条关系相符，五表强制规则数为 0 | 导航关系具备执行权、覆盖全部工程知识或构成训练真值 |
| 工作流和证据 | 固定输入、受控读源下，直接调用与 `StandardWorkflowSession` 调用同一旧函数的 11 个预检和 16 个交付场景结果一致。全报 PASS 仍不能发布。`resolveEvidence` 在同范围矛盾时返回 conflict，旧修订返回 unknown | 新实现等价、AC05 全部业务判据、持久操作或真实发布已通过 |

**架构验证提案**　按 [ADS 研究验证标准](https://github.com/kaicreator-mm/ai-development-standard/blob/2c395c55569fe2edf3f4135f12d3d069e526d0b7/standards/ARCHITECTURE_RESEARCH_DEMO_STANDARD.md) 区分静态依据和必须通过执行验证的问题。以下是待决问题，尚未开研究 Issue 或执行新验证，不构成 Task DAG。

| 问题 | 当前判定 | 需要看到的证据与失败处置 |
|---|---|---|
| 公开 SDK 能否承载普通判断，C2 是否需要另建调度服务 | STATIC_EVIDENCE_SUFFICIENT，限总体边界 | 现有静态导入和只读结果支持单宿主组合。真实业务验收仍以 Product 为准 |
| U1 持久操作、Claim 与恢复如何保持一致 | EXECUTABLE_DEMO_REQUIRED · E3 · 阻塞 L2 冻结 | 实际 SDK 存储、两个竞争进程和获准隔离目标。分别在发出前、外部成功但未确认、恢复中断时终止进程并重开。在支持恢复的阶段，远端已提交但响应丢失时必须只生效一次，能恢复原结果、按精确修订确认并允许下一合法动作。反测错版确认、未知效果、回滚副本、缺库及旧进程仍存活，均不得错误解锁、重放或重建。无法证明时禁止对应写入，调整存储或写入所有权后复验 |
| U2 本地 Builder 与独立验证身份能否真正隔离 | EXECUTABLE_DEMO_REQUIRED · E3 · 阻塞 L2 冻结 | Windows、Linux 分别见证允许的工作区写入，拒绝保护路径、隐藏材料读取及未授权外部写入，核实无继承写凭据。模拟宿主退出且 Builder 仍活跃，验证禁止重复启动、暂停项目甲不影响乙、恢复前重验。若隔离不成立则禁止该平台执行，重新设计进程边界，不缩减产品覆盖 |
| U3 旧操作切换是否可逆 | EXECUTABLE_DEMO_REQUIRED · E3 · 阻塞 L2 冻结 | 可与 U1 共用故障环境。覆盖未结清旧操作、切换中止、新旧互斥与回退读回。不能证明状态完整则保持只读并追查，不用重放模拟迁移 |
| U4 知识与证据可否在缺项时保持裁决一致 | EXECUTABLE_DEMO_REQUIRED · E2 · 阻塞相关领域合同冻结 | 在下一轮明确转换规则后，以真实 SDK、知识资产和 [#565 反例](https://github.com/kaicreator-mm/tally/issues/563#issuecomment-7146842399) 对照完整与删减请求、过期与独立失败。若漏项仍提升结论，则重划权威事实读取与领域判断边界 |

任何必须的验证都须先核查同一环境和语义的既有证据，足够时直接复用。需要新增时按范围单独提交摘要、证据强度、隔离目标和正反例，获准后再执行。研究试验不计作真实交付。DM1 效果沿 AC08 独立评测，样本不足时保持关闭并记录原因，不能据此绕过 DM0 或减少必检。

## 7. 本轮设计与生效顺序

L3 和 Task DAG 作为可审阅的设计输入并行起草。U1–U4 须分别取得匹配环境、精确提交和独立复核证据，任一反例失败先修订受影响的设计。之后由 Owner 依次裁决 L2、DAG 与 L3 的正式基线。采用 GitHub 原生 Task 及依赖后才允许领取实施。未激活的计划 ID 不等于 Issue。本轮不修改生产源、不执行外部动作。
