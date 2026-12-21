# Tally v2.2.0 · 云端候选核验与交接 R3

2026-12-21 UTC · [版本 #670](https://github.com/kaicreator-mm/tally/issues/670) · [交接决定](https://github.com/kaicreator-mm/tally/issues/670#issuecomment-7912575256) · [执行准入](https://github.com/kaicreator-mm/tally/issues/670#issuecomment-7884794117) · [F1](https://github.com/kaicreator-mm/tally/blob/e104a286746a43708da0e66bfc8ea10c80a8d7e4/docs/versions/v2.2.0/teams-l3/FREEZE.md) · [R1](./HARNESS_R1.md)

**当前结论为 HOLD。** 48 个任务中，46 个开发任务各有一个草案 PR，26 项已进入待审，20 项仍在实现中。独立验证 V01 和 Z01 仍为 planned。没有独立验收、合并、发布或生产切换。本轮保留原生 120 条依赖，不重写原生任务图。

[46 个候选、任务、精确提交与流水线](./cloud-r3/CANDIDATES.md) · [分项核验原始读数](./cloud-r3/SOURCE_EVIDENCE.json) · [本地 Agent 协助单](./cloud-r3/LOCAL-R3.md) · [本地安装与启动](https://github.com/kaicreator-mm/tally/blob/6cdd4e7cbb6367edd8f24fa3cb6015c3136c65d3/scripts/v220/package/README.md)

## 本轮推进

本轮从 29 个草案推进至 46 个。沿用前置候选叠置分支，17 个新草案均面向 `version/v2.2.0`，每个 PR 单列前置提交和本任务差异。不能将叠置 PR 的全量文件变化当成单任务写集。集成基线仍为 `52e99678ed3decef8ea6cee3f49da9beaa8549a3`。最终测试对象为 [M01 #774](https://github.com/kaicreator-mm/tally/pull/774) 的 [`6cdd4e7cbb6367edd8f24fa3cb6015c3136c65d3`](https://github.com/kaicreator-mm/tally/commit/6cdd4e7cbb6367edd8f24fa3cb6015c3136c65d3)。

| 范围 | 候选与已核验行为 |
|---|---|
| 执行与交付 | [E03 #758](https://github.com/kaicreator-mm/tally/pull/758) 受控 CLI 输入与日志，[E02 #760](https://github.com/kaicreator-mm/tally/pull/760) 独立候选校验接口，[H10 #761](https://github.com/kaicreator-mm/tally/pull/761) 会话完成后的派发、修订与重复抑制，[E05 #764](https://github.com/kaicreator-mm/tally/pull/764) 工作区修改保护 |
| 质量与运维 | [B06 #762](https://github.com/kaicreator-mm/tally/pull/762) 交付与维护，[D01 #763](https://github.com/kaicreator-mm/tally/pull/763) 测试证据、诊断与验收，[D02 #766](https://github.com/kaicreator-mm/tally/pull/766) 目标绑定、未知结果读回与恢复 |
| 页面 | [W02 #759](https://github.com/kaicreator-mm/tally/pull/759) 项目与设置，[W04 #765](https://github.com/kaicreator-mm/tally/pull/765) 流程与图，[W06 #767](https://github.com/kaicreator-mm/tally/pull/767) 会话，[W07 #768](https://github.com/kaicreator-mm/tally/pull/768) 执行记录，[W09 #769](https://github.com/kaicreator-mm/tally/pull/769) 设计与蓝图，[W08 #770](https://github.com/kaicreator-mm/tally/pull/770) 编辑，[W05 #771](https://github.com/kaicreator-mm/tally/pull/771) 质量与交付 |
| 组合 | [I01 #772](https://github.com/kaicreator-mm/tally/pull/772) 宿主路由、迁移、页面注册与工作流端口，[I02 #773](https://github.com/kaicreator-mm/tally/pull/773) 八条安装前回归及 R1 补核，[M01 #774](https://github.com/kaicreator-mm/tally/pull/774) 本地安装、旧意图清单、代次保护与回退 |

## 可复查的结果

在 Linux x64、Node 24.24.0、私有 DomainHarness SDK 0.11.11 的隔离环境复验。GitHub 为远程事实来源，本地使用按路径还原的 Git 工作树。私有 SDK、安装树、用户数据和原始环境日志不进入仓库。

| 检查 | 结果 | 解释 |
|---|---|---|
| 17 项各自的 `verify.mjs --task` | 66/66 个节点用例通过，零跳过 | 逐项 full 模式，包级回归另执行。分母只含新增任务自身的节点用例 |
| 联合节点测试 | **795/795**，失败、取消、跳过均 0 | `node --test --test-concurrency=3 tests/v220/nodes/*/*.test.mjs`，覆盖 46 个已有任务目录 |
| M01 包级必检 | Host 354/354，Business 196/196，Web 133/133，正式 Web 构建成功 | 与前两行有重复，不相加 |
| 四包 TypeScript、SDK、运行边界 | 全部退出 0 | Host、Business、Web、contracts，SDK 消费校验及带 Web 产物的 runtime-gate |
| 本地 `verify.mjs --ci` | 13 个可运行任务共 185/185，其余 33 项按脚本标为 NEEDS_PRIVATE_SDK | 此命令不运行 Woodpecker 全套步骤 |
| 浏览器 | W01 键盘与布局 49/49，W02–W10 各自 Chromium 脚本均退出 0 | 页面分测使用各自的受控端口。另测了下述实际安装版 |
| H06 离线验证 | #757 节点 12/12，交接控制器 3/3 | 仅离线模拟断连、篡改与幂等核实。真实测试仓库未写入 |
| GitHub 远端检查 | **26 成功，20 失败** | 按 46 个 PR 头读取 Woodpecker 状态。#752 及 #756–#774 仍失败。缺少具体步骤日志，原因未定 |

### 安装与切换

[正式构建入口](https://github.com/kaicreator-mm/tally/blob/6cdd4e7cbb6367edd8f24fa3cb6015c3136c65d3/scripts/v220/package/build.mjs) 仅在构建时为 W01 的唯一空注册点接入 I01，检查入口数量与产物特征。原始 main.tsx 仍为空注册点，应使用包脚本构建。安装仅复制新运行路径与平台锁定依赖，生成文件清单，启动前核验摘要。测试目录中共 786 个清单文件，实测摘要 `3816d7000697448feb8337c6c8bf0f7947e72d3f73dece846412f3028afb5b56`。该值只对应本次受控安装，不能拿来批准其他设备上的产物。

实际新建空安装、首次登录、创建项目、冷重开读回、篡改产物拒绝启动均通过。单独一次 Chromium 联测从安装目录启动，创建项目和版本，进入需求会话，完成一轮，刷新后继续输入。仓库名登记不产生 GitHub 授权，模型与规划源不具备时不会执行。默认启动命令没有接入外部模型、受信规划、审批及发布服务。部分设置、来源、蓝图、任务执行和交付入口仍依赖宿主提供相应端口，缺失时返回不可用。重复完成不会凭空生成成功的执行结果。

[17 项映射及切换代码](https://github.com/kaicreator-mm/tally/blob/6cdd4e7cbb6367edd8f24fa3cb6015c3136c65d3/apps/tally-host/src/cutover/index.ts) 检查本地未决动作与外部盘点，在事务内核对写者代次。受控测试覆盖接管前后中断、重启、陈旧写者、重复回执、双写、错误制品、撤权缺失、未决操作及回退使用新代次。测试中的外部盘点和许可由夹具提供。旧宿主的实际在途工作、17 项新旧效果等价、真实撤权和 U3 未获独立证明。

### J01–J08 与 R1

`node tests/v220/cross-stage/run.mjs` 生成 8 条临时仓库与 HTTP 主记录及 38 条套件记录。每条使用新 Git 仓库与工作树、真实回环 HTTP、SQLite、同一任务上下文和回执重放。套件跨旅程可重复。记录中的 Git SHA 是本次临时仓库输入，产品源码 SHA 见本文开头。全部外部实测标志仍为 `NOT_RUN`。

| 路径 | 实际读数或验证范围 | 仍缺 |
|---|---|---|
| J01 | 两个项目同版本同名 D2 相互隔离，切换后晚到读数与返回筛选另有页面测试 | 安装后的全部权限组合 |
| J02 | 1248 行快照与 1284 行新口径分别落盘。知识测试核对 807、67、86 及 11 个领域。无事实与无关事实均 UNKNOWN，相关来源使成本证据进入 TRADEOFF | 获准真实产品改动对方案的影响 |
| J03 | 1–3 与 4–5 两个互斥区间，重复命令读回同一请求，陈旧窗口拒绝。派发去重在 H10 套件复验 | 真实受限 CLI 的执行回执 |
| J04 | 修订和依赖传播、并行兄弟任务、冻结前拒绝及真实发布端口缺失时零发送 | 实际独立复审和原生边写后核对 |
| J05 | 真实 Git 工作区及文件读写，Linux 父子进程暂停与另一任务继续。宿主恢复与权限失效另有受控分测 | 完整 U2L、U2W 身份与系统隔离 |
| J06 | 两种故障实际分别写出 601 行，事件顺序区分旧授权和写后检查。纠正后 600 行。旧候选报告不可沿用 | 真实修复提交重验与人工验收 |
| J07 | 临时 Git 候选打包回读及修改识别，受控部署丢回复与恢复。M01 另验真实本机安装 | 真实预发布、生产授权、切换与回退 |
| J08 | 功能、修复、重构、维护四类受控输入各走五个阶段的计划生成，缺能力时拒绝升级 | 真实仓库和模型下四路工作闭环 |

### 保留的失败与修复线索

1. I02 补核首轮自身 9/9，宿主包 353/354。H04 五进程用例在 [fixtures.mjs](https://github.com/kaicreator-mm/tally/blob/6cdd4e7cbb6367edd8f24fa3cb6015c3136c65d3/tests/v220/nodes/H04/fixtures.mjs) 读取结果文件时出现 `Unexpected end of JSON input`。子进程直接写目标文件，父进程看到文件存在便解析，有读到写入中间状态的可能。同一源码完整复跑成功，随后单独连续三轮均为 4/4。建议在 H04 后续修订内先写同目录独占临时文件，关闭后原子改名，保留原断言和各进程互斥检查。H04 [#693](https://github.com/kaicreator-mm/tally/issues/693) 已待审，本轮没有改动其候选或替代独审。此现象尚未与远端失败建立关联。
2. 首次联合执行 794/795，窄范围源码镜像缺少 A01 引用的历史反例。已从同一 #774 远端 SHA 核实并恢复原字节。普通目录副本虽通过公共测试，但两个包依赖 Git 的忽略规则断言，结果为 793/795。改用带真实 Git 元数据的工作树与该反例，保持所有测试和断言不变，联合复验为 795/795。两项本机问题均不能直接归因于 Woodpecker。
3. 早期页面联测发现数组回执无法被现有客户端读取，且完成后会话修订号可能大于消息序号。I01 分开处理序号与修订号，以对象封装集合。最终安装版浏览器已验证刷新后继续输入。任何页面分测都不代替完整产品效果验证。

## 下一步边界

- 本地仅处理 [受限环境和回执](./cloud-r3/LOCAL-R3.md)。优先取得 20 项失败流水线的首个错误，按相同根因分组。H06 的一次性测试授权只适用于 `kaicreator-mm/tally-reps-test` 中指定的 3 个测试 Issue 和 1 条依赖。不得在 Tally 运行原生图写入脚本。
- 云端保留产品修订责任。查明首个失败后在对应写集内修复，按叠置依赖更新受影响后继并再次验证。未修复的外部端口、真实 SDK/身份、模型首版可见性与 U1/U2/U3 证据分别追踪。
- [V01 #726](https://github.com/kaicreator-mm/tally/issues/726) 由独立验证者在实际实验前登记人工、同 Agent、同 Agent 加 Tally 的全集、预算、人员与停止规则。未观察的首版不能计为通过。[Z01 #728](https://github.com/kaicreator-mm/tally/issues/728) 核对逐任务 CI、审核、安装、交付和失败证据。两项均未领取或代签。
