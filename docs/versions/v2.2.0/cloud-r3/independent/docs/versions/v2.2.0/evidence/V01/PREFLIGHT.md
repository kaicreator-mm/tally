# V01 · 三组对照与安装证据预检草案

2026-12-22 UTC+8 · [#726](https://github.com/kaicreator-mm/tally/issues/726) · [F1](https://github.com/kaicreator-mm/tally/blob/ea335d2356a91fa7bda2e9436beb4e14397535c8/docs/versions/v2.2.0/teams-l3/prompts/V01.md) · [R1](https://github.com/kaicreator-mm/tally/blob/ea335d2356a91fa7bda2e9436beb4e14397535c8/docs/versions/v2.2.0/HARNESS_R1.md)

**正式验证 NOT_RUN。** 本次只验证独立检查工具。#726 回读时仍为 planned，没有 Claim。预登记记录、时间戳、独立授权、实验副本及 Windows / Linux 正式安装回执尚未提供。没有启动 Builder、调用模型或执行外部写入。三组正式分母未锁定，首版通过率、成本、时间和提效均未知。

## 使用方式

在独立目录使用 Node 24。入口只读本地 JSON，结果输出至标准输出。以受控协议提交及对应工具版本为准。

```sh
node tests/v220/acceptance/v01.mjs register plan.json
node tests/v220/acceptance/v01.mjs check observations.json "$REGISTERED_PIN"
node --test tests/v220/nodes/V01/controls.test.mjs
```

1. 实验前由独立方确认完整计划，运行 register。将摘要、工具提交、计划原文及早于首次尝试的独立时间证明封存。摘要采用 Node 对协议和计划执行 JSON.stringify 后的 UTF-8 字节，键的次序也受约束。第二条命令从封存记录取得摘要，禁止用本次观察重新计算替代。
2. plan 按 [公开合成用例](../../../../../tests/v220/nodes/V01/controls.test.mjs) 的结构提供受验 sha、tree、F1+R1、独立验证者、三组操作者、相同 Agent 与模型版本、工具、权限、资源、预算、币种、停止规则、允许差异和预先选定的最少配对数。tasks 的每个 id 唯一，material、criteria 各指原始素材和判据摘要，checks 必须非空。所有摘要为小写十六进制 SHA-256，Git 对象采用仓库的 40 位 ID。正式登记前需用仓库事实及完整义务表复核，不能以测试数组代替真实任务。
3. observations.json 包含 plan、rows、products、records。每项任务必须保留 human、direct、tally 三组原始结果。独立副本、运行、尝试记录不可跨组复用。history 按顺序记录不可变尝试回执，末项为 raw。包括失败、干预和修正。decision 描述哪条工程事实导致了哪项选择或没有改变。人工组不填写 Agent，另两组使用相同版本。独立核实过程隔离与源材料，不能仅凭不同的字符串判定隔离。
4. first 是干预前首次可观察输出，submitted 是首次送验，final 是最终独立结果。送验与最终评价分别绑定提交与树。首版不可见时填 NOT_OBSERVABLE。分别保留拒答、截断、无模型、未跑及未知，不能从最终结果倒推首版。统计以完整计划为分母，包括失败的所有投入。时间单位毫秒，costMicros 为币种百万分之一，未知值填 null。缺一项投入时合计为 null，已知小计单列。只在三组均最终通过时列出共同配对。即使计数充足也仅描述数据，不自动断言因果或收益。
5. products 分 linux 和 win32 两个平台清单摘要。每个平台独立验证 J01–08、AC01–10、17 个 [旧意图与效果](../../../../../tests/v220/acceptance/intents.mjs)、五档宽度、键盘焦点、双语、弱动效、无权、离线、DM0 回退、DM1 评价、首次安装和回退。每个 records 项提供平台、制品、身份、合同、环境、运行、覆盖项、原始记录、前后读数摘要和测试计数。只用真实安装入口。DM1 样本不足时验证退回与独立裁决，不可宣称 DM1 胜出。

校验通过仅说明已提供数据的结构与引用一致。完整对照可以包含真实失败。工具不认证人员、不验证外部系统、不代签履历，也不能发现未被提交且没有受信目录的失败。须由独立复核方比较原始尝试清单、环境与真实结果。原始受限材料留在独立环境。

## 实测

在临时树复制 #775 对应的原调度脚本，使用隔离子环境及 Node 24.24.0。先运行缺少实现的反例，入口缺失报告 ERR_MODULE_NOT_FOUND。实现后，V01 原调度命令发现 10、通过 10、失败 0、跳过 0、退出 0。包括首版失败后修正、丢失样本、同一尝试跨组复用、换操作者、判据变更、未知成本与平台材料缺失。仅有合成工具测试，没有实际效果试验结果。
