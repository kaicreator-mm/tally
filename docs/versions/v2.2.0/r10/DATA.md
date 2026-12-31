# R10.7 · G01 数据工厂与 G02 样本治理

基线 ce9acd2391555043addeb8dbb7c34512e95c5de9。Data 0.2.0 面向小批量中缅翻译数据，代码与测试树 2f3e28279511bbc876db5cc5cab53dcfc54aeebd。交付位置为草稿 #784。

R10.7 Windows 原生、真实 HF/DeepSeek、缺陷修复及脱敏证据见 [DATA_LOCAL_VALIDATION.md](DATA_LOCAL_VALIDATION.md)；其中兼容公开 HF FIT 数据与实际系统缩放保留 ENV_BLOCKED，不改变上述 Linux 历史结果。

## 操作

1. 在需求预览并锁定 data.dataset，确认 data 0.2.0。旧版锁、未锁定的兼容配置仍走原始 FIT 流程，升级须显式重新预览。方案中核对按族划分，同一场景的改写、回译和数字替换使用同一 group。
2. 执行中输入本地来源、版本、许可和 FIT JSONL，按需补充保护集。另一种入口是加载下方命令生成的批次。单批最多 256 行，含封装最多 32768 个 UTF-16 单元。原始文件、保护集和教师检查点由操作者私下保管。仅导入获准由此 Host 处理的材料。
3. 验证中查看冲突、拒绝、保护集命中及截断。命中只产生 report，验收报告不能将其转成 dataset。人工裁决后修订原数据，以新标签重新筛查。没有提供保护集时只证明批内检查，不代表跨库无重叠。质量分数不能证明翻译正确。
4. 验收 dataset 后在成果中查看只含 FIT 的正文与证据。在模型项目中绑定指定项目、版本和成果 ID 到 recipe。正文 SHA、审核与批次证明一起校验。后续版本不替换既有引用。未授权训练或部署。

## 批次命令

在仓库根目录运行 Node 24。文件路径相对于工作目录。工作目录应私有，输出路径必须不存在。

```sh
node scripts/v220/data/factory.mjs plan.json private/run1 private/batch.json
```

本地计划与单行输入如下。

```json
{"kind":"local","path":"fit.jsonl","locator":"demo","revision":"v1","license":"CC0","purpose":"FIT","protected":"held.jsonl"}
```

```json
{"id":"1","group":"g1","direction":"zh-my","source":"你好","target":"မင်္ဂလာပါ","origin":"local","role":"FIT"}
```

可省略 protected。保护集使用同样七个字段，role 限 DEV_SELECTION、RETENTION、INDEPENDENT_EVAL。拒绝额外角色映射字段。先按 group 固定划分，禁止跨池重用。按方向比较输入与反向的目标，采用 NFKC、大小写折叠及空白清理后的精确匹配，至少六字符再做三字符片段 Jaccard ≥ 0.75 检查。4096 对上限，截断阻断。此规则会漏掉语义改写，父族标注仍需核验。

- HF 使用 kind=hf，移除 path，locator 采用 owner/repo/train.jsonl，revision 为 40 位提交，fileDigest 为文件 SHA-256，行 origin 为 hf。仅支持公开、小型、已按七字段整理的 JSONL。显式追加 --online。下载超限、跨域重定向到非 HF 主机或摘要不符即拒绝。
- 教师使用下方计划，追加 --online，从进程环境读取 DEEPSEEK_API_KEY。请求次数是本批预算单位，上限 64，单次输出上限 512 tokens。只发送 FIT 源句及方向。处理前先检查保护集，不将保护行发送到供应商。按现有顺序追加种子可增量生成，保留同一私有检查点、原计划预算和保护集。变更既有种子或缩短列表会拒绝。生成后保存为新批次，新版本复核。
- 异常计费未明时先核实供应商记录，再决定是否显式追加 --retry。已完成行不重发，未知请求重试仍可能产生费用。崩溃残留 active 时先确认无运行进程并核实在途请求。不要删除检查点绕过预算。额度限于该工作目录。批次元数据为来源声明，人工核实许可和供应商回执，不具备第三方签名效力。

```json
{"kind":"teacher","locator":"demo","revision":"v1","license":"personal-research","purpose":"FIT","budget":2,"seeds":[{"id":"s1","group":"g1","role":"FIT","direction":"zh-my","source":"你好"}]}
```

## 复用与验证

- domain-harness 7775242a 的 0.11.11 核心包重建 SHA-256 为 5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3。沿用公开 SDK 查询、计划与 Host 事务。沿用已固定的 Executor、File 与 Web 控件。scripts/v220/data/core 下三个模块逐字节来自 domain-elements 5c6986c3cc58e5074e0f9262573b4b16aca0a7eb 的 packages/core，复用 importJsonl、字段与重复键检查。
- xModel-Ext bc00afe9 的 quality.py 与现有副本一致。沿用 assess，按 generation/deepseek.py 的固定路由与禁用思考配置适配。按 mt-pruning-platform 45d7113b 的 scripts/r39_r2_admission/admit.py 复用保护族排除和来源固定原则。未导入私有语料、训练脚本或模型权重。
- Linux Node 24.24.0。运行 node scripts/v220/verify.mjs --task R10 及 R10、R91、H10、K03、E01、R81/C06 联合回归。实测本地 CLI、隔离 Python、SQLite Host、浏览器 390/1280、Web 构建和安装烟测。在线接口使用模拟响应。Windows 原生、真实 HF / 教师、完整私有 SDK 发行包与独立验收另列，不计入本轮通过数。
- 复验经验。测试重复提交时必须使用合法完整批次，避免把格式拒绝误判为去重。教师保护筛查在请求发出前执行，保留零调用断言。失效重试必须核对已预留的次数和已完成行数。

本轮 R10 16/16，联合回归 79/79（含专项），Web 183/183，Host、Contracts、Web 类型检查通过。生产构建有分块体积提示，runtime-gate 无发现。两次安装烟测同一 952 文件清单 83f8b6728e0de110212234578df292af7d693bf2240b5cbe9d513db55840470c，分别覆盖 Chromium、恢复和篡改拒绝。
