# TALLY_V220_R11_LOCAL_IMPLEMENTATION

接手 kaicreator-mm/tally #786。你负责按 ADS 4.18.0 从 R11-A01 开始实施，持续推进所有已具备条件的任务，最后交回独立验收。无需重新设计 R9、R10 或重新合并历史分支。使用 Windows 原生环境和既有工具，不限定 Agent 模型。

1. 先阅读 [任务索引](TASKS.md)，复跑其中两个校验器。阅读 #786 最终交接评论，取得计划 PR、精确 SHA/tree 和任务映射。核实 origin、当前工作树及 AGENTS.md。只 fetch，另建 worktree，保护未提交文件。检查 version/v2.2.0 含 a35bea05900323371b9c349a074d36c48d712046，tree ac9b8631fe6e3703ebc8a242dfc3db9cf5397afe 对应该基线。计划从交接给出的精确提交读取；若计划 PR 尚未合入，先核对变更与适用审核，不能把计划草稿等同于已准入。
2. 阅读 README、L1、L2、DAG、L3、tasks.json。运行 node docs/versions/v2.2.0/r11/verify.mjs。依据 #786 核实原生 Issue 类型、前驱与后继、当前 Claim 和版本绑定。每项先检查前驱已验收合入、SDK/Host/K 当前性、授权、精确基线与独立验证安排。缺口按 ADS 记录到对应节点并继续其他可执行项。
3. 每个 Task 按当前 HEAD 生成 JIT 执行包与分支。先写反例，完成最小实现与真实接线，按 L3 复验并提交 PR，保留原始失败及复跑。不要多个任务同时写共享文件。无需按波次等待全部同层节点。A01 后 B01–F01 写集独立，G01 接入后 I01 与 H01 可并行。若 GPU 被占，继续 Windows 及 CPU 工作，禁止终止 R47–49 或另立互不感知的锁。
4. 复用本地 SDK 和授权数据，Google Drive 只作私有资料或日志来源。检查 Woodpecker 精确 SHA，失败查 Logs/tally/<pipeline-id>/failure.log。无实机或无数据时分开报告实现、夹具与实测。不得读取独立 Test 做调参，禁止覆盖上游工位、提交大文件或启动生产切换。
5. 为 V01、Z01 准备独立验证包，实施者不得自行签署其实现的独立裁决。将分支、SHA/tree、原生任务和 PR、脱敏回执、经验、未验项与缺陷回写 #786 和相应 Issue。保持 #670、main 和发布状态不变。

最终返回 TALLY_V220_R11_DELIVERY_FOR_INDEPENDENT_ACCEPTANCE，列明每个节点状态、实际写集、验证命令及计数、CPU/GPU 队列、设备与恢复证据、逐方向实验报告、原工具差异、CI、P0/P1/P2 和剩余工作。禁止从测试通过推断真实模型质量。
