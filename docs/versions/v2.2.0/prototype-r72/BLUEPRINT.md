# Tally v2.2.0 · 领域蓝图与工程交接约定 BP/0.2

2026-12-19 · PROPOSED · 采购与金额审批样例。本文定义原型读写的文件、解释方式与失效规则。编号只适用于这个原型。DKE 和 DIS 的正式资格、运行 ABI 和生产签署均未在此定义。

## 1　先定义交接物

领域后台维护唯一的领域语义来源。一个蓝图是从一份已保存的领域知识版本、一个业务根和选定范围推导出的可重建文件集合。规则、政策、案例只在各自的文件中定义。所有编辑回到后台，交接端只保存评审记录与工程补充。源版本改变后创建新批次，不能借用旧审核结果。

| 位置 | 内容和读取约定 |
|---|---|
| `blueprint/domain.yaml` | D0 记录项目、范围、业务根、使用者、暂缓事项、目标和建模取舍 |
| `concepts/`、`knowledge/`、`sources/` | 金额单位和正整数约束、可验证断言、来源标题和适用范围。样例只提供合成条款，外部材料资格为 UNKNOWN |
| `rules/`、`policies/`、`workflows/`、`relationships/` | 比较符、可配置阈值、提交与补证流程、主管端、约束与验证关系 |
| `elements/` | E0 组合、E1 金额判断、G1 跨端身份不变量，可选 E2 普通报价。分别记录职责、输入和依赖 |
| `assurance/`、`scenarios/` | 各语义单元的 SAP，含能力问题、预期、依据、异常和复核范围。公开例独立成文件。无效、缺证、冲突或过期不产生默认许可 |
| `exchange/blueprint.jsonld`、`exchange/manifest.json` | 可达子图与只读清单。项目、修订、范围、源树、分片路径、对象号、选取和排除依据、验证状态。禁止在这里反向编辑 |
| `engineering/`、`tests/`、`packages/`、`apps/`、`dist/` | Tally 工程输出。审核意见、执行约束和任务依赖不回写为业务事实 |

一个 YAML 文件一个对象，使用 YAML 1.2 的 JSON 子集。字段为 `id / type / title / refs / data`。引用为本领域稳定 ID，交换时展开为 `urn:tally:<domain>:<id>`。修订由文件的 Git blob 和源目录树精确定位，版本号与修订分开。规则 R17 读取 P1，不复制阈值。C8 表示相对输入“等于阈值”。引入新引用时递归求闭包，拒绝重复、悬空、不可达、缺少 SAP 或缺失来源的选区。业务上的补证可回环，工程依赖必须无环。

浏览器内以已保存的结构化版本投影多文件目录。原型不导入任意 YAML。差异按稳定 ID 和内容计算，受影响项沿反向引用展开。关系浏览区区分定义、引用、被引用、所关联任务和检查。来源是样例证据，Git 对象号只用于重建和比对，不证明外部来源真实性或真实身份。

## 2　从领域判据到计划

| 决策 | 人需要看什么 | 成功与退回 |
|---|---|---|
| 领域复核 | 先看制度 S3，独立判断等额处理，再查 R17、P1、W4、C8 和 SAP | 在文件上留言、提出阻断、补充答复并逐条复核。若业务含义有误，退回后台重存版本 |
| 工程设计 | 确认 Function 的输入输出、失败、副作用、复用决定、宿主约束和 SAP → ECP 公开验收 | 可指定具体任务的复核人、检查问题，增加带输入与预期的回归要求，实际生成额外任务和必检。语义冲突留在上游处理 |
| 计划评审 | 检查任务归属、前置理由、并发写集、验收人、环境、交付目标与禁止范围 | 比较并行和串行方案，可退回补充。确认当前计划后才能调度。计划和执行图分开保留 |
| 执行与验包 | 核对 Agent 领取的版本、直接前置提交、工作区、日志、产物、提交差异与验证结果 | 按策略人工审核具体提交，驳回后同任务新尝试。缺回执停止下游，独立消费检查通过才能组装 |
| 发布与运维 | 同候选全量测试、恢复点、预发布冒烟、当前活动版本、历史单据 | 人决定锁定交付和切换。失败回到任务，写入故障先隔离、恢复、回归。回退不覆盖旧单据 |

例如 S3 → K1 → R17 说明应当如何判断，E1 的 SAP 规定 C8 应答，ECP 将其落实到审批包和主管端两个观察点。U02 通过且 I02 失败时，差异在使用端。只重做 T03、组装和候选封装并重跑交付测试。改阈值走已兼容的策略更新，改比较方式必须重做审批包。

## 3　依据与边界

- [DKE 方法 `6–9](https://github.com/kaicreator-mm/domain-knowledge-engineering/blob/577527000bca8fa38197afc5782bec762c319f5f/docs/methodology/DKE-METHOD-0.1.0.md) 与 [DEDS 需求 #207](https://github.com/kaicreator-mm/domain-forge/issues/207) 约束来源、递归语义单元、全局约束、独立复核与变更传播。
- [DIE 顶层规范 `3–4](https://github.com/kaicreator-mm/domain-intelligence-engineering/blob/26980abfdb0fd80b6bc6623feada5bf86375209a/docs/standards/DIE-SPEC-0.1.0.md) 界定 SAP 和 DIS 执行契约的不同职责。此处的 ECP 是演示映射。
- [产品 `9、`13、`15](../PRODUCT_L1_R7.md) 和 [此前讨论](https://chatgpt.com/share/6b255ff3-01a0-83ec-a165-012d2a8d74d9) 确定领域 Git 目录、知识与工程分工、同一后台增量建设。
- ADS 4.18.0 [任务分解](https://github.com/kaicreator-mm/ai-development-standard/blob/2c395c55569fe2edf3f4135f12d3d069e526d0b7/standards/TASK_DECOMPOSITION_STANDARD.md)、[DAG 治理](https://github.com/kaicreator-mm/ai-development-standard/blob/2c395c55569fe2edf3f4135f12d3d069e526d0b7/standards/TASK_DAG_GOVERNANCE_STANDARD.md)、[执行包](https://github.com/kaicreator-mm/ai-development-standard/blob/2c395c55569fe2edf3f4135f12d3d069e526d0b7/standards/EXECUTION_PACK_STANDARD.md) 和 [Git 执行](https://github.com/kaicreator-mm/ai-development-standard/blob/2c395c55569fe2edf3f4135f12d3d069e526d0b7/standards/GIT_EXECUTION_STANDARD.md) 作为设计参考。人工节点是演示策略，角色由同一操作者扮演。没有建立真实 GitHub 依赖、Claim、CI 或独立审核资格。

