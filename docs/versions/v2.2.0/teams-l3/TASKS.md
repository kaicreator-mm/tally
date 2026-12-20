# 逐任务 L3 实施卡

与 TASK_DAG.json 同源。每项同时受 README、CORE 与 L3 的共同边界约束。

## A01 · 构建与 SDK 基线

建立 Node 24 根锁与任务校验入口，扩展唯一 Woodpecker 工作流并验证私有 SDK 分发。先读 A01.md 和 FREEZE.md

- 输入　已核定的 SDK 包、版本树和 Effective Policy。参见 L3 §1，AC01 / AC10。
- 输出　verify.mjs --task ID → {discovered,passed,failed,skipped,checks,exitCode}
- 顺序　先写调度失败夹具，再建根锁、忽略规则、版本政策、路径过滤和稀疏取源。分开核验私有 SDK 干净安装与生产依赖闭包
- 写集　`package.json`、`package-lock.json`、`tsconfig.base.json`、`scripts/v220/`、`.woodpecker/ci.yaml`、`.gitignore`、`.dev-standard/PROJECT_OVERRIDES.md`、`tests/v220/nodes/A01/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　拒绝空发现、错误归档或包摘要、越界任务名、深层导入、旧 Host/Kernel 或 Go 混入新运行时
- 正例　根锁与隔离 SDK 消费锁各自可重装，0.11.11 公开入口可用，Web 无 Node SDK，精确 CI 可回读
- 核验　`node scripts/v220/verify.mjs --task A01`。回交调度正反例、移位重装、依赖树、锁摘要、精确 Woodpecker 和独审回执。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / H。concern + review + physical + woodpecker，independent-validator 独立复核。

## A02 · 共享运行时契约

建立纯值 Scope、Read、Command、Receipt、EvidenceKey、Problem、Profile 和 §1–2 的 TaskKey/Phase。提供严格解析器和正反夹具。

- 输入　A01 verify.mjs --task ID → {discovered,passed,failed,skipped,checks,exitCode}。参见 L3 §1，AC01 / AC02 / AC06 / AC07。
- 输出　parseScope / parseCommand / parseReceipt → Result<T,Problem>
- 顺序　定义 branded ID 和精确互斥联合，运行时先校验才能转换。导出 Teams 子路径模式，不创建空实现。
- 写集　`packages/tally-contracts/`、`tests/v220/nodes/A02/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　拒绝 GLOBAL 越权写项目、集合写入、短 SHA 和伪造通过
- 正例　首次建项、建版本、集合读取、对象回读可辨。未排期意图须绑定版本后才可成为可执行 Task
- 核验　`node scripts/v220/verify.mjs --task A02`。回交契约快照与正反例。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / H。concern + review，independent-validator 独立复核。

## A03 · 流程与会话协议

在独立子路径建立 DAG 补丁、Chat 事件、Summary、RunRequest、Attempt、ContextRef 和 ArtifactRef 的编解码器，A02 预留子路径导出。

- 输入　A02 parseScope / parseCommand / parseReceipt → Result<T,Problem>。参见 L3 §1，AC02 / AC06 / AC07。
- 输出　parseTaskKey / parsePatch / parseComplete / parseRef
- 顺序　建立稳定枚举和联合类型。以同名版本不同仓库、两次尝试、多资源为固定往返样例。
- 写集　`packages/tally-contracts/src/teams/`、`tests/v220/nodes/A03/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　任意路径、内嵌密钥、客户端自报通过、无版本 Task 或重叠摘要区间均拒绝
- 正例　五种流程、两个会话目标和三类引用逐项往返
- 核验　`node scripts/v220/verify.mjs --task A03`。回交契约夹具与兼容反例。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / M。concern + review，independent-validator 独立复核。

## K01 · 知识来源导入

按知识转换 §1 读固定图与五表、八份章节，保存原始索引、键、谓词、条件和资格。建立反向使用索引

- 输入　A02 parseScope / parseCommand / parseReceipt → Result<T,Problem>。参见 L3 §7，AC03。
- 输出　importKnowledge(sourceDigest) → Inventory,ReverseIndex
- 顺序　历史图与引用目录分命名空间，固定资格原文和文件位置。重复导入幂等，禁止用展示名称拼接。
- 写集　`packages/tally-engineering-business/package.json`、`packages/tally-engineering-business/package-lock.json`、`packages/tally-engineering-business/tsconfig.json`、`packages/tally-engineering-business/src/knowledge/import/`、`tests/v220/nodes/K01/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　消失端点、同名错并、待审主张升级或来源漂移必须报缺口
- 正例　807 个独立处置，271 三元组、106 待审、67 键、86 导航与源对上
- 核验　`node scripts/v220/verify.mjs --task K01`。回交逐项差异、资格统计和源指纹。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / M。concern + review，independent-validator 独立复核。

## H01 · 宿主会话与项目接入

注册同源会话、首次接入和版本目录，验证 CSRF、主体、仓库与批准根目录。定义存储端口并注入，不强依赖尚未落地的 H02。首启无模型仍可登录。

- 输入　A02 parseScope / parseCommand / parseReceipt → Result<T,Problem>，A03 parseTaskKey / parsePatch / parseComplete / parseRef。参见 L3 §2，AC01 / AC07。
- 输出　openSession / listProjects / bindProject → Session,ProjectRef
- 顺序　入口保持依赖注入。认证走宿主受信账户，cookie 会话轮换与退出失效，首启不依赖网络。
- 写集　`apps/tally-host/package.json`、`apps/tally-host/package-lock.json`、`apps/tally-host/tsconfig.json`、`apps/tally-host/src/session/`、`apps/tally-host/src/projects/`、`apps/tally-host/src/entry.ts`、`tests/v220/nodes/H01/`、`apps/tally-host/src/ports/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　不可访问项不泄露计数，旧目标或撤权拒绝写
- 正例　两仓库同名版本同号任务按稳定 ID 隔离，断连只影响单一来源
- 核验　`node scripts/v220/verify.mjs --task H01`。回交两项目请求与脱敏日志。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / H。concern + review，independent-validator 独立复核。

## K02 · 有界检索与反例

实现 searchEvidence，使用 BoundedQueryElement、GraphQueryElement 与原文定位。返回限定范围、完整性及反证

- 输入　K01 importKnowledge(sourceDigest) → Inventory,ReverseIndex。参见 L3 §7，AC03 / AC04。
- 输出　searchEvidence(question,budget) → {hits,counterexamples,complete}
- 顺序　先限定来源和资格，再查一跳与反例。到达预算显式返回缺口。原始证据不可由请求方缩小。
- 写集　`packages/tally-engineering-business/src/knowledge/query/`、`tests/v220/nodes/K02/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　359 项访问上限不许声称看完 360 项，删减反证不得提高可信度
- 正例　11 域均有回源样例，正确方向的一跳符合条件并保留依据
- 核验　`node scripts/v220/verify.mjs --task K02`。回交11 组回源与截断测试。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / M。concern + review，independent-validator 独立复核。

## W01 · 登录与五流程统一外壳

复用 React 18，顶部项目与版本选择、会话、我的，左侧工作台、项目、五流程、组件库、设置。每页一个主视图和面包屑。提供登录、失联和切换时旧响应隔离。

- 输入　A02 parseScope / parseCommand / parseReceipt → Result<T,Problem>，A03 parseTaskKey / parsePatch / parseComplete / parseRef。参见 L3 §2，AC01 / AC07。
- 输出　AppShell / ScopePicker / SessionGuard / RoutePort
- 顺序　统一头部和层级，注册表由 I01 接线。读取切换绑定请求代次，旧代次响应丢弃，未提交草稿按对象保留。
- 写集　`apps/tally-web/src/shell/`、`apps/tally-web/src/client/`、`apps/tally-web/package.json`、`apps/tally-web/package-lock.json`、`apps/tally-web/src/app/main.tsx`、`apps/tally-web/index.html`、`tests/v220/nodes/W01/`、`apps/tally-web/src/i18n/v220/W01/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　旧页面响应、未提交确认和跨项目授权均不能复用
- 正例　同号任务切项目不串用，保留无项目、离线与权限受限视图
- 核验　`node scripts/v220/verify.mjs --task W01`。回交两项目、两版本、桌面窄屏及键盘检查。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / M。concern + review + browser，independent-validator 独立复核。

## B01 · 目标与行为判据

从意图、失败或维护来源生成行为、非目标、独立判据及待决分歧。W01–03，项目规则先行

- 输入　K02 searchEvidence(question,budget) → {hits,counterexamples,complete}。参见 L3 §7，AC02 / AC04。
- 输出　deriveCriteria(intent,baseline,facts) → CriteriaDraft
- 顺序　先识别正常、失败、维护意图。仅在差异影响行为时询问，输出可独立观察的预期与禁止结果。
- 写集　`packages/tally-engineering-business/src/requirements/`、`tests/v220/nodes/B01/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　无合同不能凭生成结果设定预期，旧版本决定失效
- 正例　订单导出仅询问原快照或最新范围，文案修正不启动持久性分析
- 核验　`node scripts/v220/verify.mjs --task B01`。回交行为对照与需求修订链。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / M。concern + review，independent-validator 独立复核。

## B03 · 证据裁决与故障定位

W08–09、W14–16 实现 classifyEvidence 和 planRecheck，使用独立义务全集、作用域交集与原始观察

- 输入　K02 searchEvidence(question,budget) → {hits,counterexamples,complete}。参见 L3 §7，AC05。
- 输出　classifyEvidence(required,observations) / planRecheck
- 顺序　先分组再按覆盖原子交集判断，保留全部独立失败。类型检查后按权威全集计算结论。
- 写集　`packages/tally-engineering-business/src/quality/`、`tests/v220/nodes/B03/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　不同运行误合并、零测试、请求漏项或自报通过均不能误验收
- 正例　冲突和独立失败并列，STALE 与 UNKNOWN 分开，正例可达 PASS
- 核验　`node scripts/v220/verify.mjs --task B03`。回交PRE_FREEZE 全部向量和覆盖矩阵。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / H。concern + review，independent-validator 独立复核。

## H02 · 本地存储和迁移

按 U1 及 L2 §3.1 建立业务表迁移、SDK 存储开关和外部连续性凭证。进程重开只允许 open-known

- 输入　H01 openSession / listProjects / bindProject → Session,ProjectRef。参见 L3 §3，AC01 / AC06 / AC10。
- 输出　openKnown / createNew / transact(expectedRevision) → Snapshot
- 顺序　各功能拥有其迁移清单。业务库只接收显式注册，启动校验身份及外部代次，重开失败不得清库。
- 写集　`apps/tally-host/src/storage/`、`tests/v220/nodes/H02/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　旧副本、丢库、错误身份、并发旧修订均不得重建或续权
- 正例　首建、正常重开及数据修订一致。业务事务不包围网络调用
- 核验　`node scripts/v220/verify.mjs --task H02`。回交存储身份与恢复日志。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / H。concern + review，independent-validator 独立复核。

## B02 · 方案与最小抽象

W04–07 依据四域事实比较保留、局部、公开方案。读写授权不可合并，列维护与兼容两类成本及反证

- 输入　B01 deriveCriteria(intent,baseline,facts) → CriteriaDraft。参见 L3 §7，AC04。
- 输出　compareOptions(criteria,facts) → Decision,Counterexamples
- 顺序　列不改、局部修复、共用抽象的适用条件。成本证据不区分或缺反证时保留不确定。
- 写集　`packages/tally-engineering-business/src/decision/`、`tests/v220/nodes/B02/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　删 ERROR_SET 不提升，两个无差异成本的选项不能冒充权衡
- 正例　真实源码候选能追踪到 K01/K02/K03/K05 和可执行反例
- 核验　`node scripts/v220/verify.mjs --task B02`。回交候选差异、证据链和 #565 回放。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / H。concern + review，independent-validator 独立复核。

## H03 · 模型档位和项目策略

实现 resolveProfile、checkProfile、saveProfile 和 bindPolicy。校验档位、凭据引用、超时和模型能力，生成不可变执行摘要

- 输入　H01 openSession / listProjects / bindProject → Session,ProjectRef，H02 openKnown / createNew / transact(expectedRevision) → Snapshot。参见 L3 §6，AC01 / AC07 / AC08。
- 输出　resolveProfile / checkProfile / saveProfile / bindPolicy
- 顺序　按强制撤权、项目 OFF/PIN、全局继承顺序解析。检查回执绑定配置摘要和有效期，调用快照只存引用。
- 写集　`apps/tally-host/src/models/`、`tests/v220/nodes/H03/`、`apps/tally-host/src/model-policy/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　失效探针、重定向、未批准档位和旧修订无效，日志无密钥
- 正例　首启 OFF，授权 PIN、INHERIT、OFF 各自生效，r2 运行可追溯旧端口
- 核验　`node scripts/v220/verify.mjs --task H03`。回交脱敏检查回执与策略快照。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / H。concern + review，independent-validator 独立复核。

## H04 · 任务领取与原生依赖

实现读取完整依赖、任务资格、写集排他和资源主键。已有任务先查，允许时无 Issue 目标建立本地领取

- 输入　H01 openSession / listProjects / bindProject → Session,ProjectRef，H02 openKnown / createNew / transact(expectedRevision) → Snapshot。参见 L3 §3，AC02 / AC06。
- 输出　readNativeEdges / assessReadiness / acquireLease → ClaimRef
- 顺序　读取全分页双端关系。按真实目标与规范化写集获取互斥，领取时再次读取权限、HEAD 和已有写者。
- 写集　`apps/tally-host/src/claims/`、`apps/tally-host/src/adapters/github/`、`tests/v220/nodes/H04/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　同分支换用户或版本、漏页、循环、路径别名及另一进程存活均不可绕行
- 正例　同一资源两个进程仅一个成功。只读无需写 Claim，原生项目按实时依赖执行
- 核验　`node scripts/v220/verify.mjs --task H04`。回交双进程竞争和原生依赖两端读回。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / H。concern + review + physical，independent-validator 独立复核。

## H07 · 版本任务索引与筛选

实现 scanTasks 和 readTask。使用版本目录和执行事件的只读投影，稳定时间游标，先过滤授权再计数。

- 输入　H02 openKnown / createNew / transact(expectedRevision) → Snapshot，A03 parseTaskKey / parsePatch / parseComplete / parseRef。参见 L3 §2，AC02 / AC07。
- 输出　scanTasks(query,cursor) → Read<TaskRow[]>
- 顺序　按 TaskKey 归并尝试，按授权和时间过滤再计数。当前尝试单独投影，索引支持从已核事实重建。
- 写集　`apps/tally-host/src/task-index/`、`tests/v220/nodes/H07/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　同时换版本与游标时禁止混页，缺源用 partial 明示
- 正例　多次执行只返回一行，两个日期边界和空时间分别命中预期
- 核验　`node scripts/v220/verify.mjs --task H07`。回交两项目两版本分页及断连记录。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / M。concern + review，independent-validator 独立复核。

## H08 · 任务尝试与证据归档

按 TaskKey、attemptId、类别及序号追加日志、提交、报告和文件。采用宿主对象引用，摘要去重和独立读取检查。

- 输入　H02 openKnown / createNew / transact(expectedRevision) → Snapshot，A03 parseTaskKey / parsePatch / parseComplete / parseRef。参见 L3 §5，AC05 / AC06 / AC07。
- 输出　appendResource(attempt,kind,seq,digest) / openRef
- 顺序　分开日志流、提交、上下文和产物。按命名空间查重，流式回读核验摘要与读取权限。
- 写集　`apps/tally-host/src/attempts/`、`tests/v220/nodes/H08/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　重复序号异内容、越项目引用、文件摘要变化或无权隐藏报告不可显示为有效
- 正例　两次尝试各两份日志，失败零提交，成功两提交多种产物可逐一读回
- 核验　`node scripts/v220/verify.mjs --task H08`。回交重开后的引用清单、摘要与拒绝记录。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / H。concern + review，independent-validator 独立复核。

## H09 · 持续会话及增量检查点

实现 getOrCreate、append、complete、list 和可恢复 outbox。原子写摘要、区间和唯一请求，校验表单白名单。

- 输入　H02 openKnown / createNew / transact(expectedRevision) → Snapshot，A03 parseTaskKey / parsePatch / parseComplete / parseRef。参见 L3 §3，AC02 / AC06 / AC07。
- 输出　getOrCreate(subject,target) / append(seq) / complete(from,to) → Checkpoint
- 顺序　唯一键建会话，摘要绑定消息区间和表单差异。事务写入待处理请求，与模型或 CLI 调用隔离。
- 写集　`apps/tally-host/src/conversations/`、`tests/v220/nodes/H09/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　双击、旧游标、空提交、删任务后补聊不得触发重复执行或复活任务
- 正例　双窗口打开同任务共用 ID。两次完成仅总结各自区间，重启可继续
- 核验　`node scripts/v220/verify.mjs --task H09`。回交事务回滚、并发与重开轨迹。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / H。concern + review，independent-validator 独立复核。

## B04 · 任务编排与交接

组合 W01–20。为每流程产生带产物边、Agent、执行方式、输入、写集和验收义务的 Task 草案。支持单节点与按依据跳过，把执行请求交给 Host。

- 输入　B01 deriveCriteria(intent,baseline,facts) → CriteriaDraft，B02 compareOptions(criteria,facts) → Decision,Counterexamples，B03 classifyEvidence(required,observations) / planRecheck，H04 readNativeEdges / assessReadiness / acquireLease → ClaimRef，A03 parseTaskKey / parsePatch / parseComplete / parseRef。参见 L3 §4，AC02 / AC06。
- 输出　composeWorkflow(policy,intent,criteria) → ActionProposal[]
- 顺序　识别项目约束和真实产物，按需组合 Workflow。接受只读事实端口，业务包不得反向导入 Host。
- 写集　`packages/tally-engineering-business/src/tasks/`、`packages/tally-engineering-business/src/workflows/`、`tests/v220/nodes/B04/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　知识边不能生成硬依赖。无新增事实停止空转，审查者不能自审
- 正例　简修单任务，复杂变更按真实产物拆分。依赖缺口可解释，保留被推翻假设
- 核验　`node scripts/v220/verify.mjs --task B04`。回交四种目标分支轨迹和失败返回。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / H。concern + review，independent-validator 独立复核。

## E04 · 对话模型与动态表单

将获准网关或本地配置解析为对话端口。按目标返回白名单表单建议，显式确定性手工模式可完成分析。

- 输入　H03 resolveProfile / checkProfile / saveProfile / bindPolicy，H09 getOrCreate(subject,target) / append(seq) / complete(from,to) → Checkpoint，A03 parseTaskKey / parsePatch / parseComplete / parseRef。参见 L3 §3，AC01 / AC02 / AC07。
- 输出　suggestForm / summarizeInterval → Draft,Summary
- 顺序　先裁剪受保护字段，按输入上限校验。解析建议后只改草稿。服务不可用时展示可编辑手工表单。
- 写集　`apps/tally-host/src/chat-provider/`、`tests/v220/nodes/E04/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　模型输出写入授权、任意 HTML、越界字段、隐式升价或受保护材料外发被拒绝
- 正例　两模型分别记录来源和修订，断连恢复原草稿，拒答仍能编辑表单
- 核验　`node scripts/v220/verify.mjs --task E04`。回交脱敏请求摘要、无模型路径和非法建议测试。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / H。concern + review，independent-validator 独立复核。

## H05 · 持久动作与故障恢复

封装 start、resume、observeOperation、readResult 和 acknowledgeResult。按动作绑定独立 Slot、目标和可信读回

- 输入　H02 openKnown / createNew / transact(expectedRevision) → Snapshot，H04 readNativeEdges / assessReadiness / acquireLease → ClaimRef。参见 L3 §3，AC06 / AC10。
- 输出　start / observeOperation / readResult / acknowledgeResult / resume
- 顺序　每个外部效果一个 Slot，先写意图再执行。未知效果先按旧 ID 查询，精确确认后才能释放。
- 写集　`apps/tally-host/src/operations/`、`tests/v220/nodes/H05/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　错误修订、旧存储、效果未知、重复命令异参均不重放
- 正例　响应丢失后只生效一次，精确确认后能继续下一行动
- 核验　`node scripts/v220/verify.mjs --task H05`。回交故障窗口、外部计数及后续操作。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / H。concern + review + physical，independent-validator 独立复核。

## H11 · 账户与集成配置

实现个人偏好、密码变更和会话失效。管理 CLI、GitHub 设备授权、仓库绑定、gh/git 与 Woodpecker 连接探针。通过宿主管理引用。

- 输入　H03 resolveProfile / checkProfile / saveProfile / bindPolicy，H04 readNativeEdges / assessReadiness / acquireLease → ClaimRef。参见 L3 §6，AC01 / AC06 / AC07。
- 输出　rotatePassword / savePreferences / probeBinding / beginDeviceAuth / readIdentity
- 顺序　本机连接器隔离凭据。路由只收允许的能力 ID，按配置构造参数。GitHub 授权取消或过期清理旧会话。
- 写集　`apps/tally-host/src/integrations/`、`tests/v220/nodes/H11/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　错误仓库、过期设备码、任意命令、日志泄密或撤权后重用均拒绝
- 正例　批准的模拟隔离账户完成认证、过期重连、命令能力与远端身份读回
- 核验　`node scripts/v220/verify.mjs --task H11`。回交无密钥配置快照与受控连接实测。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / H。concern + review + physical，independent-validator 独立复核。

## H12 · 组件目录和版本锁定

解析批准来源的组件目录、版本、兼容信息和摘要。版本内保存锁定快照，生成受影响 Task 集。

- 输入　H02 openKnown / createNew / transact(expectedRevision) → Snapshot，H04 readNativeEdges / assessReadiness / acquireLease → ClaimRef。参见 L3 §6，AC01 / AC03 / AC07。
- 输出　listComponents / previewPin / lockComponent → LockRevision
- 顺序　按稳定来源和组件 ID 读目录，旧锁摘要 CAS，锁定变更产生影响事件，保留旧 attempt 快照。
- 写集　`apps/tally-host/src/components/`、`tests/v220/nodes/H12/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　不兼容、未知来源、摘要漂移和跨项目锁均拒绝
- 正例　浏览两个版本，锁定后新尝试使用新摘要，旧尝试可还原
- 核验　`node scripts/v220/verify.mjs --task H12`。回交锁变更前后快照和影响证明。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / M。concern + review，independent-validator 独立复核。

## W03 · 全项目 Task 工作台

GET /tasks 服务端过滤，项目联动版本，七列按 §2 固定顺序。点名称进入精确任务，返回恢复筛选、滚动和游标。

- 输入　W01 AppShell / ScopePicker / SessionGuard / RoutePort，H07 scanTasks(query,cursor) → Read<TaskRow[]>。参见 L3 §2，AC02 / AC07。
- 输出　Workbench(query) / taskHref(TaskKey)
- 顺序　查询同步 URL 或可恢复路由状态。项目变化清空失配版本，任务名是唯一行入口，显示具体等待原因。
- 写集　`apps/tally-web/src/features/v220/workbench/`、`tests/v220/nodes/W03/`、`apps/tally-web/src/i18n/v220/W03/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　项目切换清除不适用版本。来源失联、跨日时区、旧响应和无权项目不能产生假计数
- 正例　同号任务跨两个项目与版本不混淆。历史尝试命中日期时当前时间仍如实显示
- 核验　`node scripts/v220/verify.mjs --task W03`。回交交互回归与真实对象读回。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / M。concern + review + browser，independent-validator 独立复核。

## B05 · 经验与 DM1 边界

记录每次尝试及负结果，独立采用。DM0 固定可选顺序和必检，DM1 默认关闭，仅接受获准同集排列

- 输入　B03 classifyEvidence(required,observations) / planRecheck，B04 composeWorkflow(policy,intent,criteria) → ActionProposal[]。参见 L3 §7，AC08。
- 输出　recordExperience / rankOptional(dm0,dm1) → RankedChecks
- 顺序　先锁定必检和可选集合，用纯函数验证同集排列与资格。拒答或样本不足恢复 DM0。
- 写集　`packages/tally-engineering-business/src/experience/`、`tests/v220/nodes/B05/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　删必检、重复项、拒答、泄漏、错版本和无提升都不采用
- 正例　补充检查排序独立评价或提交可核实样本不足裁决，退回后必检相同
- 核验　`node scripts/v220/verify.mjs --task B05`。回交配对评价或样本盘点及回退轨迹。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / M。concern + review，independent-validator 独立复核。

## B07 · DAG 变更与失效传播

实现 applyPatch、impact 和 reviewInputs。旧图与新图的受影响闭包取并集，保留不相关尝试，生成新的验证义务。

- 输入　A03 parseTaskKey / parsePatch / parseComplete / parseRef，B04 composeWorkflow(policy,intent,criteria) → ActionProposal[]。参见 L3 §4，AC02 / AC05 / AC06。
- 输出　applyPatch(graph,patch) / impact(before,after) / reviewInputs
- 顺序　先验证补丁，再计算双图闭包并按版本绑定上游摘要。纯函数返回需重跑、保留、待复核及拒绝原因。
- 写集　`packages/tally-engineering-business/src/impact/`、`tests/v220/nodes/B07/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　环、错修订、删除必要出口、未决外写或重用旧批准一律拒绝
- 正例　删中间节点继承前置，D2 只失效 D2/D5/IT 和既有后续流程
- 核验　`node scripts/v220/verify.mjs --task B07`。回交图差异、保留集、阻断理由和解除样例。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / H。concern + review，independent-validator 独立复核。

## E01 · 本地执行隔离

实现隔离进程管理、尝试快照和工作区。限制后代、最小凭据、真实暂停与恢复。提供可插接 CLI 执行端口，E03 负责具体命令适配。

- 输入　H03 resolveProfile / checkProfile / saveProfile / bindPolicy，H05 start / observeOperation / readResult / acknowledgeResult / resume，B04 composeWorkflow(policy,intent,criteria) → ActionProposal[]。参见 L3 §5，AC06 / AC07。
- 输出　spawnScoped / observeTree / pause / reconcile → ProcessReceipt
- 顺序　按 U2 两平台分别检验授权目录、子进程与令牌边界。观察核实前停留在请求状态。
- 写集　`apps/tally-host/src/executor/`、`tests/v220/nodes/E01/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　宿主退出子进程仍活跃不得重启，Builder 不能读取私有材料或写受保护路径
- 正例　Windows 和 Linux 实际执行各自工作区可写，暂停 A 不停 B，恢复重核条件
- 核验　`node scripts/v220/verify.mjs --task E01`。回交两 OS 身份、进程树、拒绝和恢复回执。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / H。concern + review + physical，independent-validator 独立复核。

## W10 · 组件浏览与选择

按项目及版本浏览目录、组件详情、兼容性和历史，选择明确版本，预览受影响任务并保留原引用。

- 输入　W01 AppShell / ScopePicker / SessionGuard / RoutePort，H12 listComponents / previewPin / lockComponent → LockRevision。参见 L3 §6，AC03 / AC07。
- 输出　Catalog / ComponentDetail / VersionPicker
- 顺序　目录查询、详情、版本比较逐页导航。显示来源、兼容结论及锁定差异，失配须重新读取。
- 写集　`apps/tally-web/src/features/v220/components/`、`apps/tally-web/src/i18n/v220/W10/`、`tests/v220/nodes/W10/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　无证据、过期目录或不匹配版本不出现已生效状态
- 正例　切换版本能查锁定差异与来源
- 核验　`node scripts/v220/verify.mjs --task W10`。回交浏览与锁定两版本回放。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / M。concern + review + browser，independent-validator 独立复核。

## B08 · 五流程计划与执行策略

实现 proposePhase。按需求文档、架构图、集成候选、验收报告、发布健康检查定义出入口。对项目政策选择最小任务及 Agent。

- 输入　B07 applyPatch(graph,patch) / impact(before,after) / reviewInputs，K02 searchEvidence(question,budget) → {hits,counterexamples,complete}。参见 L3 §4，AC02 / AC03 / AC04 / AC07。
- 输出　proposePhase(goal,policy,outputs) → PhasePlan
- 顺序　先判定必需出口与可跳过依据，再按输入引用连边。对每节点选择能力、模式、写集和 Agent。
- 写集　`packages/tally-engineering-business/src/phase-plans/`、`tests/v220/nodes/B08/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　缺集成出口、把单测当验收、无依据跳过、同资源并行写均不生效
- 正例　普通修复不需要蓝图，复杂订单例生成可并行的 Q2/Q3 与 O1/O2
- 核验　`node scripts/v220/verify.mjs --task B08`。回交五张最小合法图与错误边向量。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / M。concern + review，independent-validator 独立复核。

## E03 · CLI 执行与工具适配

通过宿主允许列表把 Task 执行档位映射到 Codex、zcode 及可选工厂。核对安装版本、帮助与能力，记录退出、日志和实际树差异。

- 输入　E01 spawnScoped / observeTree / pause / reconcile → ProcessReceipt，H11 rotatePassword / savePreferences / probeBinding / beginDeviceAuth / readIdentity，H08 appendResource(attempt,kind,seq,digest) / openRef。参见 L3 §5，AC01 / AC06。
- 输出　resolveExecutor / runCli(snapshot,workspace) → AgentObservation
- 顺序　以实测能力选择适配器，使用明确 argv 和精简环境。捕获退出、文件差异、耗时及取消原因，回到 H08。
- 写集　`apps/tally-host/src/agent-adapters/`、`tests/v220/nodes/E03/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　不可用、无权限、超时、空差异冒成功、模型参数被当 shell 指令均受控拒绝
- 正例　两个批准的 CLI 各完成隔离样例，工具模式只能返回限定数据
- 核验　`node scripts/v220/verify.mjs --task E03`。回交实际可执行身份、版本、受控工作目录、退出与树回读。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / H。concern + review + physical，independent-validator 独立复核。

## B09 · 可选蓝图与工厂任务

解析版本化多文件 manifest 和 DKE → SAP → DIS/ECP 的引用。接受审核增补后只把已选约束传给任务。按模块分别规划 forge、ux、simulator。

- 输入　B08 proposePhase(goal,policy,outputs) → PhasePlan。参见 L3 §4，AC02 / AC03 / AC04。
- 输出　resolveBlueprint(manifest,selection) → BoundConstraint[]
- 顺序　定址并校验多文件引用、证据和所选审批。列出各工厂分片可写路径，不能以单次生成替代细分。
- 写集　`packages/tally-engineering-business/src/blueprint/`、`tests/v220/nodes/B09/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　摘要不符、缺引用、未审核约束及知识边自动变依赖均阻断受影响任务
- 正例　普通项目不触发。域应用可增量生成两个包片段、交互与进化任务，均保留输入引用
- 核验　`node scripts/v220/verify.mjs --task B09`。回交跨文件来源、差异与任务映射。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / M。concern + review，independent-validator 独立复核。

## E02 · 独立验证及候选发布

独立身份固定候选与树，布置验证材料。分开推送、草稿 PR、审核和已审发布，逐次读回

- 输入　E03 resolveExecutor / runCli(snapshot,workspace) → AgentObservation，B03 classifyEvidence(required,observations) / planRecheck，H08 appendResource(attempt,kind,seq,digest) / openRef。参见 L3 §5，AC04 / AC05 / AC06。
- 输出　sealCandidate / verifyIndependent / publishReviewed → CandidateReceipt
- 顺序　绑定树和基线后交独立身份执行。推送、开草案、审查和合入各自单步读回，拒绝混用身份。
- 写集　`apps/tally-host/src/verifier/`、`apps/tally-host/src/adapters/candidate/`、`tests/v220/nodes/E02/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　旧 SHA 授权、自审、混合不兼容候选、未知推送效果均禁止继续
- 正例　真实授权样例经过失败、整改和复验，首次报告保留，单候选与联合候选皆可审
- 核验　`node scripts/v220/verify.mjs --task E02`。回交精确 PR、树、独审与独立回执。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / H。concern + review + physical，independent-validator 独立复核。

## B06 · 制品、交付与维护

W17–20 对齐安装、交付资格、授权、结果和恢复。维护草案绑定原交付，冻结及单独授权发布维护 Issue。提供受控交付端口。

- 输入　E02 sealCandidate / verifyIndependent / publishReviewed → CandidateReceipt，B05 recordExperience / rankOptional(dm0,dm1) → RankedChecks。参见 L3 §8，AC09 / AC10。
- 输出　assessDelivery / draftMaintenance / publishMaintenance → Decision,OperationRef
- 顺序　核对实际安装、授权与效果。反馈保留原版本、缺陷和候选身份，发布维护 Issue 另行受控。
- 写集　`packages/tally-engineering-business/src/delivery/`、`apps/tally-host/src/adapters/delivery/`、`tests/v220/nodes/B06/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　目标漂移、旧加载包、授权失效或发布回执丢失不得误报
- 正例　同一制品质量通过但未授权仍为未发布。允许维护反馈进入下一版本
- 核验　`node scripts/v220/verify.mjs --task B06`。回交制品摘要、维护链与授权拒绝。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / H。concern + review，independent-validator 独立复核。

## H06 · 版本规划与任务发布

持久化版本计划、审批与不可变冻结摘要，按任务和边分步发布、双端读回。比较实时原生图，只按已核定修订更新映射。

- 输入　H05 start / observeOperation / readResult / acknowledgeResult / resume，B04 composeWorkflow(policy,intent,criteria) → ActionProposal[]，B07 applyPatch(graph,patch) / impact(before,after) / reviewInputs，B09 resolveBlueprint(manifest,selection) → BoundConstraint[]。参见 L3 §4，AC02 / AC06 / AC07。
- 输出　draftGraph / freezeGraph / publishTask / addDependency / readDiff
- 顺序　接入产品与架构草案及审批存储。先发布节点并保存映射，再建边，分页校验阻塞端与被阻塞端。增量受治理。
- 写集　`apps/tally-host/src/planning/`、`apps/tally-host/src/adapters/task-publication/`、`tests/v220/nodes/H06/`、`apps/tally-host/src/designs/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　反向边、成环、无授权、旧批准、只读回一端及部分成功均不能放行，响应丢失不重复发
- 正例　真实隔离目标建立版本和任务，A02 blocked-by A01 两端读回，区分冻结与实时差异
- 核验　`node scripts/v220/verify.mjs --task H06`。回交实际任务映射、审批和原生边回执。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / H。concern + review + physical，independent-validator 独立复核。

## D01 · 测试方案、缺陷与验收

把系统用例与原始 CI 报告关联。Q3 失败保留未执行项，生成可退回责任 Task 的缺陷，QA 决定绑定候选与报告摘要。

- 输入　B03 classifyEvidence(required,observations) / planRecheck，H08 appendResource(attempt,kind,seq,digest) / openRef，H06 draftGraph / freezeGraph / publishTask / addDependency / readDiff，E02 sealCandidate / verifyIndependent / publishReviewed → CandidateReceipt。参见 L3 §8，AC05 / AC06 / AC09。
- 输出　registerCase / bindReport / returnDefect / decideAcceptance
- 顺序　将义务和实际执行关联，失败回到原责任 Task。验收时重读当前候选与全部独立检查，不复用旧签字。
- 写集　`apps/tally-host/src/quality/`、`tests/v220/nodes/D01/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　同候选重试不得消除失败。CI 缺项、验收对象变更和自审均不可放行
- 正例　TS-04 撤权后续写失败定位 D2，修复候选重验后再次申请验收
- 核验　`node scripts/v220/verify.mjs --task D01`。回交失败、修复、重验、批准四次事件及对应证据。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / H。concern + review + physical，independent-validator 独立复核。

## H10 · 完成请求与 DAG 调度衔接

消费完成事件，先 CAS 应用补丁与失效，再以当前领取权限调度单个目标。等待项按依赖重新核验。接入受控重试、索引更新和旧进程隔离。

- 输入　H06 draftGraph / freezeGraph / publishTask / addDependency / readDiff，H09 getOrCreate(subject,target) / append(seq) / complete(from,to) → Checkpoint，H08 appendResource(attempt,kind,seq,digest) / openRef，B08 proposePhase(goal,policy,outputs) → PhasePlan，E03 resolveExecutor / runCli(snapshot,workspace) → AgentObservation，H07 scanTasks(query,cursor) → Read<TaskRow[]>，H12 listComponents / previewPin / lockComponent → LockRevision，E04 suggestForm / summarizeInterval → Draft,Summary。参见 L3 §4，AC02 / AC05 / AC06 / AC07。
- 输出　consumeCompletion / applyRevision / dispatchOne → RunRequest
- 顺序　同一请求只接纳一次。验图与影响集合后提交变更，持久阻断理由。分发前重读 Claim 和输入，按 attempt 回填索引。
- 写集　`apps/tally-host/src/dispatch/`、`tests/v220/nodes/H10/`、`apps/tally-host/src/revision-service/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　未复核、旧确认、并发执行、未知效果或已撤销 Claim 均不启动
- 正例　D2 完成只触发 D2 一次，后继交常规调度。崩溃后重读原请求。发布后补聊保持实际版本
- 核验　`node scripts/v220/verify.mjs --task H10`。回交请求→尝试→操作→证据的完整相关 ID 与恢复日志。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / H。concern + review + physical，independent-validator 独立复核。

## W02 · 项目版本与配置分区

项目列表、唯一版本、项目 Git 绑定、用户/密码/背景/语言、LLM/Agent/CI/GitHub 分区。支持脱敏探针、禁用、默认策略和 SDK 项目入口。

- 输入　W01 AppShell / ScopePicker / SessionGuard / RoutePort，H03 resolveProfile / checkProfile / saveProfile / bindPolicy，H06 draftGraph / freezeGraph / publishTask / addDependency / readDiff，H11 rotatePassword / savePreferences / probeBinding / beginDeviceAuth / readIdentity。参见 L3 §6，AC01 / AC07。
- 输出　ProjectList / VersionList / Settings / Account
- 顺序　项目目录进入版本，表单校验唯一性。配置按分区保存与探测，展示来源和失效原因，禁浏览器读取凭据。
- 写集　`apps/tally-web/src/features/v220/settings/`、`apps/tally-web/src/features/v220/projects/`、`tests/v220/nodes/W02/`、`apps/tally-web/src/i18n/v220/W02/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　禁用不自动执行，跨项目失败不改选中对象，浏览器无凭据值
- 正例　配置变更必须重新检查，端口和凭据类别可溯，返回保留用户选择并重确认
- 核验　`node scripts/v220/verify.mjs --task W02`。回交离线原型对照与宿主集成测试。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / M。concern + review + browser，independent-validator 独立复核。

## D02 · 预发布、切换与故障处置

通过 Woodpecker 读取精确 SHA 的流水线。固化部署脚本及回退点，核验 staging、授权、切换、实际版本、健康探针和故障隔离。

- 输入　D01 registerCase / bindReport / returnDefect / decideAcceptance，B06 assessDelivery / draftMaintenance / publishMaintenance → Decision,OperationRef，H11 rotatePassword / savePreferences / probeBinding / beginDeviceAuth / readIdentity。参见 L3 §8，AC05 / AC06 / AC09。
- 输出　verifyStaging / requestSwitch / observeHealth / recover / rollback
- 顺序　分别持久化检查、授权、切换与生产读回。未确认效果阻止重试，诊断、恢复和回退均保留证据。
- 写集　`apps/tally-host/src/operations-runtime/`、`tests/v220/nodes/D02/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　旧许可、错目标、未知写入、回退点不可用或健康缺项均不宣告成功
- 正例　独立沙箱中完成切换，观察超时后查回执，分别演练恢复和回退
- 核验　`node scripts/v220/verify.mjs --task D02`。回交环境、流水线 ID、基线、切换读回与恢复演练。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / H。concern + review + physical，independent-validator 独立复核。

## E05 · 工作区文件与补丁服务

读批准的工作区文本，校验路径与真实文件身份。变更作为 Task 输入进入隔离执行，复查原 blob 后应用。

- 输入　E03 resolveExecutor / runCli(snapshot,workspace) → AgentObservation，H10 consumeCompletion / applyRevision / dispatchOne → RunRequest。参见 L3 §5，AC06 / AC07。
- 输出　readText(blob) / proposePatch(expectedBlob,diff) → InputRef
- 顺序　先校验真实路径归属和文件身份，保存受控补丁输入，执行前复核工作区树和旧摘要。
- 写集　`apps/tally-host/src/workspace-files/`、`tests/v220/nodes/E05/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　符号链接逃逸、过期内容、无 Claim 和非写集目标不可写
- 正例　同一补丁重复命令只应用一次，差异绑定原始树
- 核验　`node scripts/v220/verify.mjs --task E05`。回交隔离工作区前后树和负例。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / H。concern + review + physical，independent-validator 独立复核。

## W04 · 通用五流程 DAG 与列表

无图显示开始，有图显示调整。按层宽二选一，支持单任务、串行、小图、并行、审批和跳过。显示执行队列、原生差异与受影响任务，链接会话和任务详情。

- 输入　W01 AppShell / ScopePicker / SessionGuard / RoutePort，H06 draftGraph / freezeGraph / publishTask / addDependency / readDiff，H10 consumeCompletion / applyRevision / dispatchOne → RunRequest。参见 L3 §4，AC02 / AC06 / AC07。
- 输出　StageView / DagCanvas / SerialList / GraphDiff
- 顺序　稳定拓扑分层，最大层宽为一用列表。节点标注 Agent、状态及前置，可用键盘定位。调整进入既有会话。
- 写集　`apps/tally-web/src/features/v220/tasks/`、`tests/v220/nodes/W04/`、`apps/tally-web/src/i18n/v220/W04/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　部分建边失败必须展示缺口，依赖未清不能越过，暂停请求不可冒充进程已停
- 正例　D2 修改后 D3/D4 不动，测试和运维原图保留待复核。键盘可达所有节点
- 核验　`node scripts/v220/verify.mjs --task W04`。回交并行视图与重连测试。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / M。concern + review + browser，independent-validator 独立复核。

## W06 · 持续对话页面及历史检索

统一 Chat 页面按目标载入动态表单，上方仅完成。全局会话按用户和范围分页，支持项目版本联动、任务、最近活动日期检索及继续。

- 输入　W01 AppShell / ScopePicker / SessionGuard / RoutePort，H09 getOrCreate(subject,target) / append(seq) / complete(from,to) → Checkpoint，E04 suggestForm / summarizeInterval → Draft,Summary，H10 consumeCompletion / applyRevision / dispatchOne → RunRequest。参见 L3 §3，AC02 / AC06 / AC07。
- 输出　ConversationPage / DynamicForm / HistorySearch
- 顺序　一个组件覆盖两种目标。按 ID 恢复草稿和轮次，防重复提交，错误保留输入，显示阻断与原回执。
- 写集　`apps/tally-web/src/features/v220/conversations/`、`apps/tally-web/src/i18n/v220/W06/`、`tests/v220/nodes/W06/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　重复发送、旧页确认、未发送文本丢失、历史版本被隐式激活均失败
- 正例　从详情、代码和历史打开相同 ID，连续完成后仍有输入框，等待时可查原因
- 核验　`node scripts/v220/verify.mjs --task W06`。回交两轮对话、重连、历史恢复与键盘测试。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / M。concern + review + browser，independent-validator 独立复核。

## W07 · Task 详情和多次尝试

任务上下文、执行日志、Git 提交和产物分区展示，逐尝试独立分页，详情链接依赖、唯一会话和审批扩展槽。

- 输入　W01 AppShell / ScopePicker / SessionGuard / RoutePort，H08 appendResource(attempt,kind,seq,digest) / openRef，H10 consumeCompletion / applyRevision / dispatchOne → RunRequest，E05 readText(blob) / proposePatch(expectedBlob,diff) → InputRef。参见 L3 §5，AC05 / AC06 / AC07。
- 输出　TaskPage / AttemptGroup / ResourceViewer
- 顺序　从 TaskKey 读多次尝试，异步加载各类引用。任何按历史打开的内容显式标出尝试，禁止执行上传文件。
- 写集　`apps/tally-web/src/features/v220/task-detail/`、`apps/tally-web/src/i18n/v220/W07/`、`tests/v220/nodes/W07/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　历史尝试不能覆盖当前状态，过期引用和无权文件不可预览
- 正例　两次尝试能分别打开文件、文本、链接、日志、提交和制品元数据
- 核验　`node scripts/v220/verify.mjs --task W07`。回交原始证据与页面逐项核对。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / M。concern + review + browser，independent-validator 独立复核。

## W05 · 质量、交付与治理

用通用任务详情的扩展槽提供测试报告、验收/退回、发布审批、故障和恢复视图。来源、经验和采用记录可从证据追溯。

- 输入　W01 AppShell / ScopePicker / SessionGuard / RoutePort，B05 recordExperience / rankOptional(dm0,dm1) → RankedChecks，B06 assessDelivery / draftMaintenance / publishMaintenance → Decision,OperationRef，D01 registerCase / bindReport / returnDefect / decideAcceptance，D02 verifyStaging / requestSwitch / observeHealth / recover / rollback，W07 TaskPage / AttemptGroup / ResourceViewer。参见 L3 §8，AC03 / AC05 / AC07 / AC08 / AC09。
- 输出　TestEvidence / ReleaseGate / Runtime / Governance
- 顺序　用详情插槽装配阶段判据。分开验收与发布授权，失联后按原 operation 查询，旧凭据不产生新动作。
- 写集　`apps/tally-web/src/features/v220/quality/`、`apps/tally-web/src/features/v220/delivery/`、`apps/tally-web/src/features/v220/governance/`、`tests/v220/nodes/W05/`、`apps/tally-web/src/i18n/v220/W05/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　质量手改、自报、旧许可、证据冲突均不能触发发布
- 正例　首次失败与二次通过均可查，尚未生成候选只显示基线
- 核验　`node scripts/v220/verify.mjs --task W05`。回交失败到复验及未授权交付的交互证据。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / M。concern + review + browser，independent-validator 独立复核。

## W08 · 代码编辑与修订

单文件编辑绑定仓库、基线树、相对路径和旧 blob。手工或原 Task Chat 给出差异，经过 E05 受控写入并重验。

- 输入　W07 TaskPage / AttemptGroup / ResourceViewer，W06 ConversationPage / DynamicForm / HistorySearch，E05 readText(blob) / proposePatch(expectedBlob,diff) → InputRef。参见 L3 §5，AC02 / AC06 / AC07。
- 输出　Editor / DiffReview / ReturnToConversation
- 顺序　用 expectedBlob 做保存前置，差异提交返回任务请求。手工和对话共用同目标、基线和影响计算。
- 写集　`apps/tally-web/src/features/v220/editor/`、`apps/tally-web/src/i18n/v220/W08/`、`tests/v220/nodes/W08/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　过期 blob、路径越界、非文本、覆盖未保存修改和跨版本串稿均拒绝
- 正例　显示前后差异，旧草稿可恢复，保存后只重新请求目标任务
- 核验　`node scripts/v220/verify.mjs --task W08`。回交手改与对话修改的补丁及回执。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / M。concern + review + browser，independent-validator 独立复核。

## W09 · 需求架构与蓝图浏览

在需求或架构 Task 中呈现来源、判据、方案、图及蓝图文件树。独审、增补、确认、绑定、冻结各有记录。

- 输入　W01 AppShell / ScopePicker / SessionGuard / RoutePort，B09 resolveBlueprint(manifest,selection) → BoundConstraint[]，H06 draftGraph / freezeGraph / publishTask / addDependency / readDiff，W07 TaskPage / AttemptGroup / ResourceViewer。参见 L3 §4，AC02 / AC03 / AC04 / AC07。
- 输出　SpecViewer / BlueprintTree / ReviewActions
- 顺序　用真实文件清单组织目录与选中约束，支持审核意见、增补和来源反查。图像或文本仅安全预览。
- 写集　`apps/tally-web/src/features/v220/specifications/`、`apps/tally-web/src/i18n/v220/W09/`、`tests/v220/nodes/W09/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　旧审核、遗漏引用和未批准图无法发布原生任务
- 正例　文件树到反例可追溯，未选蓝图的项目可直接生成架构任务
- 核验　`node scripts/v220/verify.mjs --task W09`。回交产品文档、方案对照与可选约束走查。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / M。concern + review + browser，independent-validator 独立复核。

## I01 · 真实端到端接线

组合 Host、Business、SDK、源码与仓库适配器，注册全部路由、真实 React 页面及任务扩展槽，移除原型假回执。生产入口独占接线。

- 输入　W02 ProjectList / VersionList / Settings / Account，W03 Workbench(query) / taskHref(TaskKey)，W04 StageView / DagCanvas / SerialList / GraphDiff，W05 TestEvidence / ReleaseGate / Runtime / Governance，W06 ConversationPage / DynamicForm / HistorySearch，W07 TaskPage / AttemptGroup / ResourceViewer，W08 Editor / DiffReview / ReturnToConversation，W09 SpecViewer / BlueprintTree / ReviewActions，W10 Catalog / ComponentDetail / VersionPicker。参见 L3 §9，AC01 / AC02 / AC03 / AC04 / AC05 / AC06 / AC07 / AC08 / AC09。
- 输出　registerRoutes / registerMigrations / bindWorkflow / serveWeb
- 顺序　先装配 Host 端口与迁移，再注册生产路由和前端，逐项记录方法、处理器与实际输入输出。不可用占位实现过关。
- 写集　`apps/tally-host/src/routes/`、`apps/tally-host/src/entry.ts`、`apps/tally-host/package.json`、`apps/tally-host/package-lock.json`、`packages/tally-engineering-business/src/index.ts`、`apps/tally-web/src/shell/registry.ts`、`tests/v220/journeys/`、`tests/v220/nodes/I01/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　未授权跨项目、无模型首启、预检代替执行和冻结前写入均有防护
- 正例　用实际隔离仓库各走功能、修复、重构、维护路径。无 ADS 本地领取与原生任务项目均验证，核对任务发布、边读回与有意制造的差异
- 核验　`node scripts/v220/verify.mjs --task I01`。回交实际独立验证、日志与候选链接。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / H。integration + review + physical，independent-validator 独立复核。

## I02 · 安装前跨流程回归

以真实入口和独立隔离仓库执行 J01–J08，注入断连、重复完成、基线变化和部署故障。

- 输入　I01 registerRoutes / registerMigrations / bindWorkflow / serveWeb。参见 L3 §9，AC02 / AC05 / AC06 / AC07 / AC09。
- 输出　runJourney(J01…J08) → Trace[]
- 顺序　每条用独立仓库和干净基线，记录动作前后外部状态与页面差异，故障注入点可重复。
- 写集　`tests/v220/cross-stage/`、`tests/v220/nodes/I02/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　历史成功覆盖新失败、错误项目、错发布对象任一项均阻塞
- 正例　从需求到维护可沿同一 TaskKey 及候选追溯，重复完成只派一次
- 核验　`node scripts/v220/verify.mjs --task I02`。回交旅程回执与原始测试清单。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / H。integration + review + physical，independent-validator 独立复核。

## M01 · 旧链退出和可逆切换

依据 L2 §5 逐项替换 17 个入口。打新制品，排空旧写者、切换、故障注入与回退

- 输入　I02 runJourney(J01…J08) → Trace[]。参见 L3 §9，AC01 / AC10。
- 输出　drain / isolate / switchGeneration / revertGeneration
- 顺序　逐一核对 17 类旧意图。未决动作先隔离，验证目标包和唯一写者。回退取得新代次并验证读写。
- 写集　`apps/tally-host/src/cutover/`、`scripts/v220/package/`、`tests/v220/cutover/`、`packages/tally-engineering-business/package.json`、`packages/tally-engineering-business/package-lock.json`、`apps/tally-web/package.json`、`apps/tally-web/package-lock.json`、`tests/v220/nodes/M01/`
- 禁止　写集外文件、密钥、对外发布、修改前置合同和验收分母、读取独立验证私有材料
- 先写反例　遗留未结、双写、旧权限、遗漏入口或无法回退时保持只读
- 正例　安装后启动、读写、恢复和发布路径无旧运行依赖，回退状态可核验
- 核验　`node scripts/v220/verify.mjs --task M01`。回交17 行对照、制品扫描、切换与回退结果。
- 身份与门槛　builder / LOCAL / F1_BOUNDED_IMPLEMENTATION / H。integration + review + physical，independent-validator 独立复核。

## V01 · 安装验收与效果对照

独立验证安装版、正式旅程、平台、模型回退与同任务效果对照。保持 R4 人工路径并按 R5 增设同一模型路径。试验前锁定任务全集、允许差异、指标与分母，每组记录具体工程证据如何改变决定，保留无收益案例。有效配对不足仅报告观察

- 输入　M01 drain / isolate / switchGeneration / revertGeneration。参见 L3 §9，AC01 / AC02 / AC03 / AC04 / AC05 / AC06 / AC07 / AC08 / AC09 / AC10。
- 输出　qualifyInstalled / compareArms → IndependentReport
- 顺序　独立安装、固定样本与环境，对照三条路径。记录全量失败、配对用时、反例和限制。禁止修改产品。
- 写集　`tests/v220/acceptance/`、`docs/versions/v2.2.0/evidence/V01/`、`tests/v220/nodes/V01/`
- 禁止　修改受验产品、使用 Builder 身份、自签发布或合并
- 先写反例　零用例、漏失败、删必检、跨臂泄漏或样本不足不得推断提效
- 正例　按预选全集报告首次与最终通过、回归、实际时间、用户时间及返工，列共同通过配对和全部投入
- 核验　`node scripts/v220/verify.mjs --task V01`。回交预注册对照清单、工程证据对选择的影响、独立验收矩阵、Woodpecker 精确提交、全部负结果。
- 身份与门槛　independent-validator / LOCAL / F0_MECHANICAL / H。integration + review + physical，independent-reviewer 独立复核。

## Z01 · 版本交接复核

独立核对原生任务与依赖、合并基线、制品、验证和遗留。生成版本关闭与发布资格两份报告

- 输入　V01 qualifyInstalled / compareArms → IndependentReport。参见 L3 §9，AC01 / AC02 / AC03 / AC04 / AC05 / AC06 / AC07 / AC08 / AC09 / AC10。
- 输出　auditClosure / assessRelease → 两份独立报告
- 顺序　核对原生任务、精确提交、树、实际安装和必检结果。关闭与发布资格分开，缺授权不发布。
- 写集　`docs/versions/v2.2.0/evidence/Z01/`、`tests/v220/nodes/Z01/`
- 禁止　修改受验产品、使用 Builder 身份、自签发布或合并
- 先写反例　未合并、CI 错提交、未知或未结项不得判定发布资格
- 正例　所有门槛可定位实际回执，未给发布许可保持未发布
- 核验　`node scripts/v220/verify.mjs --task Z01`。回交完整索引、风险与回退说明，不执行发布。
- 身份与门槛　independent-validator / LOCAL / F0_MECHANICAL / H。closure + review，independent-reviewer 独立复核。
