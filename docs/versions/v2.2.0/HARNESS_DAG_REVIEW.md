# Tally v2.2.0 · Task DAG 与软件工程 Harness 目标核查

2026-12-21 · [#670](https://github.com/kaicreator-mm/tally/issues/670) · [规划草案 #680](https://github.com/kaicreator-mm/tally/pull/680) · 设计核查与模块实验。下述修改均为建议，未变更 F1 或现有任务。

**结论为部分符合。** 开发 Tally 的 48 个 Task 已覆盖从依据、判断、执行到独立验收的各环节。按当前任务逐项通过，仍可能出现两种情况。其一，正确的工程判断只出现在说明里，Agent 执行时没有收到。其二，首版有错，经拦截和修复后第一个送验版本才正确。现有任务无法稳定区分这两种情况对质量的影响。建议先加强现有任务的验证，保留拓扑。

## 核查范围与结果

依据 [R5 §4](https://github.com/kaicreator-mm/tally/blob/d46da4c313334396475e1dd1ecd91435175c448e/docs/versions/v2.2.0/PRODUCT_L1_R5_VIBE_CODING.md)、[审批记录](https://github.com/kaicreator-mm/tally/issues/670#issuecomment-7815635779)、[F1 引用范围](https://github.com/kaicreator-mm/tally/blob/f0b8376192166b175d0201e43e65bbc1f5525b62/docs/versions/v2.2.0/teams-l3/FREEZE.md)、[专业工作流](https://github.com/kaicreator-mm/tally/blob/9d879910a36e52552048ac242f3e757fd932f544/docs/versions/v2.2.0/L2_ENGINEERING_WORKFLOWS.md)、[知识转化](https://github.com/kaicreator-mm/tally/blob/9d879910a36e52552048ac242f3e757fd932f544/docs/versions/v2.2.0/L2_KNOWLEDGE_CONVERSION.md) 和 [工程质量目标](https://github.com/kaicreator-mm/tally/blob/f0b8376192166b175d0201e43e65bbc1f5525b62/docs/versions/v2.2.0/ENGINEERING_HARNESS.md)。区分 R5 已批准的首次送验候选评价和新增的模型首版观察建议。

| 检查项 | 结果 | 证据与边界 |
|---|---|---|
| [静态图](https://github.com/kaicreator-mm/tally/blob/f0b8376192166b175d0201e43e65bbc1f5525b62/docs/versions/v2.2.0/teams-l3/TASK_DAG.json) 与实施包 | PASS | 48 个节点、120 条直接依赖、20 层。A01 唯一根，全部任务汇入 Z01。plan.mjs --check、--self-test、verify-pack.mjs 与 SHA256SUMS 通过，拒绝 11 组错误计划，96 份文件摘要一致 |
| [Issue 映射](https://github.com/kaicreator-mm/tally/blob/f0b8376192166b175d0201e43e65bbc1f5525b62/docs/versions/v2.2.0/teams-l3/ISSUES.json) 与 GitHub 实际关系 | PASS | #681–#728 的编号、数据库 ID、任务 ID 和规范化正文摘要均匹配。逐一读取每个 Issue 的 blocking 及 blocked_by，转为前置 → 后继再比对。双方各 120 条，缺失、多余、重复、不对称各 0 |
| [任务与验收映射](https://github.com/kaicreator-mm/tally/blob/f0b8376192166b175d0201e43e65bbc1f5525b62/docs/versions/v2.2.0/teams-l3/TRACE.md) | 部分符合 | 20 个专业工作流与 10 组产品条件均有责任分配。下列三个关键行为缺少能在错误实现下失败的联测或分项观察 |
| 实际质量提升 | NOT_RUN | 本次未执行安装版、真实模型配对或生产观察。检查时 15 项待审，H09 实施中，32 项计划中。待审和图校验均不计入独立验收 |

## 工程能力沿任务传递到哪里

- K01、K02 提供来源和反例。B01 形成行为判据，B02 比较候选，B03 核实验证证据。这三项都是 B04 的直接前置。B04 经 B07 到 B08 形成流程计划，经 E01 到 E03 接入受控执行。H10 同时依赖 B08、E03、H08 等，具备核对实际请求和尝试的条件。
- E02、D01、B07 分别负责独立验证、缺陷退回和变更影响。B06、D02 覆盖制品、发布与恢复。B05 只在核准范围内评价经验与可选检查排序。I01、I02、M01、V01、Z01 依次负责真实接线、跨流程回归、切换、安装验收与交接。
- 上述依赖规定开发顺序。用户项目中失败后回到责任任务、修订后重验属于运行时行为，见 [L3 §4–9](https://github.com/kaicreator-mm/tally/blob/f0b8376192166b175d0201e43e65bbc1f5525b62/docs/versions/v2.2.0/teams-l3/L3.md)。无需在 48 个 Task 之间添加反向边，也无需为每条知识建立硬依赖。

## 三个优先修订点

### P1 · 工程判断是否真正改变 Agent 的动作

L2 要求交接触发事实、适用依据、反例和检查方法。[B04 #694](https://github.com/kaicreator-mm/tally/issues/694) 已检查拆分理由，[H10 #716](https://github.com/kaicreator-mm/tally/issues/716) 检查派发及关联身份，[E03 #709](https://github.com/kaicreator-mm/tally/issues/709) 检查 CLI 退出与实际差异。各自验收仍可能漏掉「计划正确，但交给 Agent 的输入丢了约束」。AC03、AC04 已分配给 I01、V01、Z01，I02 的显式映射未列这两项。

**建议在 B04 开始时就固定一组对照。** 同一订单导出目标、相同可选方案，仅改变一个有独立依据的事实，即某方案的只读调用是否会写入。原先可比较的方案在触发写入时必须被排除。更换无关的展示名称不能影响该判断。B04、B08 保留事实出处和适用版本、排除理由、允许动作、独立必检引用。H10、E03 将其与实际发送的可见任务输入关联，独立验证的隐藏用例仍隔离。

[I02 #723](https://github.com/kaicreator-mm/tally/issues/723) 经真实入口验证从判据、决策到执行和树差异的对应关系。故意移除实际输入中的限制，或替换成旧版本依据，即使日志仍写着正确理由也应检出。只改文案且无行为改变时，不应强迫用户回答快照问题。

### P1 · 区分首版质量、送验质量和最终质量

[V01 #726](https://github.com/kaicreator-mm/tally/issues/726) 已要求人工、同一 Agent 直接执行、Tally 配合同一 Agent 三组对照，记录工程证据对决定的影响、首次和最终通过、回归、返工与耗时。R5 的首次指标以送验候选为准。[H08 的归档](https://github.com/kaicreator-mm/tally/blob/f160f6f174c4f4dd0669728a93c8efef3d2d42d6/apps/tally-host/src/attempts/service.ts) 支持分次保存上下文、日志和产物，通用归档本身不能证明某版内容产生于修复之前。

**建议在 E03、E04 接线前确定可观察范围。** 按真实发生顺序分别关联模型首次可评价的外显方案或代码、E02 首个送验候选、最终交付候选。用请求、尝试、候选摘要和独立回执关联，保留拦截、反馈和修复发生点。只保留获准的脱敏产物或引用，禁止采集模型内部推理。CLI 不暴露修复前内容时标为不可观察，不从首个 Git 提交反推。对照中注入一次首版错误、送验前修正，期望首版失败、首次送验通过，收益归入纠错。

V01 在试验前固定全集、预算、工具权限、停止条件和独立判据。分列缺失、拒答、未完成和负收益，保留原分母。对整项工程还要核对 J04 的受影响重验、J06 的验收、J07 的授权及恢复。缺生产观察窗口时保留未知。样本不足只报告观察。

### P1 · 失败能否转化为下一次修复的依据

L2 的 W08、W09 要求最小复现和能排除竞争解释的探针。[B03 #688](https://github.com/kaicreator-mm/tally/issues/688) 重点判读证据与规划重验，[D01 #712](https://github.com/kaicreator-mm/tally/issues/712) 在 J06 中已有失败退回 D2 和新候选复验。仅凭退回对象正确，仍不能证明判断了根因。

**建议用 J06 核查三条分支。** 零用例先修测试发现。缺证先补原始观察。撤权后仍写第 601 行时，固定候选、输入和环境，区分旧授权缓存与写入发生在授权检查之前。用带顺序的授权读取和实际写入记录排除一种解释，证据不足时保留未知。B03、D01 将复现、排除依据和仍未解决的问题交回责任任务。B04、H10 在下一次尝试中使用这些信息，保留首次失败，无新信息时停止盲目重试。只有新候选通过适用必检后才重新请求验收。

## 本次模块实验

在 [#743 累计候选](https://github.com/kaicreator-mm/tally/commit/f160f6f174c4f4dd0669728a93c8efef3d2d42d6) 的隔离源码副本，以 Linux Node 24.24.0 运行下列脚本，退出 0。输入为 [B02 夹具](https://github.com/kaicreator-mm/tally/blob/f160f6f174c4f4dd0669728a93c8efef3d2d42d6/tests/v220/nodes/B02/fixtures.mjs) 和 [B03 夹具](https://github.com/kaicreator-mm/tally/blob/f160f6f174c4f4dd0669728a93c8efef3d2d42d6/tests/v220/nodes/B03/fixtures.mjs)。构造的事实用于验证判定函数，尚未验证宿主能从真实项目取得这些事实。

| 只改变的条件 | 观察结果 |
|---|---|
| 只读操作是否会写入 | false 时保留候选并比较。true 时以 READ_TRIGGERS_WRITE 排除该方案，仅剩原方案 |
| 同一验收义务的原始证据 | 完整通过、零用例、真实失败、缺报告分别返回 PASS、NO_TESTS、FAIL、MISSING。后三种均不放行，只有真实失败产生两项失败记录 |

在受验源码根目录用 `node --input-type=module` 从标准输入执行以下代码。

```js
import assert from "node:assert/strict"
import {KEEP,LOCAL,ready,compare} from './tests/v220/nodes/B02/fixtures.mjs'
import {required,passing,failed,load,ok} from './tests/v220/nodes/B03/fixtures.mjs'
const c=await ready()
for (const f of [false,true]){
  const d=await compare(c,{options:[KEEP,{...LOCAL,readOnlyTriggersWrite:f}]})
  const o=d.options.find(o=>o.id==='local')
  console.log('B02',f,d.status,o.standing,o.excluded?.because)
  assert.equal(o.standing,f?'EXCLUDED':'CANDIDATE')
  if(f)assert.equal(o.excluded.because,'READ_TRIGGERS_WRITE')
}
const {classifyEvidence}=await load()
for(const variant of ['PASS','NO_TESTS','FAIL','MISSING']){
  const obs=passing()
  if(variant==='NO_TESTS')obs.held[0].tests={found:0,ok:0,failed:0,skipped:0}
  if(variant==='FAIL')obs.held[0]=failed('rec-1','export.snapshot',['rows','single-file'])
  if(variant==='MISSING')obs.held.shift()
  const v=ok(classifyEvidence(required(),obs))
  console.log('B03',variant,v.outcome,v.blocking.states,v.failures.length)
  assert.equal(v.outcome,variant==='PASS'?'PASS':'NOT_PASSED')
  assert.equal(v.matrix[0].state,variant)
  assert.equal(v.failures.length,variant==='FAIL'?2:0)
}
```

## 处置建议

优先在 [B04](https://github.com/kaicreator-mm/tally/blob/f0b8376192166b175d0201e43e65bbc1f5525b62/docs/versions/v2.2.0/teams-l3/prompts/B04.md) 评估第一组对照，联查 H08、B03 待审实现能否承载所需证据。再将两组异常场景纳入 [I02](https://github.com/kaicreator-mm/tally/blob/f0b8376192166b175d0201e43e65bbc1f5525b62/docs/versions/v2.2.0/teams-l3/prompts/I02.md) 的联合验证设计，由 [V01](https://github.com/kaicreator-mm/tally/blob/f0b8376192166b175d0201e43e65bbc1f5525b62/docs/versions/v2.2.0/teams-l3/prompts/V01.md) 独立做质量对照。先查能否复用已冻结接口。若需变更合同、写集、正式验收或依赖，按 F1 审核对开放 PR 和 Claim 的影响后另行修订。本次没有改变派发、验收或发布资格。
