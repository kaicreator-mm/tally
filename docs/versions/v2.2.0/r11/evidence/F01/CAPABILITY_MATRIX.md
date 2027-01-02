# R11-F01 组件版本与能力差异（R14.1 消费者适配核验）

- 被核验组件：Domain Elements R14.1，npm 包版本 `0.1.0-alpha.12`（工作区包名 `de-core` / `de-data`），实现固定提交 `56fd42b0203c93d3543e8453c462e7eb2dfd6a79`。
- 本机只读检出位置：Domain Elements 工作树 `de-r14-task-router-k3`（当前 HEAD `56d4586` 为 `56fd42b` 之后的纯文档后继提交；`git diff 56fd42b0203c93d3543e8453c462e7eb2dfd6a79 HEAD -- packages/` 为空，`packages/` 源码与该实现提交逐字节等价）。
- 上游采用状态：R14 自身 `docs/r14/adoption.md` 明确 Tally 外部采用为 **PENDING_EXTERNAL**。本任务是 Tally 消费者适配层核验，不以上游库自身测试替代 Tally 采用证据，也不改变上游库的发布/采用状态。
- 锁与 SDK 边界：没有把 `@kaicreator/de-core` 或 `@kaicreator/de-data` 写入任何 `package.json`，没有改动 `package-lock.json` 或 `pnpm-lock.yaml`，也没有改动 Tally 的 DomainHarness 0.11.11 SDK 锁定。适配层通过消费者注入（`R14Bindings` 参数）绑定已核验模块；无法注入或注入内容未通过核验时显式进入 `PARTIAL_NO_R14`。

## 模块级 SHA-256 固定值（LF / git blob 字节）

Windows 检出的工作树文件在磁盘上带 CRLF，而 git blob 为 LF。加载器先统一 `CRLF -> LF` 再计算 UTF-8 SHA-256，结果与提交 `56fd42b0` 的 git blob 字节完全一致：

| 模块 | 规范 LF SHA-256 | 在 F01 中的消费方式 |
|---|---|---|
| `core/router.mjs` | `3fc0827f767c511ff5dd118f13ae8bb34ba569991b2c34755826a3d7861ee6de` | `planRoutes` 用于多段意图归属（`NEW_TASK` / `EXISTING_TASK` / `PASS_THROUGH` / `READ_ONLY` / `CLARIFY(hidden_target)`） |
| `core/proposal.mjs` | `a97cc78bedb46f4294f4e8264c52b965cea6810b74a0d0cd5d632d5c888cfa7f` | `reduceProposal`（`edit` / `preview` / `confirm` 发出 `createIntent` 与 `idempotencyKey`）及 `prefillValues`（白名单预填） |
| `core/task-memory.mjs` | `e9825674c34dbe53f92d8c3330bff2c618a2222f836a01bff190dafd749d03f1` | `planMemory` 对 Host 已过滤授权候选做来源闭包、`revokedRefs`（含来源撤权 `SOURCE_REVOKED`）和取代关系二次筛选，取交集返回 |
| `core/task-policy.mjs` | `b3d6f246dffae85a8da1de3dfe23fdfd11c0c7a6086e8005628d8852ce29d984` | `guardTransition` 在新建 Task 打开前守卫 `ask`（`active` -> `waitingUser`），确保只打开等待用户任务而不进入派发 |
| `core/task-template.mjs` | `28a24baf58d8a63d6c9ba6e3fb4dfe4e898cb5f119692c0ce6f7feaf52f4c3f2` | `validateTemplate` 导出核验 + 消费者探针调用（不完整模板返回 `valid:false` 与 `issues`，不自动发布模板） |
| `data/task-view.mjs` | `fc032efbcd14a343e47f4e575ef8fbc21fa9afb61e2548c193ecc4f1dba4d98c` | `assessData` 导出核验 + 消费者探针调用（缺 contract 返回 `availability:'blocked'`、gap `next:'manual'`，不自动采集数据） |

## 六能力实际核验结果（真实 R14.1 加载时）

| 能力 | 导出存在 | 探针 / 实测结果 | 说明 |
|---|---|---|---|
| `planRoutes` | true | `DIRECT_ANSWER` 探针通过；双意图 `MULTI_TASK` 两行 `NEW_TASK`；`continue` 命中当前任务 `PASS_THROUGH`；不可见目标 `CLARIFY / hidden_target` | 段 `span` 必须连续覆盖 `[0, text.length]`（含分隔符），否则抛 `SEGMENT` |
| `reduceProposal` | true | `preview` -> `previewed`（`issues: []`）-> `confirm` -> `consumed` 且返回 `createIntent`（含 `proposal:<id>:r<rev>` `idempotencyKey`） | `edit` 的 `issues` 会包含尚未填写必填字段的 `REQUIRED`，适配层只把非 `REQUIRED` 项视为编辑失败 |
| `guardTransition` | true | `ask` -> `{allowed:true, reason:'WAITING_USER', nextPhase:'waitingUser'}` | F01 从不发送 `dispatchAcknowledged` |
| `planMemory` | true | 合法来源记录 `selectedRefs` 命中；将 `sourceRefs` 加入 `revokedRefs` 后 `selectedRefs` 为空 | F01 只传 `kind: 'inference'`（永不把摘要标为 `fact`）并在 Host ACL 过滤后取交集 |
| `validateTemplate` | true | 对缺字段模板返回 `{valid:false, issues:[...]}`，不抛异常、不发布 | 仅核验与受控调用，模板发布仍归 Host/领域流程 |
| `assessData` | true | 缺 contract 输入返回 `availability:'blocked'`、`gaps[0].next === 'manual'` | 与确定性手动入口语义一致；不触发采集或外发 |

## 能力差异对照（`R14_1` vs `MANUAL_FALLBACK`）

两种模式共享**同一组安全底线**：两张独立待确认卡、补字段后确认、重复确认幂等只开正确 Task、过期/撤权/换 grant/跨项目/跨版本拒绝、禁止继承权限字段、不自动训练不派发。差异仅在底层组件能力与标注：

| 维度 | `R14_1`（已核验 R14.1） | `MANUAL_FALLBACK`（无 R14 / 部分 / 不兼容） |
|---|---|---|
| 完成度标注 | `completion: 'CONNECTED_R14_1'`，`partial: false` | `completion: 'PARTIAL_NO_R14'`，`partial: true`，卡片 `mode: 'MANUAL_FALLBACK'`，UI 显示 `PARTIAL_NO_R14` 与“部分完成” |
| 意图分段与路由 | 适配层按确定性分隔符给连续 `span`，由 `planRoutes` 给出路由决策行 | 确定性分隔符分段 + 规则模板分类；不宣称调用 R14 路由 |
| 字段补全与确认归约 | `reduceProposal` `edit`/`preview`/`confirm`；确认后卡上保存 `r14CreateIntent` | 同一 `PROPOSAL_TEMPLATES` schema 的本地确定性校验与不可变归并；无 `r14CreateIntent` |
| 记忆筛选 | Host 授权过滤 + `planMemory` 选择结果取交集（额外获得 supersede/闭包筛选） | Host 侧状态、属主、项目、版本、grant epoch、来源撤权过滤 |
| 手动入口 | 可用（`createManualProposal` 同样经 R14 校验 schema） | 始终可用（`manualEntryAvailable: true`），不依赖 R14 |
| 错版 / 篡改 / 桩函数 | 不会发生（`commit`、模块 LF SHA-256、行为探针任一不符即拒绝按 R14 运行） | 落入本模式并给出 `reasonCodes`（如 `PIN_COMMIT_MISMATCH`、`DIGEST_MISMATCH:...`、`PROBE_REDUCE_PROPOSAL`） |

机器可读明细见 `CAPABILITY_MATRIX.json`。
