# R10.1–R10.4 · 领域扩展基础设施送审

[设计清单](tasks.json) 保留原始依赖。[实现候选](https://github.com/kaicreator-mm/tally/commit/074d156b3120a3d23480e766a634f26e2c60a623) 对应验证树 2e618c2927fed072f015c1af8c3af802b098076b。以下为实现者范围验证，尚未获得独立发布资格。没有合并、部署或改动上游仓库。

## 基线与来源

#784 入口 170deb51fe4989f7c661344bf0d5429ac80ff85d。先将 cc13553a 到 #785 dbb394b657009e29d714e0f9835e8d099d4af5a5 的交付差异同步到隔离工作树，保留 R10 设计与台账，核对 apps、packages、scripts、tests 相对 #785 无差异，再实施。以单父提交保留 R10 分支，不改 PR 基底。审查实现增量请从 dbb394b 做双点比较，不要把整个 PR 相对旧基底的差异都计为本轮开发。

| 资产 | 来源及用途 | 许可、替代和风险 |
|---|---|---|
| SDK | 0.11.11 私有核心包，根入口 selectNextDecision、BoundedQueryElement、既有 SQLite 与 Workflow | 延用原授权，只读摘要，不提交 SDK。发行归档缺失时不能证明双目录重装 |
| Elements | R10.7 Web、R10.8 Host 锁不变。R11.1 cdf1600d 的 ui.progress.mountProgress 输入输出、方法和副作用合同作探针 | 静态适配与既有受控挂载。未知视图只读，不按描述符执行代码 |
| Tally | 0.1.0 内容预览中 D/M/R 的 44 张卡片投影为建议。使用原软件规则和 Host 权限 | 不能将研究建议提升为授权或实际训练资格。Translation 留到 I02 |
| xModel / MT | 沿用 R9 的本地 FIT 专业 Worker，参考 [审查与原始反例](AUDIT.md) | 本轮未搬运新训练代码、权重、数据或本机脚本。G/H/I 迁移前逐文件复核许可与等价性 |

## 实施映射

| 节点 | 已接入的路径与检查 |
|---|---|
| A01–A03 | 候选对照、R10 分组入口、公开 SDK 和 Elements 摘要探针、纯合同与规范 JSON。清单解析拒绝重复键和非法数字。已有 Woodpecker 目录覆盖 apps、packages、scripts、tests，含私有依赖的 R10 由隔离环境执行，常规源码 CI 显式列为未运行 |
| B01–B03 | 领域包组合从 Engineering 移到 Host，静态注册五包六个类型。唯一主类型、辅助域、端口匹配、模糊目标澄清与无模型建议。extensions/1 在既有迁移末尾追加独立表。预览不写，确认重算摘要并校验修订。历史追加，解除锁定不删记录；恢复旧修订时复核当前输入与锁。原始项目读取不重分类 |
| C01–C03 | 知识按锁与域筛选，有界检索区分截断、未命中、无须查询和拒绝。任务上下文携带技能、规则与证据摘要。稳定图拒绝错误槽、环和逆阶段。项目内经验由另一写者复核，新预览消费快照，历史不漂移。沿用现有派发机制，专业训练 DAG 后续独立接入 |
| D01 | 需求页的项目类型、可选域、版本预览和确认。Schema 投影驱动字段，静态组件表挂载 Progress，清理旧请求和 DOM。未接入训练时提示缺少能力。完整创建、设置及其他专业视图依 J01 |
| D02 | 固定来源项目、版本、用途、角色、内容和复核摘要，recipe 只接受已筛选 FIT。绑定后修改输入前先解锁，撤权后重查拒绝，保留旧引用和等待环规则 |
| D03 | 已锁定的本地专业处理用 Executor/File、事务意图、设备互斥、有效租约、尝试身份及回执。控制前重读身份，未知状态只观察，过期不释放。确认失败后才允许新尝试。真实 FIT 进程已跑，远端断线、重启对账及无身份拒绝用受控端口。现有短时本地适配器无持久进程观察和取消能力，进程消失且无终态时保持阻塞，需要核实现场，不得清锁重派。真实 GPU 检查点和设备恢复留给 H04/R11 |

## 调用与回退

入口沿用 /api/v1/engineering，读写均带 projectId 与 versionId。GET 传 goal 获取建议，传 previewType 和逗号分隔的 facets 获得草案。POST pin 需 revision、type、facets 数组、digest、confirm=true。仅保存缺能力的草案时执行仍受阻。GET history=plans 返回 items，POST restorePlan 需 targetRevision、原摘要及确认，POST unpin 需当前摘要及确认。解除后保留当前领域选择，恢复旧交互。GET knowledge 查询冻结上下文。POST lesson 记录 domain、note、limit，reviewLesson 需要另一写者和记录 ID。权限由会话决定。

回退前停止新派发，核实 running、unknown 和未完成的旧派发。仅在可核对的状态下解除锁定或恢复已知修订。二进制降级需匹配升级前的独立备份和写者身份，不把新迁移库直接交给旧包，不删除锁或初始化覆盖。

## Linux x64 复验

Node 24.24.0。不同组有交集，不汇总成独立用例总数。

| 命令或组 | 结果 |
|---|---|
| node scripts/v220/verify.mjs --task R10 | 7/7，通过 Host 与 Contracts typecheck |
| R91、H10、K03、E01 及 R81/C06 migrations | 63/63，含既有工程旅程、迁移顺序和取消控制 |
| node scripts/v220/verify.mjs --ci | 源码 246 通过、40 未运行、零失败。常规 CI 不能替代私有包专项 |
| Web typecheck、npm --prefix apps/tally-web test | 通过，183/183 |
| npm --prefix apps/tally-web run build -- --manifest 与 runtime-gate | 通过，主包 692.22 kB，gzip 238.64 kB，保留体积提示 |
| python tests/v220/nodes/R10/browser.py | 390/1280 两档挂载、过期预览、确认、未绑定能力、未知视图和重挂载通过。使用真实组件与受控响应 |
| python tests/v220/journeys/r92/interaction.py | 两种宽度 × 中英文及明暗主题共四组通过 |
| node tests/v220/cutover/smoke.mjs | 948 文件，恢复成功、篡改拒绝，browser=false。pin 28b56d693f346920f1eb720bc904f1828b44ba2b6dec310e367da8a9fe1e2a5c |

首次类型检查暴露 SDK 不完整决策分支和权限参数遗漏，现转澄清并传入已核权状态。首次截断样例实际只有匹配，改用稳定命名空间触发截断，另保留一条预算用例。历史接口按 Host 的 items 封装验证。用双登录会话替换了直接写审查结果的夹具。固定 R11.1 CLI 合同应以完整 ID 查询，不使用 ui.progress 简写。

## 未转签

原生任务与独立审批状态不由本文件变更。Windows 原生、私有发行包双目录安装、安装版浏览器联合验证和实际远端流水线回执仍需单独核对。R9.2 旧证据脚本刻意绑定旧生产树，只能在原版本复核。禁止因新候选不同而改掉其摘要断言。未签发 M01、V01、Z01 或发布结论。

2026-12-31 增量验证见 [LOCAL_VALIDATION.md](LOCAL_VALIDATION.md)：Windows 安装版 30 项检查与真实 R9.2 配对副本迁移/回退 8 项检查通过；完整私有 SDK 双目录安装和 Windows 实际系统缩放仍为 BLOCKED，未转签独立审核、远端 CI 或发布资格。
