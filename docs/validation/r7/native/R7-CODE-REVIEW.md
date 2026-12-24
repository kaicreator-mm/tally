# R7 独立代码复核

日期：2026-12-24
范围：R6.1 源码提交 `0865551b23be560c736daafdcf7f8cba96f80f19` 之上的 16 文件 R7 暂存增量。
结论：**PASS_WITH_LIMITATIONS**。未发现可让模型扩大权限、越过修复范围、污染盲测、复用漂移缓存或绕过 Host 可信组合根的阻断缺陷；以下非阻断限制保留。

## 1. 复核项目

- **规则与题库隔离**：受限语法只接受白名单字段和固定比较形式，AND 优先于 OR；公开标签矛盾在模型派发前拒绝。手写参考/评判与规则推导分离，不通过生成提示回读盲测答案。
- **确定性分析**：可满足性、恒真、代表行、边界对和反例选择有确定顺序及资源上限；缺失 consent 与两个布尔值区分。
- **SDK 与输出协议**：`SemanticAgentElement` 沿用 `CompactAgentElement` 和 SDK `WorkflowElement` 路径，每次 action 至多一次模型调用；严格 JSON、重复键拒绝、模块白名单及候选绑定保持有效。
- **修复范围**：RepairPlanningElement 产生目标与保留项，模型不能自行扩大范围。Host 实际三次 D1 进一步验证初始双模块、policy-only、service-only 的字节保持。
- **缓存与公平性**：单轨迹不可变快照绑定 commit、parent、tree 和文件摘要；G/H 与 G/B/H 的共享首稿、缓存和反馈路径符合设计。计时口径变化未被解释为供应商性能收益。
- **盲测与重放**：开发反馈与盲测分离，候选锁后才进行盲测；事件链、独占 run 目录、重复执行拒绝、replay-before-export 和旧树/父提交绑定有效。
- **Host 可信组合**：semantic options 只能由受信安装进程提供，HTTP/CLI 不能选择可执行端口；D1 候选、proposal、验证回执与独立 QA 绑定。普通项目继续使用原 compact 协议，绑定不一致 fail-closed。
- **执行隔离**：真实候选只在固定镜像、无网络、只读根、非 root、无宿主 mount 的 Docker 中执行。安装和浏览器闭环未使用 Playwright runner。

## 2. 非阻断限制

### P2 — REJECT/UNKNOWN 的轨迹级收敛

`scripts/v220/r7/trajectory.mjs:73` 将 REJECT/UNKNOWN 收敛为整阶段失败，而不是逐行交接或部分继续。这不会把未知结果误判为通过，但会降低长实验在单条异常后的可恢复性；`study.mjs:145-147` 保留 unconfirmed 事件，后续真实实验应保留整轨迹失败记录并单独处理重试授权。

### P3 — 部分诊断码过于通用

- `packages/tally-engineering-business/src/compact-agent.ts:85` 的作用域校验失败可统一表现为 `BAD_SOURCE`，排障时不易区分具体越权模块。
- `semantic.ts:166-171` 的 malformed witness 统一映射为 `INVALID_CONTEXT`，已在派发前 fail-closed，但诊断特异性不足。

建议后续只改进错误分类，不改变拒绝语义或公开模型输入。

### P3 — Host 规则绑定使用子串匹配

`apps/tally-host/src/routes/project.ts:135-136` 的需求与可信 case 绑定依赖子串匹配，绑定精度弱于结构化需求标识。当前并发变化另有防护，实际验收也使用完整 `task.spec`；尚未形成绕过。后续宜采用不可变需求摘要或精确结构化绑定。

### P3 — 两个健壮性改进点

- `scripts/v220/r7/development.mjs:10` 的增强 observer 直接 `JSON.parse(raw)`，当前由 `scope==='policy'` 在 R6 observer 中先行 guarded parse 所保护；若未来调整检查顺序，异常会转为 UNKNOWN/整轨迹 UNCONFIRMED。建议后续就地增加 guard，现阶段不影响冻结路径。
- `semantic.ts:75-91,159-164` 在代表表无法提供单字段翻转时可能返回 `mode:'boundaries'` 且 `pairs:[]`，属于提示退化而非协议错误。八个题库族均有非空边界对，并由 `r7.test.mjs:27` 覆盖。

### 说明 — 边界对方向依赖表顺序

`semantic.ts:83-88` 的边界对方向由代表表顺序决定，可能影响示例呈现，但不改变判定语义或题库答案，不视为规范违背。

### 说明 — 其他已评估行为

- `trajectory.mjs:104-116` 对开发失败的最终候选仍进行锁后盲测，且最终通过同时要求 development passed；全部轨迹进入分母，未形成盲测反馈通道，符合设计。
- fixture 模式 `host.mjs:20-23` 允许 initial/reference 的逐键组合，仅执行受信字节；live 模式使用隔离 Docker，不作为权限扩大。
- R7 每轨迹检查次数由调用结构隐含限制在 12 以内，当前成立；若未来增加检查点，宜添加显式计数。

## 3. 覆盖补充与实证

仓库内聚焦测试 31/31 通过；额外外部探针在不修改产品测试、题库或断言的情况下通过：

- 六位整数上限；
- OR 分支与比较数上限；
- 4096 代表表上限；
- compact 与 semantic 上下文上限；
- malformed witness 在模型派发前拒绝；
- 题库外十进制 `Accept iff n >= 2.5` 以 `NEEDS_RULE_REVIEW` fail-closed，未发生静默截断。

真实 Host 闭环进一步验证五个唯一 run、真实 Git 精确提交重放、Docker 隔离、digest 层级、两轮限定修复、构建者 `QA_REQUIRED` 拒绝和独立 reviewer `reason=null` 通过。详细机器证据见 `R7-HOST-EVIDENCE.json`。

## 4. 结论边界

本复核不声称一般自然语言规则归纳、跨任意仓库修复、外部保密盲测或真实模型质量。两套 fixture 是 `NOT_LIVE` 预置行为，Q2/Q3 为开发子集；真实 DeepSeek、live run 和付费消融均未执行。上述限制不阻断本次免费候选验收，也不应被隐藏为生产资格。
