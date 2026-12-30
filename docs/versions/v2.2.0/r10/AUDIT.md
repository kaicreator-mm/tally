# R10 上游能力审查 · 2026-12-31

本次按相关版本线和活动分支取证。开发分支不自动成为已发布依赖。所有接入在实施时重读目标 SHA、树和锁文件，漂移时复核差异。

## Tally 与 SDK

- [#784 初稿 ea95d989](https://github.com/kaicreator-mm/tally/tree/ea95d9893715e42d425f07167fc158444b35c18c/docs/versions/v2.2.0/r10/ext) 与 [R9.2 dbb394b6](https://github.com/kaicreator-mm/tally/tree/dbb394b657009e29d714e0f9835e8d099d4af5a5) 的共同祖先为 cc13553a27e702e309dea5bd7077cc00db5be845。#784 基于 #782 的历史节点。本次保留原分支；实施候选须核对 #782 d23f0796 的取消修复及 #785 的成果权限、DAG 指针和证据校验，禁止用旧 Host 覆盖。#785 仍为草稿。
- [当前组合](https://github.com/kaicreator-mm/tally/blob/dbb394b657009e29d714e0f9835e8d099d4af5a5/packages/tally-engineering-business/src/domains.ts) 以固定列表聚合规则与 steps，Data 有 screened，Model 有 fitInputs。Host 已有 profile、revision、links、成果与撤权校验。缺少版本化类型和端口解析、专业视图注册、按项目冻结的跨包组合身份。保留存量数据与 TaskKey。
- Domain Harness [version/v0.11.x](https://github.com/kaicreator-mm/domain-harness/tree/be3cd443de36e57ad4586a35bc8c7200674e478b) 与 [R5 SDK 候选](https://github.com/kaicreator-mm/domain-harness/blob/7775242a0f7fd9ddcd3a7f6b0b88f94b22b7ccd5/packages/domain-harness/src/index.ts) 的 packages/domain-harness/src 树均为 b9b7b781b78ecf520eeb143c0933e058784f3978。仅说明该源码子树一致。Tally 继续以 0.11.11 公开根入口和现有发行锁为准，core SHA256 为 5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3。未重签完整私有发行包或双目录安装。
- 实读安装依赖的公开导出，WorkflowElement、StandardWorkflowSession、bindWorkflowRegion、BoundedQueryElement、TypedDecisionElement、ClientWorkflowStoreElement、executeDurableOperation 可见。[KernelLifecycle](https://github.com/kaicreator-mm/domain-harness/blob/7775242a0f7fd9ddcd3a7f6b0b88f94b22b7ccd5/packages/domain-harness/src/kernel-lifecycle.ts) 接收 StaticCorePackage，role 固定 core。公开入口未提供业务包热加载器。使用应用静态组合与 Host 投影，不伪造 core 身份，不重建 Kernel。跨应用通用合同若需上游新增，另提变更，经公开版本实际消费后再升级。

## Domain Elements

[R11.1 cdf1600d](https://github.com/kaicreator-mm/domain-elements/blob/cdf1600dc529ee9020012e63a7abf5098d9a718f/docs/r11/R111.md) 为 feat/domain-elements-r11-contracts 开发头，根包 0.1.0-alpha.12。R9.2 的 R10.7 Web 和 R10.8 Host 快照保持原锁。先在构建期比较用到的输入、输出、事件、返回方法和运行环境，再逐项更新固定摘要。

104 个描述符中，18 个 json-sync 走现有 CLI 白名单，44 个 factory、13 个 mount、4 个 host-only 及其余已有合同按原使用方式绑定。读取 de discover / de contract 的结果只生成候选清单。以 ui.history、core.task.definition、artifact.manifest 作探针。没有相符组件时保留适配器。不得从返回字符串生成代码或推断授权。

隔离工作树初跑缺少 workspace 链接，按锁执行 npm ci --offline --ignore-scripts --no-audit --no-fund 后，Node 24.24.0 运行 node --test tests/r11*.test.mjs 得到 19/19。开发可见样本的排序不证明 LLM 盲测成功，Windows 与实际模型消费另验。

## 专业资产与迁移决定

| 来源 | 可带入的内容 | 限制与转化 |
|---|---|---|
| [xModel R6 bc00afe9](https://github.com/kaicreator-mm/xModel-Ext/blob/bc00afe937bce8901194864bbfea9f16b0b75a23/src/xmodel_ext/workflow/handlers.py) · [复核](https://github.com/kaicreator-mm/xModel-Ext/issues/106#issuecomment-8177979352) | 数据视图、训练模板、CPU 训练恢复、HF 导入、候选报告 | 上游 102+4+3 为有范围回执。_dev_view 和 _select 保留两个 P1，禁止原样复制。输入角色冲突、双侧缺摘要均拒绝。D2 ComparisonReport 必须经同协议 DEV 评分进入 E1，不能把缺证据当跳过 |
| [MT R39-R2](https://github.com/kaicreator-mm/mt-pruning-platform/issues/154#issuecomment-7964211352) | 分组隔离、预算与双向对照 | 1151 条 ACCEPT 中 720 条源句和 711 条双语对与旧池重合，计数有交集。构造相同模式的合成负例，排除整个保护族，禁止将旧 ACCEPT 直接升级为可训练 |
| [R46.3 观察](https://github.com/kaicreator-mm/xModel-Ext/issues/92#issuecomment-8194341510) | 质量优先、速度取舍、方向级结果 | D00 与 F05 只作开发集反例。速度改善不覆盖质量退化。未消费独立测试，不能自动替换基线 |
| [MT 5e4f30b1](https://github.com/kaicreator-mm/mt-pruning-platform/blob/5e4f30b19677ab06ae98bfa0e5280717a794e16e/scripts/r467/prepare.py) | R46.7 配对计划、校验清单、恢复前置条件 | 脚本依赖本机缓存、先前运行和脚本替换。抽取参数、输入摘要及配对约束，不直接执行准备脚本。PREPARED 不代表训练通过 |

本次只读审核两个项目的代码与上游记录，未重跑训练。迁移清单逐条保留来源 commit、文件、许可、依赖、原始反例、目标包和等价测试。未验收的算法只作为研究选项。两个原仓库继续可用，未授权关闭或迁移其用户数据。

## 设计自检记录

离线预览 24 项和设计约束 5 项。新增直接依赖表核对时，首次解析误收 R11 交接表的 J03 行。现限定到直接依赖章节，逐行比对 ID、原分组和全部前驱。该检查只验证计划一致性，执行时仍需核对 GitHub 原生边。
