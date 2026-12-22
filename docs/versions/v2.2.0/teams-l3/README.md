[项目基础 · 三份候选补丁与离线复验](STARTER.md) · [新版控制端恢复](CODEX_START.md) · 旧版 456ec7b1 禁止循环写入。

# F1 · [原生任务索引](NATIVE.md) · [控制端与实施启动词](CODEX_START.md)

# Tally v2.2.0 · 从 Teams 原型到 L3

2026-12-20 · [版本 #670](https://github.com/kaicreator-mm/tally/issues/670) · [草案 #680](https://github.com/kaicreator-mm/tally/pull/680) · **F1 · DESIGN_FROZEN / NATIVE STATUS SEPARATE**

**入口**　让本地 Codex 直接从 GitHub 读取 [启动词](CODEX_START.md)。先做只读预检。实施图为 48 项、120 条直接依赖、20 层。46 个 Builder 任务，2 个独立验证任务。层数不代表工期。已登记 48 个 Issue。派发必须另查真实依赖、身份和 Claim。

[联合审核与冻结](FREEZE.md) · [L2 变化](L2.md) · [A01 修订](A01.md)

## 低成本模型执行

[详细启动词](CODEX_START.md) 按预检、选任务、定范围、实施和回报分步执行。材料提交只用于读取，产品基线和授权另查。直接打开[索引](PROMPTS.md)中的一个 ID 即可取得该项场景。比如 [H09](prompts/H09.md) 核验摘要边界，[H10](prompts/H10.md) 核验调度效果，[D01](prompts/D01.md) 核验缺陷与复验，[D02](prompts/D02.md) 核验切换与回退。

[操作场景源数据](RECIPES.json) 按 ID 存放定位、操作、断言和采证四项。plan.mjs 将其与已存在的任务卡、直接前置路径及局部设计组合。本轮只修订 A01 合同及版本准入，拓扑保持。交接后每轮仅选一个就绪节点。

## GitHub 交接

[53 份提示词索引](PROMPTS.md) · [交互式任务浏览器](START.html) · [Teams 原型](../prototype-teams/Tally-v2.2.0-Teams.html) · [完整性清单](SHA256SUMS)

GitHub 网页可直接浏览 Markdown 索引。交互版需要用浏览器打开本地导出的 START.html。两个目录一起导出即可保留相对链接。原型和规划材料共用同一提交。启动词会让 Agent 自动准备文件，只给模型加载当前任务。

以下示例适用于已确认 origin 指向该仓库的 Git Bash。使用独立目录，不改本地产品分支。指定 PIN 时请保留指定值。

```bash
set -eu
repo=kaicreator-mm/tally
branch=planning/v2.2.0-prototype-r72
ref=$(gh api "repos/$repo/pulls/680" --jq '.head.sha')
PIN=${PIN:-$ref}
[[ "$PIN" =~ ^[0-9a-f]{40}$ ]]
temp=$(mktemp -d)
git init -q --bare "$temp/plan.git"
git -C "$temp/plan.git" fetch --no-tags "$(git remote get-url origin)" "refs/heads/$branch:refs/heads/plan"
git -C "$temp/plan.git" merge-base --is-ancestor "$PIN" refs/heads/plan
dir=docs/versions/v2.2.0
git -C "$temp/plan.git" archive --format=tar --output="$temp/pack.tar" "$PIN" "$dir/teams-l3" "$dir/prototype-teams"
tar -xf "$temp/pack.tar" -C "$temp"
(cd "$temp/$dir" && sha256sum -c teams-l3/SHA256SUMS --quiet && node teams-l3/verify-pack.mjs)
printf 'PIN=%s\nPACK=%s\n' "$PIN" "$temp/$dir/teams-l3"
```

## 产品目标和 L2 增量

目标是用软件工程方法提高 Agent 交付质量与效率。每个关键决定都能回到需求、可选方案、工程知识、反例、代码和真实结果。V01 在相同任务全集上对照人工、直接使用同一 Agent、通过 Tally 使用该 Agent，报告成本和失败。Tally 自身用 domain-harness SDK 组合领域能力。ADS 为软件工程实践来源之一。Tally 仓库自身执行适用的 ADS，普通用户项目按项目规则管理。

| 设计决定 | 负责实现 | 关键验收 |
|---|---|---|
| 项目 → 版本 → 五流程 → Task。工作台跨项目查询，去掉工作项层级 | H01 H07 W01–03 | 同号任务不混淆，七列，返回保留筛选 |
| 分析与调整在 Chat，动态表单确认后固化。每阶段按复杂度单用列表或 DAG | A03 B07–09 H06 W04 W09 | 只允许开始或增量调整。可选蓝图按来源追溯。普通项目无蓝图可走通 |
| 用户与 Task 共用一条持久会话，完成只处理新增区间 | H09 E04 H10 W06 | 断网重试仅一次执行请求。历史项目仍可续聊，审批和线上版本独立 |
| Agent 执行受 Harness、写集和真实依赖约束。多次尝试分开存日志、提交及多类上下文和产物 | H04–05 H08 E01–05 W07–08 | 可重现失败。修改代码回同一任务，冲突不覆盖 |
| 修改后保留图和证据，阶段内按依赖重验。下游逐阶段重绑输入 | B07 H10 D01 D02 W05 | 旧验收不会放行新候选，现网不自动改变 |
| 软件工程判断、案例和组件进入计划与验收 | K01–02 B01–06 H12 W10 | 原始反证不可被请求省略，来源变化可以定位影响 |
| 集成测试是实现出口。系统测试、验收、预发布、生产授权、健康检查和回退分别留证 | D01–02 I01–02 M01 V01 Z01 | J01–08、17 组迁移、双平台独立验证，关闭与发布分开 |

以上为 Teams 对 #677 的冻结增量。产品条件与工程决策保留。旧九入口、按领域作为唯一组织单位、工作项层级、每次修改重建 DAG 的方案不作为本次界面设计。已有冻结内容如受影响须明确复核。具体类型、状态、接口、事务与错误见 [L3](L3.md) 和 [宿主边界](CORE.md)。

## 使用顺序

1. 读 [前置验证](PRE_FREEZE.md)。先核实版本政策和 SDK。U1 持久恢复、U2L/U2W 原生隔离、U4 知识反证可分别验证，U3 切换依赖 U1。各验证约束范围见 L2.md。
2. 读 [任务拓扑](TASK_DAG.md) 和 [逐任务卡](TASKS.md)。A01 建立锁和校验入口，A02 为共享合同，随后 A03 和 K01 可并行。实施须拿到真实任务和有效领取。测试、运维有独立业务实现与页面联合验收。I01 后从真实入口验证，M01 负责可逆切换，V01、Z01 独立复核。
3. [机器图](TASK_DAG.json) 是规划数据源。[边表](edges.tsv) 从前置指向依赖方，包含接口。[覆盖表](TRACE.md) 对应 [十条产品条件、二十个专业流程和十七类旧行为](BASELINE.md)。原生化后以 GitHub 实际依赖、状态和精确回执为准。
4. 暂未获得 SDK 本机安装、跨平台运行、独立审核或正式派发的完整证据。不要把这份规划、原型通过、脚本退出码或旧版结果当作新产品已通过的证据。

## 本地命令

在本目录使用 Node 24。无需安装第三方包。命令仅打印结果。

```sh
node plan.mjs --check
node plan.mjs --self-test
node plan.mjs --preflight /path/to/tally
node plan.mjs U1
node plan.mjs A01
node plan.mjs --issue A01
```

预检只查本地 Git 缓存、工作树和锁定版本。退出码 2 表示存在差异或环境缺失。即使返回 0 也保持 HOLD，实时审批由实际执行者另查。--issue 生成合同预览，登记前用获准的精确引用和真实基线补全 ADS 模板。该命令不会访问 GitHub。

## 已核对的来源

- [Teams 原型](https://github.com/kaicreator-mm/tally/tree/ab728b5618e9e70cb0a7b5c688dcff61d47c3d38/docs/versions/v2.2.0/prototype-teams) 与交接 HTML 摘要一致。SHA-256 见机器图 prototypeSha256。
- [产品 R4](https://github.com/kaicreator-mm/tally/issues/670#issuecomment-7804957454) @ 5c1d3d338f8f0d8b5ad493b37cace50b92a7975b 与 [R5 工程驱动增量](https://github.com/kaicreator-mm/tally/issues/670#issuecomment-7815635779) @ d46da4c313334396475e1dd1ecd91435175c448e。
- [#677 设计来源](https://github.com/kaicreator-mm/tally/tree/9d879910a36e52552048ac242f3e757fd932f544/docs/versions/v2.2.0) 的 L2_ARCHITECTURE、L2_ENGINEERING_WORKFLOWS、L2_KNOWLEDGE_CONVERSION、L3_CONTRACTS、PRE_FREEZE 与旧 27 项候选图。
- [版本树快照](https://github.com/kaicreator-mm/tally/tree/52e99678ed3decef8ea6cee3f49da9beaa8549a3) 与 [ADS 4.18.0](https://github.com/kaicreator-mm/ai-development-standard/tree/2c395c55569fe2edf3f4135f12d3d069e526d0b7) 的任务分解、DAG 治理、任务模板及合同 schema。SDK 0.11.11 分发依据和待验证摘要在 CORE 第 1 节。
