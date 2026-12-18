# Tally v2.2.0 · L3 接口、状态与验收合同

2026-12-18 · 供终审的完整规划稿 · [#670](https://github.com/kaicreator-mm/tally/issues/670)。本稿定义计划接口，未宣称接口已存在。配合 [L2](L2_ARCHITECTURE.md)、[任务卡](TASK_DAG.md)、[验证设计](PRE_FREEZE.md)、[工作流](L2_ENGINEERING_WORKFLOWS.md) 与 [知识分流](L2_KNOWLEDGE_CONVERSION.md) 使用。L3 的完成与可执行性分列。若原生依赖、审批或验证不足，保留方案，暂停实施。

## 1. 单仓和构建

沿用 apps/tally-web 的 React 18 + TS 工程，原型 React 19 仅供对照。apps/tally-host 是唯一可信本地服务，packages/tally-contracts 只包含值、校验、错误与兼容性测试。packages/tally-engineering-business 使用 TypeScript 原生组合 SDK，输出 Node ESM。各模块独立 manifest 和锁文件，保留仓库既有结构。下文 H、B、C、W 分别指上述 Host、Business、Contracts、Web 所在目录。不得假定已有根 npm 脚本。

Node 24，首个 SDK 使用 @kaicreator/domain-harness@0.11.11。分发清单源 5d2cb7d4452f3478b8db54f1bf434184e7c795a8，核心包 SHA-256 为 5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3。实际安装前核对清单、包和锁，缺少确切包时只报告依赖缺口。仅从公共包根静态导入，不引用 dist、源码或私有 ABI。Web 不接触 Node、Git 令牌或 SDK 存储。构建前后扫描依赖和制品，包括旧 ABI、Go、旧 Host、动态深层加载与凭据痕迹。旧源码只用于特征对照，生产入口切换归 M01。

## 2. 同源 HTTP 与领域值

使用 /api/v1，相对路径如下。JSON 以 schemaVersion=1 为首版，严格校验请求并拒绝未知写字段。所有 ID 为不透明非空字符串。Git 提交与树使用完整对象 ID，演示短号仅限显示。修订号为单调非负安全整数。时间为 UTC，界面按当前时区显示。

- Scope 为四种有标签的互斥结构。GLOBAL 用于会话、全局模型和经授权首次创建项目，不携带项目 ID。VISIBLE_SET 只读聚合宿主按当前主体重算的可见项目，禁止用作写目标。PROJECT 携带 projectId 和可空 versionId，适用于项目配置、创建版本、未排期需求等。OBJECT 追加具体 kind/id 和适用的 repoId/ref/commit/tree，适用于既有对象。创建使用父范围和 commandId，成功后由服务端返回分配的新标识。每个动作有固定允许范围，服务端校验路径与载荷一致，拒绝把项目写入伪装成全局动作。角色和能见性来自当前服务端会话。不得按名称、同号 Issue 或最新版本补齐目标。
- Read<T> = data + scope + revision + observedAt + completeness + 可选 nextCursor + allowedActions。分页绑定当前权限和查询快照，游标失效从头读。部分结果带缺口，不能据此判全量完成。不可见对象不泄露名称或数量。
- Command = commandId + scope + expectedRevision + action + payload。动作绑定操作者、目标和规范化载荷摘要。相同 ID 与相同请求读原回执，异参拒绝。新请求号无法绕开资源排他。服务端按同源会话、来源、防伪、当前权限和目标顺序核验。禁止客户端自报 verifier、proof、authorized、passed 或权威事实。
- Receipt = operationId + action + scope + state + revision + evidenceRefs + nextAllowedActions。状态 ACCEPTED、RUNNING、WAITING、SUCCEEDED、FAILED、UNKNOWN、QUARANTINED。受理返回 202 与读回位置，完成以可信结果为准。超时后查询原 ID。404 隐藏不可见对象，403 已知动作被拒，409 版本或命令冲突，422 参数不合法，503 依赖不可用。错误含 code、traceId、retryable、可恢复动作，无令牌或原始模型输入。

| 路径与方法 | 主要输入 → 输出 | 写入限制 |
|---|---|---|
| GET /session、/projects、/projects/{p}/versions、/inbox | 会话、游标、过滤 → 可见范围、决策和待办 | 单源断连只影响相关来源。待办按根因、授权范围和唯一决定去重 |
| POST /projects、/projects/{p}/bindings | 仓库标识、批准的根目录引用、执行器和环境 → 绑定修订 | 禁止任意路径与客户端凭据，项目改绑需重新核验授权 |
| POST /projects/{p}/versions、POST /versions/{v}/plan-commands、GET /versions/{v}/plan-diff | createVersion 使用项目范围。版本对象上的 draftGraph、freezeGraph、publishTask、addDependency 分别保存草案、冻结精确摘要、绑定实际 Issue、写原生 blocked-by。差异列出缺失、多余、反向与不可核实 | freezeGraph 核对批准、版本与完整图。正式发布任务须先冻结，写边核对两端和环，外部操作逐一读回，部分失败列未完成项。图快照不随实时差异改写 |
| GET /models、POST /models/check、POST /models | 脱敏档位或候选配置 → CheckReceipt 或不可变 ProfileRevision | 检查必须绑定主体、配置摘要、连接与有效期，保存重验。禁用无须网络检查 |
| POST /projects/{p}/model-policy | INHERIT、PIN(profileId,revision) 或 OFF → 生效来源和修订 | 项目管理员只能选择获准策略，禁止跨项目引用 |
| GET /requirements、/designs、POST /requirements、/decisions | 意图、预期、来源或精确候选决定 → 修订与判据 | 业务选择只作用于当前对象。设计审查、Owner 决定和冻结分别留痕 |
| POST /designs、/designs/{id}/commands | 创建 Product/L2 草案，revise、requestReview、approve、freeze 各有修订回执 | 独审身份与批准者按项目核验。修订使原批准失效，要求冻结时核对准确提交与范围 |
| GET /tasks、/tasks/{id}/graph、/runs/{id}、/operations/{id} | 范围与游标 → 任务、原生依赖、尝试、日志片段、回执 | 任务可跨项目查，图必须选定项目与版本。轮询无副作用 |
| POST /tasks/{id}/commands、/runs/{id}/commands | claim、start、reorder、pause、resume、retry → 独立操作 | 重试沿用目标但创建新 attemptId，未知效果禁止重放。调序只动未启动且合格的队列 |
| GET /quality/{candidate}、POST /quality/{candidate}/recheck | 提交、树、合同、检查项 → 义务矩阵、独立报告和重验操作 | 重验不能改写旧结论，禁止手工覆盖结果 |
| POST /candidates/{id}/commands、/maintenance/{id}/commands | pushBranch、openDraftPR、publishReviewed 分别执行。维护草案由缺陷创建，使用 freezeMaintenance 和 publishMaintenanceIssue | 宿主限定角色，每个动作独立 ID 和读回位置。PR 不等同合并，维护建单核对原交付与目标仓库 |
| POST /quality/{candidate}/commands | planTests、registerCase、reportDefect、requestAcceptance、draftMaintenance | 独立验证环境读取原始执行结果。不得用手工填报替换可信回执 |
| GET /deliveries/{id}、POST /deliveries/{id}/commands | 资格、目标、授权与回执 → prepare、approve、publish 各自状态 | approve 不触发 publish。制品、目标、提交或授权变更时重新核定 |
| GET /knowledge、/experience、POST /governance/decisions | 来源定位、范围和适用条件 → 引用、反例和采用历史 | 待审核记录只在获准治理视图出现，不自动改变运行策略 |

**原生任务同步。** 计划内 ID、冻结摘要、原生仓库 ID、Issue ID、方向和回执分别保存。任务发布与每条依赖各自使用稳定操作 ID。冻结图示例 A01 → A02 对应 A02 被 A01 阻塞，不得反向建边。已写入未回执时按原身份读回，先校验完整分页和闭环，再宣称完成。无法读取两端时暂停相关派发。没有正式图要求的项目可保留局部任务流程。

## 3. 模型配置及受控执行

ModelProfile = profileId、revision、source、参数、inputLimit、timeoutSec、credentialRef?、enabled。source 只取 OFF、CODEX_CLI、LOCAL_COMPAT。CLI 档位从宿主认可的名单取得，界面“经济型”只是示例别名，不虚构产品型号或计费。LOCAL_COMPAT 原型仅允许固定 127.0.0.1 与 1–65535 整数端口，路径固定 /v1。真实宿主仅连接批准的服务绑定，禁止跳转和替代主机。模型名限 1–48 个字母、数字、点、连字符、下划线或斜杠，首字符字母或数字。输入示例 4096、8192、16384、32768 tokens，超时 10–600 秒。先核对模型能力与有效上限，再决定是否可用。受保护材料不可送模型，必须保留的上下文无法装入时返回 CONTEXT_INSUFFICIENT，不能静默删除必检。

- 客户端和项目只保留不透明凭据引用。宿主独立保存和注入最小凭据。服务检查只使用固定非业务探针，区分可达、身份、模型可用、生成能力和工具执行能力。检查无仓库上下文，不默认发送真实生成请求。网络检查需要对应授权。输出仅回传状态码、延时与提示，修改参数、引用或策略后旧检查失效。未通过时不替换已生效修订。
- 优先级为强制禁用或撤权、项目 OFF、项目合法 PIN、INHERIT 全局。全局默认关闭仅是继承默认值。无配置、固定版本失效、无能力、凭据不可用均不降级到陌生档位。允许读取、手工修订与 DM0 检查。需要生成时返回 MODEL_UNAVAILABLE 与修复入口。修复后由原对象重新发起，禁止自动重试。
- attemptId 固定 profileId、profileRevision、policyRevision、adapter、解析后模型标识、脱敏输入摘要、实际限制与宿主执行身份。已发起的普通尝试沿用快照。新尝试重新解析。用户撤权后每次动作再查，禁止凭历史快照续权。记录可核实的输入输出量、等待、成本与失败，未知不填零。
- 本地 CLI 由宿主按受信可执行路径和参数数组启动。模型名不拼接到命令行脚本。模型只能建议改动，写工作区需要独立 Builder 准入。默认不接外部生成服务、不自动切换到高价模型、不把 DM1 作为生成模型。

## 4. 工作流、知识与证据

| 入口与负责模块 | SDK 组合与输出约束 |
|---|---|
| W01–03 / W04–07 → B/requirements、B/decision | StandardWorkflowSession 限定调用。输入目标、已有事实和适用政策，输出行为、缺口、候选、反证和判据。BoundedQueryElement 检索，GraphQueryElement 仅按授权条件一跳导航。保留 blob、原文与资格。查询不完整显式标记 |
| W08–09 / W14–16 → B/quality | 先按权威义务清单判读，分流未发现用例、环境异常、不可复现、产品失败和证据冲突。保留首次失败与更正链。修复一次只改变一个候选，超出写集回到批准点 |
| W10–13 → B/tasks、H/executor | 读取项目实际政策，按真实依赖、写集冲突及人员分工组织。候选分支推送和草稿 PR 为不同操作。受信验证者核对冻结提交与树，同一 Builder 无权验收自身候选 |
| W17–20 → B/delivery、H/adapters | 实际安装、加载依赖、运行恢复分别有回执。版本资格、发布授权和实际效果独立。反馈保留原交付关系，不修改旧版本 |
| 经验与排序 → B/experience | 每次尝试记录来源、选择、反例、用时、结果与失败。独立审查后才可采用。DM0 输出必检和固定可选序列，DM1 仅对同一可选集合做排列。拒答、超时、集合不等、未胜出或样本不足回退。无训练服务 |

**判读算法。** 宿主先取得完整权威事实，普通输入只可补充未经证实的线索。缺合同或缺关键事实为 UNKNOWN，已知越权反例排除对应候选。两个方案仅在收益和成本有独立证据且给出针对性可证伪条件时进入权衡。质量按主体、候选 SHA 与树、合同版本、义务、目标、环境、运行分组，覆盖相交的可信执行失败与未执行标记 CONFLICT。独立有效失败继续展示。已确认的旧版本为 STALE，来源不明为 UNKNOWN。只在权威清单非空、全集完整、每个要求的覆盖原子均有匹配的当前独立执行通过、无未决项和失败时才允许 PASS。过期历史仅用于追溯，不能替代当前回执。不得因请求删减、重试、模型建议或页面过滤降低分母。

**持久化。** 业务库与 SDK 存储各自拥有事务。H 用 SQLiteDatabaseElement 维护绑定及授权修订、目标排他、命令摘要、attempt 快照、证据索引、切换代次与工作进度。唯一约束至少覆盖资源实键、命令 ID、项目与尝试 ID，控制写入使用 expectedRevision 的条件更新。禁止跨网络持有事务。SDK 存储只经 ClientWorkflowStoreElement.open、bind 和公开访问器操作，首次 create-new，之后按外部已确认身份 open-known。控制恢复、观察、原 Slot 回读、业务结果确认与实际锁释放分别遵循 L2 §3.1。PAUSE_REQUESTED 不代表进程已停。流程状态与外部操作效果不混用。

## 5. Web、兼容与验证

C2 入口沿用 Product §6，覆盖工作台、项目、需求、设计、任务、质量、交付、治理、设置。顶部统一范围，操作前再次显示具体项目、对象、版本及目标。切换范围或目标 SHA 时清除旧确认并忽略过时响应，原后台委派按宿主状态继续。列表与 DAG 可互相返回。桌面 1440/1280，窄屏 768/390/375，中文和英文、键盘及减弱动效。所有加载、空白、失联、禁止、未知、失败均有文字和可恢复动作。Web 禁止用计时器伪造成功。原型的模拟任务和样例 API 不得进入产品构建。

旧 17 组见 L2 §5，逐项用相同前提比较用户可见结果和外部效果。先影子只读，再排空或隔离旧操作，核对唯一写者并切换代次。记录每步前后的身份、状态与摘要。无法证明完整回退时维持只读。L3 卡中提出的新验证脚本须由对应任务实现。硬件、环境或真实授权缺失标记 ENV-BLOCKED，不可用 mock 替代安装验收。
