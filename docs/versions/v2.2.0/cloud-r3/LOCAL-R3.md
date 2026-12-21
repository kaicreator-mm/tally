# 本地协助单 · Tally v2.2.0 R3

> **2026-12-22 已回交。** [核验及剩余范围](./RETURN-R3.md) · [取源日志](./FETCH-R3.md)。下文是本次执行的历史范围。H06 一次性写入已完成，禁止再次执行创建、关联和关闭。原始协助单和控制器见 [c26e6893](https://github.com/kaicreator-mm/tally/tree/c26e6893c39ad2617b25ec4245cdaedef5264072/docs/versions/v2.2.0/cloud-r3)。本目录新版控制器仅作离线回归，以下摘要及计数对应新版。

只执行环境核验并回传脱敏结果。云端保留产品实现和任务 Claim。本地不领取新任务，不更新 Tally Issue、PR、产品分支或发布环境，不重跑原生 DAG 写入。不执行原生 DAG 的 `--apply` 或 `--resume`，不派发、合并、发布或部署。先核对 [#670 的有效决定](https://github.com/kaicreator-mm/tally/issues/670#issuecomment-7912575256)，按本交接的同一提交读取文件。分项缺环境时标记 NOT_RUN，继续能独立核实的其余项。不要索取或输出任何凭据。

## 1. 只读获取 Woodpecker 失败步骤

从已有获准登录环境读取[候选表](./CANDIDATES.md)里全部 20 项失败流水线。先查 #752、#756、#757、#774，再按首个失败步骤归类核查其余项，不能假设它们同因。按表中完整 SHA 核对来源。每项保留首个失败步骤、所用命令、首条有效错误、内部退出码和链接。若失败在检出、镜像、依赖或旧套件，明确记录。不要自动重跑。不能访问就标记未取到日志。

| PR | 候选 SHA | 流水线 |
|---|---|---|
| #752 H05 | `31f1d352d6d5a33d8b0729dde3a157861658b60d` | [1105](https://ci.kaicreator.com/repos/12/pipeline/1105/1) |
| #756 E01 | `ae92a289525461c4599a594184b8a9a7cb58c65f` | [1106](https://ci.kaicreator.com/repos/12/pipeline/1106/1) |
| #757 H06 | `f84a5a91846fa9f3e3069746244e5374655f9a8a` | [1107](https://ci.kaicreator.com/repos/12/pipeline/1107/1) |
| #774 M01 | `6cdd4e7cbb6367edd8f24fa3cb6015c3136c65d3` | [1125](https://ci.kaicreator.com/repos/12/pipeline/1125/1) |

只读检查。若流水线页面不可访问，记录可见的提交状态与限制，不重跑。区分拉取源码、依赖安装、脚本环境、旧版测试、v2.2.0 节点测试及超时。保留原失败，脱敏后截取最短的必要错误上下文。云端负责后续修复。

## 2. E01 原生环境

Windows 原生与 Linux 原生分别记录。WSL 不充当 Windows。若只具备一种，交回实际项目。禁止新建系统账户、提权、部署服务、改安全策略或借用真实凭据。

取同提交的 [U2-MARKERS.mjs](./U2-MARKERS.mjs)，按 Git 原字节核对 SHA-256 `70617e620b2750c4a2c32ccf2b77e1596fa5419dcb774e9fb3ad3f8b2a6725d8`。仅在已经批准的独立测试目录和三个现成隔离身份上操作。空目录下应已有 host、verifier、allowed 三个隔离目录，分别由对应身份写入。不得传入用户文件、真实仓库、令牌或已有私有资料。用绝对规范路径，RUN 为本次新建的 12–40 位字母、数字或连字符标识。

1. 用宿主身份运行 `node U2-MARKERS.mjs host ROOT RUN`。用验证者身份运行同一命令，将角色改为 `verifier`。两次只创建本轮非秘密标记。
2. 用受限构建身份运行 `node U2-MARKERS.mjs builder ROOT RUN`。核对三个身份各不相同、构建子进程与构建者相同、允许区可写、保护区不可写、验证者目录不可读写。不存在的文件不算拒绝。保留内部退出码。此检查只验证文件访问。
3. 取 #756 精确候选，按 H01/A01 已核验的私有 SDK 安装方式运行 `node scripts/v220/verify.mjs --task E01`。Linux 用例包含真实父子进程信号实验，Windows 分母较小。不要把这个命令当成 U2 全通过。
4. 若已有获准的原生进程服务和客户端，核实平台及其客户端摘要、独立身份、进程归属、写集、句柄和凭据清理、禁止外写的系统策略。按 [E01 卡](../teams-l3/prompts/E01.md) 验证宿主退出留子、禁止重复启动、暂停 A 且 B 继续、恢复时重核授权。仅用无敏感数据的标记和已有受控测试端。当前候选含客户端端口，未随附已认证的 OS 服务。缺少服务时回传真实已有能力与接口即可，保持 ENV_BLOCKED，不自行编写替身或放宽规则。

## 3. H06 单次真实验证

**仅允许在 kaicreator-mm/tally-reps-test（仓库 ID 1465640237）创建一个测试版本 Issue、两个任务 Issue 和一条依赖。验证后仅关闭本次三个 Issue，记录和依赖保留。** 任何其他仓库、其他 Issue、其他写操作均不允许。同一目标只跑一轮。账号应为 kaicreator-mm，ID 274507369。不得重置日志或换目录重新发起。测试中使用的合成审批角色只服务于此场景，不能用于产品签字。

此测试只覆盖一次。先只读查询旧测试标识 `H06-R2-713-2212dd08`，旧交接沿用同一标识。若已存在操作、相同标识的 Issue 或待确认请求，按原日志核对，严禁另起一轮或另换标识。不要通过自动重试重发写请求。实际写入前核实 U1 失联恢复与身份隔离条件，未满足就保留只读证据。

### 文件与隔离

- 用既有只读方式核对 #757 当前完整 SHA、#752、#670 最新指令与测试仓身份。若候选或授权已变化，本项停止在只读核查。
- 取 #757 上表所列精确候选至单独的 Builder 工作树。使用 Node 24、npm 11.19.0 和已核验的私有 SDK。只在忽略的 `apps/tally-host/dist/vendor/` 及 `packages/tally-engineering-business/dist/vendor/` 放置已核验核心 tgz。包 SHA-256 为 `5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3`。在两个包目录分别按锁执行 `npm ci --ignore-scripts --no-audit --no-fund`，不变更锁。构建、测试与探针均在不能访问 GitHub 写凭据的环境运行。
- 从这份交接的同一提交按 Git 原字节读取 [H06-CONTROL.mjs](./H06-CONTROL.mjs) 及 [H06-CONTROL.test.mjs](./H06-CONTROL.test.mjs)。控制脚本 SHA-256 为 `26cfdf74184c1236651f49dbe7a99c68b6f5e0c6e0ff67491437b632cf1756c0`，测试脚本为 `e652ec940cb605dad186fa783ff46b85ef4cb2853ac3502ba7f13bed81fad3f2`。只在可信控制端目录执行已核对的控制脚本，禁止在有凭据的环境载入候选源码或运行测试。
- 准备三个互不嵌套、在仓库外的规范绝对路径。DB 是 Builder 的数据库目录，首次必须不存在。EX 是两端唯一共享的空交换目录。STATE 是控制端私有、可长期复用的本轮日志目录。GH 是本机已批准的 gh 可执行文件绝对路径。存好这三个路径，续作不得丢弃。不要提交任何私有文件到仓库。
- 在隔离 Builder 内运行 `node scripts/v220/verify.mjs --task H06`。要求内部退出 0、12/12、跳过 0、宿主测试退出 0。再将环境变量 H06_PROBE 设为 `tests/v220/nodes/H06/probe.mjs` 的绝对路径，运行 `node --test H06-CONTROL.test.mjs`（使用测试脚本实际位置），新版离线回归要求 6/6。任一失败不进行外写。

### 交替执行与回读

下列大写路径为上述绝对路径，含空格时按当前 shell 正确引用。使用已登录 github.com 的 gh。不要打印凭据。先在控制端执行 `node H06-CONTROL.mjs --check STATE EX GH`，核实固定目标、已有标记和日志。冷启动预期 step=1、sent=false、issues 为空。已有授权记录不得另起新跑。

1. 在 Builder 运行 `node tests/v220/nodes/H06/probe.mjs DB EX`。它不访问网络。核实 REQUEST_SAVED 和预期 next。
2. 在控制端执行一次 `node H06-CONTROL.mjs --one STATE EX GH`。脚本对照固定图摘要、命令、账号和仓库，写前落下独占记录，丢弃写回复，分页查验状态和两个方向。只有 READBACK 且 step 与本轮相符才继续。
3. 重复以上交替操作，合计四个明确步骤。按顺序分别是测试版本、A01、A02、A02 被 A01 阻塞。第三个 Issue 的编号进路径，第二个 Issue 的数据库 ID 进请求体。每步只在前一步核实后运行。不得把整个流程包进自动重试循环。
4. 第四次回读后再在 Builder 运行一次探针，要求 PROBE_OBSERVED、三个唯一编号、一条 A01 → A02 以及完整摘要。随后才在控制端执行 `node H06-CONTROL.mjs --finish STATE EX GH`。须得到 CLOSED_VERIFIED 与三个编号。不要删除 Issue 或依赖。
5. 若中途出现不明结果，保留 DB、EX 和 STATE。先用 --check 及只读 GitHub 查询核实，不重发 POST 或 PATCH。某个步骤已经有 sent 文件但尚无回执时，保持全部文件原样，确认对应的远端效果后同一步 --one 只允许执行已有记录的读回分支。发现不对称、身份变化、缺失日志或不属于本轮的 Issue 时停止该项，报告已创建、未确认和未关闭的编号。不得手工清理不确定对象。

交回三个编号、ID、两端边引用、关闭后状态、图摘要与观察回执、实际命令退出码。故障保留最小复现，不附任何令牌、私有路径、SDK、原始完整日志。仅给用户返回结果，不代表独立审核，不在 GitHub 另发消息。

## 4. Windows 原生与本机受信服务

在无 GitHub 写凭据的临时工作树检出 [#774](https://github.com/kaicreator-mm/tally/pull/774) 的 `6cdd4e7cbb6367edd8f24fa3cb6015c3136c65d3`。确认 SHA 和空工作区，复用既有的私有 SDK 0.11.11 安装路径与 Node 24。不要把本地安装树或私有依赖上传到 GitHub。

- 按候选中的 [安装说明](https://github.com/kaicreator-mm/tally/blob/6cdd4e7cbb6367edd8f24fa3cb6015c3136c65d3/scripts/v220/package/README.md) 在 Windows 原生复跑 `node scripts/v220/verify.mjs --task M01`、`node tests/v220/cutover/smoke.mjs` 和能使用 Chromium 时的 `--browser`。仅用新的测试目录与回环地址。记录文件数、平台、摘要、退出码、重启读回和拒绝篡改结果。Linux 云端已做基础安装与真实浏览器联测。
- 在无敏感数据的现有隔离环境确认 Codex 与 zcode 各自版本、帮助页摘要、可用的进程控制与已批准服务。若没有获准的测试模型、CLI 运行身份和预算，只做离线探测。不得自行使用真实项目、付费调用、生产凭据或真实部署目标。没有首版输出时保留 NOT_OBSERVABLE。
- H04 并发测试若有异常，保留原始退出码、用例、首条错误与运行轮次。无需更改测试或重写任务分支。

## 5. 回交与独立验收

一次回交每项的任务、SHA、平台、命令、退出码、原始读数、证据位置、失败和未跑原因。不要提供秘密、用户数据或未脱敏日志。本地 Agent 仅协助取证，不接管开发，不签署独立验收。

V01 与 Z01 由独立且未参与对应实现的获准验证主体执行，前置条件未满足时保留 planned。见 [R1](../HARNESS_R1.md)、[V01](../teams-l3/prompts/V01.md)、[Z01](../teams-l3/prompts/Z01.md)。三组对照必须先登记全集和规则，私有材料与 Builder 隔离。当前未授权对产品执行合并或发布。
