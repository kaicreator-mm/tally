# Tally v2.2.0 · 工程质量验收补充 R1

2026-12-21 · [版本 #670](https://github.com/kaicreator-mm/tally/issues/670) · [核查与实验](https://github.com/kaicreator-mm/tally/blob/36f514c0db8ab3c71f161b9ebcb6f00e6c0407d8/docs/versions/v2.2.0/HARNESS_DAG_REVIEW.md) · [F1 原始设计](https://github.com/kaicreator-mm/tally/blob/36f514c0db8ab3c71f161b9ebcb6f00e6c0407d8/docs/versions/v2.2.0/teams-l3/FREEZE.md)

## 适用边界

按 Owner 本轮要求补齐三项验收并由当前云端执行者接续开发。R1 与 F1 任务卡一并读取，新增正反例与取证要求只加强核验。保留原始 Issue 身份、输入合同、API、写集、CI、分母、责任与直接依赖。原生图仍为 48 项、120 条边。若与 F1 存在无法同时满足的接口或职责冲突，记录受影响路径，单独修订。未批准合并、发布、部署或替代独审。

核查时已有 #729–#743 共 15 个草案候选。B03、H08 用既有模块做消费侧回归，不改原有 Claim 和候选。#697 H09 由本地领取，未交接前保持独占。云端仅在无其他领取的可用任务上开始，独立记录当前身份和前置证据。按 [准入修订](https://github.com/kaicreator-mm/tally/issues/670#issuecomment-7884794117) 交接待审候选。原生 SDK、操作系统实机以及独立验证缺口逐项留证，不能用仅源码通过替代。

## 运行与取证

1. 计划从受信项目事实、版本化判据和有效反例生成。传给 Agent 的内容只包含可见义务及引用。具体证据、允许范围与候选摘要由宿主持有。引用材料本身无授予权限的能力。
2. 派发前从当前计划重新推导并核对实际输入。计划、输入和证据通过完整任务键、请求与尝试关联。首次可观察输出发生在干预前，送验与最终候选绑定提交和树。只存获准的脱敏结果或引用，不采集模型内部推理。
3. 新候选与旧失败保持关联。未发现用例、环境未就绪、证据缺失与真实失败分流。只有可复验的新事实可触发针对性修正。效果不明先查原操作，禁止重复写入。
4. 以原任务全集为分母分列首版、首次送验和最终独立通过。缺观察单独报告，严禁补值。报告各组失败、回归、后续改动范围、交付与恢复窗口、全部投入。任何关键旅程失败均原样披露。

## 按任务追加到执行提示词的内容

### [B04 #694](https://github.com/kaicreator-mm/tally/issues/694) · 决策进入任务

先读 [F1 B04 卡](https://github.com/kaicreator-mm/tally/blob/36f514c0db8ab3c71f161b9ebcb6f00e6c0407d8/docs/versions/v2.2.0/teams-l3/prompts/B04.md)。由受信事实和 B01、B02 的结果形成可执行步骤。绑定判据、依据版本、排除项、可选方案、必检、写集、执行档位和真实产物。仅产物消费产生边。没有可行方案时返回问题，不向 Agent 派发。

验证时应满足以下条件。用 B01 导出判据和 B02 真实结果，只改变只读触发写入的事实。触发后必须排除候选。修改展示名不能改变判断。删除适用限制或沿用旧摘要应被识别。

随原任务提交可复跑的输入、实际读数、判定和缺口。在原任务写集内完成，禁止修改上游判据。

### [B08 #707](https://github.com/kaicreator-mm/tally/issues/707) · 计划保真

先读 [F1 B08 卡](https://github.com/kaicreator-mm/tally/blob/36f514c0db8ab3c71f161b9ebcb6f00e6c0407d8/docs/versions/v2.2.0/teams-l3/prompts/B08.md)。每个被采用节点继承 B04 的事实与义务引用并绑定阶段、目标和基线。只有与本节点有关的证据进入上下文。

验证时应满足以下条件。插入无关文案改动不增加持久化设计。缺必检、伪造引用、无理由跳过均不得进入下一步。

随原任务提交可复跑的输入、实际读数、判定和缺口。在原任务写集内完成，禁止修改上游判据。

### [H10 #716](https://github.com/kaicreator-mm/tally/issues/716) · 派发前复核

先读 [F1 H10 卡](https://github.com/kaicreator-mm/tally/blob/36f514c0db8ab3c71f161b9ebcb6f00e6c0407d8/docs/versions/v2.2.0/teams-l3/prompts/H10.md)。从当前权威数据重算限制并核对请求、任务、候选及摘要。重试带入原失败与新事实。

验证时应满足以下条件。丢弃禁行条件但保留计划日志时零启动。无事实增量不得盲重试。过期确认、跨任务诊断不得重用。

随原任务提交可复跑的输入、实际读数、判定和缺口。在原任务写集内完成，禁止修改上游判据。

### [E03 #709](https://github.com/kaicreator-mm/tally/issues/709) · 实际 Agent 输入

先读 [F1 E03 卡](https://github.com/kaicreator-mm/tally/blob/36f514c0db8ab3c71f161b9ebcb6f00e6c0407d8/docs/versions/v2.2.0/teams-l3/prompts/E03.md)。在 CLI 边界核对实际发送的可见任务与受信预期的作用域、事实、排除项和必检。保存输入摘要及获准产物引用，阻止泄漏私有测试。

验证时应满足以下条件。捕获受控 CLI 的实际输入，分别替换版本和删去一条禁止行为。两者都须拒绝。工具只返回最终结果时首版记为 NOT_OBSERVABLE。

随原任务提交可复跑的输入、实际读数、判定和缺口。在原任务写集内完成，禁止修改上游判据。

### [E04 #699](https://github.com/kaicreator-mm/tally/issues/699) · 对话首版

先读 [F1 E04 卡](https://github.com/kaicreator-mm/tally/blob/36f514c0db8ab3c71f161b9ebcb6f00e6c0407d8/docs/versions/v2.2.0/teams-l3/prompts/E04.md)。只在许可范围内记录可评价的第一份外显方案与摘要引用，记录修复和反馈顺序。记录模型、任务和会话区间，手工路径单列。

验证时应满足以下条件。首份方案违规后自动修复。首版不得被更正稿覆盖。拒答、截断、无模型、缺可观察输出必须分列。

随原任务提交可复跑的输入、实际读数、判定和缺口。在原任务写集内完成，禁止修改上游判据。

### [H08 #695](https://github.com/kaicreator-mm/tally/issues/695) · 归档核查

先读 [F1 H08 卡](https://github.com/kaicreator-mm/tally/blob/36f514c0db8ab3c71f161b9ebcb6f00e6c0407d8/docs/versions/v2.2.0/teams-l3/prompts/H08.md)。沿用现有 context 和 artifacts，按请求、尝试、顺序和摘要串联外显首版、拦截、送验和最终回执。此项核查已有能力，生产调用归 H10 与 E03。

验证时应满足以下条件。重开、并发写和重复序号后仍可还原先后关系。缺首版保持不可观察。不能通过日志次序或第一笔 Git 提交猜测。

随原任务提交可复跑的输入、实际读数、判定和缺口。在后继任务复测，若出现缺陷回原责任项。

### [E02 #710](https://github.com/kaicreator-mm/tally/issues/710) · 候选独立性

先读 [F1 E02 卡](https://github.com/kaicreator-mm/tally/blob/36f514c0db8ab3c71f161b9ebcb6f00e6c0407d8/docs/versions/v2.2.0/teams-l3/prompts/E02.md)。按确切提交和树保留第一个送验候选与最终候选的独立报告。多个报告按事件顺序追加。

验证时应满足以下条件。换候选不得继承结论，重试通过不得覆盖首次拒绝，隐藏用例不得出现在执行上下文。

随原任务提交可复跑的输入、实际读数、判定和缺口。在原任务写集内完成，禁止修改上游判据。

### [B03 #688](https://github.com/kaicreator-mm/tally/issues/688) · 故障分类核查

先读 [F1 B03 卡](https://github.com/kaicreator-mm/tally/blob/36f514c0db8ab3c71f161b9ebcb6f00e6c0407d8/docs/versions/v2.2.0/teams-l3/prompts/B03.md)。复用 classifyEvidence 的每条矩阵记录。各类故障可并存，缺证与零用例均不能伪造产品缺陷。W08/W09 的处置由 D01 和 B04 消费。

验证时应满足以下条件。同一必检分别注入零发现、无报告、环境不可用、真实失败。明确修验证路径、补证、修环境、复现产品错误四种动作。

随原任务提交可复跑的输入、实际读数、判定和缺口。在后继任务复测，若出现缺陷回原责任项。

### [D01 #712](https://github.com/kaicreator-mm/tally/issues/712) · 可证伪的诊断

先读 [F1 D01 卡](https://github.com/kaicreator-mm/tally/blob/36f514c0db8ab3c71f161b9ebcb6f00e6c0407d8/docs/versions/v2.2.0/teams-l3/prompts/D01.md)。保留原观察、候选、环境、最小复现、竞争解释和排除证据。若不能定位，输出未知和下一探针。

验证时应满足以下条件。J06 写入第 601 行。用授权读取与写入顺序区分陈旧授权缓存和先写后查，缺顺序信息不得臆断。修复后新候选全量重验适用必检。

随原任务提交可复跑的输入、实际读数、判定和缺口。在原任务写集内完成，禁止修改上游判据。

### [I01 #724](https://github.com/kaicreator-mm/tally/issues/724) · 真实接线

先读 [F1 I01 卡](https://github.com/kaicreator-mm/tally/blob/36f514c0db8ab3c71f161b9ebcb6f00e6c0407d8/docs/versions/v2.2.0/teams-l3/prompts/I01.md)。从受控入口绑定 B04、B08、H10、E03、H08、D01。不能用预写日志或演示数据生成通过记录。

验证时应满足以下条件。删除输入限制但保留正确的界面说明。确认由执行边界拒绝，不能仅比较展示文本。

随原任务提交可复跑的输入、实际读数、判定和缺口。在原任务写集内完成，禁止修改上游判据。

### [I02 #723](https://github.com/kaicreator-mm/tally/issues/723) · 跨流程联测

先读 [F1 I02 卡](https://github.com/kaicreator-mm/tally/blob/36f514c0db8ab3c71f161b9ebcb6f00e6c0407d8/docs/versions/v2.2.0/teams-l3/prompts/I02.md)。在既有八条旅程内补核 AC03、AC04。J02 与 J06 比较实际输入、外部行为、失败和再次尝试，J04 复核传播范围，J07 查实际制品。

验证时应满足以下条件。命中相关事实改变方案，无关事实保持选择。旧候选失效，零发现不退代码，真失败附上探针。仅有单测或自报记录时标 NOT_RUN。

随原任务提交可复跑的输入、实际读数、判定和缺口。在原任务写集内完成，禁止修改上游判据。

### [V01 #726](https://github.com/kaicreator-mm/tally/issues/726) · 独立效果对照

先读 [F1 V01 卡](https://github.com/kaicreator-mm/tally/blob/36f514c0db8ab3c71f161b9ebcb6f00e6c0407d8/docs/versions/v2.2.0/teams-l3/prompts/V01.md)。事前登记人工、同 Agent 直接执行、同 Agent 加 Tally 三组的全集、预算、权限、素材、停止规则、验收者和允许差异。独立副本，隐藏材料隔离。

验证时应满足以下条件。向首版注入错误并在送验前修正。首版失败，首次送验可通过。统计三版通过数、缺失、回归、耗时、成本、人工介入、错误放行与返工。缺失不删分母，样本不足不能宣称收益。

随原任务提交可复跑的输入、实际读数、判定和缺口。由独立主体执行，保留拒绝和失败样本。

### [Z01 #728](https://github.com/kaicreator-mm/tally/issues/728) · 复核交付

先读 [F1 Z01 卡](https://github.com/kaicreator-mm/tally/blob/36f514c0db8ab3c71f161b9ebcb6f00e6c0407d8/docs/versions/v2.2.0/teams-l3/prompts/Z01.md)。逐任务核实所用规则修订、PR、CI、独审与适用证据，分列工程质量与模型首版质量。

验证时应满足以下条件。必检未跑、原始证据被覆盖、未授权操作、丢失负样本都必须披露。发布资格与实际发布分开。

随原任务提交可复跑的输入、实际读数、判定和缺口。由独立主体执行，保留拒绝和失败样本。

## 修订审核

- 结构自检通过。逐项映射 13 张原卡。B04、B08、H10 和 E03 负责执行前后的对照，E04、H08、E02、V01 对应分阶段质量，B03、D01 对应诊断。I01 接线，I02 复验，Z01 核对全链。H08 与 B03 无追溯性改写。
- 影响审查保留 I02 原有旅程及验收归属，在 J02/J06 内联查 AC03、AC04。诊断回退不新增反向边。旧 F1 导出和校验工具仍只证明原包完整性。
- 以上是设计自检。实际产品结果由各候选验证，独立审核和真实效果实验未完成。
