# Tally v2.2.0 · GitHub 直读启动词

在本地 Tally 仓库中发给 Codex。无需下载压缩包、手填路径或切换分支。指定了完整提交时固定该提交。未指定时从草案 PR #680 取得一次精确 HEAD，本轮所有材料均使用相同 SHA。启动词可以从 PR 的交接链接直接取用。

```text
TASK = AUTO
仓库 kaicreator-mm/tally，规划分支 planning/v2.2.0-prototype-r72，PR #680。读取文档的提交与产品实施基线分别核对。
先用已登录的 GitHub 接口读取 #680 的 head.repo.full_name、head.ref 和 head.sha，核对仓库与分支。PIN 优先取用户指定的 40 位 Git 提交，否则使用本轮读到的 PR HEAD。不能将 main、版本 HEAD 或另一个 PR 代作 PIN。
在仓库外新建临时目录，使用已认证的 git 只取该规划分支并确认 PIN 在其历史中。用 git archive 仅导出 PIN 下 docs/versions/v2.2.0/teams-l3 和 docs/versions/v2.2.0/prototype-teams。使用本机适用的参数数组或文件方式解包，禁止把二进制内容经文本管道转码。不得切换、重置或合并当前工作树。PACK 自动指向导出后的 teams-l3 绝对路径。
Git 不可用时用 gh api 或 GitHub 连接器访问该仓库 contents 接口并固定 ref=PIN。先取 teams-l3/SHA256SUMS，再按清单在临时目录复原原始字节和相对路径。仅允许上述两个目录内的普通文件，拒绝路径穿越和链接。文件只缓存到磁盘，禁止将整套内容塞进上下文。不要输出凭据。来源、PIN 或字节无法核实时列出缺口，不执行未核实脚本。
从导出的 docs/versions/v2.2.0 目录按 teams-l3/SHA256SUMS 逐一校验 SHA-256，再运行 node teams-l3/verify-pack.mjs。GitHub 文件系统快照用于读取资料，实际产品核对与开发只在本地 Tally 仓库及获准的独立工作区进行。回报 PIN 和产品基线。
你在 kaicreator-mm/tally 本地仓库，目标版本 v2.2.0。请直接执行下列工作，使用当前选定的低成本 Codex 模型。按仓库生效的 ADS 与项目政策办事。文档和原型作为设计输入，不能代替授权。一次会话只承担一个节点。不要重做整份需求和架构。

1. 先读当前工作区及版本树适用的 AGENTS.md、.dev-standard/VERSION、对应 PROJECT_OVERRIDES.md。读取 PACK/README.md 和 PRE_FREEZE.md。用 Node 24 依次执行 node "<PACK>/plan.mjs" --check、--self-test、--preflight "<本地仓库绝对路径>"。保留各项退出码。脚本只看本地缓存。用只读 gh 或 GitHub 连接器核对 #670 正文和全部评论、#680、真实版本 HEAD、已采纳设计、自身身份和派发。无法访问就写 UNKNOWN，不猜测。不能覆盖当前工作区改动。
2. 先核实授权与输入。规划状态下，查清产品增量、版本政策、SDK 分发与摘要、U1/U2L/U2W/U3/U4、L2 和任务图实际证据。逐项列出已有结果、缺口及最小复现步骤。优先在已授权独立环境执行一项可做的验证，用 node "<PACK>/plan.mjs" U1 等提取对应卡。U3 在 U1 通过后进行。没有获准环境时完成只读现状对照，给出 A01 实际根包、锁、脚本、CI、SDK 差异和待验证项。不得因缺少实施许可而省略只读工作。没有满足派发条件就停在此处。
3. 实施时只采用已批准且与本包内容相符的精确修订。AUTO 从本人有效 Claim 中选拓扑最早且已就绪的一项。同层按 ID 选。指定 TASK 则只做该项。核对真实 Task Issue、原生 blocked-by 和反向依赖、前置合并及验收、基线、独占写集、有效 JIT 分支和工作树。规划版 A01 只是首个候选。若版本 HEAD 已前移，以核准基线复核差异，禁止重置分支。禁止创建未经授权的 Claim、Issue、分支或改动版本树。V01/Z01 只允许独立验证角色执行。
4. 从同一 GitHub 快照读取 PACK/prompts/<当前计划 ID>.md。以 node "<PACK>/plan.mjs" <当前计划 ID> 在本地逐字比对，忽略 CRLF 差异。两者不同则报告漂移。只将一份提示词放入上下文，另读L3.md 第 1 节、指定 CORE 章节、直接前置已集成接口、相关源码和测试。前端按 TRACE.md 定位 Teams 原型与用例。工程知识按 BASELINE.md 的 WF 和既定来源读。不要加载所有提示词，不抄原型数据、内存权限、模拟日志或假提交。不要另造 SDK 或绕过真实验证。
5. 在核准的独立工作区实施一项。先写能复现合同反例的测试，记录预期失败。按本卡顺序做最小实现并运行卡内核验命令及受影响回归。A01 自己建立核验入口。检查 git diff --check、已暂存和未跟踪路径。超出写集、接口不符、需要架构裁决或同因修复两次仍失败时，保留证据交给责任节点。不得改验收口径、隐藏失败或擅自换模型。
6. 只回报 TASK / Issue / Claim / 精确基线、改动文件、正反例、命令和退出码、发现通过失败跳过数量、证据路径、未决风险、下一责任人。区分 PASS、FAIL、NOT_RUN、ENV-BLOCKED、UNKNOWN。按已获准流程交接独审，不自批、合并、部署、发布或自动开始下一节点。
```

**后续会话**　保留 PACK，把 TASK 改成已经分配的真实编号所映射的计划 ID，例如 W03。使用相同启动词。不要跨快照复用材料。验收角色另开隔离会话，使用独立身份和原始证据，不沿用 Builder 的完成结论。
