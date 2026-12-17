# Tally v2.2.0 · 软件工程 Workflow 与 K01–K11

[版本 #670](https://github.com/kaicreator-mm/tally/issues/670) · 2026-12-18 · **第一稿，待 Owner 终审**  
依据 [R5 产品增量](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.2.0/PRODUCT_L1_R5_VIBE_CODING.md)与[终审回执](https://github.com/kaicreator-mm/tally/issues/670#issuecomment-7815635779)，承接 [R4 的 AC01–AC10 和 C2](https://github.com/kaicreator-mm/tally/blob/5c1d3d338f8f0d8b5ad493b37cace50b92a7975b/docs/versions/v2.2.0/PRODUCT_L1.md)。本文只审专业工作流的取舍、组合、知识入口和人工介入点。下列编号用于交叉引用，不是任务号、SDK 接口或实施顺序。

## 1. 用户给出目标，Tally 选择工程方法

用户说“进程重启后，订单导出要能继续”。Tally 先沿调用链确认导出、授权和任务状态保存在哪里。如果现有实现只能在内存排队，Agent 下一步应调查持久任务与重复提交。如果现有队列已经持久化，优先定位哪次状态变更丢失。只有当代码、已有合同和测试都无法判断应恢复原快照还是按最新数据重新导出时，才向用户解释两种结果，请其选择。

选路先看用户希望得到的结果，然后看已知失败、影响范围、项目约束和证据缺口。可以从任意一个已有对象进入，同一目标可以组合多条路径。例如发布前发现真实回归，由交付转入修复，修复产生新候选后重新判断交付资格。

| 目标入口 | 起点与常用组合 | 按事实增加的工作 | 何时收尾 |
|---|---|---|---|
| 新建或扩展功能 | 一句话、需求或已有样例。W01–03 查现状、定行为，W07、W12–16 设计改动、验证并复核 | 新项目先找最小可运行的端到端路径。已有项目沿调用者找插入点。遇到状态、授权、复用取舍才引入 W04–06。需拆分才用 W10 | 已验证的候选与可复查的行为示例。需求已满足时给出现状证据 |
| 修复缺陷 | 从失败测试、运行记录或用户反馈进入 W08–09，明确预期后 W12–16 修复复验 | 环境或加载异常转 W17。未复现先拿最小缺失事实，发现预期冲突回 W02 | 原失败可区分、修复后通过且必检和相关回归完整。否则说明未证实范围 |
| 重构与演进 | 从差异、重复实现或替换目标进入 W01、W03–05，对照旧行为与消费者 | 有混合版本或数据变化才用 W18。收益值得实施再进入候选验证 | 可以选择保持现状。确有改动须有行为、兼容和权限反证 |
| 集成与交付 | 从构建失败、制品或发布请求进入 W17。要求实际交付再进 W19 | 真实回归回修复。升级或回退风险转 W18。缺验证回质量 | 仅要求构建则返回构建结果。另列验收、发布资格、授权及真实交付结果 |
| 运行反馈与维护 | 从线上现象、性能退化或恢复失败进入 W20，关联版本及最近变更 | 偏离既有行为转修复。预期发生变化转需求。恢复操作按实际权限执行 | 独立确认恢复并保留后续修复入口，或明确影响范围、剩余风险与责任人 |

**轻量路径**　已定位的文案修正只需确认文本、语言和位置，限域修改，核对显示与项目必检，独立复核。可在一次任务内完成。已有充分事实的判断直接复用，记录适用范围。只有实质性的分支、等待或循环才需要建立子 Workflow。无需逐一启动下表各项。

## 2. 20 项可组合的工程工作

每次选择记录触发事实、待回答的问题、最小上下文、预期证据和停止条件。向 Agent 提供相关源码、调用者、行为例子、反例、可写范围及验证办法。输出带回实际差异、运行事实和仍未解决的问题。表内的 K 编号指向可调查的知识领域，项目事实、合同和可信回执决定具体结论。

### 2.1 理解需求与设计变更

| 工作 | 什么时候用，查什么 | 如何影响下一步，什么会推翻判断 | 知识 |
|---|---|---|---|
| W01 理解项目与定位改动 | 新目标或基线变化。查入口、调用链、数据所有者、测试与项目规则 | 给出带版本的影响范围。找不到调用者时扩大取证，动态加载不能凭静态零引用判无影响 | K01、K02、K08 |
| W02 澄清意图与范围 | 多种业务解释会改变结果。查已有行为、用户示例和政策 | 给出目标、非目标和待决分歧。证据已定则继续，否则只询问影响结果的选择 | K01 |
| W03 把行为写成验收判据 | 行为新增、修复或保持。明确前提、动作、可观察结果及禁止结果 | 将行为与独立判据对应。实现输出不能自定期望，缺少判据回查合同 | K01、K05 |
| W04 比较架构与边界 | 存在多消费者、状态所有权或模块取舍。查真实变化轴 | 比较可行方案在同一场景下的成本、失效方式与反例。缺少第二个独立需求时不凭相似外观扩大公共接口 | K02、K11 |
| W05 选择复用与最小抽象 | 有相似代码。比较输入、输出、副作用、错误、授权与演化方向 | 列出可共享和必须分离的行为。只读调用若能触发写操作，排除相应候选，必要时维持现状 | K01、K02、K03、K05 |
| W06 分析状态、权限和恢复 | 长任务、并发、缓存或外部副作用。找权威状态、提交点、重试身份和撤权点 | 给出状态变化、失败窗口与反例。受理后中断、重复提交或权限变化须可区分。外部效果未知先查证 | K01、K02、K03、K10 |
| W07 细化接口与实现 | 准备改变接口、存储、查询或交互。查不变量、错误和资源释放 | 形成局部改动方案及边界用例。若空值、取消或部分失败破坏合同，先修订设计 | K03、K05 |

### 2.2 定位问题与组织执行

| 工作 | 什么时候用，查什么 | 如何影响下一步，什么会推翻判断 | 知识 |
|---|---|---|---|
| W08 复现与分类 | 收到失败。固定触发输入、提交、环境与观察方式 | 给出最小复现或明确不可复现。区分产品错误、测试错误、环境问题与未执行，禁止用反复重跑消除失败记录 | K05、K06、K08 |
| W09 根因定位 | 已有可观察异常。提出可区分的竞争假设，选取能排除某一假设的探针 | 记录被推翻的解释和最小修复点。仅在版本可测且适合二分时二分，跳过版本保留不确定区间 | K06、K03 |
| W10 拆分与安排依赖 | 跨模块、有真实前置产物或多人并发。核对接口依赖、读写冲突和集成顺序 | 产出可单独验证的工作单元。无依赖可并行，写集冲突先隔离或串行。单一局部改动保留单任务 | K04、K07 |
| W11 分工与交接 | 交由其他 Agent、执行器或审查人，或需恢复中断任务 | 交接目标、精确基线、权责、已有尝试及未决问题。旧基线或角色冲突须重新核实，代写审查意见无效 | K07、K04 |
| W12 限域实现 | 已具备可核对目标、可写范围和有效执行许可 | 产出最小相关差异与本地检查记录。发现额外模块、权限或数据影响，先重估范围与许可。部分写入先查当前状态 | K03、K07 |
| W13 独立审查变更 | 有具体候选。独立检查实际差异、调用者、误用方式、权限变化与遗漏测试 | 问题须绑定候选、位置、触发条件和可观察后果。成立则回对应设计或修复点，候选变更重核关联结论 | K02、K03、K05、K07 |

### 2.3 验证、交付与反馈

| 工作 | 什么时候用，查什么 | 如何影响下一步，什么会推翻判断 | 知识 |
|---|---|---|---|
| W14 选择测试与反例 | 形成判据时即开始。按缺陷假设选择正例、反例、回归范围和环境 | 给出判据到检查的对应关系。修复用例应能识别旧失败。额外检查可排序，必检不裁剪 | K05、K10 |
| W15 执行验证与判读证据 | 有候选和获准的独立验证环境。查权威义务清单、测试发现、运行与原始回执 | 分列有效失败、未知、过期、未执行与真正冲突。零用例先修验证路径，有效失败回 W08，完整通过才支持验收 | K05、K07 |
| W16 整改与复验 | 有审查发现、真实失败或缺失证明。核对失败与改动的因果关系 | 修复缺陷或补取证明，保留先前尝试。新候选重核所有必检适用性、受影响回归和独立结论，无新信息停止重复尝试 | K05、K06、K11 |
| W17 构建、依赖与集成 | 加载或安装异常、跨模块集成或准备制品。核对声明依赖、真实加载版本和制品来源 | 区分源码执行、构建通过与安装版可用。实际消费者仍加载旧包时先修集成 | K08 |
| W18 迁移与兼容 | 数据、协议或运行时发生替换。查新旧读写者、回填、切换和回退前提 | 给出兼容矩阵、切换条件及回退验证。旧读者无法接受新状态时暂停切换，不承诺不可行的回滚 | K09、K02 |
| W19 判断交付资格与核实结果 | 明确要求交付。核对候选提交和树、制品、质量、环境、授权与目标 | 只对同一目标判资格。获授权且复核后才能发布。响应丢失先读回，有请求号仍须核对真实结果 | K08、K07、K10 |
| W20 运行诊断与反馈 | 出现容量、延迟、故障或恢复疑问。对照同负载下的基线、实际用户影响与恢复目标 | 区分容量瓶颈和代码退化。用独立观察确认恢复。进程启动不能证明服务已恢复。反馈带版本、症状和证据重入 | K10、K09、K11 |

**跨流程取舍**　遇到多个可行方案或重复失败，比较交付时间、运行维护成本、用户等待和继续调查能获得的信息。没有新证据、已到预先约定的停止条件或继续会越界时，保留负结果、可恢复位置和具体缺口。能在权限内自动补齐的事实直接补齐，有实质取舍才找人。每次尝试记录输入版本、路径选择、反例、真实结果、用时与失败原因。经验经独立核实、适用范围检查及采用批准后才影响默认策略。

## 3. 组合规则与两条优先验证的判断

**按实际动作核对权限。** 只读分析按读取权限进行。项目允许本地领取且没有预建 Issue 时，宿主依据已获授权的目标建立可追溯任务身份与排他领取。项目要求原生任务、审批或冻结依赖时，先按授权建立或核验，未满足就停止相关动作。开始、恢复、重试及写入前核对实际项目、适用版本、目标提交、权限、有效领取、依赖、写集和隔离。范围或目标漂移后重新核验，旧页面的确认无效。只切换视图不撤销合法后台委派。未知副作用先读回，无法证明前次已停止或效果已查清时不重复执行。

**验证与生成分离。** Builder 只能提交候选和可查的执行记录。独立验证者使用可信环境和权威判据。审查、验证或工程执行遇到问题，回到能改变结论的步骤。修复可改变候选，不能暗改用户目标或必检。以下均为规划示例，未执行实测。

| 首批判断 | 需要做的决定 | 必须能被反例推翻 |
|---|---|---|
| AC04 · W03–05、W13–15 | 读任务与领取任务是否适合抽取公共接口？K01 查实际调用者及授权合同。K02 比较保持现状、局部复用和公开抽象。K03 对照共享校验的维护成本、公共接口的兼容负担及额外授权分支。K05 用只读身份验证不可产生领取记录 | 若共享接口使读者可写，排除该候选。只提交共同点而漏掉已知权限冲突不能提高评级。缺合同保留未知。只有获准的真实源码变更及独立证据才计入验收 |
| AC05 · W14–16 | 测试结果是否支撑候选？从权威来源取得非空且完整的义务清单和判据，按实际回执核实每项运行。原始失败不能被普通请求省略或覆盖 | 只有相同主体、提交 SHA、合同版本、义务、目标、环境、运行且覆盖相交，可信失败与未执行才构成执行冲突。不同检查的失败和未执行并列，两者都要处理。其他有效失败保留。已知过期、来源未知分列。空集、漏项、自报、未知、未执行或部分通过不能判整体通过 |

**示例 A · 订单导出。** W01–03 查订单范围、授权与快照，W06 比较已存在的队列、状态提交和结果可见性。W14 先确定中断、再次提交、撤权、导出内容与重复结果的判据。经 W12 实现后，W13、W15 分别核查差异和独立运行。若发现零用例，查测试发现和依赖后重验。若重启产生第二份结果，W08–09 对比“重复入队”和“完成状态未提交”，用任务身份、提交记录和可见结果区分。W16 保留失败、关联新候选并复验。用户只要求开发时，在已验证候选收尾。

**示例 B · 已有项目无 ADS、无预建 Issue。** 用户选中失败用例。先查当前项目规则与原失败，若允许本地领取且授权充分，宿主自动完成领取与范围核对。复现、最小修复、独立验证后交回候选。用户无需手工建单或逐步转发提示词。若换成明确要求原生任务的项目，必须核实该记录，不能沿用另一项目的许可。

## 4. 现有知识怎样参与工作

来源为 [v2.1.3 消费目录](https://github.com/kaicreator-mm/tally/tree/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption)。66 篇与 360 个标题用于发现原文。下表将五份引用表的 67 个键各列一次，按主要用途回链到固定版本。可在其他场景按条件复用。86 条有向导航保留原方向与条件，强制规则为零。引用数量代表现有入口密度，不能用来证明专业覆盖完整。尤其 K06 的二分法不能覆盖所有故障诊断，K07 的责任说明不能提供执行权限，K11 的成本知识不能自动设定停止阈值。

| 领域 | 首选调查位置 | 已有引用键，点击回源 |
|---|---|---|
| K01 | W02、W03 · 需求与权威事实 | [P37-ELICIT](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r1.json#L8)、[P36-POLICY](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/pilot-references.json#L70)、[P36-EXPORT](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/pilot-references.json#L241) |
| K01 | W02、W06 · 业务约束与反例 | [P37R4-B1](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r4.json#L106)、[P37R4-B2](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r4.json#L126)、[P37R4-B3](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r4.json#L146)、[P37R4-B4](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r4.json#L166)、[P37R4-PAY-STOCK-CASE](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r4.json#L326) |
| K02 | W04、W05 · 边界与演变 | [DP-K02-R19-01](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/pilot-references.json#L13)、[P37R2-BOUNDARIES](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r2.json#L58)、[P37R2-VARIATION](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r2.json#L138)、[P37R2-SMELL](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r2.json#L18)、[P37R2-BUSINESS-CASES](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r2.json#L218) |
| K02 | W01、W04 · 结构选择与状态归属 | [P37-SCENARIO](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r1.json#L27)、[P37R2-ADR](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r2.json#L78)、[P37R2-STYLE](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r2.json#L158)、[P37R2-INPUT-OWNERSHIP](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r2.json#L38)、[P37R4-FORM-REPORT-CASE](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r4.json#L346) |
| K02 | W06 · 授权与一致性 | [P36-CACHE](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/pilot-references.json#L203)、[P36-COMMIT](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/pilot-references.json#L146)、[P37R3-CONSISTENCY](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r3.json#L142)、[P37R3-FENCE](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r3.json#L182)、[P37R4-AUTH-CASE](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r4.json#L306)、[P37R4-G4](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r4.json#L86) |
| K02 | W06、W18 · 任务与配置切换 | [P36-STAGING](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/pilot-references.json#L184)、[P37R4-CONFIG-CASE](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r4.json#L186)、[P37R4-G1](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r4.json#L26)、[P37R4-G2](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r4.json#L46)、[P37R4-G3](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r4.json#L66)、[P37R4-JOB-CASE](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r4.json#L266)、[P37R4-REFRESH-CASE](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r4.json#L286) |
| K03 | W05、W07 · 语义与实现边界 | [DP-K03-R19-01](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/pilot-references.json#L32)、[P37-REPRESENTATION](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r1.json#L46)、[P37R2-COHESION](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r2.json#L98)、[P37R2-ERROR-RESOURCE](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r2.json#L118) |
| K03 | W06、W09 · 持久性与续传 | [P36-DURABILITY](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/pilot-references.json#L89)、[P36-EFFECT](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/pilot-references.json#L127)、[P36-OFFSET](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/pilot-references.json#L108)、[P36-RANGE](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/pilot-references.json#L165)、[P37R3-WATCH](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r3.json#L162)、[P37R4-TRANSFER-CASE](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r4.json#L226) |
| K03 | W07、W12 · 数据与算法 | [P37R3-CONSTRAINT](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r3.json#L42)、[P37R3-HEAP](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r3.json#L222)、[P37R3-PRECISION](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r3.json#L262)、[P37R3-QUERY](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r3.json#L62)、[P37R3-RELATIONAL](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r3.json#L22)、[P37R3-TRANSACTION](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r3.json#L82)、[P37R4-CSV-SEARCH-CASE](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r4.json#L246) |
| K03 | W06、W07 · 并发与生命周期 | [P37R3-DEADLINE](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r3.json#L242)、[P37R3-LIFETIME](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r3.json#L122)、[P37R3-SYNC](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r3.json#L102)、[P37R4-UI-LIFECYCLE-CASE](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r4.json#L206) |
| K04 | W10 · 依赖与规划 | [P37-LIFECYCLE](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r1.json#L65) |
| K05 | W03、W14、W15 · 判据与区分测试 | [K05.ORACLE](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/pilot-references.json#L51)、[P37-TESTMODEL](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r1.json#L84) |
| K06 | W08、W09 · 历史定位的适用性 | [P37-BISECT](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r1.json#L103) |
| K07 | W11、W13 · 分工与独立责任 | [P37-RESPONSIBILITY](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r1.json#L122) |
| K08 | W17、W19 · 依赖与真实制品 | [P37-INSTALLED](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r1.json#L141)、[P37R2-DEPENDENCY](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r2.json#L178) |
| K09 | W18、W20 · 维护与迁移 | [P36-MAINT](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/pilot-references.json#L222)、[P37-MIGRATION](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r1.json#L160)、[P37R2-HISTORY-CASES](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r2.json#L238)、[P37R2-REPLACEMENT](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r2.json#L198)、[P37R3-LINEAGE](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r3.json#L202) |
| K10 | W06、W20 · 恢复与容量 | [P37-RECOVERY](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r1.json#L179)、[P37R3-CAPACITY](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r3.json#L282) |
| K11 | W04、W16 · 成本比较 | [P37-COST](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.1.3/knowledge/consumption/decision-references-r1.json#L198) |

**转换边界**　先查原文适用条件、事实、反例、来源版本与资格，按当前任务选择有用的最小片段。查询截断、原文失配或关联冲突时标出缺口，禁止用删减后的信息升级结论。历史图 807 个节点的逐项处置、86 条边的逐项条件核验仍属 AC03 后续工作。历史 DecisionModel 不能用作现成模型权重。

| 载体 | 用于上述流程的方式 | 约束 |
|---|---|---|
| Knowledge | 以原文和反例支持问题定位与方案比较 | 导航边不产生流程跳转、任务依赖、授权或训练标签 |
| Workflow | 基于 DomainHarness 0.11.11 组合调查、分支、等待、失败反馈和恢复 | Tally 定义领域选择，可信宿主核实实际身份、操作与回执。沿用 SDK 运行机制，不建设另一套引擎 |
| Element 与 DM0 | 将可复用的单项能力封装为 Element。DM0 在事实和规则已获准时核对适用条件、义务覆盖或冲突范围 | 优先验证 AC04、AC05。语义取舍须列依据与不确定性，不能把建议自动变成规则。K04、K06–K11 首先提供知识与取证指引 |
| 经验与 DM1 | 仅在获准试验中，对 DM0 允许的补充检查排序，按独立核实的结果评价 | 保留全部必检。样本不足、未胜出、拒答、超时或版本失配均退回确定性顺序。无模型时可完成确定性工作。DM2 微调和默认外部生成不在本版范围 |

与 [#672 总体架构第一稿](https://github.com/kaicreator-mm/tally/blob/81517dfeebba2b501f04b2350f2c2db5092f1912/docs/versions/v2.2.0/L2_ARCHITECTURE.md) 的衔接按 R5 区分目标项目政策与 Tally 自身管理要求。后续修订统一前置冻结图、固定审批和 GitHub 元数据的假设。U1 持久操作与排他恢复、U2 隔离、U3 可逆切换、U4 缺证反例均未解除。本稿没有执行这些验证。

## 5. 人在何处介入，如何检查成果

| C2 位置 | 正常可见信息 | 需要人的时刻 |
|---|---|---|
| 工作台、项目 | 工作台聚合本人待办。同一根因、同一授权范围且只需一次决定时才合并。可直达任务监控。项目管理仓库、概览、版本与项目配置 | 分别处理不同授权范围的决定和阻塞。核对所属项目与适用版本，未排期需求等项目级事项无需指定版本 |
| 需求、设计 | 需求接受自然语言目标并展示行为示例。设计展示可行方案、影响与被排除的理由 | 决定业务歧义、成本与兼容取舍，或完成项目确实要求的审批 |
| 任务 | 任务内看依赖、运行、差异、每次尝试、当前等待原因与下一步 | 有权者可暂停、恢复或调整待运行顺序。可自动修复的失败不重复请示 |
| 质量 | 按候选检查判据、独立审查、原始失败与复验结果，可回到对应尝试 | 处理无法自动补齐的判据、验收决定或真实冲突。不得手改通过 |
| 交付 | 同一制品的资格、授权、实际交付和缺口分列 | 仅在要求交付时由有权人对明确目标授权。质量通过不触发发布 |
| 治理、设置 | 治理查看知识依据、例外和采用历史。设置管理全局连接、凭据与本机执行器 | 审核经验采用、修复连接。回到原对象重核，不自动扩权 |

**后续独立交付一份全新可交互产品原型。** 制作前另交场景和交互概要终审。建议以“重启后继续订单导出”为主线，让用户能亲自提交目标、处理一次有实际差异的选择、观察执行、核对一次失败到复验的差异、查看已验证但未发布的成果。加入一个无需人工审批的简单修复和跨项目待办返回，演示切换目标后旧操作失效。保留 C2 九入口与全局项目、版本范围。示例数据明确标注，原型不产生真实写入。原型在详细设计定稿与 Task DAG 前单独评审，本稿未制作原型。

## 6. 评估与本轮终审

按 R5 §4 固定功能、缺陷、重构三类任务、同一初始提交、工具与权限、独立验收、停止条件及必要人工输入。以相同 LLM/Agent 直接执行作为对照，另保留 R4 人工路径。比较首次和最终通过率、回归数、耗时、人工介入与返工。全部预选任务计入分母，另列双方均通过的配对结果。记录哪条证据改变了行动，以及哪些步骤徒增成本。缺证不得宣称提效。本文未运行实验。

**请 Owner 终审**　五类目标、20 项可组合工作、知识对应关系及人工介入边界。通过后下一步仅细化知识图谱向 Knowledge、Workflow、Element、DM0 与 DM1 的转换和反例验收设计。后续原型、总体 L2 修订与验证、冻结及 Task DAG 分别提交概要。实施留给本地 Agent。
