# Tally v2.2.0 R10 · Business Domain Package 扩展架构

[R10.9 研究与翻译领域包、跨项目协作及 R10.8 增量验收](RESEARCH.md)

[R10.8 模型工程领域包与 R10.7 增量审核](MODEL.md) · [Windows 本地验证](MODEL_LOCAL_VALIDATION.md)

[R10.7 数据工程领域包与验证](DATA.md)

[R10.5 通用工程与 R10.6 软件迁移](GENERAL_SOFTWARE.md)

[R10.1–R10.4 实施与验证记录](FOUNDATION.md) · [Windows 本地联合验证](LOCAL_VALIDATION.md) · [验证经验](EXPERIENCE.md) · 以下为原始设计基线，当前状态以实施记录为准。

[版本 #670](https://github.com/kaicreator-mm/tally/issues/670) · [任务 #783](https://github.com/kaicreator-mm/tally/issues/783) · [草稿 #784](https://github.com/kaicreator-mm/tally/pull/784) · ADS 4.18.0

**方案已选定，详细设计送审。** 本轮只交付架构、合同设计、实施分解和离线验证。未注册新包、迁移运行时、派发训练或改变合并与发布资格。

| 阅读顺序 | 作用 |
|---|---|
| [来源与能力审查](AUDIT.md) | 固定上游事实、可复用能力和阻塞 |
| [L2 架构与接口](L2.md) | 包组合、持久化、权限、执行、验收和回退 |
| [L3 实施卡](L3.md) | 每项写入范围、输入输出、正反例与证据 |
| [任务 DAG](DAG.md) · [机器清单](tasks.json) | 依赖、分批实施和退出条件 |
| [现有预览](ext/README.md) | 保留 54 张知识卡、30 个模板、7 个专业入口和原始反例 |

## 产品决策

沿用需求 → 方案 → 执行 → 验证 → 成果。Core 管理项目、版本、权限、任务、资源、效果与证据。业务判断和专业交互由平级包提供。一个项目版本选一个主类型，可叠加多个包。Engineering 默认启用，不要求专业包继承其实现。每个包可提供多个类型。项目间只建立依赖，成果消费固定到已验收版本。部署与运维另建项目。

| 首批项目 | 必需包（另含常驻 Engineering） | 从需求到成果的最小验收路径 |
|---|---|---|
| engineering.general | 无 | 目标和边界 → 两个方案取舍 → 分任务执行并恢复 → 独立核对验收项 → 报告和里程碑 |
| software.development | Software | 回放已有 PRD 至 QA、八次精确派发、软件交付和后续运维引用 |
| data.dataset | Data，可选 Translation | 中缅场景覆盖 → 教师生成或导入 → 清洗分组 → 隔离检查 → 可重放数据快照 |
| model.finetune | Model，可选 Translation、Research | 固定基座和预算 → 绑定已验收数据 → 训练恢复 → DEV 选型及独立评测 → Adapter、模型卡和结果报告 |
| research.study | Research，可选 Model | 注册对照和停止条件 → 同预算实验 → 记录退化和反例 → 有适用边界的结论 |

首发重点为通用、数据与微调的完整建设及软件兼容。Research 和 Translation 先提供支撑上述项目的能力。现有预览的训练、压缩等类型按实际 provider 分别标为可预览、可执行或不可用。没有可用执行器时仍可编制方案。暂不引入远程插件市场、大规模集群或第二个工作台。

## 两个不同的验收节点

1. R10 设计复核检查上游固定、旧 X01–X07 全覆盖、合同边界及依赖可执行性。仅通过设计检查不能启动正式实施。
2. R10 实施验收要求六包组合、真实 Host/Web、可重放样例和隔离 CPU 小闭环。R11 接受真实数据、设备和训练的交接。正式发布前必须用真实候选回验并分别完成 M01、V01、Z01。独立研究的 1.8B 能否追平 7B 不作为平台正确性的判据。

## 离线复核

在本目录使用 Node 24，无需凭据、GPU、网络或安装依赖。

```sh
node --test ext/verify.test.mjs design.test.mjs
```

任务清单为依赖事实源，L3 逐条补充执行合同。变更时同步检查摘要图、旧任务映射与验收边界。设计稿不修改原生 Issue 状态。
