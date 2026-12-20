# Tally v2.2.0 项目基础与本地续作

适用于 [#670](https://github.com/kaicreator-mm/tally/issues/670) 的 F1。以下是可运行的候选代码，供局部采用和修订。没有覆盖产品分支、创建 Claim、签署独审或变更合同。不要把整个规划分支合进产品。已有 React 18 Web、业务包与唯一 Woodpecker 工作流继续沿用。

## 1　先离线重建

按 [启动词](CODEX_START.md) 第 02 节导出并校验。使用无凭据的本地隔离目录，Node 24、npm 和 Git。执行下列命令，PACK 为导出的 teams-l3 绝对路径。

```sh
node "$PACK/starter-check.mjs"
```

它只在新临时目录逐份检查并应用补丁，核对写集、两个独立 npm 锁的离线重装和 48 个任务 ID。执行后清理自己创建的临时目录。预期 7 + 4 + 4，共 15 个节点用例。故意不给 SDK，A01 的验证命令必须退出 2，脚本据此验证缺少 SDK 时不能通过。OFFLINE_STARTER_OK 只证明这些夹具。离线可连跑三份，正式任务严禁连做。

## 2　按任务领取和采用

控制端先按 [依赖恢复](CODEX_START.md) 完成双向验证。Builder 仅在对应任务已获派发、Claim 有效、实际前置已验收集成、基线和工作区准入通过后操作。只用当前行、对应提示词和合同。命令示例使用 Git Bash，在独立任务工作树根目录执行。先检查工作树和补丁，确认仅新增本任务获准文件。若目标存在、超出写集或检查失败，保留原文件，逐项比较，不强制覆盖，不批量重试。

```sh
ID=A01
git status --porcelain=v1 --untracked-files=all
git apply --stat "$PACK/$ID-starter.patch"
git apply --check --whitespace=error "$PACK/$ID-starter.patch" && git apply --whitespace=error "$PACK/$ID-starter.patch"
```

| 单个任务 | 已提供 | 本地须完成 |
|---|---|---|
| [A01 #681](prompts/A01.md) · [补丁](A01-starter.patch) | 根 manifest、锁 v3、TS 基础配置、Node 调度器、48 项白名单与包脚本建议、SDK 摘要和消费者核验、7 个用例 | 按 [A01 合同](A01.md) 复核 npm 版本和实际包脚本，补忽略规则和版本政策、扩展唯一 ci.yaml、验证安装与依赖闭包、独审。新包的脚本须由相应写者落实，缺脚本不得跳过 |
| [A02 #684](prompts/A02.md) · [补丁](A02-starter.patch) | 独立 contracts 包与锁、4 种 Scope、创建项目和版本、Receipt、Git 身份、4 个用例 | 补齐 Read、EvidenceKey、Profile、Problem 及逐动作验证，验证导出和 Web 兼容。预留 ./teams 由 A03 填充。运行 TS 静态检查与回归 |
| [A03 #682](prompts/A03.md) · [补丁](A03-starter.patch) | 5 流程 TaskKey、DAG/Task 目标、7 类引用、完成区间、删除/修改依赖/目标补丁、4 个用例 | 补齐其他补丁、消息、动态表单、摘要、RunRequest、Attempt 编解码及兼容性。句柄格式检查不能代替宿主权限、脱敏、图有效性和持久化校验 |

## 3　A01 起步

1. 先跑 npm ci --offline --ignore-scripts --no-audit --no-fund 及 node --test tests/v220/nodes/A01/dispatch.test.mjs。根锁无 SDK 依赖。npm 11.21.3 为本次可复现候选，变动要对照实际批准工具链。不要在根设置 workspaces。
2. 缺 SDK 时仍可在获准写集内补纯构建工作。按 A01.md 获取私有归档。先运行 node scripts/v220/sdk-digest.mjs archive "<归档绝对路径>"。核验上游清单、安全解包、使用指定 install.mjs 安装核心、复制 manifest 和锁及 vendor，在另一干净目录重装。补丁不会下载包或执行解包。
3. 只在获准的隔离环境中为当前进程设置 TALLY_SDK_ARCHIVE、TALLY_SDK_INSTALL、TALLY_SDK_REINSTALL，分别指归档、初装目录、独立重装目录的绝对路径。不得提交本机路径或令牌。npm run verify:sdk 核验真实归档与核心双摘要、回执、锁和两个安装的公开入口。无环境保留 SDK_ENV_BLOCKED。不要用空函数、假包或跳过替代。
4. 每个任务完成改动后运行 node scripts/v220/verify.mjs --task A01（按当前单个 ID 替换），对照任务卡补齐包回归和所有实际必检。返回代码、命令、节点计数、未跑项、真实 CI 和独审缺口。退出 0 只代表已配置的源码检查，不能关闭 Issue。

## 4　复核记录

在 Linux Node 24.24.0、npm 11.21.3、Git 的全新临时目录验证三个补丁共 17 个新增文件，双锁离线安装和 15 个节点用例。使用 Node 的 TypeScript 类型擦除运行。未跑 tsc、Windows、私有 SDK 正向安装、现有整仓回归或真实 CI。本目录是候选输入，无产品交付结论。
