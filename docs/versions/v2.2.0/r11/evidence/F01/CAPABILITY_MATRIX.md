# R11-F01 组件版本与能力差异（Round-2：R14.1 消费者适配核验）

- 被核验组件：Domain Elements R14.1，版本 `0.1.0-alpha.12`（`de-core` / `de-data`），实现固定提交 `56fd42b0203c93d3543e8453c462e7eb2dfd6a79`。
- 核验对象闭包：**9 个模块**（6 个入口模块 + 3 个传递依赖 `core/dag.mjs`、`core/fields.mjs`、`core/graph.mjs`）。闭包路径通过解析提交 `56fd42b0` 各模块 `import ... from './...'` 递归计算得出，与 `R14_CLOSURE_FILES` 完全一致。
- 字节基准与脱敏：SHA-256 统一针对 **git blob 规范 LF 字节**（Windows CRLF 工作树文件先 `CRLF -> LF` 再计算），全部 9 个模块在本机 `de-r14-task-router-k3`（HEAD `56d4586` 为纯文档后继，`git diff 56fd42b0 HEAD -- packages/` 为空）的磁盘 LF 摘要与 git blob 摘要逐一相等。
- 上游状态：R14 自身 `docs/r14/adoption.md` 将 Tally 外部采用标为 `PENDING_EXTERNAL`；本文件记录 Tally 消费者侧适配与本地实测，不冒充上游发布状态或独立验收。

## 全部 9 个闭包模块的强制 SHA-256（全部必检，缺一不可）

| # | 模块相对路径 | 规范 LF SHA-256 | 角色 |
|---|---|---|---|
| 1 | `core/dag.mjs` | `70b4a3dc07c3327d453395f2dfef15a0e59da3ecee6bb8cff17b9e02e29a3653` | 传递依赖（模板 DAG 校验） |
| 2 | `core/fields.mjs` | `40f2496dab13c9687e04d4769e025ecd00ce2806759772e3057c17c921b7f082` | 传递依赖（`validateSchema`） |
| 3 | `core/graph.mjs` | `9e9f0e2ab012d4f3ae4ebedf644bb95c10bc37074534a577d4a545005e80a4fc` | 传递依赖（`canonical`） |
| 4 | `core/proposal.mjs` | `a97cc78bedb46f4294f4e8264c52b965cea6810b74a0d0cd5d632d5c888cfa7f` | 入口 `reduceProposal` / `prefillValues` |
| 5 | `core/router.mjs` | `3fc0827f767c511ff5dd118f13ae8bb34ba569991b2c34755826a3d7861ee6de` | 入口 `planRoutes` |
| 6 | `core/task-memory.mjs` | `e9825674c34dbe53f92d8c3330bff2c618a2222f836a01bff190dafd749d03f1` | 入口 `planMemory` |
| 7 | `core/task-policy.mjs` | `b3d6f246dffae85a8da1de3dfe23fdfd11c0c7a6086e8005628d8852ce29d984` | 入口 `guardTransition` |
| 8 | `core/task-template.mjs` | `28a24baf58d8a63d6c9ba6e3fb4dfe4e898cb5f119692c0ce6f7feaf52f4c3f2` | 入口 `validateTemplate` |
| 9 | `data/task-view.mjs` | `fc032efbcd14a343e47f4e575ef8fbc21fa9afb61e2548c193ecc4f1dba4d98c` | 入口 `assessData` |

**摘要必检规则（Round-2 收紧）**：`digests`（或 `pin.digests`）必须提供且包含上述全部 9 个键的 64 位小写十六进制精确匹配值；未提供 `digests`、缺少任意 1 个闭包依赖键（如 `core/graph.mjs`）或任一值不符均返回 `connected: false`、`PARTIAL_NO_R14` 和 `DIGEST_MISSING` / `DIGEST_MISSING:<rel>` / `DIGEST_MISMATCH:<rel>` 原因码。

## 六能力双向行为探针与缓存/失败边界（Round-2）

探针只对 `resolveR14Adapter` 调用开始时一次性快照的函数引用执行，后续业务调用也使用这同一组快照引用（`adapter.fns`），杜绝 getter/TOCTOU 在探针与调用之间替换函数。

| 能力 | 正向探针 | 反向 / 安全探针 | 实测真实结果 |
|---|---|---|---|
| `planRoutes` | `answer` 段 → `DIRECT_ANSWER`；`new` 段 + 已声明 `definitionRef` → `NEW_TASK` | 形状不返回预期 `v:1/rows` 即拒 | 两组均精确匹配 |
| `reduceProposal` | `preview` → `previewed` → `confirm` → `consumed` 且 `createIntent.idempotencyKey === 'proposal:probe-p:r1'`、`values.goal === 'g'` | `derivedFrom` 携带 `token` 时 `issues` 必含 `INHERIT_FORBIDDEN` | 两组均精确匹配 |
| `guardTransition` | `active` 任务 `ask` → `allowed:true, nextPhase:'waitingUser'` | `completed` 终态任务 `ask` → `allowed:false, reason:'CLOSED'`（拦“永远 allowed:true”的桩） | 两组均精确匹配 |
| `planMemory` | 合法 daily inference 记录 → `selectedRefs` 含 `probe_sum_1` 且 `invalidRefs` 为数组 | 来源加入 `revokedRefs` → `selectedRefs` 不含该记录（拦忽略撤权的桩与永远返回空的桩） | 正向 `["probe_sum_1"]`，反向 `[]` |
| `validateTemplate` | — | 模板含 `shell` 字段 → `valid:false` 且 `issues` 含 `path:'shell', code:'FORBIDDEN_FIELD'`；缺 `intent` → 含 `path:'intent', code:'INTENT'`（两探针防单一固定返回值桩） | 两组均精确匹配 |
| `assessData` | — | 缺 contract → `availability:'blocked'`、`gaps[0]` 为 `{reason:'missing', next:'manual'}`；非法 `requirements:'bad-shape'` → 必须抛出 `.code === 'SHAPE'` | 两组均精确匹配 |

**无缓存穿透 / 无污染**：适配器**不保留任何跨调用可变缓存**。每次调用重新做无缓存能力核验，返回 `Object.freeze` 的全新 `report`（内部数组/对象亦冻结），因此：
- 篡改上一次返回的 `report.connected`（ESM 严格模式直接抛 `TypeError`）不会影响下一次结果；
- 对同一 `bindings` 对象在首次成功后再改坏 `planMemory` 函数或改坏任一闭包 `digest`，下一次调用立即发现并报 `connected:false`（无陈旧 WeakMap 命中穿透）。

**`planMemory` 运行期失败不虚报 connected**：即使简单探针通过，若真实归档查询触发 `planMemory` 抛错、返回非数组 `selectedRefs` 或返回不在 Host 候选集内的伪造 ID，`listDailySummaries` / `continueCrossDay` 均返回：
`{ ok: false, code: 'R14_PLAN_MEMORY_FAILED', r14Connected: false, completion: 'PARTIAL_NO_R14', summaries: [] }`，绝不返回未经筛选的候选，绝不虚报 `r14Connected: true` 或 `CONNECTED_R14_1`。

## 能力差异对照（`R14_1` vs `MANUAL_FALLBACK`）

两种模式共享全部安全底线（中文逗号/英文 and 拆两张卡、补字段、确认必走真实 `TaskPort` 且仅在成功后消费、三元记忆隔离、禁越权撤销与跨 grant 重归档、过期/NaN 拒绝、不自动训练不派发）。差异仅在底层执行器与显式标注：

| 维度 | `R14_1`（已核验） | `MANUAL_FALLBACK`（无 R14 / 部分 / 不兼容） |
|---|---|---|
| 状态与界面标注 | `completion:'CONNECTED_R14_1'`，`r14Connected:true`，UI 绿色 `CONNECTED_R14_1` | `completion:'PARTIAL_NO_R14'`，`r14Connected:false`，卡片 `mode:'MANUAL_FALLBACK'`，UI 黄色 `PARTIAL_NO_R14` 与“部分完成” |
| 意图路由 | 连续 `span` 分段经 `planRoutes` 路由决策 | 同样连续分段 + 本地确定性模板分类（不宣称调用 R14） |
| 字段编辑与确认 | `reduceProposal` 归约出 `values`/`fieldSources`（与 `card.values` 同步），CREATE 确认发 `createIntent` 并经 `guardTransition` 守卫 `waitingUser` | 同一 `PROPOSAL_TEMPLATES` schema 本地校验与不可变归并；若已有 `r14Doc` 同步其 `values`/`fieldSources` 并保持 draft，供未来切回 R14 时继续使用 |
| 摘要记忆选择 | Host 三元授权/来源过滤后再与 `planMemory` 选中结果求交集（`planMemory` 失败则整次查询关闭报错，绝不降级成冒充 connected） | Host 三元授权与来源撤权过滤直接给出结果（`r14Connected:false`、`PARTIAL_NO_R14` 如实标注） |
| 模式切换 | 切到手动再切回 R14：`values` 与 `r14Doc.values` 始终 deep-equal，手动建的卡切到 R14 会补齐同步 `r14Doc` | 手动入口 `createManualProposal` 始终可用，不依赖 R14 |
| 浏览器内运行 | 本任务在真实 Chromium 内打包执行了 6 个 R14 入口模块（`node:crypto` 以纯 JS SHA-256 shim 支持 `task-template`），真实跑通 `CONNECTED_R14_1` 交互 | 同一真实组件传入 `r14:null` 实测横幅切换与手动建卡（截图 06 与录像覆盖） |

机器可读快照见 `CAPABILITY_MATRIX.json`（包含 9 模块闭包摘要、六能力探针描述与差异表）。

---

## 后续轮次溯源（R14 适配器未变更）

- Round-3（乱序合并与 P2/P3）与 Round-4（默认实时时钟与 `authBanner`）均未修改 `r14.ts`。上述 9 模块闭包摘要与六能力双向探针保持不变，并分别在对应源码 commit（Round-4 为 `1d83adccba078eb73dc164f37d2b2b9df2fc0036`）上重跑通过（Round-4 F01 含真实 R14 82/82，`verify.mjs --task R11` node 106/106）。
