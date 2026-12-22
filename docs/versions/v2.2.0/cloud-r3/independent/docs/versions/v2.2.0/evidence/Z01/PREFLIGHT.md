# Z01 · 关闭与发布资格分项预检草案

2026-12-22 UTC+8 · [#728](https://github.com/kaicreator-mm/tally/issues/728) · [F1](https://github.com/kaicreator-mm/tally/blob/ea335d2356a91fa7bda2e9436beb4e14397535c8/docs/versions/v2.2.0/teams-l3/prompts/Z01.md) · [R1](https://github.com/kaicreator-mm/tally/blob/ea335d2356a91fa7bda2e9436beb4e14397535c8/docs/versions/v2.2.0/HARNESS_R1.md) · [V01 输入](../V01/PREFLIGHT.md)

## 版本关闭预检

**HOLD。** 回读 #681–#728 的 48 个显式任务，无一处于 done。#726 和 #728 回读时为 planned。将读取的任务 ID、名称代号与状态组成部分索引，调用 closure，退出 2、received 48、complete false、closure NOT_ISSUED。部分索引没有提交原生边与审查证明，工具不会从计划自动补入。该读数仅证明当前材料不足，不能据此断言远端缺少全部原生边。

独立回读 #729–#775 的 47 个开放草案时，目标均为 version/v2.2.0，46 次头提交状态成功。此快照包括附加修复 #775。#758 在 c592dfd2dd5614ecbf8cc96e833d76186a0d4f32 的 [流水线 1135](https://ci.kaicreator.com/repos/12/pipeline/1135/1) 失败。后续重跑结果须按当前 head 更新，保留首败。以上是检查时间点的记录。尚未核实所有合并路径、独立审查、历史失败处置和 120 条原生双向关系。

## 发布资格预检

**HOLD，未发布，目标读回 NOT_RUN。** V01 没有可采信的独立安装与三组实测报告。原生隔离、真实切换与回退、正式预发布和受控交付需各自取证。未执行批准、合并、部署或发布行为。

## 调用与证据约定

```sh
node tests/v220/nodes/Z01/audit.mjs closure index.json
node tests/v220/nodes/Z01/audit.mjs release evidence.json "$REGISTERED_PIN" "$VERIFIED_INDEX_PIN"
node --test tests/v220/nodes/Z01/audit.test.mjs
```

- index 按 [合成用例](../../../../../tests/v220/nodes/Z01/audit.test.mjs) 填写。核对仓库、版本分支集成 SHA 与树、ADS 修订、SDK、原生分页回执、集成谱系、经验记录、未处置问题和 48 项任务。每项包括 GitHub ID、Issue 编号、blockedBy 与 blocking 全分页编号、状态、PR、候选及树、合并及可达性回执、Owner 许可引用、操作者与独审人、审查对象、原始计数和精确 Woodpecker 状态。版本交接时包括 Z01 自身的外部复核。此工具不会将自己的准备草案标记完成。
- [冻结输入](../../../../../tests/v220/nodes/Z01/frozen.mjs) 从 F1 TASK_DAG.json 和 #680 的 ISSUES.json 提取，规定期望的任务身份与拓扑。真实原生两端关系、完整页、CI 日志、未解决项、关联修复和合并可达性由独立方重新读取。附加修复须回指所属任务并保留各次审查、CI 和集成变更记录。当前工具每项验一个最终 PR，其余补丁的完整谱系由独立方查原始凭证。
- 第一条命令返回 index 摘要。独立方核查通过后在外部固定，作为 VERIFIED_INDEX_PIN。evidence.json 包含 index、V01 原始输入 v01、独立复核 independentReview 与 gates。复核记录绑定索引、V01 证据摘要、复核者及原始记录。每项门槛绑定实际 SHA、树、V01 证据和原始回执。只处理公开的脱敏凭证引用。禁止放入隐测内容、原始密钥和受限材料。
- 返回 complete 仅为输入一致性。通过仍需独立决定。实际批准、发布及目标读回须分别核实，不由脚本执行。闭合检查缺项退出 2，输入或调用异常非零退出，任何未完成条件均不得升级。

## 工具实测

Node 24.24.0 隔离临时树通过原调度检查。Z01 发现 6、通过 6、失败 0、跳过 0、退出 0。覆盖错误提交、错边、漏页、重复凭证、未合并、缺授权、自审、覆盖负例和未知门槛。V01 与 Z01 合计 16/16，仅为工具测试。尚无正式关闭决议或发布资格签字。
