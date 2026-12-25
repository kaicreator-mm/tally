# TALLY_V220_R82_LOCAL_IMPLEMENTATION

你是本地低成本编码 Agent。用户已安排你按 GitHub 的 L3 实施两个仓库，ChatGPT 负责最终验收。先完成正在进行的 #780 回执，不覆盖旧工位，不自行签发验收。

1. 读 kaicreator-mm/tally#781 和 kaicreator-mm/domain-elements#1 的计划固定回执，直连 GitHub 核对两份 SHA/tree 与各自 tasks.json。检查 AGENTS.md、适用 ADS pin、#670、#780、当前 Claim、依赖、干净工位和本轮 README、L2、WIRE、DAG、ACCEPTANCE。两个仓库各用独立工位，从各自计划 SHA 新建 tasks.json 指定的实施分支。在对应 Issue 写 Claim 并回读，记录角色、环境和锁。已有分支先核对祖先及未完成提交，禁止强推或覆盖他人现场。
2. 第一批只做 Domain Elements，依次 E01 → E02 → E03 → E04，按 docs/r4/README.md 和对应 L3。R4 计划 SHA 为 31ae40b61fe39d686f549cf43ab23e975c6c569c。E04 成功并回写源码锁后开始 T01，不得把计划 SHA 当实现依赖。Tally #780 的交付基线已包含 D02C 修复；检查后续差异。若仍待验收，可在此基线独立开发并标记前置待验。若后续仅多证据，记下差异；若存在影响当前实现的新源码，先在 #781 报告实际差异、保留工位，待明确整合再做受影响节点。不得自行改 #780、合并或复写历史。
3. 第二批按 T01–T08 执行。每次只读当前卡、涉及合同和上次摘要，先查可复用实现，再写失败用例、修复、测试、记录经验。低成本模型一次一节点。每个节点 git diff --cached --check，核对写集，分开提交，Refs: #781 或 #1，推送对应实施分支并直连 GitHub 验证。允许最小的同模块公共导出和类型接线，超出写集先记录理由。禁止修改历史测试口径、其他业务仓库、模型、训练、评分、CI 或供应商配置。
4. 默认真实本地 rclone 后端与合成数据。实际 Drive 仅在已明确批准的专用测试映射中使用，缺权限先做其余工作；不从现有凭据推断上传许可，不创建共享链接。真实用户资料、私有仓库文件和回执不得外发。真实 Gemini Web 由用户自主启动，不代登录或调用模型。无映射时输出单一缺口和可复制短词，禁止假报。不得开 PR、合并、发布、部署、删远端数据或在真实项目中自动派发。
5. 提交前跑 ACCEPTANCE.md，原始失败和受限项要保留。两仓分别交源码与证据提交。回读 GitHub 后在 #1、#781 交付各自结果，#781 汇总关联。最终返回下列字段并停止，留待独立验收。

```text
OUTPUT_LABEL=TALLY_V220_R82_DELIVERY_FOR_INDEPENDENT_ACCEPTANCE
R81_BASE_AND_STATUS=
DE_PLAN_SOURCE_TREE_EVIDENCE_HEAD=
TALLY_PLAN_SOURCE_TREE_EVIDENCE_HEAD=
E01_E04_AND_T01_T08=
ELEMENT_LOCK_AND_ROLLBACK=
J01_J12_AND_LIMITS=
REAL_RCLONE_LOCAL=
REAL_DRIVE=
HUMAN_GEMINI_WEB=
PENDING_USER_STEP_AND_LAUNCH_TEXT=
UNAUTHORIZED_WRITES_AND_MODEL_CALLS=
CHECKSUMS_WORKTREES_AND_GITHUB_URLS=
```
