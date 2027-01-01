# Tally v2.2.0 R11 · 从语料到可复核的训练成果

[版本 #670](https://github.com/kaicreator-mm/tally/issues/670) · [本轮 #786](https://github.com/kaicreator-mm/tally/issues/786) · [本地 Agent 交接](LOCAL_AGENT.md)

|顺序|交付|判定|
|---|---|---|
|1|[L1 产品条件](L1.md)|六项条件，从真实项目导入到迁移回退|
|2|[L2 架构](L2.md)|设备仲裁、授权、恢复、评测和对话边界|
|3|[任务依赖](DAG.md) · [机器清单](tasks.json)|13 节点、17 条边，执行时回读 GitHub|
|4|[L3 任务卡](L3.md) · [计划校验](verify.mjs)|按卡实施，运行时 JIT 单独生成|

[原生任务与双向核验](TASKS.md) · GitHub #788–#800 已登记。执行状态以实时原生关系为准。

## 版本和依据

- 集成目标 version/v2.2.0，基线 a35bea05900323371b9c349a074d36c48d712046，tree ac9b8631fe6e3703ebc8a242dfc3db9cf5397afe。[Woodpecker #1158](https://ci.kaicreator.com/repos/12/pipeline/1158/1) 在该提交状态成功。保留 #1153 的失败记录，#1157 仅对应 CI 修复。此次双父合并以修复 03484a4b7c4fb0466b0bd2fdb5b3f8f430166330 和证据 06d30e6321e6ca9a1aaa93ef45c90655f18fe222 为父，产品内容与 32ac2dede61cd99478839929a5e384cc0545ece3 相同。
- [ADS 4.18.0](https://github.com/kaicreator-mm/ai-development-standard/tree/2c395c55569fe2edf3f4135f12d3d069e526d0b7)，读取仓库 AGENTS.md 与 .dev-standard/PROJECT_OVERRIDES.md。沿用 A1、公开 SDK 和限定的 SDK 构建例外。任务合同按 schemas/task-contract.schema.json，JIT 与学习记录遵循 templates/task-pack.md。
- [F1 设计与产品条件](https://github.com/kaicreator-mm/tally/tree/e104a286746a43708da0e66bfc8ea10c80a8d7e4/docs/versions/v2.2.0/teams-l3) 是历史引用，不能假设位于当前树。[R10 交接](../r10/DAG.md) 与 [实机记录](../r10/R1010_LOCAL_ACCEPTANCE.md) 确定本轮真实训练、双向对照和迁移目标。继承 [独立裁决](https://github.com/kaicreator-mm/tally/issues/783#issuecomment-8287073358) 的缺口。
- [xModel-Ext #106](https://github.com/kaicreator-mm/xModel-Ext/issues/106) 和 [MT-Pruning #154](https://github.com/kaicreator-mm/mt-pruning-platform/issues/154) 提供工作流及反例。[R47](https://github.com/kaicreator-mm/xModel-Ext/commit/4da47d099852ecf2cacf126e5eeeee288cd70705) 与 [R48–49](https://github.com/kaicreator-mm/xModel-Ext/commit/b61fbaff6ce3ce3a485fc218a00b12d734eade60) 只提供机制研究和调度参考，不是已准入训练输入。运行时必须现场核定队列状态，A100 任务编号不得误作硬件型号。
- [Domain Elements R14.1](https://github.com/kaicreator-mm/domain-elements/tree/56d4586f0138cd0371809190dddf1bbca05c08e3/docs/r14) 的实现为 56fd42b0203c93d3543e8453c462e7eb2dfd6a79，采用报告仍是 PENDING_EXTERNAL。F01 负责真实消费者验证，不以该库自己的测试代替 Tally 采用。

## 设计审查结论

现有 CPU 通道无物理卡互斥能力，C01 与 I01 分别建立故障反例和真实证据。R10 受控回放仍依赖完整授权输入，E01 保留可重算与可查阅两种不同结果。R14.1 的意图只形成待确认提议，F01 禁止对话直接触发执行。采取单 Host 接线写者 G01；Z01 统一写台账。计划按以上边界交付到 L3，未签发独立设计审批、执行 Claim、真机通过或发布资格。
