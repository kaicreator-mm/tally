# R10 · Tally 内置扩展领域包 0.1.0

[新版架构与任务索引](../README.md) · 本目录保留初版内容和离线预览。

[主记录 #783](https://github.com/kaicreator-mm/tally/issues/783) · [R9.1 #782](https://github.com/kaicreator-mm/tally/pull/782) · [专业问题与反例](practice.md) · [接入 DAG 和 L3](integration.md)

用户已要求推进领域包建设。本目录交付可机读的知识与工作流、只读编写预览及负例验证。它们用于 Tally 创建项目后的上下文选择，当前是候选内容，未注册到产品。预览不持有 Host 端口，不调度、不写项目、不授权执行。专业方法继承 [Software 知识架构](../../../v2.1.2/software-engineering-knowledge/systematic-knowledge-architecture.md) 的问题、输入、方法、反例、证据和来源结构。引用库是查证入口，卡片为综合建议，不能升级成权威规则。

| 文件 | 专业范围 | 独立入口 |
|---|---|---|
| [data.json](data.json) | D01–D12 数据建模至版本交付 | data.dataset |
| [model.json](model.json) | M01–M20 基模、训练、适配、压缩、评测与维护 | model.train、model.finetune、model.evaluate、model.compress |
| [research.json](research.json) | R01–R12 问题、方法、实验、综述和结论 | research.study、research.review |
| [translation.json](translation.json) | T01–T10 场景对齐与翻译评价 | 按需附加给数据、模型和相关研究任务 |

[catalog.json](catalog.json) 维护 7 类专业入口及 30 个任务模板。steps 是基础流程，预览按显式选项生成 parents 依赖。来源表见 [sources.json](sources.json)。来源标记 design 的方法仍需补外部依据。通用训练、压缩、蒸馏仅提供工程判断，未验证设备或后端支持。每个模板的 goal 为任务目标，knowledge 定位所需事实、方法和停止条件，output 为预期成果种类。它们不等同于可执行工具或正式验收回执。

## 回放

从本目录使用 Node 24.24.0，无网络和依赖安装。

```sh
node --test verify.test.mjs
node preview.mjs '{"type":"data.dataset"}'
node preview.mjs '{"type":"model.finetune","buildData":true,"generate":true,"translation":true,"tokenizer":true}'
node preview.mjs '{"type":"research.study","modelTrial":true,"translation":true}'
node preview.mjs '{"type":"research.review"}'
```

## 创建项目与使用知识

明确选择的类型优先。LLM 只推荐已登记的类型和布尔选项。对于“做一个训练管理软件”保留 software.develop，未确定交付物时澄清。已有语料只绑定引用，需要同时建设语料才启用 buildData，generate 表示额外合成。modelTrial 表示研究中需要模型基线与实验，translation 表示需要翻译专业审核。tokenizer、distill、preference 分别表示扩词对照、蒸馏来源和偏好分支验证，必须有相应方法与设备支持。辅助流程的选择不能由关键词直接触发。

Tally 只向当前节点提供 context 所列知识及必要来源。先核对 needs 与项目事实，缺失信息按影响范围澄清；比较可行方案与 limit；将实际选项、被拒理由、证据和未决项返回 Host。引用 ID 由包名、版本和本地键组成。digest 是本次展开内容的指纹，不是事实、授权或验证证据。项目应另锁定代码与知识版本。对知识更新保留原快照，不重新解释旧结果。作者预览未实现线上知识检索。

## 本轮验证范围

verify.test.mjs 实测 24 项。10 组图遍历检查和附加负例覆盖全卡可达、固定入口兼容、跨包绑定、无软件的独立图、错误角色、同源族、评价方向与 D2 缺证据。checks.mjs 使用合成清单，摘要只验格式和绑定，真实读取与重算属于 Host。当前不主张完成 Web、正式 K02、训练、发布或 R10 终验。
