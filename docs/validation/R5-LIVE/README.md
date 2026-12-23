# R5 Live Pilot 验收证据索引

## 提交与实验顺序

1. R3 基线提交：`d8e3fb4a0ddaa16d9a0735c1681437533e65f1d0`。
2. R4 中间树：`6e857ca0551d62e616e047e7517476b83be8868b`。
3. R4 + R5 产品源码提交：`1c6aa44aa81e8624c93e4027a603316f3958ccb9`。
4. 产品源码 Git tree：`e6b5d69aeb076bb2cbfdd1c29ae57f750570bbe5`，与受验目标逐字一致。
5. 2026-12-23 完成 R4 原生与真实模型验收，以及 R5 Windows、fixture、Docker、Host 和独立 QA。
6. `../R5/R5-PILOT.json` 保留真实实验启动前的 NOT_RUN 历史：当时没有 R5 独立预算授权，供应商调用为 0。
7. 2026-12-24 在新的明确授权下只执行 R5 Pilot，随后完成 replay、export、Assess 和人工差异审查。R5-LIVE 是后续已执行的真实结果，不能改写或替代第 6 项历史。
8. 未执行 ablation、formal 或 repair，未新增任何付费模型调用。

## 证据分层

- `../R4/`：R4 原生报告、真实 A/B、受控 Host 和重放证据。
- `../R5/`：R5 原生、fixture、Docker oracle、受控 Host、重放以及启动前 NOT_RUN 记录。
- `./`：R5-LIVE 的真实供应商计划、原始脱敏 summary、Assess、失败、成本、重放及本索引。

受控 fixture、真实供应商、真实 Git/Docker 和浏览器 Host 结果分别保存，不混合统计。

## 真实质量退化结论

R5-LIVE 仅执行一次冻结 Pilot，共 24 条轨迹、46 次真实请求和 44 个唯一验证 run，`REPLAY_OK live 44`。

- Direct A 最终独立验收 8/12（66.67%），Workflow F 为 3/12（25.00%）。
- F−A 为 −41.67 个百分点；F 独赢 1，A 独赢 6，双方通过 2，双方失败 3。
- F 有 13 次 INVALID_PROPOSAL。六个 A 独赢案例由 F 连续结构/范围校验失败、没有形成候选源码所主导。
- 按“前一次是格式错误或开发验证失败才计修复”的口径，A 有 4 条修复轨迹，F 有 7 条，双方修复成功均为 0。
- 双方各有 1 条禁止项违规轨迹；没有首个隐藏验证通过后最终失败的新增回归。
- A 输入/输出 Token 为 8,071 / 1,905；F 为 80,853 / 10,915。F 的成本更高且没有观察到质量收益。
- 每个成功任务 Token：A 为 1,247，F 为 30,589.333。现金费用为 UNKNOWN，不用 Token 推算金额。

这只是两个策略家族、共享 reducer 的探索性 Pilot。结果说明本样本中的真实质量退化，不能外推为普遍结论，也不能作为扩大实验或发布的凭证。原始无效模型文本未保留，不能虚构每次结构拒绝的具体原因。

## 证据文件与 SHA-256

以下覆盖 R4、R5 和 R5-LIVE 的 21 份既有脱敏文件。本 README 不列入自身哈希，避免递归改写。

| 文件 | SHA-256 |
| --- | --- |
| [`../R4/R4-AB.json`](../R4/R4-AB.json) | `6f2c61eb365a1cfdc577bf1f2158ecdb1c1a62e66b7f3fc9fd11a1a3cf8018fa` |
| [`../R4/R4-HOST-EVIDENCE.json`](../R4/R4-HOST-EVIDENCE.json) | `60789cd19051b0c445fc5f1ef5b786b6bc238f7046b68dc14322e3842af444af` |
| [`../R4/R4-NATIVE.json`](../R4/R4-NATIVE.json) | `d89039b04aa7a26732424f00a94a8a1d850ad6fd183ea6393ea3713601decd8b` |
| [`../R4/R4-NATIVE.md`](../R4/R4-NATIVE.md) | `6dbaf4d086f4527e1351aacac7582396d1474f54750d8d5ac69c9562d12739e4` |
| [`../R4/R4-REPLAY.json`](../R4/R4-REPLAY.json) | `2c2b84499afebe70ceb50f36d6339f19ed33e93d800305b88f64455acee81200` |
| [`../R5/R5-DOCKER-PREFLIGHT.json`](../R5/R5-DOCKER-PREFLIGHT.json) | `469083f53f5be2161a5fdd832305c192111ad78b8554ecf8eb2ac7eda53c24b9` |
| [`../R5/R5-FIXTURE-ASSESS.json`](../R5/R5-FIXTURE-ASSESS.json) | `04601f2388562dd5ec585bb58b9fc306d931ffc7e7cb290340b3719f0fb8b3cc` |
| [`../R5/R5-FIXTURE-SUMMARY.json`](../R5/R5-FIXTURE-SUMMARY.json) | `7f0cab35153e2d7856603aa2530e1d497962368e8b65165a9324405014a80d2c` |
| [`../R5/R5-HOST-EVIDENCE.json`](../R5/R5-HOST-EVIDENCE.json) | `9ba5f8f82389d823b21fa2b0e774627bfcd034708d4e67463e1e028434df5f28` |
| [`../R5/R5-NATIVE.json`](../R5/R5-NATIVE.json) | `6398906f60627fd9ac492ac18919be20c5bfc0a692993517e97f6b6334947638` |
| [`../R5/R5-NATIVE.md`](../R5/R5-NATIVE.md) | `e3c1ca4acbdf1ee2d638727a67cf74569a868600329c90ffab61ffcd5912fa5d` |
| [`../R5/R5-PILOT.json`](../R5/R5-PILOT.json) | `31100edf26b106d05c44ace09d557a0febbcc47de4cf9fe36345683aab7a4cc5` |
| [`../R5/R5-REPLAY.json`](../R5/R5-REPLAY.json) | `aa238ae4937a44b7e8d6d239d188c6b0230f76c4d69c49e8e66857b485ee22a1` |
| [`./R5-LIVE-ASSESS.json`](./R5-LIVE-ASSESS.json) | `95bbca9e310f87150e7a0b2a5ec65013f742d90d5446827d426a6b1b433f6eb2` |
| [`./R5-LIVE-COST.json`](./R5-LIVE-COST.json) | `1e2aa14596389727353993e48453af722b481b9397039a73647cb9f7ed7a6a50` |
| [`./R5-LIVE-FAILURES.json`](./R5-LIVE-FAILURES.json) | `1ea6797adda9e07ba7f61c39b354a2ffce5c29150c8c4ee8e704d6b8cc4e029c` |
| [`./R5-LIVE-PILOT.json`](./R5-LIVE-PILOT.json) | `81db54c3a935801837f329845348b95d46feab4cd9cf2a40eabd420ac659e1cc` |
| [`./R5-LIVE-PILOT.md`](./R5-LIVE-PILOT.md) | `2b2ad1b37e1447e9a2374aaae3db2ec2353aab92683e9d181ba499ceab0ee6d0` |
| [`./R5-LIVE-PLAN.json`](./R5-LIVE-PLAN.json) | `ef9f1bf8be57b9dc11aabe26c20bd3cd57e31a78346a2460296d951f862202aa` |
| [`./R5-LIVE-REPLAY.json`](./R5-LIVE-REPLAY.json) | `df82c76fb9cc6854f071a673f9d61fbe28518b0064d20ff959e3adfe1a617439` |
| [`./R5-LIVE-SUMMARY.json`](./R5-LIVE-SUMMARY.json) | `ff82363be82cd4c9f8d5ff5b7af32bf2721315826f8c4403fc402c81293112ae` |

## 原 R5 验收包校验清单说明

原 R5 Candidate 包共有 18 个文件，其中 `SHA256SUMS` 实际列出 17 个校验对象；清单文件自身不在其中。本说明只补充计数事实，不改写任何历史验收文件。

## 脱敏范围与检查

提交的是验收阶段生成的脱敏副本。提交前已逐文件检查，21 个 JSON/Markdown 文件均可读取，JSON 全部可解析，未发现需要二次改写的敏感内容。

未纳入：API Key、Token、Cookie、临时账号及凭据、原始模型请求与响应、完整提示词、原始生成候选源码、实验裸仓库、数据库、运行目录、Docker 临时文件和个人绝对路径。保留 commit/tree/run、响应摘要、Token 用量、失败事实、违规和统计，便于云端复核而不暴露原始材料。

## 限制

- R5-LIVE 为探索性结果，不能证明或否定一般软件工程 Workflow 的普遍效果。
- F 的 policy→service 正常分步不计为失败修复；修复统计按实际失败后的请求计算。
- Q2/Q3 在 Host 中是开发检查子集，不能当作独立新增覆盖。
- 没有供应商账单或可靠原始单价，现金费用保持 UNKNOWN。
- 未提交、推送产品历史之外的其他工位或原始实验材料；未创建 PR、合并、发布或部署。
