# TALLY_V220_R81_LOCAL_IMPLEMENTATION

你是本地实施 Agent。使用已配置的低成本编码模型，按本目录实施 R8.1，最后交回 ChatGPT 验收。禁止重复规划、整体重写或篡改历史证据。

## 开工

1. 读根 AGENTS.md、.dev-standard/VERSION、#670、#779、工作 Issue、本目录 README、L2、DAG、L3 和 ACCEPTANCE。以工作 Issue 固定的计划 SHA 为起点，父提交必须为 eb927157f02a098b7281db537686a9ba7b5769fc。直接读取 GitHub 核对，镜像只作加速。核对原生依赖、现有 Claim 和工作区，确认没有冲突。在本轮 Issue 留下 Claim、分支、执行人、精确起点与环境，回读确认。
2. 使用独立工位和分支 `task/tally-v220-r81-continuity`。若已存在，检查祖先、未提交改动、远端分歧及上次回执，安全续做。不得强推、清理其他工位或在 main 实施。
3. 使用 Windows 原生 Node 24 和现有锁文件。先核对 SDK 0.11.11 原包，在独立 R8 源码检出复验 W02，按 ACCEPTANCE.md 记录。缺包先做无关节点。不读取或打印密钥，不调用付费供应商、真实模型或训练任务。使用现有登录和授权的 GitHub 只读路径盘点真实样本，写入仅限本次任务回执与实施分支。

## 循环

- 按 C01 到 C12 一次实施一个节点。每次仅读取 tasks.json 当前卡、L2 对应段、涉及源码、上一步摘要与测试。每节点交接控制在 10 行内，不反复加载整仓和聊天。遇到歧义再追溯前置。
- 运行 `node apps/tally-web/tools/find-elements.mjs "对应能力"`，先查已有实现。先写期望与失败用例，再实现和回归。写集外确需变更，先回报理由及最小增量。不能扩大到模型、评分、历史证据和真实外部派发。
- 每个节点单独提交，标题包含工作 Issue 与 Cxx。检查 git diff --cached --check、测试与范围后推送到同一实施分支。直连 GitHub 核对 SHA 和 Tree。每次尝试记录结果、失败原因、修复和复验，C12 汇总。不要将本次提交 SHA 写入自身。
- 单点阻塞如实标记，继续不依赖它的步骤。不得降断言、把未知改成通过或只交静态页面。C08 后先跑接管、回交和重启，C09–11 完成再累计回归。

## 交付

C12 测试代码纳入最终源码提交，证据另提交。若代码改变重新复验。按下列格式回写工作 Issue。不要代签独立验收、关闭 Issue、创建 PR、合并、发布或部署。

~~~text
TALLY_V220_R81_DELIVERY_FOR_INDEPENDENT_ACCEPTANCE
PLAN_SHA=
IMPLEMENTATION_BRANCH=
SOURCE_SHA=
SOURCE_TREE=
EVIDENCE_SHA=
EVIDENCE_TREE=
C01_C12_STATUS=
J01_J15_STATUS=
R8_W02_SDK_RESULT=
REAL_GITHUB_AND_LOCAL_GIT_EVIDENCE=
CHECKS_AND_FAILURES=
REMAINING_GAPS=
~~~

到此停止，等待独立验收。
